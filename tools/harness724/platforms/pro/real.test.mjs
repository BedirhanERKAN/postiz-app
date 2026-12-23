// The adapter against the real Browser Assistants tool schemas and the page script it ships.
// jsdom stands in for Chrome and the two pages are fictional. No gateway, service or network.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test real.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepare } from './index.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const skip = source && existsSync(join(source, 'tests/lease-support.mjs')) && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
const load = path => import(pathToFileURL(join(source, path)));
const { validateCall } = skip ? {} : await load('server/tools.mjs'), { pageFor } = skip ? {} : await load('tests/lease-support.mjs');

const text = 'Sentetik deneme\n\nİkinci paragraf 🙂', hashtags = ['sentetik'], profile = 'Deneme';
const accept = 'image/jpeg,image/png,video/mp4', X = 'https://x.com', LINKEDIN = 'https://www.linkedin.com', ADMIN = LINKEDIN + '/company/4242/admin/';
const blocks = value => value.split('\n').map(line => `<p>${line || '<br>'}</p>`).join('');

// Draft.js keeps its lines one level below the editor. The page behind the window has an editor and a field of its own.
const x = url => {
  const compose = url.startsWith(X + '/intent/post');
  return `<!doctype html><nav><a href="/home">X</a><a href="/kurgu_x" aria-label="Profil"></a></nav>
    <div role="textbox" contenteditable="true" aria-label="Gönderi metni"></div><input type="file" hidden multiple accept="${accept}"><button disabled>Gönderi yayınla</button>
    ${compose ? `<div role="dialog" aria-modal="true"><button aria-label="Kapat"></button><div role="textbox" contenteditable="true" aria-label="Gönderi metni"><div data-contents="true">${blocks(new URL(url).searchParams.get('text'))}</div></div>
      <div id="media"></div><input type="file" hidden multiple accept="${accept}"><button id="final">Gönderi yayınla</button></div>` : ''}`;
};
const linkedin = url => `<!doctype html><nav><button>Ben</button></nav>${url === ADMIN + 'dashboard/' ? '<a href="/company/4242/admin/page-posts/published/?share=true">Gönderi oluştur</a>' : '<div id="outlet"></div>'}`;
// LinkedIn shows its windows inside an open shadow root. Quill puts each line in a paragraph after the input.
function openComposer({ window }, pressed) {
  const root = window.document.getElementById('outlet')?.attachShadow({ mode: 'open' }); if (!root) return;
  let lines = '<p><br></p>', media = false;
  const on = (id, action) => { const item = root.getElementById(id); item.onclick = () => { pressed.push(item.textContent); action?.(); }; };
  const compose = () => {
    root.innerHTML = `<div role="dialog"><button>Kapat</button><button><span>Kurgu Kahve</span> <span>Herkes</span></button><div id="editor" class="ql-editor" role="textbox" contenteditable="true" aria-label="Metin düzenleyici">${lines}</div>
      ${media ? '<button aria-label="Medyayı kaldır"></button>' : ''}<button id="add">Medya ekle</button><button id="final" disabled>Yayınla</button></div>`;
    on('add', () => { root.innerHTML = `<div role="dialog"><input type="file" hidden multiple accept="${accept}"><button id="next" disabled>İleri</button></div>`; on('next', compose);
      root.querySelector('input').onchange = () => { media = true; root.getElementById('next').disabled = false; }; });
    on('final');
    if (media) root.getElementById('final').disabled = false;
    root.getElementById('editor').addEventListener('input', event => { const editor = event.currentTarget, value = editor.textContent; window.setTimeout(() => { editor.innerHTML = lines = blocks(value); root.getElementById('final').disabled = false; }, 0); });
  };
  compose();
}

