// Version 2 of a job: one post filled in up to the last screen before publishing, shown there and closed again.
// A team's adapter knows the site and gets `prepare(driver, input)`. The publish lock is in that driver, so no adapter
// can press what publishes, schedules or saves, whatever it asks for. See CONTRACT.md.
import { plainName, stop } from './flow.mjs';
import { CODE } from './ipc.mjs';
import { MAX_MS, permitReason, readSupport, supportReason, wanted } from '../pilot/final-screen.mjs';

const MAX_ELEMENTS = 500, MAX_CHARS = 40_000;
const READ = ['health', 'list_tabs', 'get_state', 'snapshot', 'wait_for', 'scroll'];
const PRESSED = ['button', 'link', 'menuitem', 'tab'], CHOSEN = ['combobox', 'option', 'checkbox', 'menuitemcheckbox', 'radio', 'menuitemradio', 'switch', 'textbox'];
// Never pressed, on any site and at any time.
const PUBLISH = /\b(?:share|paylas|publish|yayinla|yayimla|schedule|zamanla|planla|tweet|repost)\b|^(?:post (?:all|now|reel|video)|send|gonder(?!i)|submit|confirm|onayla|save|kaydet|taslagi kaydet|taslak olarak|promote|boost)/;
// The name of an opening control on an empty page, and of the publishing one as soon as there is content.
const FILLED = /^(?:post|posta|postala|gonderi)$/;
const LAST = /^(?:gonderi|gonderi paylas|share|paylas|share now|simdi paylas|publish|yayinla|yayimla|post|post all|postala|gonder|gonderi yayinla|gonderiyi yayinla|save|kaydet)$/;

export const locked = (name, filled) => { const plain = plainName(name); return !plain || PUBLISH.test(plain) || (filled && FILLED.test(plain)); };
const squash = value => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

const CHOICE_LOCKED = /^(?:schedule|zamanla|planla|public|herkese acik)/; // A time or an audience is the owner's to choose.
const bare = value => String(value ?? '').normalize('NFC').replace(/\s+/g, '');
const sleep = ms => new Promise(done => setTimeout(done, ms));

