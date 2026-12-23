// The adapter against the real Browser Assistants code from a private copy of a checkout: tool schemas,
// the gateway's field rules and the page script that reads, fills and attaches. jsdom stands in for
// Chrome and fake-meta.mjs for the sites. No installed service, browser, account or network is used.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 or 1.4.0 checkout with node_modules> node --test contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepare, REELS_NOTICE } from './index.mjs';
import { fail, fakeSite } from './fake-meta.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const skip = source && existsSync(join(source, 'server/lease.mjs')) && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
const load = file => import(pathToFileURL(join(source, file)));
const caption = 'TEST - yayınlama. Şöyle bir ığdır denemesi #test';
const files = { 'photo-1.png': ['image/png', Buffer.from('89504e470d0a1a0a', 'hex')], 'clip-1.mp4': ['video/mp4', Buffer.from('000000186674797069736f6d', 'hex')] };
const INPUTS = [
  { platform: 'instagram', kind: 'post', account: 'kurgu.kahve', file: 'photo-1.png' },
  { platform: 'instagram', kind: 'reel', account: 'kurgu.kahve', file: 'clip-1.mp4' },
  { platform: 'facebook', kind: 'post', account: 'Kurgu Kahve', pageId: '100000000000001', instagram: 'kurgu.kahve', file: 'photo-1.png' },
  { platform: 'facebook', kind: 'reel', account: 'Kurgu Kahve', pageId: '100000000000001', instagram: 'kurgu.kahve', file: 'clip-1.mp4' },
].map(({ file, ...input }) => ({ test: true, profile: 'Test', caption, ...input, file: { name: file, type: files[file][0] } }));

const escape = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
function html(items, text) {
  const body = items.map(({ role, name, tag, href, disabled, checked, uploadTarget, accept, typed }) => {
    const label = `aria-label="${escape(name)}"`;
    if (uploadTarget) return `<input type="file" hidden multiple accept="${accept}">`;
    if (typed !== undefined) return `<div role="textbox" contenteditable="true" ${label}>${escape(typed)}</div>`;
    if (tag === 'a') return `<a href="${href}" ${label}></a>`;
    if (tag === 'button') return `<button type="button" ${disabled ? 'disabled' : ''}>${escape(name)}</button>`;
    // Like the real notice, this window has no label: its text is its name.
    if (name === REELS_NOTICE) return `<div role="dialog">${escape(name)}</div>`;
    return `<div role="${role}" ${checked === undefined ? '' : `aria-checked="${checked}"`} ${label}></div>`;
  }).join('');
  return `${body}<p>${escape(text)}</p>`;
}

