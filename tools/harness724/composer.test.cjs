// Lists, target choice and upload from the Postiz routes to a real file input, all on loopback: real
// controller, Harness 1.1.0 stdio client, gateway, policy and page script. Only Chrome itself is
// replaced, by jsdom pages loaded from the test site.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createRequire } = require('node:module');
const { test, before, after } = require('node:test');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

const output = process.env.H724_TEST_BUILD;
const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
assert.ok(output && root);
const dom = existsSync(join(root, 'node_modules/jsdom'));
const skip = dom && existsSync(join(root, 'server/upload.mjs')) ? false : 'needs a Harness 1.1.0 checkout with its development dependencies';
const { Harness724Controller } = require(join(output, 'apps/backend/src/api/routes/harness724.controller.js'));
const { PrismaService } = require(join(output, 'libraries/nestjs-libraries/src/database/prisma/prisma.service.js'));
const { fixtures } = require(join(output, 'apps/backend/src/services/harness724/fixtures.js'));
const { createTestSite, accounts } = require('./testsite.cjs');

const profile = 'Test';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const image = fixtures.get('harness724:pixel.png').bytes;
const video = fixtures.get('harness724:clip.mp4').bytes;
const chosen = [['photo-1.png', 'image/png', image], ['clip-1.mp4', 'video/mp4', video]]
  .map(([name, type, bytes]) => ({ name, type, size: bytes.length, sha256: sha(bytes) }));
let site, gateway, app, url, socket, commands, policyFile, grants, uploads, silent, ledger;
const tabs = new Map();

// The parts of a browser that jsdom lacks. The page's own scripts and the Harness page script run unchanged.
async function openPage(address, harness = true) {
  const { JSDOM } = createRequire(join(root, 'package.json'))('jsdom');
  const response = await fetch(address);
  assert.ok(!harness || address.startsWith(site.origin + '/'), address);
  const { window } = new JSDOM(await response.text(), { url: response.url, runScripts: 'outside-only' });
  const { document, HTMLElement, HTMLInputElement, Element } = window;
  let pointed;
  Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, right: 20, top: 0, bottom: 20, width: 20, height: 20 });
  Element.prototype.scrollIntoView = function () { pointed = this; };
  document.elementFromPoint = () => pointed;
  Object.defineProperty(HTMLElement.prototype, 'innerText', { get() {
    const block = /^(?:DIV|P|H[1-6]|NAV|MAIN|LABEL|FIGURE|FIGCAPTION|BUTTON)$/;
    const text = node => node.nodeType === 3 ? node.data.replace(/\s+/g, ' ') : /^(?:SCRIPT|STYLE|TEMPLATE)$/.test(node.tagName) ? ''
      : (block.test(node.tagName) ? '\n' : '') + [...node.childNodes].map(text).join('') + (block.test(node.tagName) ? '\n' : '');
    return [...this.childNodes].map(text).join('').replace(/[ \n]*\n[ \n]*/g, '\n').trim();
  } });
  window.DataTransfer = class { files = []; items = { add: file => this.files.push(file) }; };
  Object.defineProperty(HTMLInputElement.prototype, 'files', { configurable: true, get() { return this.chosen ?? []; }, set(files) { this.chosen = files; } });
  window.URL.createObjectURL = file => 'blob:' + file.name;
  // jsdom decodes no media. The bytes of each preview are checked against the samples instead.
  window.given = [];
  document.addEventListener('change', event => {
    window.given.push(...event.target.files);
    setTimeout(() => {
      for (const [selector, name, size] of [['#previews img', 'load', 'natural'], ['#previews video', 'loadeddata', 'video']]) {
        for (const view of document.querySelectorAll(selector)) {
          for (const side of ['Width', 'Height']) Object.defineProperty(view, size + side, { configurable: true, value: 16 });
          view.dispatchEvent(new window.Event(name));
        }
      }
    });
  });
  for (const script of document.querySelectorAll('script[src]')) window.eval(await (await fetch(new URL(script.getAttribute('src'), response.url))).text());
  if (!harness) return { window };
  window.eval(readFileSync(join(root, 'extension/content.js'), 'utf8'));
  return { window, call: window.__browserAssistantsFrameV1.call, press: () => pointed.click() };
}

