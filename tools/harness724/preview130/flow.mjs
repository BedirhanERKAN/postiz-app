// One preview in the Instagram composer, step by step, over an open Harness session.
// Nothing here can press Next or Share, type, save, schedule or open another site.
// Every file is given to the page at most once, and an unclear answer is never repeated.
import { randomUUID } from 'node:crypto';
import { CODE } from './ipc.mjs';

export const ORIGIN = 'https://www.instagram.com';
export const RELEASE = '1.3.0';
const HOME = ORIGIN + '/', SETTINGS = ORIGIN + '/accounts/edit/';
const MAX_ELEMENTS = 500;
// The names Harness itself accepts for a preview-only session, in this order.
const CREATE = ['yeni gonderi', 'new post', 'olustur', 'create'], POST = ['gonderi', 'post'];
const CLOSE = ['kapat', 'close'], DISCARD = ['sil', 'discard', 'at'];
const COMPOSER = /^(?:create new post|yeni gonderi olustur)/, CROP = /^(?:crop|kirp)/, NEXT = ['next', 'ileri'], PROFILE = ['profil', 'profile'];
// Answers Harness gives before the page can have received a file. Anything else is uncertain.
const REFUSALS = ['DOMAIN_DENIED', 'READ_ONLY', 'PROFILE_DISABLED', 'PREVIEW_ONLY', 'LEASE_DENIED', 'LEASE_USED', 'ACCOUNT_NOT_VERIFIED', 'UPLOAD_DENIED',
  'UPLOAD_FILE_INVALID', 'UPLOAD_TARGET_REJECTED', 'UPLOAD_ACCEPT_MISMATCH', 'UPLOAD_EXPIRED', 'STALE_SNAPSHOT', 'STALE_REFERENCE', 'INVALID_ARGUMENTS', 'BROWSER_BUSY'];
// Used only when the clip's own colours are unknown. Harness needs some; seeing them proves nothing.
const NO_COLORS = ['#ff00ff', '#00ff00'];

export class Stop extends Error {}
export const stop = code => { throw new Stop(code); };
export const codeOf = error => CODE.test(error?.code ?? '') ? error.code : error instanceof Stop && CODE.test(error.message) ? error.message : 'HARNESS_ERROR';

// Reads names like Harness does: "Gönderi Gönderi", an icon and its text, is one name.
export function plainName(value) {
  const name = String(value ?? '').normalize('NFKD').toLowerCase().replaceAll('ı', 'i').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();
  const half = name.length / 2;
  return name && Number.isInteger(half) && name.slice(0, half) === name.slice(half) ? name.slice(0, half) : name;
}
const pressable = item => ['button', 'link'].includes(item.role) && !item.disabled && item.ref;
const named = (items, names) => items.filter(item => names.includes(plainName(item.name)));
const dialogs = items => items.filter(item => ['dialog', 'alertdialog'].includes(item.role));
const fields = items => items.filter(item => item.uploadTarget === true);

export const sameScope = (scope, { profile, account, files }) => scope?.profile === profile && scope.origin === ORIGIN && scope.account === account && scope.minutes === 10 &&
  typeof scope.requestId === 'string' && typeof scope.session === 'string' && Object.keys(scope.files ?? {}).length === files.length && files.every(file => scope.files[file.name] === file.sha256);

