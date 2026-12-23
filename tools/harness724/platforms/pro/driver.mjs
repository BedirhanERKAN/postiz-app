// The real way from the LinkedIn/X adapter to Browser Assistants: one ordinary stdio session, held to one permit.
// It asks for no permission and changes no rule. Harness and the owner's policy still decide on every call; this
// lock only takes away from what they allow. See README.md.
import { createHash } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { addresses, isDialog, mayPress, ownAccount, readInput } from './index.mjs';

export const APP = '/Library/Application Support/BrowserAssistants/app';
const MAX_MS = 10 * 60_000;
const TOOLS = ['health', 'new_tab', 'navigate', 'snapshot', 'verify', 'click', 'fill', 'upload_file', 'close_tab'];
const PASS = ['HOME', 'BROWSER_ASSISTANTS_CLIENT', 'BROWSER_ASSISTANTS_UPLOAD_SOCKET'];
const KEYS = ['test', 'platform', 'profile', 'origin', 'account', 'accountName', 'text', 'files', 'expiresAt'];
const failure = code => Object.assign(new Error(code), { code });
const deny = code => { throw failure(code); };

// What was approved, copied once: a later change of the caller's object changes nothing.
export function readPermit(permit, now = Date.now()) {
  if (!permit || typeof permit !== 'object' || Object.keys(permit).some(key => !KEYS.includes(key)) || permit.test !== true) deny('PERMIT_INVALID');
  let job; try { job = readInput(permit); } catch (error) { deny(error.message); }
  const end = typeof permit.expiresAt === 'string' ? Date.parse(permit.expiresAt) : NaN;
  if (permit.origin !== job.origin || job.body !== permit.text || !Number.isFinite(end) || end > now + MAX_MS) deny('PERMIT_INVALID');
  if (end <= now) deny('APPROVAL_EXPIRED');
  return structuredClone({ ...job, end });
}

// `send` reaches Harness, `tools` is what its session offers, `digest` reads the staged copy of a file.
export function lockDriver({ permit, send, tools, digest, signal, time }) {
  const job = readPermit(permit), site = addresses(job), tabs = new Map(), given = { text: false, files: false };
  const started = performance.now(), left = job.end - Date.now();
  let owner = null, sealed = false, last = [];
  const { profile } = job;
  const alive = () => {
    if (signal?.aborted) deny('CANCELLED_BY_OWNER');
    if (Date.now() >= job.end || performance.now() - started >= left) deny('APPROVAL_EXPIRED'); // Also after the clock was changed.
  };
  const only = (args, keys) => { if (Object.keys(args).some(key => !['profile', 'tabId', ...keys].includes(key))) deny('PUBLISH_LOCKED'); };
  const same = (reply, tab) => { if (reply?.profile !== profile || reply.browserId !== tab.browserId || reply.connectionId !== tab.connectionId) deny('TAB_UNVERIFIED'); return reply; };
  // The element as Harness showed it last, on a page of the approved account.
  const element = (tab, args) => {
    const { view } = tab;
    if (!view || view.snapshotId !== args.snapshotId) deny('STALE_SNAPSHOT');
    const item = view.elements.find(item => item.ref === args.ref) ?? deny('STALE_REFERENCE');
    const { origin, pathname } = new URL(view.url), window_ = view.elements.findIndex(isDialog);
    if (origin !== job.origin || (job.platform === 'x' ? owner !== true || !['/intent/post', '/compose/post'].includes(pathname) : !pathname.startsWith(`/company/${job.account}/admin/`))) deny('ACCOUNT_LOCKED');
    return { item, inside: window_ >= 0 && view.elements.indexOf(item) > window_ };
  };
  const steps = {
    health: () => send('health', {}),
    async new_tab(tab, args) {
      only(args, ['url', 'active']);
      if (![site.home, site.compose].includes(args.url) || args.url === null) deny('DOMAIN_DENIED');
      if (args.url === site.compose) {
        if (owner !== true) deny('ACCOUNT_LOCKED');
        if (given.text) deny('PUBLISH_LOCKED'); // The address carries the text, so it is opened once.
        given.text = true;
      }
      const reply = await send('new_tab', { profile, url: args.url, active: false });
      if (Number.isSafeInteger(reply?.tabId)) tabs.set(reply.tabId, { browserId: reply.browserId, connectionId: reply.connectionId, view: null });
      return reply;
    },
    navigate(tab, args) {
      only(args, ['url']);
      if (!site.next.includes(args.url)) deny('DOMAIN_DENIED');
      if (given.text || given.files) deny('PUBLISH_LOCKED');
      tab.view = null;
      return send('navigate', { profile, tabId: args.tabId, url: args.url });
    },
    async snapshot(tab, args) {
      only(args, ['maxChars', 'maxElements']);
      tab.view = null;
      const reply = same(await send('snapshot', args), tab), elements = Array.isArray(reply.elements) ? reply.elements : [];
      if (!URL.canParse(reply.url)) deny('TAB_UNVERIFIED');
      if (job.platform === 'x' && new URL(reply.url).origin === job.origin) {
        const own = ownAccount(elements, job);
        if (own === false) owner = false; // Final: a second account in this job is never the right one again.
        else if (own && owner === null && new URL(reply.url).pathname === '/home') owner = true;
      }
      tab.view = { snapshotId: reply.snapshotId, url: reply.url, elements };
      last = elements;
      return reply;
    },
    verify(tab, args) { only(args, ['conditions', 'timeoutMs']); return send('verify', args); },
    click(tab, args) {
      only(args, ['snapshotId', 'ref']);
      const { item } = element(tab, args);
      if (job.platform !== 'linkedin' || !mayPress(item)) deny('PUBLISH_LOCKED');
      return send('click', args);
    },
    fill(tab, args) {
      only(args, ['snapshotId', 'ref', 'value']);
      const { item, inside } = element(tab, args);
      if (job.platform !== 'linkedin' || !inside || item.editable !== true || !args.value || args.value !== job.body || given.text) deny('PUBLISH_LOCKED');
      given.text = true;
      return send('fill', args);
    },
    async upload_file(tab, args) {
      only(args, ['snapshotId', 'ref', 'files', 'operationId']);
      const { item, inside } = element(tab, args);
      if (!inside || item.uploadTarget !== true || given.files || !job.files.length || JSON.stringify(args.files) !== JSON.stringify(job.files.map(file => file.name))) deny('UPLOAD_TARGET_REJECTED');
      if (!tools.includes('upload_file')) deny('UPLOAD_UNAVAILABLE');
      for (const { name, size, sha256 } of job.files) if (await digest(name, size).catch(() => null) !== sha256) deny('FILE_CHANGED');
      alive(); // Reading took time.
      given.files = true;
      return send('upload_file', args);
    },
    async close_tab(tab, args) {
      only(args, []);
      const reply = await send('close_tab', { profile, tabId: args.tabId });
      if (reply?.closed === true) tabs.delete(args.tabId);
      return reply;
    },
  };
  return {
    tools: tools.filter(tool => TOOLS.includes(tool)), time, signal,
    async call(tool, args = {}) {
      if (!Object.hasOwn(steps, tool)) deny('TOOL_NOT_ALLOWED');
      // Closing is always possible. After seal() the last screen can be looked at and nothing else.
      if (tool !== 'close_tab') { alive(); if (sealed && tool !== 'snapshot') deny('PUBLISH_LOCKED'); }
      if (tool === 'health') return steps.health();
      if (args.profile !== profile) deny('PROFILE_LOCKED');
      const tab = tabs.get(args.tabId);
      if (tool !== 'new_tab' && !tab) deny('TAB_UNVERIFIED');
      return steps[tool](tab, args);
    },
    seal() { sealed = true; },
    // Names of the last window's controls, for the owner's own screen when a label was unknown. Never for a log or the panel.
    controls: () => last.slice(Math.max(0, last.findIndex(isDialog))).map(({ role, name, disabled }) => ({ role, name, disabled })),
  };
}

