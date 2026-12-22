// Inventory endpoints and panel. Offline mode uses the in-memory fixtures, local mode
// the real Harness stdio client against a synthetic loopback gateway without a browser.
require('reflect-metadata');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { test, before, after, beforeEach } = require('node:test');
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { SWRConfig } = require('swr');

const output = process.env.H724_TEST_BUILD;
const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
assert.ok(output && root);
const { socialPage } = require(join(output, 'apps/backend/src/services/harness724/fixtures.js'));
const { Harness724Controller } = require(join(output, 'apps/backend/src/api/routes/harness724.controller.js'));
const { PrismaService } = require(join(output, 'libraries/nestjs-libraries/src/database/prisma/prisma.service.js'));

const revision = '2026-01-01T00:00:00.000Z';
const admin = { 'x-fixture-user': 'admin' };
const canary = 'raw-page-canary';
let app, url, gateway, calls, change, file, drafts;

const draftRow = (id, providerIdentifier, internalId, profile = null) =>
  ({ id, updatedAt: new Date(revision), integration: { name: 'Fixture', providerIdentifier, internalId, profile } });

before(async () => {
  // Replies follow Harness server/bridge.mjs and extension/background.js.
  gateway = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { method, params } = JSON.parse(Buffer.concat(chunks));
    calls.push({ method, params, session: req.headers['x-browser-assistants-session'] });
    const identity = { profile: params.profile, browserName: params.profile, browserId: 'browser-1', connectionId: 'connection-1' };
    const opened = calls.find(call => call.method === 'new_tab' && call.session === req.headers['x-browser-assistants-session']);
    const page = opened && socialPage('Synthetic A', opened.params.url);
    const reply = {
      health: () => ({ server: 'browser-assistants', protocolVersion: 1, status: 'ready', profiles: ['İş', 'Proje A'], accessMode: 'salt-okuma' }),
      new_tab: () => ({ ...identity, tabId: 7, url: params.url, owned: true }),
      snapshot: () => ({ ...identity, url: page.url, snapshotId: 'snapshot-1', text: [...page.lines, canary].join('\n').slice(0, params.maxChars),
        hasMoreText: false, canContinue: false, elements: page.elements, limitations: {} }),
      close_tab: () => ({ ...identity, closed: true, tabId: params.tabId }),
      ...change,
    }[method];
    let status = 200, body;
    try { body = { ok: true, result: reply(params) }; } catch (error) {
      status = 403;
      body = { ok: false, error: { code: error.code ?? 'UNEXPECTED', message: canary } };
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  }).listen(0, '127.0.0.1');
  await once(gateway, 'listening');
  const home = mkdtempSync(join(tmpdir(), 'postiz724-home-'));
  mkdirSync(join(home, '.config/browser-assistants'), { recursive: true });
  writeFileSync(join(home, '.config/browser-assistants/client.json'), JSON.stringify({
    version: 1, url: 'http://127.0.0.1:' + gateway.address().port, clientId: 'postiz', token: 'a'.repeat(64),
  }), { mode: 0o600 });
  process.env.HOME = home;
  process.env.POSTIZ_HARNESS724_OWNER = 'admin';
  process.env.POSTIZ_HARNESS724_SCHEMA_ROOT = root;

  const visible = where => {
    assert.equal(where.state, 'DRAFT');
    assert.equal(where.integration.is.organizationId, where.organizationId);
    return where.organizationId === 'tenant-a'
      ? drafts.filter(item => where.integration.is.providerIdentifier.in.includes(item.integration.providerIdentifier)) : [];
  };
  class TestModule {}
  Module({
    controllers: [Harness724Controller],
    providers: [{ provide: PrismaService, useValue: {
      userOrganization: { findFirst: async ({ where }) => where.userId === 'admin' && where.organizationId.startsWith('tenant-') ? { id: 'm' } : null },
      post: {
        findFirst: async ({ where }) => visible(where).find(item => item.id === where.id) ?? null,
        findMany: async ({ where }) => visible(where),
      },
    } }],
  })(TestModule);
  app = await NestFactory.create(TestModule, { logger: false });
  // The same boundary at which AuthMiddleware supplies the signed-in user.
  app.use((req, _res, next) => {
    if (req.headers['x-fixture-user']) {
      req.user = { id: req.headers['x-fixture-user'] };
      req.org = { id: req.headers['x-fixture-org'] || 'tenant-a' };
    }
    next();
  });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl() + '/harness724/';
});
after(async () => {
  await app.close();
  gateway.close();
});
beforeEach(() => {
  calls = [];
  change = {};
  const base = mkdtempSync(join(tmpdir(), 'postiz724-inventory-'));
  file = join(base, 'runs.sqlite');
  mkdirSync(join(base, 'handoff'), { mode: 0o700 });
  process.env.POSTIZ_HARNESS724_MODE = 'offline';
  process.env.POSTIZ_HARNESS724_LEDGER = file;
  process.env.POSTIZ_HARNESS724_HANDOFF = join(base, 'handoff');
  drafts = [draftRow('draft-fb', 'facebook', '900000000001'), draftRow('draft-ig', 'instagram', 'opaque', 'ornekkahve')];
});

