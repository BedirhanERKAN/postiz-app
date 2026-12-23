// The adapter with the real Browser Assistants 1.3.0 page script, tool schemas and field rules, from a private copy
// of the reviewed checkout. Only Chrome is a double (jsdom), and both sites are fictional pages. No service, no network.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test real.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHANNEL, openPage } from './fake-pages.mjs';
import { prepare } from './index.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const skip = source && existsSync(join(source, 'server/upload.mjs')) && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
let JSDOM, validateCall, snapshotFields, script, version;
if (!skip) {
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'h724v-')));
  execFileSync('tar', ['-x', '-C', app], { input: execFileSync('git', ['-C', source, 'archive', 'HEAD', 'package.json', 'server', 'extension'], { maxBuffer: 1 << 28 }) });
  symlinkSync(join(source, 'node_modules'), join(app, 'node_modules'));
  ({ JSDOM } = createRequire(join(app, 'package.json'))('jsdom'));
  ({ validateCall } = await import(pathToFileURL(join(app, 'server/tools.mjs'))));
  ({ snapshotFields } = await import(pathToFileURL(join(app, 'server/access.mjs'))));
  ({ version } = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')));
  script = readFileSync(join(app, 'extension/content.js'), 'utf8');
}

const PROFILE = 'Test';
const bytes = { 'clip-1.mp4': Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'), 'photo-1.png': Buffer.from('89504e470d0a1a0a0000', 'hex') };
const types = { 'clip-1.mp4': 'video/mp4', 'photo-1.png': 'image/png' };

function browser() {
  const tabs = new Map(), calls = [], pressed = [], identity = { profile: PROFILE, browserId: 'b', connectionId: 'c' };
  let next = 0;
  const tools = {
    health: () => ({ server: 'browser-assistants', version, profiles: [PROFILE], browsers: [{ browserName: PROFILE, versionMatchesServer: true, capabilities: ['conditions-v1', 'local-upload-v1'] }],
      profilePolicies: { [PROFILE]: { disabled: false, accessMode: 'etkileşim', traffic: 'off' } } }),
    new_tab: ({ url }) => { tabs.set(++next, openPage({ JSDOM, script, url, pressed })); return { ...identity, tabId: next, owned: true, url }; },
    close_tab: ({ tabId }) => ({ closed: tabs.delete(tabId) }),
    async snapshot(params, tab) { const reply = await tab.page('snapshot', params); tab.fields = snapshotFields(reply.elements); return { ...identity, ...reply }; },
    fill(params, tab) { assert.ok(tab.fields.get(params.ref).fillable, 'the gateway lets this field be filled'); return tab.page('fill', params); },
    upload_file(params, tab) {
      assert.ok(tab.fields.get(params.ref).uploadable, 'the gateway lets this field take a file');
      return tab.page('upload_file', { ...params, origin: tab.document.location.origin, deadline: Date.now() + 5000, files: params.files.map(name => ({ name, type: types[name], data: bytes[name].toString('base64') })) });
    },
    verify: (params, tab) => tab.page('observeConditions', params),
    async click(params, tab) { await tab.page('prepare', params); tab.front().click(); return { clicked: true }; },
    async set_checked(params, tab) { await tab.page('prepare', params); tab.front().click(); return tab.page('checked', params); },
  };
  return { tabs, calls, pressed, wait: async () => {}, async call(tool, args) {
    calls.push(tool);
    const { params } = validateCall(tool, args); // Throws INVALID_ARGUMENTS like the real tool.
    return tools[tool](params, tabs.get(params.tabId));
  } };
}
const file = name => ({ name, type: types[name], size: bytes[name].length });

test('YouTube with the real page script', { skip }, async () => {
  const driver = browser(), result = await prepare(driver, { platform: 'youtube', profile: PROFILE, account: CHANNEL, title: 'Deneme başlığı', description: 'Birinci satır\n\nİkinci satır #deneme',
    files: [file('clip-1.mp4'), file('photo-1.png')], madeForKids: false, allowDraft: true });
  assert.deepEqual(result, { status: 'PREPARED', reason: 'FINAL_SCREEN', tab: 'OPEN', video: 'YES', cover: 'YES', text: 'PROVEN', finalScreen: true });
  assert.deepEqual(driver.pressed, ['Hayır, çocuklara özel değil', 'İleri', 'İleri', 'İleri']);
  assert.equal(driver.tabs.get(1).document.querySelectorAll('[aria-checked="true"]').length, 0, 'nobody chose who can watch');
});

test('TikTok with the real page script', { skip }, async () => {
  const driver = browser(), result = await prepare(driver, { platform: 'tiktok', profile: PROFILE, account: 'test.hesabi', title: 'Deneme başlığı', description: 'Deneme #deneme', files: [file('clip-1.mp4')], allowDraft: true });
  assert.deepEqual(result, { status: 'PREPARED', reason: 'FINAL_SCREEN', tab: 'OPEN', video: 'YES', cover: null, text: 'PROVEN', finalScreen: true });
  assert.deepEqual([driver.pressed, driver.tabs.size], [[], 1]);
  assert.equal([...driver.tabs.values()][0].document.querySelector('[contenteditable]').textContent, 'Deneme başlığı\nDeneme #deneme');
});
