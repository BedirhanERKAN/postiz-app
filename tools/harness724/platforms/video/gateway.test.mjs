// The whole pilot with the real Browser Assistants 1.3.0 stdio client, gateway, owner's rule file and page script, all from a
// private copy of the reviewed checkout. Only Chrome is a double (jsdom), and both sites are fictional. No installed service.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test gateway.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fingerprint, lockScope } from './driver.mjs';
import { CHANNEL, HANDLE, openPage } from './fake-pages.mjs';
import { pilot } from './pilot.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const skip = source && existsSync(join(source, 'tests/lease-support.mjs')) && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
let app, support, JSDOM, WebSocket, script;
if (!skip) {
  app = realpathSync(mkdtempSync(join(tmpdir(), 'h724g-')));
  execFileSync('tar', ['-x', '-C', app], { input: execFileSync('git', ['-C', source, 'archive', 'HEAD', 'package.json', 'server', 'extension', 'scripts', 'tests'], { maxBuffer: 1 << 28 }) });
  symlinkSync(join(source, 'node_modules'), join(app, 'node_modules'));
  support = await import(pathToFileURL(join(app, 'tests/lease-support.mjs')));
  const load = createRequire(join(app, 'package.json'));
  ({ JSDOM } = load('jsdom')); ({ WebSocket } = load('ws'));
  script = readFileSync(join(app, 'extension/content.js'), 'utf8');
}
const PROFILE = 'Test', NAME = 'p724-0a1b2c3d.mp4';
const bytes = Buffer.concat([Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'), Buffer.from('synthetic')]), sha256 = createHash('sha256').update(bytes).digest('hex');
const ORIGIN = { youtube: 'https://studio.youtube.com', tiktok: 'https://www.tiktok.com' };

// Chrome's side of the bridge. Every page is the real page script on a fictional page.
async function chrome(url, set) {
  const socket = new WebSocket(url.replace('http:', 'ws:') + '/bridge', { origin: 'chrome-extension://' + 'a'.repeat(32) }), tabs = new Map(), pressed = [], seen = [];
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'hello', version: 1, token: set.bridgeToken, browserId: randomUUID(), browserName: PROFILE, extensionVersion: '1.3.0', targetRouting: 1,
    capabilities: ['profiles-v1', 'local-upload-v1', 'upload-lease-v1', 'frames-v1', 'execution-v1', 'conditions-v1', 'preview-video-v1'] }));
  await once(socket, 'message');
  let next = 0;
  const state = tabId => ({ tabId, owned: true, owner: tabs.get(tabId).owner, url: tabs.get(tabId).document.location.href, title: 't', loadState: 'complete', active: false });
  const press = async (tab, params) => { await tab.page('prepare', params); tab.front().click(); };
  const run = async (method, params, owner) => {
    const tab = tabs.get(params.tabId);
    if (method === 'new_tab') { tabs.set(++next, { ...openPage({ JSDOM, script, url: params.url, pressed }), owner }); return state(next); }
    if (method === 'get_state') return state(params.tabId);
    if (method === 'close_tab') { tabs.delete(params.tabId); return { closed: true, tabId: params.tabId }; }
    if (method === 'click') { await press(tab, params); return { clicked: true, state: state(params.tabId) }; }
    if (method === 'set_checked') { await press(tab, params); return { ...await tab.page('checked', params), state: state(params.tabId) }; }
    if (method === 'verify') return tab.page('observeConditions', params);
    if (method === 'fill') return { ...await tab.page('fill', params), state: state(params.tabId) };
    return tab.page(method, params);
  };
  socket.on('message', async raw => {
    const { type, id, method, params, clientId } = JSON.parse(raw);
    if (type !== 'command') return;
    if (method !== 'get_state') seen.push(method);
    try { socket.send(JSON.stringify({ type: 'result', id, result: await run(method, params, clientId) })); }
    catch (error) { socket.send(JSON.stringify({ type: 'result', id, error: { code: error.code ?? 'TEST_ERROR', message: 'x' } })); }
  });
  return { socket, tabs, pressed, seen };
}