const get = (headers = admin) => fetch(url + 'inventory', { headers });
const post = (path, body, headers = admin) => fetch(url + path, {
  method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const refresh = (profile, platform, headers) => post('inventory/refresh', { profile, platform }, headers);
async function ok(response) {
  const body = await response.json();
  assert.ok(response.ok, JSON.stringify(body));
  return body;
}
async function refused(response, status, message) {
  assert.equal(response.status, status);
  if (message) assert.equal((await response.json()).message, message);
}
// Only the platform check is simulated.
async function onPlatform(value, operation) {
  const actual = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...actual, value });
  try { return await operation(); } finally { Object.defineProperty(process, 'platform', actual); }
}
const onMac = operation => onPlatform('darwin', operation);

test('every inventory route needs the mode, an admin and no impersonation', async () => {
  const routes = [['inventory/refresh', { profile: 'Synthetic A', platform: 'facebook' }], ['inventory/brands', { name: 'Kurgu' }],
    ['inventory/decide', { key: 'k', brand: 'b', decision: 'confirm' }], ['compose', { key: 'k', target: 't', checked: true }], ['compose/clear', { id: 'i', reviewed: 'r' }],
    ['compose/preview', { profile: 'p', platform: 'instagram', handle: 'kurgu', checked: true, files: [] }], ['draft-fb/target', { key: 'k', revision }]];
  for (const [headers, status] of [[{}, 403], [{ 'x-fixture-user': 'reader' }, 403], [{ ...admin, 'x-fixture-org': 'elsewhere' }, 403], [{ ...admin, impersonate: 'x' }, 403]]) {
    await refused(await get(headers), status);
    for (const [path, body] of routes) await refused(await post(path, body, headers), status);
  }
  process.env.POSTIZ_HARNESS724_MODE = '';
  await refused(await get(), 404);
  for (const [path, body] of routes) await refused(await post(path, body), 404);
  // Local mode also needs the owner's own Mac.
  process.env.POSTIZ_HARNESS724_MODE = 'local';
  await onPlatform('linux', async () => refused(await refresh('İş', 'facebook'), 403));
  await onMac(async () => {
    await refused(await refresh('İş', 'facebook', { ...admin, 'x-forwarded-for': '203.0.113.1' }), 403);
    await refused(await get({ 'x-fixture-user': 'other' }), 403);
  });
  assert.deepEqual(calls, []);
});

