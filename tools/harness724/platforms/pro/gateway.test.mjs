// Adapter and driver with the real Browser Assistants: gateway process, stdio session, owner's rule file, staged file
// and page script. Only Chrome is a double (jsdom with fictional pages). No installed service, account or network.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test gateway.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openDriver } from './driver.mjs';
import { act, openPage } from './fake-pages.mjs';
import { prepare } from './index.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const skip = source && existsSync(join(source, 'tests/lease-support.mjs')) && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
const { pageFor, settings, gatewayProcess } = skip ? {} : await import(pathToFileURL(join(source, 'tests/lease-support.mjs')));
const profile = 'Deneme', text = 'Sentetik deneme\n\nİkinci paragraf 🙂 #sentetik';
const data = { 'p724-0a1b2c3d.png': Buffer.from('89504e470d0a1a0a73656e746574696b', 'hex'), 'p724-0a1b2c3d.mp4': Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]) };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const origins = { x: 'https://x.com', linkedin: 'https://www.linkedin.com' };

// Chrome's side of the bridge, with a page of its own for each tab.
async function chrome(url, token) {
  const { WebSocket } = createRequire(join(source, 'package.json'))('ws'), { version } = JSON.parse(readFileSync(join(source, 'package.json')));
  const socket = new WebSocket(url.replace('http:', 'ws:') + '/bridge', { origin: 'chrome-extension://' + 'a'.repeat(32) }), tabs = new Map(), pressed = [], sent = [];
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'hello', version: 1, token, browserId: randomUUID(), browserName: profile, extensionVersion: version, targetRouting: 1,
    capabilities: ['profiles-v1', 'local-upload-v1', 'upload-lease-v1', 'frames-v1', 'execution-v1', 'conditions-v1', 'preview-video-v1'] }));
  await once(socket, 'message');
  let next = 0;
  socket.on('message', async raw => {
    const { type, id, method, params, clientId } = JSON.parse(raw);
    if (type !== 'command') return;
    sent.push(method);
    const state = tabId => ({ tabId, owned: true, owner: tabs.get(tabId)?.owner, url: tabs.get(tabId)?.page.window.location.href, title: 't', loadState: 'complete' });
    let answer;
    try {
      const tab = tabs.get(params.tabId);
      if (method === 'new_tab') { tabs.set(++next, { owner: clientId, page: openPage(pageFor, params.url, pressed) }); answer = state(next); }
      else if (method === 'navigate') { tab.page = openPage(pageFor, params.url, pressed); answer = state(params.tabId); }
      else if (method === 'list_tabs') answer = { tabs: [...tabs.keys()].map(state) };
      else if (method === 'close_tab') { tab.page.window.close(); tabs.delete(params.tabId); answer = { closed: true, tabId: params.tabId }; }
      else if (method === 'get_state') answer = state(params.tabId);
      else { answer = await act(tab.page, method, params); if (['click', 'fill'].includes(method)) answer = { ...answer, state: state(params.tabId) }; }
      answer = { result: answer };
    } catch (error) { answer = { error: { code: error.code ?? 'TEST_ERROR', message: 'x' } }; }
    socket.send(JSON.stringify({ type: 'result', id, ...answer }));
  });
  return { tabs, pressed, sent, socket };
}

async function stage(t, { platform, name, rule = {}, permit = {} }) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'h724g-')), set = settings(dir), bytes = data[name];
  for (const folder of ['run', 'approvals', 'uploads']) if (!existsSync(join(dir, folder))) mkdirSync(join(dir, folder), { mode: 0o755 });
  if (name) writeFileSync(join(dir, 'uploads', name), bytes, { mode: 0o600 });
  // The owner's rule: this profile, this site, this digest.
  writeFileSync(set.policyPath, JSON.stringify({ version: 1, profiles: { [profile]: { traffic: 'off' } }, localUploads: name && rule ? [{ profile, origin: origins[platform], files: { [name]: sha(bytes) }, ...rule }] : [] }), { mode: 0o600 });
  const gateway = await gatewayProcess(dir, set), browser = await chrome(gateway.url, set.bridgeToken), client = join(dir, 'client.json');
  t.after(() => { browser.socket.terminate(); gateway.child.kill('SIGKILL'); for (const { page } of browser.tabs.values()) page.window.close(); });
  writeFileSync(client, JSON.stringify({ version: 1, url: gateway.url, token: set.token, clientId: 'local' }), { mode: 0o600 });
  const full = { test: true, platform, profile, origin: origins[platform], account: platform === 'x' ? 'kurgu_x' : '4242', ...(platform === 'linkedin' ? { accountName: 'Kurgu Kahve' } : {}), text,
    files: name ? [{ name, type: name.endsWith('.mp4') ? 'video/mp4' : 'image/png', size: bytes.length, sha256: sha(bytes) }] : [], expiresAt: new Date(Date.now() + 60_000).toISOString(), ...permit };
  const start = () => openDriver({ permit: full, app: source, node: process.execPath, env: { BROWSER_ASSISTANTS_CLIENT: client, BROWSER_ASSISTANTS_UPLOAD_SOCKET: set.socket }, time: { settle: 5, polls: 5, media: 8 } });
  return { dir, full, browser, start, policy: () => readFileSync(set.policyPath, 'utf8') };
}