// `ledger` is what the cleanup needs to know: tabs opened and the permission asked for.
// call(tool, args) reaches Harness, report writes status.json, approval(scope) tells the owner.
// foreground(action, tabId, url) is optional: it shows our own video tab once, see foreground.mjs.
export async function preview({ request, call, report, ledger, approval, halted, time, foreground = null }) {
  const { profile, account, files } = request, own = `${ORIGIN}/${account}/`;
  const pause = async ms => { for (const end = Date.now() + ms; ;) { const code = await halted(); if (code) stop(code); const left = end - Date.now(); if (left <= 0) return; await new Promise(done => setTimeout(done, Math.min(left, 250))); } };
  const until = ms => new Date(Date.now() + ms).toISOString();

  async function enter(url) {
    await pause(0);
    ledger.opening = true; await ledger.save(); // A tab may exist even if no answer comes.
    const tab = await call('new_tab', { profile, url, active: false });
    if (!Number.isSafeInteger(tab.tabId) || tab.owned !== true || tab.profile !== profile) stop('TAB_UNVERIFIED');
    ledger.tabs.push(tab.tabId); await ledger.save();
    await report.set({ cleanup: { ...report.status.cleanup, tabs: 'OPEN' } });
    return tab;
  }
  async function leave(tab) {
    const reply = await call('close_tab', { profile, tabId: tab.tabId });
    if (reply.closed !== true) stop('TAB_LEFT_OPEN');
    ledger.tabs = ledger.tabs.filter(id => id !== tab.tabId); await ledger.save();
  }
  async function look(tab) {
    const page = await call('snapshot', { profile, tabId: tab.tabId, maxChars: 100, maxElements: MAX_ELEMENTS });
    if (page.profile !== profile || page.browserId !== tab.browserId || page.connectionId !== tab.connectionId) stop('TAB_UNVERIFIED');
    const items = Array.isArray(page.elements) ? page.elements : [], links = named(items, PROFILE).filter(item => item.href);
    let url; try { url = new URL(page.url); } catch { stop('TAB_UNVERIFIED'); }
    return { items, url, snapshotId: page.snapshotId, cut: items.length >= MAX_ELEMENTS,
      identity: !links.length ? 'IDENTITY_UNKNOWN' : links.every(link => link.href === own) ? null : 'IDENTITY_MISMATCH' };
  }
  // What Harness says about the tab now, and only if it is still the very tab this session opened.
  async function mine(tab) {
    const now = await call('get_state', { profile, tabId: tab.tabId });
    return now.tabId === tab.tabId && now.owned === true && now.profile === profile && now.browserId === tab.browserId && now.connectionId === tab.connectionId && URL.canParse(now.url) ? now : null;
  }
  const atHome = ({ url }) => url.origin === ORIGIN && (url.pathname === '/' || /^\/create\/[a-z]+\/?$/.test(url.pathname));
  const press = (tab, seen, item) => call('click', { profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: item.ref });

  // A fresh load of the settings page names the account this Chrome profile uses right now.
  // With `find`, macOS must also find this tab by its number: better to fail here than with a file in the page.
  async function identify(find = false) {
    await report.set({ state: 'CHECKING_ACCOUNT', until: null });
    const tab = await enter(SETTINGS);
    let reason;
    for (let poll = 0; poll < time.polls; poll++) {
      const { url, identity } = await look(tab);
      reason = url.origin === ORIGIN && url.pathname === new URL(SETTINGS).pathname ? identity : /login/.test(url.pathname) ? 'LOGIN_REQUIRED' : 'TARGET_PAGE_MISMATCH';
      if (!reason || ['IDENTITY_MISMATCH', 'LOGIN_REQUIRED'].includes(reason)) break;
      await pause(time.settle);
    }
    if (!reason && find) {
      const now = await mine(tab);
      if (!now || await foreground('look', tab.tabId, now.url) !== 'FOUND') reason = 'FOREGROUND_UNAVAILABLE';
    }
    await leave(tab);
    if (reason) stop(reason);
  }

  // The composer's own field, and only if the whole page has no other one.
  function field({ items, cut }, type) {
    const open = dialogs(items), inputs = fields(items);
    if (cut || open.length !== 1 || !COMPOSER.test(plainName(open[0].name)) || inputs.length !== 1 || items.indexOf(inputs[0]) < items.indexOf(open[0])) return null;
    const rules = String(inputs[0].accept ?? '').toLowerCase().split(',').map(rule => rule.trim());
    const takes = kind => rules.some(rule => rule === kind || rule === kind.split('/')[0] + '/*');
    // The composer takes pictures and videos. A field for pictures alone is something else.
    return !inputs[0].disabled && inputs[0].ref && takes(type) && rules.some(rule => rule.startsWith('video/')) ? inputs[0] : null;
  }

  async function compose(type) {
    const tab = await enter(HOME);
    let seen;
    for (let poll = 0; poll < time.polls; poll++) {
      seen = await look(tab);
      if (atHome(seen) && seen.identity !== 'IDENTITY_UNKNOWN') break;
      await pause(time.settle);
    }
    if (!atHome(seen)) stop('TARGET_PAGE_MISMATCH');
    if (seen.identity) stop(seen.identity);
    if (dialogs(seen.items).length) stop('COMPOSER_BLOCKED');
    // A chat or picture field on the page could take the file instead of the composer.
    if (fields(seen.items).length) stop('OTHER_FILE_FIELD');
    const entries = names => named(seen.items, names).filter(item => pressable(item) && (item.href === undefined || new URL(item.href).origin === ORIGIN && new URL(item.href).pathname === '/'));
    let input = null;
    for (const names of [CREATE, POST]) {
      const found = entries(names);
      if (names === CREATE && !found.length) continue; // Some layouts show the second entry at once.
      if (found.length !== 1) stop('COMPOSER_UNKNOWN');
      await pause(0);
      await press(tab, seen, found[0]);
      for (let poll = 0; poll < time.polls; poll++) {
        await pause(time.settle);
        seen = await look(tab);
        if (!atHome(seen)) stop('TARGET_PAGE_MISMATCH');
        input = field(seen, type);
        if (input || (names === CREATE && !dialogs(seen.items).length && entries(POST).length)) break;
      }
      if (input) break;
    }
    if (!input) stop('FILE_INPUT_UNKNOWN');
    // The dialog can still be loading, so its field has to be the only one a second time.
    await pause(time.settle);
    seen = await look(tab);
    input = atHome(seen) ? field(seen, type) : null;
    if (!input) stop('FILE_INPUT_UNKNOWN');
    if (seen.identity === 'IDENTITY_MISMATCH') stop(seen.identity);
    return { tab, seen, input };
  }

  const cropped = ({ items, identity, url }) => {
    const open = dialogs(items);
    return atHome({ url }) && identity !== 'IDENTITY_MISMATCH' && open.length === 1 && CROP.test(plainName(open[0].name)) &&
      named(items.slice(items.indexOf(open[0])), NEXT).length > 0;
  };
  async function shown(tab) {
    for (let poll = 0; poll < time.polls; poll++) {
      await pause(time.settle);
      if (cropped(await look(tab))) return true;
    }
    return false;
  }

  // Shows our video tab, once. Everything is proven right before it, by Harness: the permission is ours and
  // active, the preview is open under the approved account, and the tab is the one this session opened.
  async function bring(tab, raising) {
    const lease = await call('upload_lease', { action: 'status' });
    if (lease.state !== 'active' || !lease.requestId || lease.requestId !== ledger.lease.requestId || lease.profile !== profile || lease.origin !== ORIGIN || lease.account !== account) return false;
    if (!cropped(await look(tab))) return false;
    const before = await mine(tab);
    if (!before || !atHome({ url: new URL(before.url) })) return false;
    await pause(0);
    raising(); // Whatever comes back, the owner's window is never changed a second time.
    if (await foreground('show', tab.tabId, before.url) !== 'SHOWN') return false;
    const after = await mine(tab);
    return after?.active === true && after.url === before.url;
  }

  // Harness itself presses the exact Reels notice, at most once for each tab, and watches the clip.
  async function watch(tab, index, colors) {
    let notice = null, raised = !foreground, reply;
    for (const end = Date.now() + time.tab; ;) {
      reply = await call('preview_video', { profile, tabId: tab.tabId, colors: colors ?? NO_COLORS });
      if (notice !== 'confirmed') notice = ['absent', 'confirmed', 'still_open'].includes(reply.notice) ? reply.notice : null;
      const reason = String(reply.playback?.reason ?? 'unknown').replace(/[^a-z_]/g, '').slice(0, 40);
      const { frames, advancedMs, clockMs } = reply.playback ?? {};
      const moved = frames >= 10 && advancedMs >= 1000 && clockMs >= 1000;
      const playback = colors ? reply.playing === true ? 'PROVEN' : 'NOT_PROVEN' : moved ? 'MOVING' : 'NOT_PROVEN';
      await report.file(index, { notice, playback, playbackReason: playback === 'PROVEN' ? null : reason });
      // A tab in the background shows no video. Harness just checked the account link in it.
      if (notice === 'still_open' || playback !== 'NOT_PROVEN' || !['tab_hidden', 'not_loaded'].includes(reason) || Date.now() >= end) return playback;
      if (!raised && reason === 'tab_hidden' && await bring(tab, () => { raised = true; })) { await pause(time.settle); continue; }
      // Not shown, or covered again: from here on only the owner can bring it to the front.
      if (report.status.state !== 'AWAITING_TAB') await report.set({ state: 'AWAITING_TAB', until: new Date(end).toISOString() });
      await pause(time.tabPoll);
    }
  }

  // Closes the composer and confirms "discard". The tab is closed afterwards in any case.
  async function discard(tab, index) {
    await report.set({ state: 'DISCARDING', until: null });
    let gone = false;
    const wait = () => new Promise(done => setTimeout(done, time.settle)); // Not stopped by a cancel.
    try {
      let seen = await look(tab);
      const close = named(seen.items, CLOSE).filter(item => pressable(item) && item.href === undefined);
      if (close.length === 1) {
        await press(tab, seen, close[0]);
        let drop = [];
        for (let poll = 0; poll < time.polls && drop.length !== 1; poll++) {
          await wait();
          seen = await look(tab);
          drop = dialogs(seen.items).length ? named(seen.items, DISCARD).filter(item => pressable(item) && item.href === undefined) : [];
        }
        if (drop.length === 1) {
          await press(tab, seen, drop[0]);
          for (let poll = 0, clear = 0; poll < time.polls && clear < 2; poll++) {
            await wait();
            seen = await look(tab);
            clear = atHome(seen) && !dialogs(seen.items).length && !fields(seen.items).length ? clear + 1 : 0;
            gone = clear === 2;
          }
        }
      }
    } catch { /* The page could not be read or pressed. Closing its tab is left. */ }
    await leave(tab);
    await report.file(index, { discarded: gone ? 'CONFIRMED' : 'TAB_CLOSED' });
    return gone;
  }

  const health = await call('health', {}).catch(() => stop('HARNESS_UNAVAILABLE'));
  if (health.server !== 'browser-assistants' || health.version !== RELEASE) stop('HARNESS_VERSION');
  if (!Array.isArray(health.profiles) || health.profiles.filter(name => name === profile).length !== 1) stop('PROFILE_NOT_LISTED');
  const browser = health.browsers?.find(item => item.browserName === profile), rules = health.profilePolicies?.[profile];
  if (browser?.versionMatchesServer !== true || !['upload-lease-v1', 'preview-video-v1'].every(name => browser.capabilities?.includes(name))) stop('HARNESS_VERSION');
  if (rules?.disabled !== false || rules.accessMode !== 'etkileşim') stop('PROFILE_READ_ONLY');

  // Before the owner is asked: a wrong account never reaches the approval.
  await identify(Boolean(foreground) && files.some(file => file.type === 'video/mp4'));
  await pause(0);
  ledger.lease = { requested: true, requestId: null }; await ledger.save();
  let answer;
  try { answer = await call('upload_lease', { action: 'request', profile, origin: ORIGIN, account, files: Object.fromEntries(files.map(file => [file.name, file.sha256])) }); }
  catch (error) {
    // A clear refusal leaves no permission. Any other failure is followed up by the cleanup.
    if (['LEASE_BUSY', 'LEASE_DENIED', 'LEASE_INVALID', 'UPLOAD_FILE_INVALID', 'UPLOAD_DENIED', 'INVALID_ARGUMENTS'].includes(error.code)) { ledger.lease = { requested: false, requestId: null }; await ledger.save(); }
    throw error;
  }
  ledger.lease.requestId = typeof answer.scope?.requestId === 'string' ? answer.scope.requestId : null; await ledger.save();
  if (answer.state !== 'pending' || !sameScope(answer.scope, request)) stop('APPROVAL_SCOPE');
  const allowed = Math.min(Number(answer.approvalMs) || 0, 180_000);
  await report.set({ state: 'AWAITING_APPROVAL', until: until(allowed), cleanup: { ...report.status.cleanup, lease: 'OPEN' } });
  approval(answer.scope, allowed);
  for (const end = Date.now() + allowed + 5000; ;) {
    await pause(0);
    const reply = await call('upload_lease', { action: 'wait', timeoutMs: time.approval });
    if (reply.state === 'active') break;
    if (reply.state !== 'pending' || Date.now() > end) stop(reply.reason === 'approval_rejected' ? 'APPROVAL_SCOPE' : 'APPROVAL_NOT_GIVEN');
  }

  for (const [index, file] of files.entries()) {
    await report.set({ file: index });
    if (index > 0) {
      // Do not reuse a stale composer, nor replay a possibly attached file.
      if (ledger.tabs.length) stop('TAB_LEFT_OPEN');
      await pause(time.settle * 2);
      const tabs = await call('list_tabs', { profile });
      if (!Array.isArray(tabs?.tabs)) stop('TAB_UNVERIFIED');
    }
    await identify(); // Fresh for each file. Harness checks the account link again as it hands the file over.
    await report.set({ state: 'OPENING' });
    const { tab, seen, input } = await compose(file.type);
    await pause(0);
    await report.set({ state: 'ATTACHING' });
    try {
      let reply;
      // Recorded first: if this process dies now, the status must not say that nothing was given.
      await report.file(index, { attached: 'UNCERTAIN' });
      try { reply = await call('upload_file', { profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: input.ref, files: [file.name], operationId: randomUUID() }); }
      catch (error) {
        if (!REFUSALS.includes(error.code)) stop('UPLOAD_UNCERTAIN');
        await report.file(index, { attached: 'NO' });
        throw error;
      }
      // Instagram replaces the field after a choice, so the preview is the proof and not the field.
      if (reply.assigned !== true || reply.fileCount !== 1) stop('UPLOAD_UNCERTAIN');
      await report.file(index, { attached: 'YES' });

      let proven = true;
      if (file.type === 'video/mp4') {
        await pause(time.settle * 2); // The notice and the clip need a moment to appear.
        proven = await watch(tab, index, file.colors) !== 'NOT_PROVEN';
      }
      if (!await shown(tab)) stop('PREVIEW_UNVERIFIED');
      await report.file(index, { preview: 'SHOWN' });
      await report.set({ state: 'SHOWING', until: until(time.look) });
      await pause(time.look);
      if (!proven) stop('PLAYBACK_NOT_PROVEN');
    } catch (error) {
      // An error on the way out must not hide the first one. The cleanup reports the tab.
      if (report.status.files[index].attached !== 'NO') await discard(tab, index).catch(() => {});
      throw error;
    }
    if (!await discard(tab, index)) stop('DISCARD_UNVERIFIED');
  }
}

