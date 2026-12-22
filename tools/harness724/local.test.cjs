// Local mode against the real Harness stdio client and tool schemas. The
// gateway behind that client is a synthetic loopback server with no browser.
require('reflect-metadata');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { test, before, after, beforeEach } = require('node:test');
const { createHash, randomUUID } = require('node:crypto');
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync, chmodSync, renameSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const sharp = require('sharp');
const { SWRConfig } = require('swr');

const output = process.env.H724_TEST_BUILD;
const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
assert.ok(output && root);
const service = join(output, 'apps/backend/src/services/harness724');
const { fixtures } = require(join(service, 'fixtures.js'));
const { ledger } = require(join(service, 'workflow.js'));
const { Harness724Controller } = require(join(output, 'apps/backend/src/api/routes/harness724.controller.js'));
const { PrismaService } = require(join(output, 'libraries/nestjs-libraries/src/database/prisma/prisma.service.js'));

const linux = process.platform === 'linux';
const token = 'a'.repeat(64);
const image = fixtures.get('harness724:pixel.png').bytes;
const video = fixtures.get('harness724:clip.mp4').bytes;
const revision = '2026-01-01T00:00:00.000Z';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const admin = { 'x-fixture-user': 'owner' };
let jpeg, gateway, app, url, draft, calls, reply, childEnvironments, directory, file;

// Reply shapes follow Harness server/bridge.mjs and extension/background.js.
const target = args => ({ profile: args.profile, browserName: args.profile, browserId: 'browser-' + args.profile, connectionId: 'connection-1' });
const synthetic = {
  health: () => ({ server: 'browser-assistants', version: '1.0.0', protocolVersion: 1, status: 'ready',
    extensionConnected: true, profiles: ['İş', 'Proje A'], accessMode: 'etkileşim' }),
  new_tab: args => ({ ...target(args), tabId: 7, url: args.url, title: 'Synthetic', loadState: 'complete', active: false, owned: true }),
  get_state: args => ({ ...target(args), tabId: args.tabId, url: 'https://www.instagram.com/', title: 'Synthetic', owned: true }),
};
const refuse = code => () => { throw Object.assign(new Error('page text must not leak'), { code }); };

before(async () => {
  jpeg = await sharp({ create: { width: 600, height: 600, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 60 } } })
    .jpeg({ quality: 95 }).toBuffer();
  gateway = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { method, params } = JSON.parse(Buffer.concat(chunks));
    calls.push({ method, params, path: req.url, authorization: req.headers.authorization, session: req.headers['x-browser-assistants-session'] });
    if (linux) {
      const tasks = `/proc/${process.pid}/task`;
      const children = readdirSync(tasks).flatMap(id => readFileSync(`${tasks}/${id}/children`, 'utf8').split(' ').filter(Boolean));
      for (const child of children) {
        try { childEnvironments.push(readFileSync(`/proc/${child}/environ`, 'utf8')); } catch (error) {
          // Another child can be mid-start or gone. The caller of this request is always readable.
          if (!['EACCES', 'ENOENT', 'ESRCH'].includes(error.code)) throw error;
        }
      }
    }
    let status = 200, body;
    try { body = { ok: true, result: reply[method](params) }; } catch (error) {
      status = 403;
      body = { ok: false, error: { code: error.code, message: error.message } };
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  }).listen(0, '127.0.0.1');
  await once(gateway, 'listening');

  // An isolated home keeps the stdio client away from any installed gateway.
  const home = mkdtempSync(join(tmpdir(), 'postiz724-home-'));
  mkdirSync(join(home, '.config/browser-assistants'), { recursive: true });
  writeFileSync(join(home, '.config/browser-assistants/client.json'), JSON.stringify({
    version: 1, url: 'http://127.0.0.1:' + gateway.address().port, clientId: 'postiz', token,
  }), { mode: 0o600 });
  process.env.HOME = home;
  process.env.DATABASE_URL = 'postiz-secret-canary';
  process.env.POSTIZ_HARNESS724_OWNER = 'owner';
  process.env.POSTIZ_HARNESS724_SCHEMA_ROOT = root;

  class TestModule {}
  Module({
    controllers: [Harness724Controller],
    providers: [{ provide: PrismaService, useValue: {
      userOrganization: { findFirst: async ({ where }) => {
        assert.deepEqual(where.role.in, ['SUPERADMIN']);
        return where.organizationId === 'member' ? null : { id: 'm' };
      } },
      post: {
        findFirst: async ({ where }) => where.organizationId === 'tenant-a' && where.id === 'draft-a' ? draft : null,
        findMany: async () => [draft],
      },
    } }],
  })(TestModule);
  app = await NestFactory.create(TestModule, { logger: false });
  app.use((req, _res, next) => {
    if (req.headers['x-fixture-user']) {
      req.user = { id: req.headers['x-fixture-user'] };
      req.org = { id: req.headers['x-fixture-org'] || 'tenant-a' };
    }
    next();
  });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl() + '/harness724';
});
after(async () => {
  await app.close();
  gateway.close();
});