// The only way from an adapter to the browser. It has no key press, script, coordinate or other site.
export function lockedDriver({ request, adapter, call, report, ledger, halted, time, tools, permit }) {
  const proven = new Set();
  let refused = null, owner = null;
  const { profile, files } = request, final = report.status.final, views = new Map();
  const deny = code => { if (['PUBLISH_LOCKED', 'ACCOUNT_LOCKED'].includes(code)) refused = code; throw Object.assign(new Error(code), { code }); };
  const home = url => { if (!URL.canParse(url) || !adapter.origins.includes(new URL(url).origin)) deny('DOMAIN_DENIED'); };
  const filled = () => final.text !== 'NO' || files.some((_, index) => report.status.files[index].attached !== 'NO');
  const element = args => {
    const view = views.get(args.tabId);
    if (!view || view.snapshotId !== args.snapshotId) deny('STALE_SNAPSHOT');
    return view.elements.find(item => item.ref === args.ref) ?? deny('STALE_REFERENCE');
  };
  // Nothing of the post is given before a page has named the approved account, and nothing ever again after another one was seen.
  const mine = async () => {
    if (owner !== true) deny('ACCOUNT_LOCKED');
    const code = await permit?.(); // Asked anew each time: the gateway's permit can have ended since.
    if (code) { refused = code; deny(code); }
  };
  const steps = {
    async new_tab({ url }) {
      home(url);
      // A share address of the site itself can carry the text. Then the page has it as soon as it opens.
      const carried = [...new URL(url).searchParams].filter(([name]) => name === 'text').map(([, value]) => value);
      if (carried.some(value => value !== request.text)) deny('PUBLISH_LOCKED');
      if (carried.length) await mine();
      if (carried.length) await report.set({ state: 'WRITING', final: Object.assign(final, { text: 'UNCERTAIN' }) });
      ledger.opening = true; await ledger.save(); // A tab may exist even if no answer comes.
      const tab = await call('new_tab', { profile, url, active: false });
      if (!Number.isSafeInteger(tab?.tabId) || tab.owned !== true || tab.profile !== profile) stop('TAB_UNVERIFIED');
      ledger.tabs.push(tab.tabId); await ledger.save();
      await report.set({ cleanup: { ...report.status.cleanup, tabs: 'OPEN' } });
      return tab;
    },
    async navigate(args) { home(args.url); if (filled()) deny('PUBLISH_LOCKED'); return call('navigate', { profile, tabId: args.tabId, url: args.url }); },
    async click(args) {
      if (Object.keys(args).some(key => !['profile', 'tabId', 'snapshotId', 'ref'].includes(key))) deny('PUBLISH_LOCKED');
      const item = element(args), press = PRESSED.includes(item.role);
      if ((!press && !CHOSEN.includes(item.role)) || item.uploadTarget || (press ? locked(item.name, filled()) : CHOICE_LOCKED.test(plainName(item.name)))) deny('PUBLISH_LOCKED');
      if (item.href !== undefined) home(item.href);
      return call('click', args);
    },
    async set_checked(args) {
      const item = element(args);
      if (!['radio', 'checkbox'].includes(item.role) || CHOICE_LOCKED.test(plainName(item.name))) deny('PUBLISH_LOCKED');
      return call('set_checked', args);
    },
    async verify(args) {
      const reply = await call('verify', args);
      if (reply?.matched === true) for (const { value } of args.conditions ?? []) if (value) proven.add(bare(value));
      return reply;
    },
    async fill(args) {
      const item = element(args);
      if (!(item.role === 'textbox' || item.editable === true) || item.uploadTarget || !args.value || ![request.text, request.title].includes(args.value)) deny('PUBLISH_LOCKED');
      await mine();
      Object.assign(final, { text: 'UNCERTAIN' });
      await report.set({ state: 'WRITING', final });
      return call('fill', args);
    },
    async upload_file(args) {
      const item = element(args), index = files.findIndex(file => file.name === args.files?.[0]);
      if (args.files?.length !== 1 || index < 0 || item.uploadTarget !== true) deny('UPLOAD_TARGET_REJECTED');
      if (report.status.files[index].attached !== 'NO') deny('LEASE_USED'); // Given once, whatever came of it.
      await mine();
      await report.set({ state: 'ATTACHING', file: index });
      await report.file(index, { attached: 'UNCERTAIN' });
      if (adapter.autosaves) await report.set({ final: Object.assign(final, { draft: 'POSSIBLE' }) });
      const reply = await call('upload_file', args);
      if (reply?.assigned === true && reply.fileCount === 1) await report.file(index, { attached: 'YES' });
      return reply;
    },
    async close_tab(args) {
      const reply = await call('close_tab', { profile, tabId: args.tabId });
      if (reply?.closed === true) { ledger.tabs = ledger.tabs.filter(id => id !== args.tabId); await ledger.save(); }
      return reply;
    },
  };
  return {
    // Each team names its waits in its own way.
    time: { ...time, media: time.polls * 8, mediaPolls: time.polls * 8 }, halted, wait: () => sleep(time.settle),
    // The real list of the session, where there is one: without the owner's rule it has no upload.
    tools: [...READ, ...Object.keys(steps)].filter(name => !tools || tools.includes(name)),
    refused: () => refused, proven: value => proven.has(bare(value)),
    async call(tool, args = {}) {
      const code = await halted();
      if (code && tool !== 'close_tab') deny(code);
      if (args.profile !== undefined && args.profile !== profile) deny('PROFILE_NOT_LISTED');
      if (args.tabId !== undefined && !ledger.tabs.includes(args.tabId)) deny('TAB_UNVERIFIED');
      if (Object.hasOwn(steps, tool)) return steps[tool](args);
      if (!READ.includes(tool)) deny('TOOL_NOT_ALLOWED');
      const reply = await call(tool, args);
      // Another site, for example a sign-in, can be read by the adapter but offers nothing to press.
      if (tool === 'snapshot') { const own = URL.canParse(reply.url) && adapter.origins.includes(new URL(reply.url).origin); if (own && owner !== false) owner = adapter.owns({ url: new URL(reply.url), items: reply.elements ?? [] }, request) ?? owner; views.set(args.tabId, { snapshotId: reply.snapshotId, elements: own && Array.isArray(reply.elements) ? reply.elements : [] }); }
      return reply;
    },
  };
}