// Closes what this session opened and proves that its permission is over. Used after every
// job, and by the guard when the bridge itself was killed. It never throws.
export async function windDown({ session, profile, ledger, leaseStatus, pauseMs = 300 }) {
  const quiet = promise => promise.catch(() => null);
  let tabs = 'NONE';
  if (ledger.opening) {
    const listed = async () => { const reply = await quiet(session.call('list_tabs', { profile })); return Array.isArray(reply?.tabs) ? reply.tabs.map(tab => tab.tabId) : null; };
    const before = await listed(), open = new Set([...ledger.tabs, ...before ?? []]);
    for (const tabId of open) if ((await quiet(session.call('close_tab', { profile, tabId })))?.closed === true) open.delete(tabId);
    const after = await listed();
    tabs = !open.size && after?.length === 0 ? 'CLOSED' : 'UNVERIFIED';
  }
  const { requested, requestId } = ledger.lease;
  // Only one permission exists at a time, so another request id also proves that ours is over.
  const over = answer => Boolean(answer) && (answer.state === 'none' || (['pending', 'active'].includes(answer.state) && Boolean(requestId) && Boolean(answer.requestId) && answer.requestId !== requestId));
  let lease = 'NOT_REQUESTED';
  if (requested) {
    const mine = await quiet(session.call('upload_lease', { action: 'status' }));
    // Harness ends any open permission on a normal end, so that is used only while ours is the open one.
    if (mine && requestId && mine.requestId === requestId) await quiet(session.end());
    // Otherwise killing the session is exact: it closes the connection that holds our permission.
    await session.kill();
    lease = 'UNVERIFIED';
    for (let attempt = 0; attempt < 5 && lease !== 'ENDED'; attempt++) {
      if (attempt) await new Promise(done => setTimeout(done, pauseMs));
      if (over(await quiet(leaseStatus()))) lease = 'ENDED';
    }
  } else await session.kill();
  return { tabs, lease };
}

// The first unproven thing wins over a good result, and a file that was given is never "refused".
export function conclude(status, reason, cleanup) {
  const text = status.final?.text ?? 'NO';
  const given = text !== 'NO' || status.files.some(file => file.attached !== 'NO'), unclear = text === 'UNCERTAIN' || status.files.some(file => file.attached === 'UNCERTAIN');
  const stopped = ['CANCELLED_BY_PANEL', 'CANCELLED_BY_OWNER'].includes(reason);
  const left = cleanup.tabs === 'UNVERIFIED' ? 'TAB_LEFT_OPEN' : cleanup.lease === 'UNVERIFIED' ? 'LEASE_END_UNVERIFIED' : null;
  if (!reason && !left) return { outcome: 'PREVIEWED', reason: null };
  if (left || unclear) return { outcome: 'REVIEW', reason: reason && !stopped ? reason : left ?? 'UPLOAD_UNCERTAIN' };
  return { outcome: stopped ? 'CANCELLED' : given ? 'REVIEW' : 'REFUSED', reason };
}