async function realDriver(input, scenario, { restricted = false } = {}) {
  const [{ validateCall }, access, lease] = await Promise.all(['server/tools.mjs', 'server/access.mjs', 'server/lease.mjs'].map(load));
  const { JSDOM } = createRequire(join(source, 'package.json'))('jsdom'), script = readFileSync(join(source, 'extension/content.js'), 'utf8');
  const site = fakeSite({ input, scenario }), id = { profile: input.profile, browserId: randomUUID(), connectionId: randomUUID() }, pages = new Map(), used = [];
  const session = { id: 'local-test', baseId: 'local', mode: 'etkileşim' };
  const leases = new lease.UploadLeases({ directory: '/nonexistent', permitted: () => true, record: () => {}, browser: () => ({ browserName: input.profile, browserId: id.browserId, capabilities: [lease.LEASE_CAPABILITY] }) });
  if (restricted) leases.request(session, { profile: input.profile, origin: 'https://www.instagram.com', account: input.account, files: [{ name: input.file.name, data: files[input.file.name][1].toString('base64') }] }, { send() {}, end() {} });
  // Loads the page anew when its address changed, and draws it when the site did.
  const draw = tabId => {
    const tab = site.tabs.get(tabId) ?? fail('TAB_ACCESS_DENIED');
    let page = pages.get(tabId);
    if (page?.url !== tab.url) {
      const { window } = new JSDOM('<!doctype html><body></body>', { url: tab.url, runScripts: 'outside-only' }), { prototype } = window.HTMLElement;
      window.DataTransfer = class { files = []; items = { add: file => this.files.push(file) }; };
      Object.defineProperty(window.HTMLInputElement.prototype, 'files', { configurable: true, get() { return this.assigned ?? []; }, set(value) { this.assigned = value; } });
      prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20 });
      prototype.scrollIntoView = () => {};
      Object.defineProperty(prototype, 'innerText', { get() { return this.textContent; } });
      Object.defineProperty(prototype, 'isContentEditable', { get() { return this.getAttribute('contenteditable') === 'true'; } });
      window.document.elementFromPoint = () => window.aim ?? window.document.body;
      window.eval(script);
      page = { url: tab.url, window, call: window.__browserAssistantsFrameV1.call };
      pages.set(tabId, page);
    }
    const next = html(site.items(tab), site.text(tab));
    if (page.html !== next) { page.window.document.body.innerHTML = next; page.html = next; }
    return { tab, page };
  };
  const aim = (page, name, role) => { page.window.aim = [...page.window.document.querySelectorAll('*')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name && (!role || item.getAttribute('role') === role || item.tagName.toLowerCase() === role || role === 'link' && item.tagName === 'A')); };
  const tools = {
    health: () => ({ server: 'browser-assistants', version: '1.3.0', profiles: [input.profile], browsers: [{ browserName: input.profile, versionMatchesServer: true, capabilities: ['local-upload-v1', 'conditions-v1'] }], profilePolicies: { [input.profile]: { disabled: false, accessMode: 'etkileşim' } } }),
    new_tab({ url }) { const tabId = pages.size + 1; site.open(tabId, url); draw(tabId); return { tabId, owned: true, ...id }; },
    navigate({ tabId, url }) { site.go(site.tabs.get(tabId), url); draw(tabId); return { tabId }; },
    scroll: () => ({ scrolled: true }),
    async snapshot({ tabId, ...args }) { const { page } = draw(tabId), seen = structuredClone(await page.call('snapshot', args)); page.seen = seen; page.fields = access.snapshotFields(seen.elements); return { ...id, tabId, ...seen }; },
    async click({ tabId, ...args }) {
      const { tab, page } = draw(tabId), item = page.seen.elements.find(found => found.ref === args.ref);
      access.authorizeReference('click', args, page);
      aim(page, item.name, item.role);
      await page.call('prepare', args);
      site.press(tab, item);
      return { clicked: true };
    },
    async verify({ tabId, conditions }) { return structuredClone(await draw(tabId).page.call('observeConditions', { conditions })); },
    async fill({ tabId, ...args }) {
      const { tab, page } = draw(tabId), { name } = page.seen.elements.find(found => found.ref === args.ref);
      access.authorizeReference('fill', args, page);
      aim(page, name, 'textbox');
      const reply = await page.call('fill', args);
      site.type(tab, page.window.document.querySelector('[contenteditable]').textContent);
      return structuredClone(reply);
    },
    async upload_file({ tabId, files: [name], ...args }) {
      const { tab, page } = draw(tabId), [type, data] = files[name];
      access.authorizeReference('upload_file', args, page);
      const reply = await page.call('upload_file', { ...args, origin: new URL(tab.url).origin, deadline: Date.now() + 5000, files: [{ name, type, data: data.toString('base64') }] });
      site.attach(tab, name);
      return structuredClone(reply);
    },
    close_tab({ tabId }) { site.tabs.delete(tabId); return { closed: true, tabId }; },
  };
  return { site, used, close: () => { leases.close(); for (const { window } of pages.values()) window.close(); }, time: { settle: 0, polls: 4, mediaPolls: 5 },
    async call(tool, args) {
      used.push(tool);
      const { params } = validateCall(tool, args);
      leases.authorize(session, tool, params); // The gateway's own preview-only rule.
      const { profile, taskId, ...rest } = params;
      return tools[tool](rest);
    } };
}

for (const input of INPUTS) test(`${input.platform} ${input.kind} reaches the last screen through the real schemas and page script`, { skip }, async t => {
  const driver = await realDriver(input, 'ok');
  t.after(driver.close);
  const result = await prepare(driver, input);
  assert.deepEqual([result.outcome, result.reason, result.account, result.media, result.caption, result.final], ['READY', null, 'VERIFIED', 'ACCEPTED', 'PROVEN', 'SEEN'], JSON.stringify(result));
  assert.equal(driver.site.tabs.get(result.tab.tabId).typed, caption);
});

test('the real preview-only rule of a 1.3.0 upload lease stops the job before a file is given', { skip }, async t => {
  const input = INPUTS[0], driver = await realDriver(input, 'ok', { restricted: true });
  t.after(driver.close);
  const result = await prepare(driver, input);
  assert.deepEqual([result.outcome, result.reason, result.attached, result.tab.state], ['REFUSED', 'PREVIEW_ONLY', 'NO', 'CLOSED']);
  assert.ok(!driver.used.includes('upload_file'));
});

test('the Reels notice is the text Browser Assistants knows', { skip }, async () => {
  const lease = await load('server/lease.mjs'), sha = value => createHash('sha256').update(value).digest('hex');
  assert.equal(sha(REELS_NOTICE), sha(lease.REELS_NOTICE));
});