async function command({ method, params, clientId }) {
  commands.push(method);
  const state = tabId => {
    const tab = tabs.get(tabId);
    if (!tab || tab.owner !== clientId) throw Object.assign(new Error(), { code: 'TAB_ACCESS_DENIED' });
    return { tabId, owned: true, owner: tab.owner, url: tab.page.window.location.href };
  };
  if (method === 'new_tab') {
    const tabId = tabs.size + 1;
    tabs.set(tabId, { owner: clientId, page: await openPage(params.url) });
    return state(tabId);
  }
  const { page } = (state(params.tabId), tabs.get(params.tabId));
  switch (method) {
    case 'get_state': return state(params.tabId);
    case 'snapshot': return page.call('snapshot', params);
    case 'scroll': return { scrolled: true };
    case 'click':
      await page.call('prepare', params);
      page.press();
      return { clicked: true, state: state(params.tabId) };
    case 'upload_file': return page.call('upload_file', params);
    case 'close_tab':
      tabs.set(params.tabId, { owner: null });
      return { closed: true, tabId: params.tabId };
  }
  throw Object.assign(new Error(), { code: 'UNEXPECTED_' + method });
}

const setPolicy = change => writeFileSync(policyFile, JSON.stringify({ version: 1, traffic: 'off', localUploads: grants, ...change }), { mode: 0o600 });

before(async () => {
  if (skip) return;
  // Harness refuses a policy below a folder that others can write, such as the shared temporary one.
  mkdirSync(join(homedir(), '.cache'), { recursive: true, mode: 0o700 });
  const home = realpathSync(mkdtempSync(join(homedir(), '.cache/pz724-')));
  for (const folder of ['run', 'uploads', 'handoff', 'data', '.config', '.config/browser-assistants']) mkdirSync(join(home, folder), { mode: 0o700 });
  uploads = join(home, 'uploads');
  writeFileSync(join(uploads, 'photo-1.png'), image, { mode: 0o600 });
  writeFileSync(join(uploads, 'clip-1.mp4'), video, { mode: 0o600 });
  site = await createTestSite(0);
  policyFile = join(home, 'data/policy.json');
  grants = [{ profile, origin: site.origin, files: Object.fromEntries(chosen.map(file => [file.name, file.sha256])) }];
  setPolicy();
  const token = randomBytes(32).toString('hex'), bridgeToken = randomBytes(32).toString('hex');
  const { startServer } = await import(pathToFileURL(join(root, 'server/http.mjs')));
  gateway = await startServer({ version: 1, bridgeToken, storageKey: randomBytes(32).toString('hex'), clients: [{ id: 'local', tokenSha256: sha(token) }] },
    { port: 0, policyPath: policyFile, policyIntervalMs: 50, uploadPolicyUid: process.getuid(), executionPath: join(home, 'data/execution.db'), uploadSocket: join(home, 'run/s') });
  writeFileSync(join(home, '.config/browser-assistants/client.json'), JSON.stringify({ version: 1, url: gateway.url, clientId: 'local', token }), { mode: 0o600 });

  const { WebSocket } = await import(pathToFileURL(createRequire(join(root, 'package.json')).resolve('ws')));
  const { APP_VERSION } = await import(pathToFileURL(join(root, 'server/config.mjs')));
  const WS = WebSocket ?? createRequire(join(root, 'package.json'))('ws');
  socket = new WS(gateway.url.replace('http:', 'ws:') + '/bridge', { origin: 'chrome-extension://' + 'a'.repeat(32) });
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'hello', version: 1, token: bridgeToken, browserId: randomUUID(), browserName: profile, extensionVersion: APP_VERSION,
    targetRouting: 1, capabilities: ['profiles-v1', 'local-upload-v1', 'frames-v1', 'execution-v1', 'conditions-v1'] }));
  await once(socket, 'message');
  socket.on('message', async bytes => {
    const message = JSON.parse(bytes);
    if (message.type !== 'command') return;
    const reply = await command(message).then(result => ({ result }), error => ({ error: { code: error.code ?? 'FIXTURE', message: 'fixture' } }));
    if (!(silent && message.method === 'upload_file')) socket.send(JSON.stringify({ type: 'result', id: message.id, ...reply }));
  });

  ledger = join(home, 'runs.sqlite');
  Object.assign(process.env, { HOME: home, POSTIZ_HARNESS724_MODE: 'local', POSTIZ_HARNESS724_OWNER: 'owner', POSTIZ_HARNESS724_LEDGER: ledger,
    POSTIZ_HARNESS724_HANDOFF: join(home, 'handoff'), POSTIZ_HARNESS724_UPLOAD_SOCKET: join(home, 'run/s'), POSTIZ_HARNESS724_TEST_COMPOSER: site.origin });
  class TestModule {}
  Module({ controllers: [Harness724Controller], providers: [{ provide: PrismaService, useValue: {
    userOrganization: { findFirst: async ({ where }) => where.userId === 'owner' && where.organizationId === 'tenant-a' ? { id: 'm' } : null },
    post: { findFirst: async () => null, findMany: async () => [] },
  } }] })(TestModule);
  app = await NestFactory.create(TestModule, { logger: false });
  app.use((req, _res, next) => {
    req.user = { id: req.headers['x-fixture-user'] ?? 'owner' };
    req.org = { id: 'tenant-a' };
    next();
  });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl() + '/harness724/';
});
after(async () => {
  await app?.close();
  socket?.terminate();
  await gateway?.close();
  await site?.close();
});