// The copy that the owner staged for Harness. Harness reads and compares it again by itself.
export async function stagedDigest(folder, name, size) {
  const file = await open(join(folder, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size !== size) deny('FILE_CHANGED');
    return createHash('sha256').update(await file.readFile()).digest('hex');
  } finally { await file.close(); }
}

// Opens the session. close() has to be called in any case: it closes every tab of the session and proves it.
export async function openDriver({ permit, app = APP, node, env = {}, signal, time }) {
  const job = readPermit(permit), { profile } = job, load = createRequire(join(app, 'package.json'));
  const { Client } = load('@modelcontextprotocol/sdk/client/index.js'), { StdioClientTransport } = load('@modelcontextprotocol/sdk/client/stdio.js');
  const runtime = join(app, 'runtime', 'node'), passed = Object.fromEntries(PASS.map(name => [name, env[name] ?? process.env[name]]).filter(([, value]) => value));
  const client = new Client({ name: 'postiz-pro', version: '1.0.0' });
  const send = async (tool, args) => {
    let reply;
    // A timeout or a lost session has no Harness code: the adapter then treats the step as uncertain. Messages can quote the page.
    try { reply = await client.callTool({ name: 'browser_' + tool, arguments: args }, undefined, { timeout: 75_000 }); } catch { deny('HARNESS_LOST'); }
    if (reply.isError || !reply.structuredContent) { const code = reply.structuredContent?.error?.code; deny(typeof code === 'string' ? code : 'HARNESS_ERROR'); }
    return reply.structuredContent;
  };
  try {
    // No `--upload-lease`: such a session could neither type nor go on, and covers Instagram only.
    await client.connect(new StdioClientTransport({ command: node ?? (existsSync(runtime) ? runtime : process.execPath), args: [join(app, 'server', 'stdio.mjs'), 'postiz-pro'], cwd: app, stderr: 'ignore', env: passed }));
    const { name, version } = client.getServerVersion() ?? {}, health = await send('health', {});
    if (name !== 'browser-assistants' || health.server !== name || health.version !== version || !/^1\.[34]\.\d+$/.test(version)) deny('HARNESS_VERSION');
    const tools = (await client.listTools()).tools.map(tool => tool.name.replace(/^browser_/, ''));
    const socket = passed.BROWSER_ASSISTANTS_UPLOAD_SOCKET ?? join(dirname(app), 'run', 'upload.sock'), folder = join(dirname(dirname(socket)), 'uploads');
    const driver = lockDriver({ permit, send, tools, digest: (file, size) => stagedDigest(folder, file, size), signal, time });
    return {
      ...driver,
      async close() {
        // Also finds a tab whose number never came back. The session is this job's own, so are its tabs.
        const listed = async () => (await send('list_tabs', { profile })).tabs.map(tab => tab.tabId);
        let tabs = 'UNVERIFIED';
        try {
          for (const tabId of await listed()) await send('close_tab', { profile, tabId }).catch(() => {});
          if (!(await listed()).length) tabs = 'CLOSED';
        } catch { /* Not proven. */ }
        await client.close().catch(() => {});
        return { tabs };
      },
    };
  } catch (error) {
    await client.close().catch(() => {});
    throw typeof error.code === 'string' ? error : failure('HARNESS_UNAVAILABLE');
  }
}
