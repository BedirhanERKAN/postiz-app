// The pilot against the real Browser Assistants code from a private copy of a checkout: MCP session, gateway, owner's upload
// rule, field rules and the page script that reads, fills and attaches. jsdom stands in for Chrome and fake-meta.mjs for the
// sites. No installed service, browser, account or network is used, and nothing is written into the checkout.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 or 1.4.0 checkout with node_modules> node --test contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prepare, REELS_NOTICE } from './index.mjs';
import { digest, openSession, pilot } from './pilot.mjs';
import { fail, fakeSite } from './fake-meta.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const skip = source && existsSync(join(source, 'server/lease.mjs')) && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
const sha = value => createHash('sha256').update(value).digest('hex');
const caption = 'TEST - yayınlama. Şöyle bir ığdır denemesi #test';
const files = { 'photo-1.png': ['image/png', Buffer.from('89504e470d0a1a0a', 'hex')], 'clip-1.mp4': ['video/mp4', Buffer.from('000000186674797069736f6d', 'hex')] };
const page = { origin: 'https://business.facebook.com', account: 'Kurgu Kahve', pageId: '100000000000001', instagram: 'kurgu.kahve' };
const SCOPES = [
  { platform: 'instagram', kind: 'post', origin: 'https://www.instagram.com', account: 'kurgu.kahve', file: 'photo-1.png' },
  { platform: 'instagram', kind: 'reel', origin: 'https://www.instagram.com', account: 'kurgu.kahve', file: 'clip-1.mp4' },
  { platform: 'facebook', kind: 'post', ...page, file: 'photo-1.png' },
  { platform: 'facebook', kind: 'reel', ...page, file: 'clip-1.mp4' },
].map(({ file, ...scope }) => ({ ...scope, profile: 'Test', caption, file: { name: file, type: files[file][0], sha256: sha(files[file][1]) } }));
const fresh = scope => ({ ...scope, expires: new Date(Date.now() + 300_000).toISOString() });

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

// What the extension would do in Chrome, with the shipped page script in jsdom pages.
function chrome(app, site) {
  const { JSDOM } = createRequire(join(app, 'package.json'))('jsdom'), script = readFileSync(join(app, 'extension/content.js'), 'utf8'), pages = new Map(), owners = new Map();
  let last = 0;
  // Loads the page anew when its address changed, and draws it when the site did.
  const draw = tabId => {
    const tab = site.tabs.get(tabId) ?? fail('TAB_ACCESS_DENIED');
    let shown = pages.get(tabId);
    if (shown?.url !== tab.url) {
      const { window } = new JSDOM('<!doctype html><body></body>', { url: tab.url, runScripts: 'outside-only' }), { prototype } = window.HTMLElement;
      window.DataTransfer = class { files = []; items = { add: file => this.files.push(file) }; };
      Object.defineProperty(window.HTMLInputElement.prototype, 'files', { configurable: true, get() { return this.assigned ?? []; }, set(value) { this.assigned = value; } });
      prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20 });
      prototype.scrollIntoView = () => {};
      Object.defineProperty(prototype, 'innerText', { get() { return this.textContent; } });
      Object.defineProperty(prototype, 'isContentEditable', { get() { return this.getAttribute('contenteditable') === 'true'; } });
      window.document.elementFromPoint = () => window.aim ?? window.document.body;
      window.eval(script);
      shown = { url: tab.url, window, call: window.__browserAssistantsFrameV1.call };
      pages.set(tabId, shown);
    }
    const next = html(site.items(tab), site.text(tab));
    if (shown.html !== next) { shown.window.document.body.innerHTML = next; shown.html = next; }
    return { tab, shown };
  };
  const aim = (shown, { name, role }) => { shown.window.aim = [...shown.window.document.querySelectorAll('*')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name && (item.getAttribute('role') ?? { A: 'link', BUTTON: 'button' }[item.tagName]) === role); };
  const state = tabId => ({ tabId, owned: true, owner: owners.get(tabId), url: site.tabs.get(tabId).url, title: 't', loadState: 'complete' });
  const steps = {
    new_tab({ url }, owner) { owners.set(++last, owner); site.open(last, url); draw(last); return state(last); },
    navigate({ tabId, url }) { site.go(site.tabs.get(tabId), url); draw(tabId); return state(tabId); },
    get_state: ({ tabId }) => state(tabId),
    scroll: ({ tabId }) => ({ scrolled: true, state: state(tabId) }),
    async snapshot({ tabId, ...args }) { const { shown } = draw(tabId); return shown.seen = await shown.call('snapshot', args); },
    async click({ tabId, ...args }) {
      const { tab, shown } = draw(tabId), item = shown.seen.elements.find(found => found.ref === args.ref);
      aim(shown, item);
      await shown.call('prepare', args);
      site.press(tab, item);
      return { clicked: true, state: state(tabId) };
    },
    async verify({ tabId, conditions }) { return { ...await draw(tabId).shown.call('observeConditions', { conditions }), elapsedMs: 0, timedOut: false }; },
    async fill({ tabId, ...args }) {
      const { tab, shown } = draw(tabId);
      aim(shown, shown.seen.elements.find(found => found.ref === args.ref));
      const reply = await shown.call('fill', args);
      site.type(tab, shown.window.document.querySelector('[contenteditable]').textContent);
      return { ...reply, state: state(tabId) };
    },
    async upload_file({ tabId, ...args }) { const { tab, shown } = draw(tabId), reply = await shown.call('upload_file', args); site.attach(tab, args.files[0].name); return reply; },
    close_tab({ tabId }) { site.tabs.delete(tabId); return { closed: true, tabId }; },
  };
  return { call: (method, params, owner) => (steps[method] ?? (() => fail('TOOL_NOT_ALLOWED')))(params, owner), close: () => { for (const { window } of pages.values()) window.close(); } };
}