test('offline: lists, brand review and draft target work end to end without sending', async () => {
  let view = await ok(await get());
  assert.deepEqual([view.scans, view.targets, view.platforms], [[], [], ['facebook', 'youtube', 'linkedin', 'instagram', 'tiktok']]);
  await Promise.all(['Synthetic A', 'Synthetic B'].flatMap(profile => view.platforms.map(async platform => ok(await refresh(profile, platform)))));
  view = await ok(await get());
  const scan = (profile, platform) => {
    const { status, observed, total } = view.scans.find(item => item.profile === profile && item.platform === platform);
    return [status, observed, total];
  };
  assert.deepEqual(scan('Synthetic A', 'facebook'), ['PARTIAL', 9, null]);
  assert.deepEqual(scan('Synthetic A', 'youtube'), ['PARTIAL', 22, null]);
  assert.deepEqual(scan('Synthetic A', 'linkedin'), ['PARTIAL', 4, 20]);
  assert.deepEqual(scan('Synthetic B', 'facebook'), ['BLOCKED', 0, null]);
  assert.ok(view.targets.every(item => item.brand === null));
  assert.ok(view.groups.find(item => item.name === 'Örnek Kahve').platforms.length >= 4);
  assert.equal(JSON.stringify(view).includes('internalId'), false);

  view = await ok(await post('inventory/brands', { name: 'Örnek Kahve', aliases: ['ÖK'] }));
  const [brand] = view.brands;
  const page = view.targets.find(item => item.platform === 'facebook' && item.label === 'Örnek Kahve');
  assert.deepEqual([page.brand, page.suggestions[0].name], [null, 'Örnek Kahve']);
  assert.equal(view.targets.find(item => item.label === 'ORNEK KAHVE TV').suggestions[0].reason, 'VARIANT');
  await refused(await post('draft-fb/target', { key: page.key, revision }), 409, 'TARGET_UNCONFIRMED');
  const decide = (decision, extra = {}, headers) => post('inventory/decide', { key: page.key, brand: brand.id, decision, ...extra }, headers);
  await refused(await decide('confirm', {}, { ...admin, 'x-fixture-org': 'tenant-b' }), 404, 'TARGET_UNKNOWN');
  await refused(await decide('auto'), 400);
  view = await ok(await decide('confirm'));
  assert.equal(view.targets.find(item => item.key === page.key).brand, brand.id);

  await refused(await post('draft-fb/target', { key: page.key, revision: 'old' }), 409);
  await refused(await post('draft-ig/target', { key: page.key, revision }), 409, 'PLATFORM_MISMATCH');
  await refused(await post('draft-fb/target', { key: page.key, revision }, { ...admin, 'x-fixture-org': 'tenant-b' }), 404);
  view = await ok(await post('draft-fb/target', { key: page.key, revision }));
  assert.deepEqual(view.associations, [{ draft: 'draft-fb', key: page.key, identity: 'ID_MATCH', authorized: false, problem: null }]);
  view = await ok(await decide('reject'));
  assert.equal(view.associations[0].problem, 'BRAND_CHANGED');
  await ok(await decide('confirm'));
  const own = view.targets.find(item => item.platform === 'instagram' && item.profile === 'Synthetic A');
  await ok(await post('inventory/decide', { key: own.key, brand: brand.id, decision: 'confirm' }));
  drafts[1].integration.profile = 'baskahesap';
  await refused(await post('draft-ig/target', { key: own.key, revision }), 409, 'CHANNEL_MISMATCH');

  const other = await ok(await get({ ...admin, 'x-fixture-org': 'tenant-b' }));
  assert.deepEqual([other.targets, other.brands, other.scans, other.drafts], [[], [], [], []]);
});

test('offline: the full list needs a request of its own, and nothing can be prepared', async () => {
  const view = await ok(await post('inventory/refresh', { profile: 'Synthetic A', platform: 'linkedin', expand: true }));
  assert.deepEqual([view.scans[0].observed, view.scans[0].total, view.scans[0].gaps, view.composer], [20, 20, ['ROLE_UNPROVEN'], null]);
  assert.equal((await ok(await refresh('Synthetic A', 'linkedin'))).scans[0].observed, 4);
  const [target] = view.targets;
  await refused(await post('compose', { key: target.key, target: target.target, checked: true }), 404);
  await refused(await post('compose/clear', { id: 'x', reviewed: 'x' }), 404);
  await refused(await post('compose/preview', { profile: 'Synthetic A', platform: 'instagram', handle: 'kurgu', checked: true, files: [] }), 404);
});

test('bad input, unknown profiles and duplicate refreshes are refused', async () => {
  for (const body of [{}, { profile: 'Synthetic A', platform: 'x' }, { profile: ['Synthetic A'], platform: 'facebook' }, { profile: '', platform: 'facebook' }]) {
    await refused(await post('inventory/refresh', body), 400);
  }
  await refused(await refresh('synthetic a', 'facebook'), 400, 'PROFILE_NOT_LISTED');
  await refused(await post('inventory/brands', { name: '!!' }), 400, 'BRAND_INVALID');
  await refused(await post('inventory/brands', { name: 'Kurgu', aliases: 'x' }), 400);
  const both = await Promise.all([refresh('Synthetic A', 'facebook'), refresh('Synthetic A', 'facebook')]);
  assert.deepEqual(both.map(item => item.status).sort(), [201, 409]);
  await ok(await refresh('Synthetic A', 'facebook'));
  assert.equal((await ok(await get())).targets.length, 9);
});

test('local: the real stdio client reads one exact profile and stores no page text', async () => {
  process.env.POSTIZ_HARNESS724_MODE = 'local';
  await onMac(async () => {
    const [first, second] = await Promise.all(['facebook', 'linkedin'].map(platform => refresh('İş', platform)));
    await ok(first);
    await ok(second);
    const view = await ok(await get());
    assert.deepEqual(view.scans.map(item => [item.profile, item.platform, item.status, item.observed, item.total]),
      [['İş', 'facebook', 'PARTIAL', 9, null], ['İş', 'linkedin', 'PARTIAL', 4, 20]]);
    assert.equal(JSON.stringify(view).includes(canary), false);
  });
  for (const address of ['https://www.facebook.com/pages/?category=your_pages', 'https://www.linkedin.com/feed/']) {
    const { session, params } = calls.find(call => call.method === 'new_tab' && call.params.url === address);
    assert.deepEqual(params, { profile: 'İş', url: address, active: false });
    const own = calls.filter(call => call.session === session);
    assert.deepEqual(own.map(call => call.method), ['health', 'new_tab', 'snapshot', 'snapshot', 'close_tab']);
    assert.ok(own.slice(1).every(call => call.params.profile === 'İş'));
  }
  assert.equal(readFileSync(file).includes(canary), false);
});