function realDriver() {
  const tabs = new Map(), pressed = [], uploads = [], identity = { profile, browserId: 'b', connectionId: 'c' };
  const open = (tabId, url) => {
    const page = pageFor(url.startsWith(X) ? x(url) : linkedin(url), url), { window } = page;
    // What jsdom lacks of a real page.
    Object.defineProperty(window.HTMLElement.prototype, 'isContentEditable', { configurable: true, get() { return Boolean(this.closest('[contenteditable="true"]')); } });
    if (url.startsWith(X)) {
      const [, field] = window.document.querySelectorAll('input[type=file]');
      if (field) field.onchange = () => { window.document.getElementById('media').innerHTML = field.files.map(file => `<button aria-label="Medyayı kaldır"></button>${file.type === 'video/mp4' ? '<video></video>' : ''}`).join(''); };
      window.document.addEventListener('click', event => pressed.push(event.target.textContent));
    } else openComposer(page, pressed);
    tabs.set(tabId, page);
    return { ...identity, tabId, owned: true, url };
  };
  let next = 10;
  return {
    tabs, pressed, uploads, time: { settle: 5, polls: 5, media: 8 }, tools: ['health', 'new_tab', 'navigate', 'snapshot', 'verify', 'click', 'fill', 'upload_file', 'close_tab'],
    async call(tool, args) {
      const { params } = validateCall(tool, args), page = tabs.get(params.tabId);
      if (tool === 'health') return { server: 'browser-assistants', profiles: [profile], browsers: [{ browserName: profile, versionMatchesServer: true, capabilities: ['conditions-v1', 'local-upload-v1'] }], profilePolicies: { [profile]: { disabled: false, accessMode: 'etkileşim', traffic: 'off' } } };
      if (tool === 'new_tab') return open(++next, params.url);
      if (tool === 'navigate') return open(params.tabId, params.url);
      if (tool === 'close_tab') { page.window.close(); tabs.delete(params.tabId); return { closed: true, tabId: params.tabId }; }
      if (tool === 'verify') return { ...identity, ...await page.call('observeConditions', params) };
      if (tool === 'snapshot') return { ...identity, ...await page.call('snapshot', params) };
      const element = page.window.__browserAssistantsFrameV1.resolve(params);
      page.window.document.elementFromPoint = () => element;
      if (tool === 'click') { await page.call('prepare', params); element.click(); return { clicked: true }; }
      if (tool === 'fill') return page.call('fill', params);
      uploads.push(element);
      return page.call('upload_file', { ...params, origin: page.window.location.origin, deadline: Date.now() + 5000,
        files: params.files.map(name => ({ name, type: name.endsWith('.mp4') ? 'video/mp4' : 'image/png', data: Buffer.from('sentetik').toString('base64') })) });
    },
  };
}

for (const [name, type] of [[], ['sentetik.png', 'image/png'], ['sentetik.mp4', 'video/mp4']]) for (const platform of ['x', 'linkedin']) {
  test(`${platform} ${type ?? 'text'} with the real schemas and page script`, { skip }, async t => {
    const driver = realDriver();
    t.after(() => { for (const page of driver.tabs.values()) page.window.close(); });
    const files = name ? [{ name, type, size: 8, sha256: 'a'.repeat(64) }] : [];
    const result = await prepare(driver, { platform, profile, account: platform === 'x' ? 'kurgu_x' : '4242', accountName: 'Kurgu Kahve', text, hashtags, files });
    assert.deepEqual(result, { outcome: 'READY', reason: null, platform, tabId: result.tabId, account: 'VERIFIED', text: 'EXACT', media: name ? 'SHOWN' : 'NONE', finalButton: 'ENABLED_NOT_PRESSED', tabs: 'OPEN' });
    assert.deepEqual([...driver.tabs.keys()], [result.tabId]);
    assert.deepEqual(driver.pressed, platform === 'linkedin' && name ? ['Medya ekle', 'İleri'] : []);
    assert.ok(driver.uploads.every(field => field.closest('[role="dialog"]') || field.getRootNode().host), 'the file goes to the window, not to the page behind it');
    assert.equal(driver.uploads.length, files.length);
  });
}