// A private copy, so that node_modules and its tests belong to nobody else.
let app;
if (!skip) {
  app = realpathSync(mkdtempSync(join(tmpdir(), 'h724-meta-')));
  for (const name of ['package.json', 'server', 'extension', 'tests/lease-gateway.mjs']) cpSync(join(source, name), join(app, name), { recursive: true });
  symlinkSync(join(source, 'node_modules'), join(app, 'node_modules'));
}

async function stage(t, scope, { scenario = 'ok', grant = {}, traffic = 'off', bytes } = {}) {
  const dir = mkdtempSync(join(app, 'run-')), site = fakeSite({ input: scope, scenario }), browser = chrome(app, site), seen = [];
  for (const name of ['run', 'approvals', 'uploads']) mkdirSync(join(dir, name), { mode: 0o755 });
  writeFileSync(join(dir, 'uploads', scope.file.name), bytes ?? files[scope.file.name][1], { mode: 0o600 });
  const token = randomBytes(32).toString('hex'), bridgeToken = randomBytes(32).toString('hex'), socket = join(dir, 'run/s'), client = join(dir, 'client.json');
  writeFileSync(join(dir, 'policy.json'), JSON.stringify({ version: 1, profiles: { [scope.profile]: { traffic } }, localUploads: grant ? [{ profile: scope.profile, origin: scope.origin, files: { [scope.file.name]: scope.file.sha256 }, ...grant }] : [] }), { mode: 0o600 });
  writeFileSync(join(dir, 'options.json'), JSON.stringify({ config: { version: 1, port: 18999, bridgeToken, storageKey: randomBytes(32).toString('hex'), clients: [{ id: 'local', tokenSha256: sha(token) }] },
    options: { port: 0, policyPath: join(dir, 'policy.json'), policyIntervalMs: 100, executionPath: join(dir, 'execution.db'), uploadSocket: socket, leaseDirectory: join(dir, 'approvals') } }), { mode: 0o600 });
  const gateway = spawn(process.execPath, [join(app, 'tests/lease-gateway.mjs'), join(dir, 'options.json')], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { gateway.kill('SIGKILL'); browser.close(); });
  const url = String((await Promise.race([once(gateway.stdout, 'data'), once(gateway, 'exit').then(() => assert.fail('The gateway did not start'))]))[0]).trim();
  writeFileSync(client, JSON.stringify({ version: 1, url, token, clientId: 'local' }), { mode: 0o600 });

  const { WebSocket } = createRequire(join(app, 'package.json'))('ws'), bridge = new WebSocket(url.replace('http:', 'ws:') + '/bridge', { origin: 'chrome-extension://' + 'a'.repeat(32) });
  await once(bridge, 'open');
  bridge.send(JSON.stringify({ type: 'hello', version: 1, token: bridgeToken, browserId: randomUUID(), browserName: scope.profile, extensionVersion: JSON.parse(readFileSync(join(app, 'package.json'))).version, targetRouting: 1,
    capabilities: ['profiles-v1', 'local-upload-v1', 'upload-lease-v1', 'frames-v1', 'execution-v1', 'conditions-v1', 'preview-video-v1'] }));
  await once(bridge, 'message');
  t.after(() => bridge.terminate());
  bridge.on('message', async raw => {
    const { type, id, method, params, clientId } = JSON.parse(raw);
    if (type !== 'command') return;
    seen.push(method);
    try { bridge.send(JSON.stringify({ type: 'result', id, result: await browser.call(method, params, clientId) })); }
    catch (error) { bridge.send(JSON.stringify({ type: 'result', id, error: { code: error.code ?? 'TEST_ERROR', message: 'x' } })); }
  });
  const env = { BROWSER_ASSISTANTS_CLIENT: client, BROWSER_ASSISTANTS_UPLOAD_SOCKET: socket };
  return { dir, site, seen, env, uploads: join(dir, 'uploads'), async open() { const session = await openSession({ app, env }); t.after(session.end); return session; } };
}
const time = { settle: 5, polls: 6, mediaPolls: 8 };
const run = async (s, scope, session) => { const now = fresh(scope); return pilot({ scope: now, approval: digest(now), session: session ?? await s.open(), uploads: s.uploads, time }); };