for (const platform of ['x', 'linkedin']) for (const name of [undefined, ...Object.keys(data)]) test(`${platform} ${name ?? 'text'} through the real gateway`, { skip }, async t => {
  const s = await stage(t, { platform, name }), before = s.policy(), driver = await s.start();
  const result = await prepare(driver, s.full);
  assert.deepEqual(result, { outcome: 'READY', reason: null, platform, tabId: result.tabId, account: 'VERIFIED', text: 'EXACT', media: name ? 'SHOWN' : 'NONE', finalButton: 'ENABLED_NOT_PRESSED', tabs: 'OPEN' });
  driver.seal();
  assert.deepEqual(s.browser.pressed, platform === 'linkedin' && name ? ['Medya ekle', 'İleri'] : []);
  assert.equal(s.browser.sent.filter(method => method === 'upload_file').length, name ? 1 : 0);
  assert.deepEqual([...s.browser.tabs.keys()], [result.tabId]);
  assert.deepEqual(await driver.close(), { tabs: 'CLOSED' });
  assert.equal(s.browser.tabs.size, 0);
  assert.equal(s.policy(), before, 'the rule file is never changed');
});

test('without the exact rule of the owner nothing is given, and no permission is asked for', { skip }, async t => {
  const name = 'p724-0a1b2c3d.png';
  const cases = [
    ['no rule at all', { rule: null }, 'UPLOAD_NOT_PERMITTED'],
    ['a rule for the other site', { rule: { origin: origins.linkedin } }, 'UPLOAD_DENIED'],
    ['a rule for another profile', { rule: { profile: 'Baska' } }, 'UPLOAD_NOT_PERMITTED'],
    ['a rule for another digest', { rule: { files: { [name]: 'b'.repeat(64) } } }, 'UPLOAD_FILE_INVALID'],
  ];
  await Promise.all(cases.map(async ([label, options, reason]) => {
    const s = await stage(t, { platform: 'x', name, ...options }), driver = await s.start(), result = await prepare(driver, s.full);
    assert.deepEqual([result.reason, result.media], [reason, 'NONE'], label);
    assert.ok(!s.browser.sent.includes('upload_file'), label);
    assert.deepEqual(await driver.close(), { tabs: 'CLOSED' }, label);
  }));
  const s = await stage(t, { platform: 'linkedin', name }), driver = await s.start();
  writeFileSync(join(s.dir, 'uploads', name), Buffer.concat([data[name], Buffer.from('x')]));
  assert.deepEqual([(await prepare(driver, s.full)).reason, s.browser.sent.includes('upload_file')], ['FILE_CHANGED', false]);
  assert.deepEqual(await driver.close(), { tabs: 'CLOSED' });
});

test('close() also finds the tab that was left open, and a missing service is an error', { skip }, async t => {
  const s = await stage(t, { platform: 'linkedin' }), driver = await s.start();
  await driver.call('new_tab', { profile, url: 'https://www.linkedin.com/company/4242/admin/dashboard/' });
  assert.equal(s.browser.tabs.size, 1);
  assert.deepEqual([await driver.close(), s.browser.tabs.size], [{ tabs: 'CLOSED' }, 0]);
  await assert.rejects(openDriver({ permit: s.full, app: source, node: process.execPath, env: { BROWSER_ASSISTANTS_CLIENT: join(s.dir, 'yok.json') } }), { code: 'HARNESS_UNAVAILABLE' });
});
