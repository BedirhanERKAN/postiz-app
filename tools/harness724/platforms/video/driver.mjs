// The driver of a real pilot: one ordinary Browser Assistants session, locked to one approved request.
// It asks for no permission and changes no rule. Harness decides with the owner's rules, and this file only narrows that:
// one profile, site, account, text, set of file digests and time. It trusts neither the adapter nor the page. See CONTRACT.md.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { plainName, RELEASE } from '../../preview130/flow.mjs';
import { CODE, JOB } from '../../preview130/ipc.mjs';
import { APP, childEnv } from '../../preview130/session.mjs';
import { check, sites } from './index.mjs';

export const MAX_MINUTES = 10;
const KEYS = ['version', 'job', 'test', 'createdAt', 'expiresAt', 'platform', 'profile', 'origin', 'account', 'title', 'description', 'madeForKids', 'allowDraft', 'files'];
const FILE_KEYS = ['name', 'type', 'size', 'sha256'];
const NEEDED = ['health', 'list_tabs', 'new_tab', 'get_state', 'snapshot', 'upload_file', 'fill', 'set_checked', 'click', 'verify', 'close_tab'];
const ORIGINS = { youtube: 'https://studio.youtube.com', tiktok: 'https://www.tiktok.com' };
// Written out a second time on purpose: a wrong name in the adapter must not open this lock.
const PRESS = { youtube: ['next', 'ileri', 'sonraki'], tiktok: [] }, MAX_PRESSES = 6;

const fail = code => { throw Object.assign(new Error(code), { code }); };
const only = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const time = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) ? Date.parse(value) : NaN;

// The approved request as a frozen copy. Whoever changes the object afterwards changes nothing here.
export function lockScope(request, now = Date.now()) {
  if (!only(request, KEYS) || request.version !== 1 || !JOB.test(request.job) || request.test !== true ||
    !Array.isArray(request.files) || request.files.some(file => !only(file, FILE_KEYS) || !/^[a-f0-9]{64}$/.test(file.sha256))) fail('REQUEST_INVALID');
  const [created, expires] = [time(request.createdAt), time(request.expiresAt)];
  if (!(created <= now + 60_000) || !(expires > created) || expires - created > MAX_MINUTES * 60_000) fail('REQUEST_INVALID');
  if (expires <= now) fail('APPROVAL_EXPIRED');
  if (!Object.hasOwn(ORIGINS, request.platform) || request.origin !== ORIGINS[request.platform]) fail('ORIGIN_INVALID');
  try { check(request); } catch (error) { fail(error.message); }
  if (request.files.length !== 1) fail('MEDIA_INVALID'); // The owner's rule closes once the video is used.
  const files = request.files.map(({ name, type, size, sha256 }) => Object.freeze({ name, type, size, sha256 }));
  return Object.freeze({ ...Object.fromEntries(KEYS.map(key => [key, request[key]])), files: Object.freeze(files) });
}
// What the owner compares before a run. It covers every field.
export const fingerprint = scope => createHash('sha256').update(JSON.stringify(KEYS.map(key => key === 'files' ? scope.files.map(file => FILE_KEYS.map(name => file[name])) : scope[key]))).digest('hex');