// Only the macOS check is simulated.
async function post(path, body, headers = {}) {
  const actual = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...actual, value: 'darwin' });
  try {
    const response = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  } finally { Object.defineProperty(process, 'platform', actual); }
}
const ok = async (path, body) => {
  const result = await post(path, body);
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body;
};
const compose = (target, change = {}) => post('compose', { key: target.key, target: target.target, checked: true, files: chosen, ...change });
const activate = (platform, index) => fetch(site.origin + '/active?platform=' + platform + '&index=' + index, { method: 'POST', headers: { origin: site.origin }, redirect: 'manual' });
const digests = (window, files) => Promise.all([...files].map(file => new Promise(resolve => {
  const reader = new window.FileReader();
  reader.onload = () => resolve(sha(Buffer.from(reader.result)));
  reader.readAsArrayBuffer(file);
})));
let view;

// Runs with every Harness checkout, because it uses neither Harness nor its upload tool.
test('in the page alone: the built-in image and MP4 both reach a preview without an upload tool', { skip: dom ? false : 'needs jsdom from the Harness checkout' }, async () => {
  const own = await createTestSite(0);
  try {
    const { window } = await openPage(own.origin + '/self-test', false);
    const { document } = window;
    for (let round = 0; !document.body.dataset.done && round < 100; round++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual([...document.querySelectorAll('#report li')].map(item => item.textContent), ['PASS · image/png · 16 × 16', 'PASS · video/mp4 · 16 × 16']);
    assert.deepEqual(await digests(window, window.given), chosen.map(file => file.sha256));
    assert.deepEqual([...document.querySelectorAll('#kept > *')].map(item => item.tagName), ['IMG', 'VIDEO']);
    assert.deepEqual([...new Set(own.requests.map(item => item.method))], ['GET']);
  } finally { await own.close(); }
});

test('end to end: the three lists are read, and one press gives all 20 companies', { skip }, async () => {
  commands = [];
  await ok('inventory/refresh', { profile, platform: 'facebook' });
  await ok('inventory/refresh', { profile, platform: 'youtube' });
  view = await ok('inventory/refresh', { profile, platform: 'linkedin' });
  assert.deepEqual(view.scans.map(item => [item.platform, item.observed, item.total]), [['facebook', 9, null], ['linkedin', 4, 20], ['youtube', 22, null]]);
  assert.equal(commands.includes('click'), false);
  view = await ok('inventory/refresh', { profile, platform: 'linkedin', expand: true });
  assert.equal(commands.filter(method => method === 'click').length, 1);
  const linkedin = view.scans.find(item => item.platform === 'linkedin');
  assert.deepEqual([linkedin.observed, linkedin.total, linkedin.gaps], [20, 20, ['ROLE_UNPROVEN']]);
  assert.equal(new Set(view.targets.filter(item => item.platform === 'linkedin').map(item => item.target)).size, 20);
  assert.equal(view.targets.filter(item => item.platform === 'linkedin' && item.label === 'Örnek Kahve').length, 2);
  assert.deepEqual([view.composer, view.expandable], ['test', ['linkedin']]);
  assert.equal((await post('inventory/refresh', { profile, platform: 'facebook', expand: true })).status, 400);
  assert.equal((await post('inventory/refresh', { profile, platform: 'linkedin', expand: 'yes' })).status, 400);
  // Fictional lists stay out of the file for real ones.
  assert.deepEqual([existsSync(ledger), existsSync(ledger + '.loopback')], [false, true]);
});

test('end to end: chosen files arrive byte for byte in the file input of the active account', { skip }, async () => {
  for (const platform of ['facebook', 'youtube', 'linkedin']) {
    const target = view.targets.find(item => item.platform === platform && item.label === accounts[platform][0].name && !item.target.endsWith('-2'));
    commands = [];
    const result = await ok('compose', { key: target.key, target: target.target, checked: true, files: chosen });
    const [run] = result.preparations;
    assert.deepEqual([run.status, run.reason, run.platform, run.files], ['PREPARED', 'FILES_ATTACHED', platform, chosen.map(file => file.name)], JSON.stringify(run));
    const { window } = [...tabs.values()].at(-1).page;
    assert.deepEqual(await digests(window, window.document.getElementById('files').files), chosen.map(file => file.sha256));
    assert.deepEqual([...window.document.querySelectorAll('figure img, figure video')].map(item => item.tagName), ['IMG', 'VIDEO']);
    // The page offers nothing to press, submit or publish, and nothing was pressed or typed.
    assert.equal(window.document.querySelectorAll('form, button, [type=submit]').length, 0);
    assert.deepEqual([...new Set(commands)].sort(), ['get_state', 'new_tab', 'snapshot', 'upload_file']);
    assert.equal((await compose(target)).body.message, 'PREPARATION_OPEN');
    await ok('compose/clear', { id: run.id, reviewed: run.reason });
  }
});

test('end to end: wrong account, id, file, user or missing grant attaches nothing', { skip }, async () => {
  const [first, second] = ['ornekkahve', 'ornekkahve-2'].map(slug => view.targets.find(item => item.target === 'handle:' + slug));
  commands = [];
  const reason = async result => (await result).body.preparations[0].reason;
  // The same name with another address is not the active account until the tester switches it.
  assert.equal(await reason(compose(second)), 'IDENTITY_MISMATCH');
  await activate('linkedin', 9);
  assert.equal(await reason(compose(first)), 'IDENTITY_MISMATCH');
  assert.equal(commands.includes('upload_file'), false);
  for (const [change, status, message] of [
    [{ checked: false }, 400], [{ files: [] }, 400, 'MEDIA_INVALID'], [{ target: first.target }, 409, 'TARGET_CHANGED'],
    [{ files: [{ ...chosen[0], name: 'other.png' }] }, 400, 'FILE_NOT_STAGED'], [{ files: [{ ...chosen[0], sha256: 'a'.repeat(64) }] }, 400, 'FILE_DIFFERENT'],
  ]) {
    const result = await compose(second, change);
    assert.equal(result.status, status);
    if (message) assert.equal(result.body.message, message);
  }
  assert.equal((await post('compose', {}, { 'x-fixture-user': 'other' })).status, 403);
  assert.equal((await post('compose', {}, { 'x-forwarded-for': '203.0.113.1' })).status, 403);
  // The owner's Harness policy decides, and Postiz has no way around it.
  setPolicy({ localUploads: [] });
  assert.equal(await reason(compose(second)), 'UPLOAD_UNAVAILABLE');
  setPolicy({ localUploads: [{ ...grants[0], origin: 'http://127.0.0.1:9' }] });
  assert.equal(await reason(compose(second)), 'UPLOAD_DENIED');
  setPolicy({ readOnly: true });
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(await reason(compose(second)), 'UPLOAD_NOT_PERMITTED');
  setPolicy();
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(commands.includes('upload_file'), false);
  assert.equal(await reason(compose(second)), 'FILES_ATTACHED');
});

test('end to end: the Instagram composer gets one file for the typed active account and stops at its preview', { skip }, async () => {
  const share = (handle, file, change = {}) => post('compose/preview', { profile, platform: 'instagram', handle, checked: true, files: [file], ...change });
  const [name, second] = accounts.instagram.map(item => item.name);
  for (const [file, tag] of [[chosen[0], 'IMG'], [chosen[1], 'VIDEO']]) {
    commands = [];
    const { status, body } = await share('@' + name.toUpperCase(), file);
    assert.equal(status, 201, JSON.stringify(body));
    const [run] = body.preparations;
    assert.deepEqual([run.status, run.reason, run.target, run.files], ['PREPARED', 'PREVIEW_READY', 'handle:' + name, [file.name]], JSON.stringify(run));
    const { window } = [...tabs.values()].at(-1).page;
    assert.equal(window.document.querySelector('[role=dialog] ' + tag).tagName, tag);
    assert.equal(window.document.body.dataset.pressed, undefined);
    // Create and Post were pressed, one file was given, and the page that checked the account is closed.
    assert.deepEqual([commands.filter(method => method === 'click').length, commands.filter(method => method === 'upload_file').length, commands.filter(method => method === 'close_tab').length], [2, 1, 1]);
    assert.deepEqual([...new Set(commands)].sort(), ['click', 'close_tab', 'get_state', 'new_tab', 'snapshot', 'upload_file']);
    assert.equal((await share(name, file)).body.message, 'PREPARATION_OPEN');
    await ok('compose/clear', { id: run.id, reviewed: run.reason });
  }
  commands = [];
  assert.equal((await share(second, chosen[0])).body.preparations[0].reason, 'IDENTITY_MISMATCH');
  assert.deepEqual([commands.includes('click'), commands.includes('upload_file')], [false, false]);
  for (const [change, message] of [[{ files: chosen }, 'ONE_FILE'], [{ files: [] }, 'MEDIA_INVALID'], [{ checked: false }, 'HANDLE_INVALID'], [{ platform: 'linkedin' }, 'HANDLE_INVALID'],
    ...['', 'accounts', 'a/b', '../x', 'a b', 'x?y'].map(handle => [{ handle }, 'HANDLE_INVALID'])]) {
    const result = await share(name, chosen[0], change);
    assert.deepEqual([result.status, result.body.message], [400, message], JSON.stringify(change));
  }
});

test('end to end: the test site has no way to receive or publish a file', { skip }, async () => {
  const before = site.requests.length;
  for (const [method, path] of [['POST', '/composer/linkedin'], ['PUT', '/composer/linkedin'], ['POST', '/publish'], ['POST', '/linkedin/feed/']]) {
    assert.equal((await fetch(site.origin + path, { method, body: 'x' })).status, 405);
  }
  assert.equal((await fetch(site.origin + '/active?platform=linkedin&index=0', { method: 'POST', headers: { origin: site.origin }, body: 'file' })).status, 405);
  assert.equal((await fetch(site.origin + '/active?platform=linkedin&index=0', { method: 'POST', headers: { origin: 'https://example.invalid' } })).status, 405);
  // Until here every request was a read, except the tester's own account switch.
  const sent = site.requests.slice(0, before).filter(item => item.method !== 'GET' || item.length);
  assert.deepEqual(sent, [{ method: 'POST', path: '/active', length: 0 }]);
  const response = await fetch(site.origin + '/composer/linkedin');
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
  assert.doesNotMatch(response.headers.get('content-security-policy'), /connect-src/);
});

test('end to end: an upload without an answer stays in review and is not repeated', { skip }, async () => {
  const target = view.targets.find(item => item.platform === 'facebook' && item.label === accounts.facebook[0].name);
  silent = true;
  commands = [];
  const { body } = await compose(target, { files: [chosen[0]] });
  assert.deepEqual([body.preparations[0].status, body.preparations[0].reason, body.preparations[0].tab], ['REVIEW', 'UPLOAD_UNCERTAIN', 'OPEN']);
  assert.equal((await compose(target)).body.message, 'PREPARATION_OPEN');
  assert.equal(commands.filter(method => method === 'upload_file').length, 1);
});