// A post with a file needs the gateway's own permit for exactly this post. Reading the last screen and writing up to it are two
// abilities, and both halves need both.
async function openPermit({ request, adapter, call, report, ledger, halted, time, approval }) {
  const code = supportReason(readSupport(await call('health', {}).catch(() => null)), request.profile);
  if (code) stop(code);
  const ask = wanted(request, adapter.origins[0]);
  ledger.lease = { requested: true, requestId: null }; await ledger.save();
  const first = await call('upload_lease', { action: 'request', ...ask });
  ledger.lease.requestId = typeof first?.scope?.requestId === 'string' ? first.scope.requestId : null; await ledger.save();
  const wrong = first?.state !== 'pending' ? 'APPROVAL_SCOPE' : permitReason(first, ask);
  if (wrong) stop(wrong);
  if (!Number.isFinite(first.approvalMs) || first.approvalMs <= 0) stop('APPROVAL_EXPIRED'); // A number, not something that reads like one.
  const allowed = Math.min(first.approvalMs, 180_000);
  await report.set({ state: 'AWAITING_APPROVAL', until: new Date(Date.now() + allowed).toISOString(), cleanup: { ...report.status.cleanup, lease: 'OPEN' } });
  approval(first.scope, allowed);
  for (const end = Date.now() + allowed; ;) {
    const halt = await halted(); if (halt) stop(halt);
    const { state } = await call('upload_lease', { action: 'wait', timeoutMs: time.approval });
    if (state === 'active') break;
    if (state !== 'pending' || Date.now() > end) stop('APPROVAL_NOT_GIVEN');
  }
  const held = { requestId: first.scope.requestId, session: first.scope.session, end: performance.now() + MAX_MS };
  return async () => permitReason(await call('upload_lease', { action: 'status' }).catch(() => null), ask, held);
}

export async function finalScreen({ request, adapter, call, report, ledger, halted, time, tools, lease = false, approval }) {
  const { profile, files, text, title } = request, { final } = report.status;
  const permit = lease ? await openPermit({ request, adapter, call, report, ledger, halted, time, approval }) : undefined;
  const driver = lockedDriver({ request, adapter, call, report, ledger, halted, time, tools, permit });
  await report.set({ state: 'CHECKING_ACCOUNT', until: null });
  const result = await adapter.prepare(driver, adapter.input(request));
  // An adapter's word opens nothing. What counts is what went through the driver and what the page shows now.
  if (driver.refused()) stop(driver.refused());
  const ready = ['READY', 'PREPARED'].includes(result?.outcome ?? result?.status), code = ready ? null : await halted();
  if (code) stop(code); // Each adapter has its own word for being stopped.
  if (!ready) stop(CODE.test(result?.reason ?? '') ? result.reason : 'FINAL_UNVERIFIED');
  const [tabId] = ledger.tabs;
  if (ledger.tabs.length !== 1 || report.status.files.some(file => file.attached !== 'YES')) stop('FINAL_UNVERIFIED');
  let shown = false;
  for (let poll = 0; poll < time.polls && !shown; poll++) {
    if (poll) await sleep(time.settle);
    const page = await driver.call('snapshot', { profile, tabId, maxChars: MAX_CHARS, maxElements: MAX_ELEMENTS });
    const items = page.elements ?? [], seen = squash(page.text), values = items.filter(item => item.role === 'textbox').map(item => squash(item.value));
    // The last screen of some sites no longer shows the text. There the exact comparison made on the way counts.
    const has = value => !value || values.includes(squash(value)) || seen.includes(squash(value)) || driver.proven(value);
    shown = items.length < MAX_ELEMENTS && items.some(item => item.role === 'button' && !item.disabled && LAST.test(plainName(item.name))) && has(text) && has(title);
  }
  if (!shown) stop('FINAL_UNVERIFIED');
  for (const index of files.keys()) await report.file(index, { preview: 'SHOWN' });
  await report.set({ state: 'SHOWING', file: null, until: new Date(Date.now() + time.look).toISOString(), final: Object.assign(final, { text: text || title ? 'YES' : 'NO', screen: 'SHOWN' }) });
  for (const end = Date.now() + time.look; Date.now() < end; await sleep(Math.min(250, time.look))) { const code = await halted(); if (code) stop(code); }
  await report.set({ state: 'DISCARDING', until: null });
  if ((await driver.call('close_tab', { tabId })).closed !== true) stop('TAB_LEFT_OPEN');
  for (const index of files.keys()) await report.file(index, { discarded: 'TAB_CLOSED' });
}
