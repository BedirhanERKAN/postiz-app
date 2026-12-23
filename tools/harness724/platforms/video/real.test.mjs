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

const CHANNEL = 'UC' + 'a'.repeat(22), PROFILE = 'Test';
const bytes = { 'clip-1.mp4': Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'), 'photo-1.png': Buffer.from('89504e470d0a1a0a0000', 'hex') };
const types = { 'clip-1.mp4': 'video/mp4', 'photo-1.png': 'image/png' };

// Both pages count every press on a control that publishes, saves or schedules.
const studio = () => `<nav><a href="/channel/${CHANNEL}">Kontrol paneli</a><a href="https://www.youtube.com/channel/${CHANNEL}">Kanalınız</a></nav>
  <div role="dialog" id="box" aria-label="Video yükle"><button>Dosya seç</button><input type="file" name="Filedata" hidden></div>`;
const steps = [
  `<div id="t" contenteditable="true" role="textbox" aria-label="Videonuzu açıklayan bir başlık ekleyin (kanaldan bahsetmek için @ yazın)">clip-1</div>
   <div id="d" contenteditable="true" role="textbox" aria-label="İzleyicilere videonuzdan bahsedin (kanaldan bahsetmek için @ yazın)"></div>
   <input type="file" accept="image/jpeg,image/png" id="cover" hidden>
   <div role="radio" aria-checked="false">Evet, çocuklara özel</div><div role="radio" aria-checked="false">Hayır, çocuklara özel değil</div><button id="next">İleri</button>`,
  '<button>Altyazı ekle</button><button>Geri</button><button id="next">İleri</button>',
  '<a href="https://support.google.com/youtube">Daha fazla bilgi</a><button>Geri</button><button id="next">İleri</button>',
  '<div role="radio" aria-checked="false">Özel</div><div role="radio" aria-checked="false">Liste dışı</div><div role="radio" aria-checked="false">Herkese açık</div><button>Geri</button><button>Planla</button><button>Kaydet</button>',
];
const tiktok = '<nav><a href="/tiktokstudio/content">Gönderiler</a></nav><div id="box"><button>Video seç</button><input type="file" accept="video/*" hidden></div>';
const caption = '<div contenteditable="true" role="combobox">clip-1</div><input type="text" placeholder="Konum ara"><button>Yayınla</button><button>Taslağı kaydet</button><button>Sil</button>';

function browser() {
  const tabs = new Map(), calls = [], pressed = [], identity = { profile: PROFILE, browserId: 'b', connectionId: 'c' };
  let next = 0;
  const open = url => {
    const page = url.includes('studio.youtube.com') ? studio() : url.endsWith('/upload') ? tiktok : '<nav><a href="/@test.hesabi"><span>Profil</span></a></nav>';
    const { window } = new JSDOM(`<!doctype html><body>${page}</body>`, { url, runScripts: 'outside-only' }), { document } = window;
    let front = null;
    window.DataTransfer = class { files = []; items = { add: file => this.files.push(file) }; };
    Object.defineProperty(window.HTMLInputElement.prototype, 'files', { configurable: true, get() { return this.assigned ?? []; }, set(files) { this.assigned = files; } });
    Object.defineProperty(window.HTMLElement.prototype, 'isContentEditable', { get() { return this.getAttribute('contenteditable') === 'true'; } });
    window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20 });
    window.HTMLElement.prototype.scrollIntoView = function () { front = this; };
    document.elementFromPoint = () => front;
    window.eval(script);
    const box = document.getElementById('box');
    let step = 0;
    const show = () => { box.innerHTML = steps[step]; };
    box?.addEventListener('change', event => {
      if (event.target.type !== 'file' || event.target.id === 'cover') return;
      if (url.includes('youtube')) { window.history.replaceState(null, '', '?d=ud&udvid=x'); show(); } else box.innerHTML = caption;
    });
    document.addEventListener('click', event => {
      const control = event.target; pressed.push(control.textContent);
      if (control.id === 'next') { step++; show(); }
      if (control.getAttribute('role') === 'radio') control.setAttribute('aria-checked', 'true');
    });
    return { document, page: window.__browserAssistantsFrameV1.call, front: () => front, fields: new Map() };
  };
  const tools = {
    health: () => ({ server: 'browser-assistants', version, profiles: [PROFILE], browsers: [{ browserName: PROFILE, versionMatchesServer: true, capabilities: ['conditions-v1', 'local-upload-v1'] }],
      profilePolicies: { [PROFILE]: { disabled: false, accessMode: 'etkileşim', traffic: 'off' } } }),
    new_tab: ({ url }) => { tabs.set(++next, open(url)); return { ...identity, tabId: next, owned: true, url }; },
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