// `rule` is what the owner's rule file allows. The files are staged like the owner does it.
async function setup(t, platform, { rule = {}, traffic = 'off', change = {} } = {}) {
  const dir = support.folder(), set = support.settings(dir), uploads = join(dir, 'uploads');
  mkdirSync(uploads, { mode: 0o755 }); writeFileSync(join(uploads, NAME), bytes, { mode: 0o600 });
  const policy = JSON.stringify({ version: 1, traffic: 'full', profiles: { [PROFILE]: { traffic } }, ...(rule ? { localUploads: [{ profile: PROFILE, origin: ORIGIN[platform], files: { [NAME]: sha256 }, ...rule }] } : {}) });
  writeFileSync(set.policyPath, policy, { mode: 0o600 });
  const gateway = await support.gatewayProcess(dir, set), browser = await chrome(gateway.url, set), client = join(dir, 'client.json');
  t.after(() => { browser.socket.terminate(); gateway.child.kill('SIGKILL'); assert.equal(readFileSync(set.policyPath, 'utf8'), policy, 'the rule file never changes'); });
  writeFileSync(client, JSON.stringify({ version: 1, url: gateway.url, token: set.token, clientId: 'local' }), { mode: 0o600 });
  const now = Date.now(), request = { version: 1, job: randomUUID(), test: true, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), platform, profile: PROFILE, origin: ORIGIN[platform],
    account: platform === 'youtube' ? CHANNEL : HANDLE, title: platform === 'youtube' ? 'Deneme başlığı' : '', description: 'Birinci satır\nİkinci satır #deneme', madeForKids: platform === 'youtube' ? false : null, allowDraft: true,
    files: [{ name: NAME, type: 'video/mp4', size: bytes.length, sha256 }], ...change };
  const path = join(dir, 'request.json'); writeFileSync(path, JSON.stringify(request));
  const stop = new AbortController(), views = [];
  const run = (more = {}) => pilot({ path, approved: fingerprint(lockScope(request)), app, env: { BROWSER_ASSISTANTS_CLIENT: client, BROWSER_ASSISTANTS_UPLOAD_SOCKET: set.socket }, signal: stop.signal,
    wait: () => new Promise(done => setTimeout(done, 5)), shown() { views.push([...browser.tabs.values()].map(tab => tab.document.body.textContent)); stop.abort(); }, ...more });
  return { run, browser, views, uploads };
}

for (const platform of ['youtube', 'tiktok']) test(`${platform}: the real gateway lets one pilot through, up to the last screen`, { skip, timeout: 60_000 }, async t => {
  const { run, browser, views } = await setup(t, platform), result = await run();
  assert.deepEqual(result, { status: 'PREPARED', reason: 'FINAL_SCREEN', tab: 'CLOSED', video: 'YES', cover: null, text: 'PROVEN', finalScreen: true });
  assert.deepEqual(browser.pressed, platform === 'youtube' ? ['Hayır, çocuklara özel değil', 'İleri', 'İleri', 'İleri'] : []);
  assert.deepEqual([views.length, views[0].length, browser.tabs.size, browser.seen.filter(method => method === 'upload_file').length], [1, 1, 0, 1]);
  assert.match(views[0][0], platform === 'youtube' ? /Herkese açık.*Kaydet/ : /Birinci satır\nİkinci satır #deneme.*Yayınla/s);
  const before = browser.seen.length;
  assert.equal((await run()).reason, 'ALREADY_DONE'); assert.equal(browser.seen.length, before, 'a job runs once');
});

test('without the owner\'s exact rule no file reaches a page', { skip, timeout: 90_000 }, async t => {
  for (const [options, reason, opened] of [
    [{ rule: null }, 'UPLOAD_UNAVAILABLE', false], [{ traffic: 'metadata' }, 'UPLOAD_UNAVAILABLE', false],
    [{ rule: { origin: 'https://www.instagram.com' } }, 'UPLOAD_DENIED', true], [{ rule: { files: { [NAME]: '0'.repeat(64) } } }, 'UPLOAD_FILE_INVALID', true], [{ rule: { files: { 'other.mp4': sha256 } } }, 'UPLOAD_DENIED', true],
    [{ change: { account: 'UC' + 'b'.repeat(22) } }, 'TARGET_PAGE_MISMATCH', true],
  ]) {
    const { run, browser } = await setup(t, 'youtube', options), result = await run();
    const label = JSON.stringify(options);
    assert.deepEqual([result.status, result.video, browser.tabs.size, browser.seen.includes('upload_file'), browser.seen.length > 0], ['REFUSED', 'NO', 0, false, opened], label + JSON.stringify(result));
    if (!options.change) assert.equal(result.reason, reason, label); else assert.match(result.reason, /^(IDENTITY_MISMATCH|TARGET_PAGE_MISMATCH)$/);
  }
});

test('another fingerprint or changed bytes open no session', { skip, timeout: 60_000 }, async t => {
  const first = await setup(t, 'tiktok'); assert.equal((await first.run({ approved: '0'.repeat(64) })).reason, 'SCOPE_NOT_APPROVED');
  const second = await setup(t, 'tiktok'); writeFileSync(join(second.uploads, NAME), Buffer.alloc(bytes.length)); assert.equal((await second.run()).reason, 'FILE_DIFFERENT');
  assert.deepEqual([first.browser.seen, second.browser.seen], [[], []]);
});