for (const scope of SCOPES) test(`${scope.platform} ${scope.kind} reaches the last screen through the real session, gateway and page script`, { skip }, async t => {
  const s = await stage(t, scope), result = await run(s, scope);
  assert.deepEqual([result.outcome, result.reason, result.account, result.attached, result.media, result.caption, result.final], ['READY', null, 'VERIFIED', 'YES', 'ACCEPTED', 'PROVEN', 'SEEN'], JSON.stringify(result));
  assert.equal(s.site.tabs.get(result.tab.tabId).typed, caption);
  assert.deepEqual(['upload_file', 'fill', 'close_tab'].map(name => s.seen.filter(tool => tool === name).length), [1, 1, 0]);
});

test('without the owner\'s file rule the real session offers no upload, and nothing is opened', { skip }, async t => {
  for (const more of [{ grant: null }, { traffic: 'full' }]) {
    const s = await stage(t, SCOPES[0], more);
    await assert.rejects(s.open(), { code: 'UPLOAD_NOT_PERMITTED' });
    assert.deepEqual(s.seen, []);
  }
});

test('a rule for another site or digest, or a changed file, is refused before the page gets it', { skip }, async t => {
  for (const [more, reason] of [[{ grant: { origin: 'https://example.com' } }, 'UPLOAD_DENIED'], [{ grant: { files: { 'photo-1.png': 'a'.repeat(64) } } }, 'UPLOAD_FILE_INVALID'], [{ bytes: Buffer.from('89504e470d0a1a0aff', 'hex') }, 'FILE_MISMATCH']]) {
    const s = await stage(t, SCOPES[0], more), result = await run(s, SCOPES[0]);
    assert.deepEqual([result.outcome, result.reason, result.attached, result.tab.state], ['REFUSED', reason, 'NO', 'CLOSED']);
    assert.ok(!s.seen.includes('upload_file'));
  }
});

test('a real session that asked for an upload lease stays preview only and stops before the file', { skip }, async t => {
  const scope = SCOPES[0], s = await stage(t, scope), need = createRequire(join(app, 'package.json'));
  const { Client } = need('@modelcontextprotocol/sdk/client/index.js'), { StdioClientTransport } = need('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'lease', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(app, 'server/stdio.mjs'), 'test', '--upload-lease', s.uploads], env: s.env }));
  t.after(() => client.close());
  const call = async (tool, args) => { const reply = await client.callTool({ name: 'browser_' + tool, arguments: args }); if (reply.isError) fail(reply.structuredContent.error.code); return reply.structuredContent; };
  assert.equal((await call('upload_lease', { action: 'request', profile: scope.profile, origin: scope.origin, account: scope.account, files: { [scope.file.name]: scope.file.sha256 } })).state, 'pending');
  const result = await prepare({ call, time }, { test: true, platform: 'instagram', kind: 'post', profile: scope.profile, account: scope.account, caption, file: { name: scope.file.name, type: scope.file.type } });
  assert.deepEqual([result.outcome, result.reason, result.attached, result.tab.state], ['REFUSED', 'PREVIEW_ONLY', 'NO', 'CLOSED']);
  assert.ok(!s.seen.includes('upload_file'));
});

test('the command shows the scope, wants its exact digest and refuses without a rule', { skip }, async t => {
  const scope = fresh(SCOPES[0]), s = await stage(t, SCOPES[0], { grant: null }), path = join(s.dir, 'scope.json'), script = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
  writeFileSync(path, JSON.stringify(scope), { mode: 0o600 });
  const command = (...args) => { try { return execFileSync(process.execPath, [script, ...args], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, ...s.env } }); } catch (error) { return error.stderr; } };
  assert.match(command('show', path), new RegExp(digest(scope)));
  assert.match(command('run', path, '--app', app), /^PILOT_NOT_APPROVED/);
  assert.match(command('run', path, '--app', app, '--approve', digest(scope)), /^UPLOAD_NOT_PERMITTED/);
  assert.deepEqual(s.seen, []);
});

test('the Reels notice is the text Browser Assistants knows', { skip }, async () => {
  const lease = await import(pathToFileURL(join(source, 'server/lease.mjs')));
  assert.equal(sha(REELS_NOTICE), sha(lease.REELS_NOTICE));
});