beforeEach(() => {
  calls = [];
  childEnvironments = [];
  reply = { ...synthetic };
  const base = mkdtempSync(join(tmpdir(), 'postiz724-local-'));
  directory = join(base, 'handoff');
  file = join(base, 'runs.sqlite');
  mkdirSync(directory, { mode: 0o700 });
  process.env.POSTIZ_HARNESS724_MODE = 'local';
  process.env.POSTIZ_HARNESS724_LEDGER = file;
  process.env.POSTIZ_HARNESS724_HANDOFF = directory;
  setDraft('instagram', 2);
});

function setDraft(providerIdentifier, count) {
  draft = { id: 'draft-a', updatedAt: new Date(revision), integrationId: 'channel-a', content: 'Synthetic draft',
    image: JSON.stringify(Array.from({ length: count }, (_, id) => ({ id, path: 'https://example.invalid/' + id }))),
    integration: { internalId: 'account-a', name: 'Fixture', providerIdentifier } };
}
// Only the platform gate is simulated. HTTP, stdio, schemas, files and SQLite are real.
async function onPlatform(value, operation) {
  const actual = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...actual, value });
  try { return await operation(); } finally { Object.defineProperty(process, 'platform', actual); }
}
const onMac = operation => onPlatform('darwin', operation);
const get = (path = '', headers = {}) => onMac(() => fetch(url + path, { headers: { ...admin, ...headers } }));
const send = (bytes, type, change = {}, headers = {}) => onMac(() => fetch(url + '/draft-a/media?' + new URLSearchParams({
  type, size: String(bytes.length), sha256: sha(bytes), ...change,
}), { method: 'POST', headers: { ...admin, 'content-type': 'application/octet-stream', ...headers }, body: bytes }));
const run = (files, change = {}) => onMac(() => fetch(url + '/draft-a', {
  method: 'POST', headers: { ...admin, 'content-type': 'application/json' },
  body: JSON.stringify({ profile: 'İş', revision, files, ...change }),
}));
const reset = reviewed => onMac(() => fetch(url + '/draft-a/reset', {
  method: 'POST', headers: { ...admin, 'content-type': 'application/json' }, body: JSON.stringify({ reviewed }),
}));
const actions = () => calls.filter(call => call.method !== 'health');
const kept = () => readdirSync(directory, { recursive: true }).filter(name => name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.mp4'));

test('local mode is refused unless every owner condition holds', async () => {
  process.env.POSTIZ_HARNESS724_MODE = '';
  assert.equal((await get()).status, 404);
  process.env.POSTIZ_HARNESS724_MODE = 'local';
  // The same owner request is refused on any other system, whatever computer runs this test.
  for (const platform of ['linux', 'win32']) assert.equal((await onPlatform(platform, () => fetch(url, { headers: admin }))).status, 403, platform);
  for (const headers of [{ 'x-fixture-user': 'other' }, { 'x-fixture-org': 'member' }, { impersonate: 'someone' },
    { 'x-forwarded-for': '203.0.113.1' }, { forwarded: 'for=203.0.113.1' }]) {
    assert.equal((await get('', headers)).status, 403, JSON.stringify(headers));
  }
  const owner = process.env.POSTIZ_HARNESS724_OWNER;
  delete process.env.POSTIZ_HARNESS724_OWNER;
  assert.equal((await get()).status, 403);
  process.env.POSTIZ_HARNESS724_OWNER = owner;
  delete process.env.POSTIZ_HARNESS724_HANDOFF;
  assert.equal((await get()).status, 503);
  assert.deepEqual(calls, []);
});

test('profiles come from browser_health through the real stdio client without Postiz secrets', async () => {
  const options = await (await get()).json();
  assert.equal(options.mode, 'local');
  assert.equal(options.pilotEnabled, false);
  assert.deepEqual(options.profiles, ['İş', 'Proje A']);
  assert.deepEqual(calls.map(({ method, params, path }) => ({ method, params, path })),
    [{ method: 'health', params: {}, path: '/api/call' }]);
  assert.equal(calls[0].authorization, 'Bearer ' + token);
  // Harness 1.0.0 builds add a random suffix of either 4 or 12 digits.
  assert.match(calls[0].session, /^postiz-(?:[a-f0-9]{4}|[a-f0-9]{12})$/);
  if (linux) {
    assert.ok(childEnvironments.length);
    assert.ok(childEnvironments.every(value => value.includes('HOME=') && !/canary|POSTIZ_|DATABASE_URL/.test(value)));
  }
});

test('an unready, foreign or unreachable gateway is unavailable and reserves nothing', async () => {
  await send(image, 'image/png');
  await send(jpeg, 'image/jpeg');
  for (const change of [{ status: 'waiting_for_extension', profiles: [] }, { server: 'other' }, { protocolVersion: 2 },
    { profiles: ['is'] }, { profiles: ['İş', 'İş'] }]) {
    reply.health = () => ({ ...synthetic.health(), ...change });
    assert.equal((await run([sha(image), sha(jpeg)])).status, 503, JSON.stringify(change));
  }
  assert.deepEqual(actions(), []);
  assert.equal((await (await get('/draft-a')).json()).run, null);
  const options = await (await get()).json();
  assert.deepEqual([options.profiles, options.drafts.length], [[], 1]);
});

test('selected bytes reach a native handoff once, in order and never marked verified', async () => {
  assert.equal((await send(image, 'image/png')).status, 201);
  assert.equal((await send(jpeg, 'image/jpeg')).status, 201);
  // Claims a page or a future Harness might make must not count as proof.
  const claims = { verifiedAccount: 'account-a', uploadAllowed: true, complete: true, permalink: 'https://www.instagram.com/p/x' };
  reply.new_tab = args => ({ ...synthetic.new_tab(args), ...claims });
  reply.get_state = args => ({ ...synthetic.get_state(args), ...claims });
  const files = [sha(jpeg), sha(image)];
  const response = await run(files);
  assert.equal(response.status, 201);
  const result = (await response.json()).run;
  assert.deepEqual([result.status, result.reason, result.profile], ['HANDOFF', 'NATIVE_FILE_REQUIRED', 'İş']);
  assert.deepEqual(result.verification, { account: 'UNVERIFIED', media: 'UNVERIFIED', permalink: 'UNVERIFIED' });
  assert.equal(JSON.stringify(result).includes('instagram.com/p/'), false);
  assert.deepEqual(result.files.map(item => item.sha256), files);
  for (const [index, bytes] of [jpeg, image].entries()) {
    assert.ok(readFileSync(result.files[index].path).equals(bytes));
    assert.equal(statSync(result.files[index].path).mode & 0o777, 0o600);
  }
  assert.deepEqual(actions().map(({ method, params }) => ({ method, params })), [
    { method: 'new_tab', params: { profile: 'İş', url: 'https://www.instagram.com/', active: false } },
    { method: 'get_state', params: { profile: 'İş', tabId: 7 } },
  ]);

  const count = calls.length;
  assert.deepEqual((await (await run(files)).json()).run, result);
  assert.deepEqual((await (await get('/draft-a')).json()).run, result);
  assert.equal((await run(files, { profile: 'Proje A' })).status, 409);
  assert.equal((await send(video, 'video/mp4')).status, 409);
  assert.equal(result.resettable, false);
  assert.equal((await reset('NATIVE_FILE_REQUIRED')).status, 409);
  assert.equal(calls.length, count);

  const rehearsal = ledger(file);
  try { assert.equal(rehearsal.status('tenant-a', 'draft-a'), undefined); } finally { rehearsal.close(); }
  assert.equal((await onMac(() => fetch(url + '/draft-a/review', { method: 'POST', headers: admin }))).status, 404);
});

test('a TikTok draft takes exactly one video on its own page', async () => {
  setDraft('tiktok', 1);
  await send(image, 'image/png');
  await send(video, 'video/mp4');
  assert.equal((await run([sha(image)])).status, 400);
  assert.equal((await run([sha(video), sha(image)])).status, 400);
  reply.get_state = args => ({ ...synthetic.get_state(args), url: 'https://www.tiktok.com/login' });
  assert.equal((await (await run([sha(video)])).json()).run.reason, 'NATIVE_FILE_REQUIRED');
  assert.equal(actions()[0].params.url, 'https://www.tiktok.com/tiktokstudio/upload');
});

test('transfer rejects wrong digests, sizes, types, encodings and tenants', async () => {
  for (const [name, bytes, type, change, headers] of [
    ['digest', image, 'image/png', { sha256: sha(video) }],
    ['digest format', image, 'image/png', { sha256: '../../escape' }],
    ['size', image, 'image/png', { size: '1' }],
    ['type', image, 'video/mp4'],
    ['unsupported', image, 'image/svg+xml'],
    ['prototype', image, 'constructor'],
    ['header only', Buffer.concat([image.subarray(0, 8), Buffer.alloc(64)]), 'image/png'],
    ['cut image', jpeg.subarray(0, -5000), 'image/jpeg'],
    ['cut video', video.subarray(0, -1), 'video/mp4'],
    ['encoding', image, 'image/png', {}, { 'content-type': 'text/plain' }],
  ]) assert.equal((await send(bytes, type, change, headers)).status, 400, name);
  assert.equal((await send(image, 'image/png', {}, { 'x-fixture-org': 'tenant-b' })).status, 404);
  assert.deepEqual(kept(), []);

  // An oversized declaration is refused from its headers, before any bytes are read.
  const { hostname, port } = new URL(url);
  const size = String(256 * 1024 * 1024 + 1);
  const status = await onMac(() => new Promise((resolve, reject) => {
    const request = http.request({ hostname, port, method: 'POST',
      path: '/harness724/draft-a/media?' + new URLSearchParams({ type: 'video/mp4', size, sha256: sha(video) }),
      headers: { ...admin, 'content-type': 'application/octet-stream', 'content-length': size },
    }, response => { resolve(response.statusCode); request.destroy(); }).on('error', reject);
    request.flushHeaders();
  }));
  assert.equal(status, 400);
});

test('an interrupted transfer never becomes a file and retained files stay bounded', async () => {
  const { hostname, port } = new URL(url);
  await onMac(async () => {
    const request = http.request({ hostname, port, method: 'POST',
      path: '/harness724/draft-a/media?' + new URLSearchParams({ type: 'image/jpeg', size: String(jpeg.length), sha256: sha(jpeg) }),
      headers: { ...admin, 'content-type': 'application/octet-stream', 'content-length': String(jpeg.length) } });
    request.on('error', () => {});
    request.write(jpeg.subarray(0, 1000));
    const deadline = Date.now() + 5000;
    while (!readdirSync(directory, { recursive: true }).some(name => name.endsWith('.part'))) {
      assert.ok(Date.now() < deadline, 'transfer never started');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    request.destroy();
  });
  assert.deepEqual(kept(), []);
  assert.equal((await run([sha(jpeg), sha(image)])).status, 400);
  const [folder] = readdirSync(directory);
  for (let index = 0; index < 19; index++) writeFileSync(join(directory, folder, randomUUID() + '.part'), '');
  const refused = await send(image, 'image/png');
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /MEDIA_LIMIT/);
});

test('changed, linked or unstaged files and stale drafts stop before the browser', async () => {
  await send(image, 'image/png');
  await send(jpeg, 'image/jpeg');
  const files = [sha(image), sha(jpeg)];
  assert.equal((await run(files, { revision: '2025-01-01T00:00:00.000Z' })).status, 409);
  for (const bad of [undefined, 'x', [sha(image)], [sha(image), sha(video)], [sha(image), sha(image)], [1, 2]]) {
    assert.equal((await run(bad)).status, 400, JSON.stringify(bad));
  }
  const path = join(directory, kept().find(name => name.endsWith('.png')));
  writeFileSync(path, Buffer.concat([image.subarray(0, -1), Buffer.from([0])]));
  assert.equal((await run(files)).status, 400);
  renameSync(path, path + '.moved');
  writeFileSync(path + '.copy', image);
  symlinkSync(path + '.copy', path);
  assert.equal((await run(files)).status, 400);
  assert.deepEqual(calls.filter(call => call.method !== 'health'), []);
  chmodSync(directory, 0o755);
  assert.equal((await send(image, 'image/png')).status, 503);
});

test('site rules, uncertain tabs and mismatched tabs fail closed without a retry', async () => {
  const files = [sha(image), sha(jpeg)];
  for (const [name, change, status, reason] of [
    ['policy', { new_tab: refuse('DOMAIN_DENIED') }, 'HANDOFF', 'SITE_POLICY_DENIED'],
    ['read only', { new_tab: refuse('READ_ONLY') }, 'HANDOFF', 'SITE_POLICY_DENIED'],
    ['timeout', { new_tab: refuse('ACTION_TIMEOUT') }, 'REVIEW', 'TAB_OUTCOME_UNCERTAIN'],
    ['foreign tab', { new_tab: args => ({ ...synthetic.new_tab(args), owned: false }) }, 'REVIEW', 'TAB_OUTCOME_UNCERTAIN'],
    ['other profile', { get_state: args => ({ ...synthetic.get_state(args), profile: 'Proje A' }) }, 'REVIEW', 'TAB_OUTCOME_UNCERTAIN'],
    ['redirect', { get_state: args => ({ ...synthetic.get_state(args), url: 'https://www.instagram.com.example.invalid/' }) }, 'HANDOFF', 'TAB_UNVERIFIED'],
    ['reconnected', { get_state: args => ({ ...synthetic.get_state(args), connectionId: 'connection-2' }) }, 'HANDOFF', 'TAB_UNVERIFIED'],
  ]) {
    // Each case starts from a fresh ledger and the same staged files.
    process.env.POSTIZ_HARNESS724_LEDGER = file + '.' + name.replace(' ', '-');
    await send(image, 'image/png');
    await send(jpeg, 'image/jpeg');
    reply = { ...synthetic, ...change };
    calls = [];
    const first = await (await run(files)).json();
    assert.deepEqual([first.run.status, first.run.reason], [status, reason], name);
    assert.equal(JSON.stringify(first).includes('must not leak'), false);
    assert.deepEqual(first.run.files, [], name);
    assert.deepEqual(await (await run(files)).json(), first, name);
    assert.equal(calls.filter(call => call.method === 'new_tab').length, 1, name);
    // Only outcomes recorded before the files were handed over can be reset.
    assert.equal(first.run.resettable, status === 'HANDOFF', name);
    assert.equal((await reset(reason)).status, status === 'HANDOFF' ? 201 : 409, name);
    assert.equal((await (await get('/draft-a')).json()).run === null, status === 'HANDOFF', name);
  }
});

test('the panel offers local files and no evidence review in local mode', () => {
  const page = require(join(output, 'apps/frontend/src/app/(app)/(site)/harness724/page.js')).default;
  const fallback = { '/harness724': { mode: 'local', profiles: ['İş'], drafts: [
    { id: 'draft-a', updatedAt: revision, integration: { name: 'Fixture', providerIdentifier: 'instagram' } }] } };
  const html = renderToStaticMarkup(createElement(SWRConfig, { value: { fallback } }, createElement(page)));
  assert.match(html, /type="file"/);
  assert.match(html, /Prepare handoff/);
  assert.match(html, /It never publishes/);
  assert.match(html, /<option>İş<\/option>/);
  assert.doesNotMatch(html, /Review evidence|synthetic/);
});

test('simultaneous requests open one tab and the ledger holds no caption', async () => {
  await send(image, 'image/png');
  await send(jpeg, 'image/jpeg');
  const responses = await onMac(() => Promise.all(Array.from({ length: 3 }, () => run([sha(image), sha(jpeg)]))));
  assert.ok(responses.every(response => response.status === 201));
  assert.equal(calls.filter(call => call.method === 'new_tab').length, 1);
  const db = new DatabaseSync(file);
  try {
    const rows = JSON.stringify(db.prepare('SELECT * FROM local_runs').all());
    assert.doesNotMatch(rows, /Synthetic draft|VERIFIED/);
  } finally { db.close(); }
});
