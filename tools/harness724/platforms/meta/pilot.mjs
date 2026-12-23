#!/usr/bin/env node
// One supervised pilot: the adapter in index.mjs over a real Browser Assistants session, locked to one approved scope.
//   node pilot.mjs show <scope.json>                         prints the scope and its digest, opens nothing
//   node pilot.mjs run <scope.json> --approve <digest>       up to the last screen, once for each scope file
// It has no rights of its own. The file needs the owner's entry in the Browser Assistants policy, and without it the job
// stops. The lock here only narrows that. See README.md.
import { createHash } from 'node:crypto';
import { constants, writeFileSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { codeOf, ORIGIN, plainName, stop } from '../../preview130/flow.mjs';
import { APP, childEnv } from '../../preview130/session.mjs';
import { DIAGNOSIS, MAX_NEXT, prepare, PRESS, squash, SUITE, TIME } from './index.mjs';

const MINUTES = 10, MAX_BYTES = 5 * 1024 * 1024;
const FIELDS = ['platform', 'kind', 'profile', 'origin', 'account', 'pageId', 'instagram', 'file', 'caption', 'expires'];
const ORIGINS = { instagram: ORIGIN, facebook: SUITE };
const TOOLS = ['health', 'new_tab', 'navigate', 'scroll', 'snapshot', 'click', 'verify', 'fill', 'upload_file', 'close_tab'];
const fail = code => { throw Object.assign(new Error(code), { code }); };
const sha = value => createHash('sha256').update(value).digest('hex');

// ---- The scope -----------------------------------------------------------------
// The approval names this digest, so every value in the scope is part of it.
export const digest = scope => sha(JSON.stringify(FIELDS.map(name => name === 'file' ? [scope.file?.name, scope.file?.type, scope.file?.sha256] : scope[name] ?? null)));
export function checkScope(value, now = Date.now()) {
  const left = Date.parse(value?.expires) - now;
  if (!value || Object.keys(value).some(name => !FIELDS.includes(name)) || !Object.hasOwn(ORIGINS, value.platform) || value.origin !== ORIGINS[value.platform]
    || Object.keys(value.file ?? {}).sort().join() !== 'name,sha256,type' || !/^[a-f0-9]{64}$/.test(value.file.sha256)
    || typeof value.expires !== 'string' || new Date(value.expires).toISOString() !== value.expires || !(left <= MINUTES * 60_000)) stop('PILOT_INVALID');
  if (left <= 0) stop('APPROVAL_EXPIRED');
  const scope = structuredClone(value);
  Object.freeze(scope.file);
  return Object.freeze(scope);
}

// ---- The session ---------------------------------------------------------------
// The ordinary stdio session of Browser Assistants. It has the upload tool only while the owner's policy grants a file.
export async function openSession({ app = APP, node = process.execPath, env = {} } = {}) {
  const need = createRequire(join(app, 'package.json'));
  const { Client } = need('@modelcontextprotocol/sdk/client/index.js'), { StdioClientTransport } = need('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'postiz-pilot', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ command: node, args: [join(app, 'server/stdio.mjs'), 'pilot'], env: childEnv(env), stderr: 'ignore' }));
    const { tools } = await client.listTools();
    // A lease session offers this too, but it may never go on or write.
    if (!tools.some(tool => tool.name === 'browser_upload_file') || tools.some(tool => tool.name === 'browser_upload_lease')) fail('UPLOAD_NOT_PERMITTED');
  } catch (error) { await client.close().catch(() => {}); fail(error.code === 'UPLOAD_NOT_PERMITTED' ? error.code : 'HARNESS_UNAVAILABLE'); }
  return {
    async call(tool, args) {
      let reply;
      try { reply = await client.callTool({ name: 'browser_' + tool, arguments: args }, undefined, { timeout: 75_000 }); }
      catch { fail('HARNESS_TIMEOUT'); }
      // Harness messages can quote page data, so only the code is kept.
      if (reply.isError) { const code = reply.structuredContent?.error?.code; fail(/^[A-Z][A-Z0-9_]{2,60}$/.test(code ?? '') ? code : 'HARNESS_ERROR'); }
      return reply.structuredContent;
    },
    end: () => client.close(),
  };
}

// The approved bytes, in the folder from which Browser Assistants takes them. It checks them once more against the policy.
async function checkStaged(folder, { name, sha256 }) {
  let file, bytes;
  try {
    file = await open(join(folder, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_BYTES) fail('FILE_MISMATCH');
    bytes = await file.readFile();
  } catch { fail('FILE_MISMATCH'); } finally { await file?.close(); }
  if (sha(bytes) !== sha256) fail('FILE_MISMATCH');
}

// ---- The lock ------------------------------------------------------------------
// The only way from the adapter to the browser. It judges every call from its own last reading of the page and does not
// trust the adapter: other tools, sites, tabs, accounts, files, texts and controls are refused before they are sent.
export function lockedDriver({ scope, call, uploads, halted, report, time = TIME, clock = { wall: Date.now, monotonic: () => performance.now() } }) {
  const { platform, profile, origin, account, pageId, instagram, file, caption } = scope;
  const tabs = new Map(), done = { file: false, text: false, next: 0, sealed: false };
  // Both clocks count, so neither a changed clock nor a sleeping Mac gives more time.
  const started = { wall: clock.wall(), monotonic: clock.monotonic() }, allowed = Date.parse(scope.expires) - started.wall;
  const expired = () => clock.wall() < started.wall - 2000 || Math.max(clock.wall() - started.wall, clock.monotonic() - started.monotonic) >= allowed;
  const deny = () => fail('PILOT_LOCKED');
  const only = (args, names) => { if (Object.keys(args).some(name => !names.includes(name))) deny(); };
  const place = url => { if (!URL.canParse(url)) deny(); const at = new URL(url); if (at.origin !== origin || at.username || at.password || at.hash) deny(); return at; };
  const bound = at => platform === 'instagram' || at.searchParams.get('asset_id') === pageId;
  const view = args => tabs.get(args.tabId)?.view ?? deny();
  const element = args => {
    const seen = view(args);
    if (seen.snapshotId !== args.snapshotId) fail('STALE_SNAPSHOT');
    // Nothing is pressed, written or attached on a page that does not belong to the approved account.
    if (!tabs.get(args.tabId).proven || !seen.mine) fail('ACCOUNT_NOT_VERIFIED');
    return seen.elements.find(item => item.ref === args.ref) ?? fail('STALE_REFERENCE');
  };
  const about = name => [account, instagram, 'instagram', 'facebook'].filter(Boolean).some(word => plainName(name).includes(plainName(word)));

  const steps = {
    async new_tab(args) {
      const at = place(args.url);
      if (tabs.size || args.active !== false || !bound(at) || at.pathname !== (platform === 'instagram' ? '/' : '/latest/home')) deny();
      const tab = await call('new_tab', { profile, url: args.url, active: false });
      if (Number.isSafeInteger(tab?.tabId)) tabs.set(tab.tabId, { view: null, proven: false });
      return tab;
    },
    navigate(args) {
      const at = place(args.url), state = tabs.get(args.tabId);
      // Only the composer link that was read on this very page.
      if (platform !== 'facebook' || done.file || done.text || !bound(at) || !/^\/latest\/(?:reels_)?composer\/?$/.test(at.pathname) || !view(args).elements.some(item => item.role === 'link' && item.href === args.url)) deny();
      Object.assign(state, { view: null, proven: false });
      return call('navigate', { profile, tabId: args.tabId, url: args.url });
    },
    scroll(args) { if (args.deltaX !== 0 || args.deltaY !== 0) deny(); return call('scroll', args); },
    async snapshot(args) {
      const state = tabs.get(args.tabId);
      state.view = null;
      const page = await call('snapshot', args), at = URL.canParse(page?.url) ? new URL(page.url) : null, own = at?.origin === origin && page.profile === profile;
      const elements = own && Array.isArray(page.elements) ? page.elements : [];
      // Instagram names the account in its own link, which can be hidden while a window is open. Business Suite has the page number in the address.
      const links = elements.filter(item => item.href && ['profil', 'profile'].includes(plainName(item.name)));
      const mine = own && (platform === 'instagram' ? links.every(item => item.href === `${origin}/${account}/`) : bound(at));
      state.proven = mine && (state.proven || platform === 'facebook' || links.length > 0);
      state.view = { snapshotId: page.snapshotId, elements, mine };
      return page;
    },
    verify(args) {
      if (args.conditions?.length !== 1 || args.conditions[0].type !== 'element' || !['', caption].includes(args.conditions[0].value)) deny();
      return call('verify', args);
    },
    async click(args) {
      only(args, ['profile', 'tabId', 'snapshotId', 'ref']);
      const item = element(args), name = plainName(item.name);
      const allowed = Object.entries(PRESS).find(([purpose, rule]) => rule.before === !done.file && rule.roles.includes(item.role)
        && (rule.names ? rule.names.includes(name) : platform === 'facebook' && about(item.name))
        && (!['create', 'menu', 'notice'].includes(purpose) || platform === 'instagram'));
      if (!allowed || item.disabled || item.uploadTarget || (item.href !== undefined && place(item.href.replace(/#$/, '')).pathname !== '/')) deny();
      if (allowed[0] === 'next' && ++done.next > MAX_NEXT) deny();
      return call('click', args);
    },
    fill(args) {
      only(args, ['profile', 'tabId', 'snapshotId', 'ref', 'value']);
      const item = element(args);
      if (done.text || !done.file || !caption || args.value !== caption || item.role !== 'textbox' || item.editable !== true || item.sensitive === true) deny();
      done.text = true; // Written once, whatever comes of it.
      return call('fill', args);
    },
    async upload_file(args) {
      only(args, ['profile', 'tabId', 'snapshotId', 'ref', 'files', 'operationId']);
      if (done.file || args.files?.length !== 1 || args.files[0] !== file.name || element(args).uploadTarget !== true) deny();
      await checkStaged(uploads, file);
      if (expired()) fail('APPROVAL_EXPIRED');
      done.file = true; // Given once, whatever comes of it.
      return call('upload_file', args);
    },
    async close_tab(args) {
      const reply = await call('close_tab', { profile, tabId: args.tabId });
      if (reply?.closed === true) tabs.delete(args.tabId);
      return reply;
    },
  };
  return {
    time, report,
    halted: async () => await halted?.() ?? (expired() ? 'APPROVAL_EXPIRED' : null),
    // After the last screen only looking and closing are left.
    seal() { done.sealed = true; },
    async call(tool, args = {}) {
      if (!TOOLS.includes(tool) || (done.sealed && !['snapshot', 'close_tab'].includes(tool))) deny();
      if (tool !== 'close_tab' && expired()) fail('APPROVAL_EXPIRED');
      if (tool === 'health') return call('health', {});
      if (args.profile !== profile || args.frameId !== undefined || (tool !== 'new_tab' && !tabs.has(args.tabId))) deny();
      return steps[tool](args);
    },
  };
}

// The adapter gets its input from the approved scope alone. The tab stays open for the owner.
export async function pilot({ scope: value, approval, session, uploads, halted, report, time, clock }) {
  let scope;
  try {
    scope = checkScope(value);
    if (approval !== digest(scope)) stop('PILOT_NOT_APPROVED');
  } catch (error) { const reason = codeOf(error); return { outcome: 'REFUSED', reason, diagnosis: DIAGNOSIS[reason] ?? null, attached: 'NO', tab: { tabId: null, state: 'NONE' } }; }
  const driver = lockedDriver({ scope, call: session.call, uploads, halted, report, time, clock });
  const { origin, expires, file, ...input } = scope;
  try { return await prepare(driver, { test: true, ...input, file: { name: file.name, type: file.type } }); } finally { driver.seal(); }
}

async function main([mode, path, ...rest]) {
  const { values } = parseArgs({ args: rest, options: { approve: { type: 'string' }, app: { type: 'string', default: APP } } });
  if (!['show', 'run'].includes(mode) || !path) throw new Error('Usage: pilot.mjs show <scope.json> | run <scope.json> --approve <digest> [--app <folder>]');
  const scope = checkScope(JSON.parse(await readFile(path, 'utf8')));
  if (mode === 'show') { console.log(JSON.stringify(scope, null, 2) + '\n\nDigest: ' + digest(scope)); return; }
  if (values.approve !== digest(scope)) stop('PILOT_NOT_APPROVED');
  const session = await openSession({ app: values.app });
  let stopped = false;
  const cancel = new Promise(done => { for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { stopped = true; done(); }); });
  try {
    try { writeFileSync(path + '.used', '', { flag: 'wx', mode: 0o600 }); } catch { stop('LEASE_USED'); } // A second run could give the file twice.
    const result = await pilot({ scope, approval: values.approve, session, uploads: join(dirname(values.app), 'uploads'), halted: () => stopped ? 'CANCELLED_BY_OWNER' : null, report: step => console.log(step) });
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.outcome === 'READY' ? 0 : 1;
    if (result.tab.state === 'OPEN') { console.log('The tab stays open. Nothing was published. Ctrl+C ends this session.'); if (!stopped) await cancel; }
  } finally { await session.end(); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2)).catch(error => { const code = codeOf(error); console.error(code === 'HARNESS_ERROR' ? error.message : `${code}: ${DIAGNOSIS[code] ?? ''}`); process.exitCode = 1; });