// Harness reads the owner's staged copy by name, and its rule can name another digest than the request.
async function checkStaged(folder, file) {
  const source = await open(join(folder, file.name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => fail('FILE_NOT_STAGED'));
  try {
    const info = await source.stat();
    if (!info.isFile() || info.size !== file.size || createHash('sha256').update(await source.readFile()).digest('hex') !== file.sha256) fail('FILE_DIFFERENT');
  } finally { await source.close(); }
}

// `call` reaches Harness. Every answer an adapter gets, and every action it wants, goes through here.
export function scopedDriver({ scope, call, uploads, signal, now = Date.now, wait }) {
  const { platform, profile, account } = scope, site = sites[platform], job = check(scope);
  const addresses = [site.home, site.upload(account)].filter(Boolean);
  const tabs = new Map(), used = new Set();
  let refused = null, signedIn = false, last = false, presses = 0, given = false, proven = false;
  // After one refused action nothing else gets through, whatever the adapter does next.
  const deny = code => { refused ??= code; return fail(code); };
  const alive = () => { if (now() >= Date.parse(scope.expiresAt)) deny('APPROVAL_EXPIRED'); if (signal?.aborted) deny('CANCELLED'); if (refused) fail(refused); };
  const own = args => tabs.has(args.tabId) ? args.tabId : deny('TAB_UNVERIFIED');
  const once = key => { if (used.has(key)) deny('ALREADY_DONE'); used.add(key); };

  // The element as Harness last showed it, on the locked account's own page.
  function element(args) {
    const view = tabs.get(own(args)).view;
    if (!view || view.snapshotId !== args.snapshotId) fail('STALE_SNAPSHOT');
    if (!view.url || !site.here(view.url, account)) deny('TARGET_PAGE_MISMATCH');
    const identity = site.identity(view, account);
    if (identity && !(site.home && identity === 'IDENTITY_UNKNOWN')) deny(identity);
    if (site.home && !signedIn) deny('IDENTITY_UNKNOWN');
    const item = view.items.find(one => one.ref === args.ref) ?? fail('STALE_REFERENCE');
    if (item.disabled) deny('ELEMENT_DISABLED');
    return { item, target: { profile, tabId: args.tabId, snapshotId: view.snapshotId, ref: item.ref } };
  }
  const read = (tool, args) => call(tool, args);
  const steps = {
    health: () => read('health', {}),
    async list_tabs() { const reply = await read('list_tabs', { profile }); return { ...reply, tabs: (reply.tabs ?? []).filter(tab => tabs.has(tab.tabId)) }; },
    get_state: args => read('get_state', { profile, tabId: own(args) }),
    async verify(args) {
      const reply = await read('verify', { profile, tabId: own(args), conditions: args.conditions, timeoutMs: args.timeoutMs ?? 5000 });
      proven = reply?.matched === true && used.size > 0 && job.texts.every(text => args.conditions.some(one => one.type === 'element' && one.state === 'value' && one.value === text.value));
      return reply;
    },
    async new_tab({ url }) {
      if (!addresses.includes(url)) deny('DOMAIN_DENIED');
      const tab = await call('new_tab', { profile, url, active: false });
      if (!Number.isSafeInteger(tab?.tabId) || tab.owned !== true || tab.profile !== profile) deny('TAB_UNVERIFIED');
      tabs.set(tab.tabId, { browserId: tab.browserId, connectionId: tab.connectionId });
      return tab;
    },
    async snapshot(args) {
      const tab = tabs.get(own(args));
      const page = await read('snapshot', { profile, tabId: args.tabId, maxChars: args.maxChars ?? 100, maxElements: 500 });
      if (page.profile !== profile || page.browserId !== tab.browserId || page.connectionId !== tab.connectionId) deny('TAB_UNVERIFIED');
      const url = URL.canParse(page.url) ? new URL(page.url) : null, items = Array.isArray(page.elements) ? page.elements : [];
      tab.view = { url, items, snapshotId: page.snapshotId };
      if (site.home && url && url.origin + url.pathname === site.home) signedIn = site.identity({ items }, account) === null;
      // YouTube's last screen: from here on nothing is pressed any more.
      if (PRESS[platform].length && url && site.here(url, account) && site.last(items)) last = true;
      return page;
    },
    async fill(args) {
      const { item, target } = element(args);
      const index = job.texts.findIndex(text => text.value === args.value && site.find([item], text).length === 1);
      if (index < 0) deny('TEXT_NOT_APPROVED');
      once('text ' + index);
      proven = false;
      return call('fill', { ...target, value: job.texts[index].value });
    },
    async set_checked(args) {
      const { item, target } = element(args);
      if (!job.audience || item.role !== 'radio' || args.checked !== true || !job.audience.test(plainName(item.name).replaceAll('’', "'"))) deny('PUBLISH_LOCKED');
      once('audience');
      return call('set_checked', { ...target, checked: true });
    },
    async upload_file(args) {
      const { item, target } = element(args), file = args.files?.length === 1 && scope.files.find(one => one.name === args.files[0]);
      if (!file || item.uploadTarget !== true) deny('UPLOAD_TARGET_REJECTED');
      await checkStaged(uploads, file).catch(error => deny(error.code));
      alive();
      once('file ' + file.name);
      const reply = await call('upload_file', { ...target, files: [file.name], operationId: args.operationId });
      given = reply?.assigned === true && reply.fileCount === 1;
      return reply;
    },
    async click(args) {
      const { item, target } = element(args);
      if (last || item.role !== 'button' || item.href !== undefined || item.uploadTarget || !PRESS[platform].includes(plainName(item.name)) || ++presses > MAX_PRESSES) deny('PUBLISH_LOCKED');
      return call('click', target);
    },
    async close_tab(args) {
      const reply = await call('close_tab', { profile, tabId: own(args) });
      if (reply?.closed === true) tabs.delete(args.tabId);
      return reply;
    },
  };
  // An adapter's word is not enough: one own tab, the file and every text through this driver, and the last screen seen now.
  async function final() {
    const [tabId, ...more] = tabs.keys();
    if (refused || !given || !proven || tabId === undefined || more.length || job.texts.some((_, index) => !used.has('text ' + index)) || (job.audience && !used.has('audience'))) return false;
    alive();
    await steps.snapshot({ tabId });
    const { url, items } = tabs.get(tabId).view, identity = site.identity({ items }, account);
    return Boolean(url) && items.length < 500 && site.here(url, account) && site.last(items) && (!identity || Boolean(site.home && signedIn && identity === 'IDENTITY_UNKNOWN'));
  }
  return {
    scope, wait, final, tools: Object.keys(steps), halted: () => signal?.aborted ? 'CANCELLED' : null,
    refused: () => refused, tabs: () => [...tabs.keys()],
    async call(tool, args = {}) {
      if (!Object.hasOwn(steps, tool)) deny('TOOL_NOT_ALLOWED');
      if (args.profile !== undefined && args.profile !== profile) deny('PROFILE_NOT_LISTED');
      if (tool !== 'close_tab') alive(); // Own tabs can always be closed.
      return steps[tool](args);
    },
  };
}

// Opens the session the way every local assistant does: server/stdio.mjs with the owner's client file, over MCP stdio.
// Without the owner's upload rule Harness does not list the upload tool, and then no page is opened either.
export async function openDriver({ request, app = APP, node = process.execPath, env = {}, signal, wait }) {
  const scope = lockScope(request), variables = childEnv(env);
  const socket = variables.BROWSER_ASSISTANTS_UPLOAD_SOCKET ?? join(dirname(APP), 'run/upload.sock'), uploads = join(dirname(dirname(socket)), 'uploads');
  for (const file of scope.files) await checkStaged(uploads, file);
  const load = createRequire(join(app, 'package.json'));
  const { Client } = load('@modelcontextprotocol/sdk/client/index.js'), { StdioClientTransport } = load('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'postiz-video-pilot', version: '1.0.0' });
  const close = () => client.close().catch(() => {});
  try {
    await client.connect(new StdioClientTransport({ command: node, args: [join(app, 'server/stdio.mjs'), 'postiz'], cwd: app, stderr: 'ignore', env: variables })).catch(() => fail('HARNESS_UNAVAILABLE'));
    const server = client.getServerVersion();
    if (server?.name !== 'browser-assistants' || server.version !== RELEASE) fail('HARNESS_VERSION');
    const tools = (await client.listTools()).tools.map(tool => tool.name.replace(/^browser_/, ''));
    if (!tools.includes('upload_file')) fail('UPLOAD_UNAVAILABLE');
    if (NEEDED.some(tool => !tools.includes(tool))) fail('HARNESS_VERSION');
    // Never repeated. Harness messages can quote page or profile data, so only the code is kept.
    const call = async (tool, args) => {
      const reply = await client.callTool({ name: 'browser_' + tool, arguments: args }, undefined, { timeout: 75_000 }).catch(() => fail('HARNESS_TIMEOUT'));
      if (reply.isError || !reply.structuredContent) { const code = reply.structuredContent?.error?.code; fail(CODE.test(code ?? '') ? code : 'HARNESS_ERROR'); }
      return reply.structuredContent;
    };
    return { ...scopedDriver({ scope, call, uploads, signal, wait }), close };
  } catch (error) { await close(); throw error; }
}