test('local: refusals and an unavailable gateway are reported without page data', async () => {
  process.env.POSTIZ_HARNESS724_MODE = 'local';
  change.new_tab = () => { throw Object.assign(new Error(), { code: 'DOMAIN_DENIED' }); };
  change.list_tabs = params => ({ profile: params.profile, tabs: [] });
  await onMac(async () => {
    const view = await ok(await refresh('İş', 'youtube'));
    assert.deepEqual([view.scans[0].status, view.scans[0].gaps, view.targets], ['BLOCKED', ['SITE_POLICY_DENIED', 'TAB_NOT_CLOSED'], []]);
    change.health = () => ({ server: 'other', status: 'ready', profiles: ['İş'] });
    const response = await refresh('İş', 'youtube');
    assert.equal(response.status, 503);
    assert.equal((await response.text()).includes(canary), false);
  });
});

test('the panel shows grouped lists, counts, gaps, review controls and the unsent draft target', async () => {
  for (const platform of ['facebook', 'youtube', 'linkedin']) await ok(await refresh('Synthetic A', platform));
  await ok(await refresh('Synthetic B', 'facebook'));
  let view = await ok(await get());
  const page = require(join(output, 'apps/frontend/src/app/(app)/(site)/harness724/page.js')).default;
  const options = { mode: 'offline', drafts: [], profiles: ['Synthetic A', 'Synthetic B'] };
  const render = inventory => renderToStaticMarkup(createElement(SWRConfig, { value: { fallback: { '/harness724': options, '/harness724/inventory': inventory } } }, createElement(page)));
  let html = render(view);
  assert.match(html, /Facebook Pages: 9 read, total unknown/);
  assert.match(html, /Admin rights are not confirmed/);
  assert.match(html, /YouTube channels: 22 read, total unknown/);
  assert.match(html, /LinkedIn Pages: 4 of 20 read/);
  assert.match(html, /The list is collapsed/);
  assert.match(html, /Login required/);
  assert.match(html, /Instagram accounts: Not read yet/);
  assert.match(html, /accounts look like “Örnek Kahve”/);
  assert.match(html, /Refresh all profiles/);
  assert.match(html, /It opens no page and sends nothing/);
  assert.doesNotMatch(html, /All (?:22|4|20) /);

  await ok(await post('inventory/brands', { name: 'Örnek Kahve' }));
  view = await ok(await get());
  html = render(view);
  assert.match(html, /Suggested: Örnek Kahve \(same name\)/);
  assert.match(html, />Reject</);
  assert.match(html, />Confirm</);
  assert.doesNotMatch(html, /Confirmed brand:/);
  const target = view.targets.find(item => item.platform === 'facebook' && item.label === 'Örnek Kahve');
  await ok(await post('inventory/decide', { key: target.key, brand: view.brands[0].id, decision: 'confirm' }));
  html = render(await ok(await get()));
  assert.match(html, /Confirmed brand: Örnek Kahve/);
  assert.match(html, /Remove brand/);
  const counted = view.scans.map(scan => scan.platform === 'facebook' ? { ...scan, status: 'COMPLETE', total: 9 } : scan);
  assert.match(render({ ...view, scans: counted }), /Facebook Pages: All 9 counted by the page/);
  // Offline mode has no composer. Local mode names the chosen target and only the test composer takes files.
  assert.match(html, /press “Show all \(20\)” once/);
  assert.doesNotMatch(html, /Prepare a post for a target/);
  const run = { id: 'r', key: target.key, label: 'Örnek Kahve', target: target.target, profile: 'Synthetic A', platform: 'facebook', files: [],
    status: 'HANDOFF', reason: 'COMPOSER_UNKNOWN', tab: 'OPEN', at: revision };
  html = render({ ...view, composer: 'open', enterable: ['instagram'], preparations: [run] });
  assert.match(html, /Exact Instagram accounts name/);
  assert.match(html, /Open preview, do not share/);
  assert.match(html, /No file is given to these sites/);
  assert.match(html, /is not verified, so no file was given to it/);
  assert.match(html, /The tab may still be open in Chrome/);
  assert.match(render({ ...view, composer: 'test' }), /All accounts there are fictional/);
  html = render({ ...view, scans: view.scans.map(scan => ({ ...scan, stale: true })) });
  assert.match(html, /Facebook Pages: 9 from an out-of-date read/);
  assert.doesNotMatch(html, /All 9/);
});
