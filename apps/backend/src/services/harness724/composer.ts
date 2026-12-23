import { ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { clean, fold, interactive, parse, pause, socialSites } from './discovery';
import type { Found, Item } from './discovery';
import { policyCodes } from './local';
import { ownedTab, profiles } from './workflow';
import type { Mcp } from './workflow';

export type Choice = { name: string; type: string; size: number; sha256: string };
export type Prepared = { status: 'PREPARED' | 'HANDOFF' | 'REFUSED' | 'REVIEW'; reason: string; tab: 'NONE' | 'OPEN' | 'CLOSED' };

// The limits of browser_upload_file in Harness 1.1.0.
const maxFiles = 4;
export const maxBytes = 5 * 1024 * 1024;
const names: Record<string, RegExp> = {
  'image/png': /^[A-Za-z0-9][A-Za-z0-9_-]*\.png$/, 'image/jpeg': /^[A-Za-z0-9][A-Za-z0-9_-]*\.jpe?g$/, 'video/mp4': /^[A-Za-z0-9][A-Za-z0-9_-]*\.mp4$/,
};
const systemSocket = '/Library/Application Support/BrowserAssistants/run/upload.sock';
const maxPolls = 5;
const settleMs = 750;
// Refusals that Harness gives before a file reaches the page. Any other failure is uncertain.
const refusals = [...policyCodes, 'UPLOAD_UNAVAILABLE', 'UPLOAD_DENIED', 'UPLOAD_FILE_INVALID', 'UPLOAD_TARGET_REJECTED',
  'UPLOAD_ACCEPT_MISMATCH', 'STALE_SNAPSHOT', 'STALE_REFERENCE', 'FIELD_NOT_VERIFIED', 'INVALID_ARGUMENTS', 'BROWSER_BUSY'];

export function choices(value: unknown): Choice[] {
  const files = value as Choice[];
  if (!Array.isArray(files) || !files.length || files.length > maxFiles || files.some(file => !file || typeof file.name !== 'string' ||
    file.name.length > 100 || !names[file.type]?.test(file.name) || !Number.isSafeInteger(file.size) || file.size < 8 ||
    !/^[a-f0-9]{64}$/.test(file.sha256)) || new Set(files.map(file => file.name)).size !== files.length ||
    files.reduce((sum, file) => sum + file.size, 0) > maxBytes) throw new Error('MEDIA_INVALID');
  return files.map(({ name, type, size, sha256 }) => ({ name, type, size, sha256 }));
}

// Harness uploads the owner's staged copy by name. It must be the file the person chose in the panel.
// Returns the measured bytes.
export async function checkStaged(files: Choice[]) {
  const folder = join(dirname(dirname(process.env.POSTIZ_HARNESS724_UPLOAD_SOCKET || systemSocket)), 'uploads');
  const copies: Buffer[] = [];
  for (const file of files) {
    const source = await open(join(folder, file.name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      .catch(() => { throw new Error('FILE_NOT_STAGED'); });
    try {
      const info = await source.stat();
      if (!info.isFile() || info.size !== file.size) throw new Error('FILE_DIFFERENT');
      const bytes = await source.readFile();
      if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error('FILE_DIFFERENT');
      copies.push(bytes);
    } finally {
      await source.close();
    }
  }
  return copies;
}

// The test composer's address, when the operator configured one. Only this computer is accepted.
export function testComposer() {
  const base = process.env.POSTIZ_HARNESS724_TEST_COMPOSER;
  if (base && !/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(base)) throw new ServiceUnavailableException('Test composer address invalid');
  return base || undefined;
}

// With a test composer, every address leads to the fictional site on this computer.
// Its pages are read as the site they stand for, and any other page as an unknown one.
export function onLoopback(base: string, call: Mcp): Mcp {
  const sites = [...socialSites].map(([platform, site]) => ({ local: base + '/' + platform + '/', real: new URL(site.url).origin + '/' }));
  const real = (value: unknown) => {
    const address = String(value);
    if (address.startsWith(base + '/composer/')) return address;
    const site = sites.find(item => address.startsWith(item.local));
    return site ? site.real + address.slice(site.local.length) : 'https://harness724.invalid/';
  };
  return async (tool, args) => {
    let { url } = args;
    if (tool === 'new_tab' && !String(url).startsWith(base + '/composer/')) {
      const site = sites.find(item => String(url).startsWith(item.real));
      if (!site) throw Object.assign(new Error('MCP_REFUSED'), { code: 'DOMAIN_DENIED' });
      url = site.local + String(url).slice(site.real.length);
    }
    const reply = await call(tool, tool === 'new_tab' ? { ...args, url } : args);
    return { ...reply, ...(reply.url === undefined ? {} : { url: real(reply.url) }),
      ...(Array.isArray(reply.elements) ? { elements: (reply.elements as Item[]).map(item => item.href ? { ...item, href: real(item.href) } : item) } : {}) };
  };
}

function sameAddress(actual: unknown, expected: string) {
  try {
    const [a, b] = [new URL(String(actual)), new URL(expected)];
    const path = (url: URL) => decodeURIComponent(url.pathname).replace(/\/$/, '').toLowerCase();
    return a.origin === b.origin && path(a) === path(b) && a.searchParams.getAll('id').join() === b.searchParams.getAll('id').join();
  } catch {
    return false;
  }
}

const accepts = (item: Item, files: Choice[]) => {
  const rules = (item.accept ?? '').toLowerCase().split(',').map(rule => rule.trim()).filter(Boolean);
  return rules.length > 0 && (files.length === 1 || item.multiple === true) && files.every(file =>
    rules.some(rule => rule === file.type || rule === file.type.split('/')[0] + '/*' || file.name.endsWith(rule)));
};

const failure = (error: unknown) => (error as { code?: string }).code ?? '';

// Puts one file into a site's own composer dialog and stops at the preview it shows
// before sharing. The signed-in account is read from the site's own profile link, on
// its settings page first and again beside the dialog. Settings pages have a file field
// for the profile picture, so a file only ever goes to the new field in the dialog.
// The only presses are the controls that open the dialog. Next and Share are never pressed.
export async function preview(target: Found & { platform: string; profile: string }, files: Choice[], call: Mcp, wait = pause): Promise<Prepared> {
  const { platform, profile } = target;
  const recipe = socialSites.get(platform)!.composer!;
  const result = (status: Prepared['status'], reason: string, tab: Prepared['tab']): Prepared => ({ status, reason, tab });
  const health = await call('health', {});
  if (!(await profiles(async () => health)).includes(profile)) return result('REFUSED', 'PROFILE_NOT_LISTED', 'NONE');
  if (!interactive(health, profile)) return result('REFUSED', 'UPLOAD_NOT_PERMITTED', 'NONE');

  type Tab = ReturnType<typeof ownedTab>;
  const enter = async (url: string) => ownedTab(await call('new_tab', { profile, url, active: false }), profile);
  const leave = async (tab: Tab) => call('close_tab', { profile, tabId: tab.tabId }).then(reply => reply.closed === true, () => false);
  const look = async (tab: Tab) => {
    const page = await call('snapshot', { profile, tabId: tab.tabId, maxChars: 100, maxElements: 500 });
    if (page.profile !== profile || page.browserId !== tab.browserId || page.connectionId !== tab.connectionId) throw new Error('TAB_UNVERIFIED');
    const items = Array.isArray(page.elements) ? page.elements as Item[] : [];
    const own = parse(platform, { lines: [], items, cut: false, textCut: false, latest: [] }).found;
    return { items, url: new URL(String(page.url)), snapshotId: page.snapshotId,
      identity: own.length !== 1 ? 'IDENTITY_UNKNOWN' : own[0].target === target.target ? null : 'IDENTITY_MISMATCH' };
  };
  // A fresh load of the settings page shows which account this Chrome profile uses right now.
  const signedIn = async (): Promise<Prepared | null> => {
    const tab = await enter(recipe.account);
    let reason: string | null = null;
    for (let poll = 1; poll <= maxPolls; poll++) {
      const { url, identity } = await look(tab);
      reason = sameAddress(url, recipe.account) ? identity : /login/.test(url.pathname) ? 'LOGIN_REQUIRED' : 'TARGET_PAGE_MISMATCH';
      if (!reason || reason === 'IDENTITY_MISMATCH' || reason === 'LOGIN_REQUIRED') break;
      await wait(settleMs);
    }
    const closed = await leave(tab);
    return reason ? result('REFUSED', reason, closed ? 'CLOSED' : 'OPEN') : closed ? null : result('REFUSED', 'TAB_NOT_CLOSED', 'OPEN');
  };

  let tab: Tab;
  try {
    const refused = await signedIn();
    if (refused) return refused;
    tab = await enter(recipe.url);
  } catch (error) {
    return result('REVIEW', policyCodes.includes(failure(error)) ? 'SITE_POLICY_DENIED' : 'TAB_OUTCOME_UNCERTAIN', 'OPEN');
  }
  const refuse = async (reason: string) => result('REFUSED', reason, await leave(tab) ? 'CLOSED' : 'OPEN');
  const here = (url: URL) => url.origin === new URL(recipe.url).origin && recipe.paths.test(url.pathname);
  const named = (items: Item[], rule: RegExp) => items.filter(item => rule.test(fold(clean(item.name))));
  const key = (item: Item) => [item.role, clean(item.name), item.href].join('\n');
  const field = ({ items }: { items: Item[] }) => {
    const dialogs = items.filter(item => item.role === 'dialog');
    if (dialogs.length !== 1 || !named(dialogs, recipe.dialog).length) return undefined;
    // Harness does not say what a field belongs to. So it must be the page's only one, and the page had none before.
    const inputs = items.filter(item => item.uploadTarget === true);
    if (items.indexOf(inputs[0]) < items.indexOf(dialogs[0]) || inputs[0].disabled || !inputs[0].ref) return undefined;
    // The composer takes pictures and videos. A field for pictures alone is something else.
    return inputs.length === 1 && accepts(inputs[0], files) && /video\//.test(inputs[0].accept ?? '') ? inputs[0] : undefined;
  };

  let seen: Awaited<ReturnType<typeof look>>;
  let input: Item | undefined;
  try {
    for (let poll = 1; ; poll++) {
      seen = await look(tab);
      if ((here(seen.url) && seen.identity !== 'IDENTITY_UNKNOWN') || poll === maxPolls) break;
      await wait(settleMs);
    }
    if (!here(seen.url)) return await refuse('TARGET_PAGE_MISMATCH');
    if (seen.identity) return await refuse(seen.identity);
    if (seen.items.some(item => item.role === 'dialog')) return await refuse('COMPOSER_BLOCKED');
    // A chat or picture field on the page could take the file instead of the composer.
    if (seen.items.some(item => item.uploadTarget === true)) return await refuse('OTHER_FILE_FIELD');
    let earlier = new Set<string>();
    for (const rule of recipe.open) {
      const controls = named(seen.items, rule).filter(item => ['link', 'button', 'menuitem'].includes(item.role ?? '') && !item.disabled && item.ref &&
        !earlier.has(key(item)) && (!item.href || (item.href.includes('#') && sameAddress(item.href, seen.url.href))));
      if (controls.length !== 1) return await refuse('COMPOSER_UNKNOWN');
      earlier = new Set(seen.items.map(key));
      try {
        await call('click', { profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: controls[0].ref });
      } catch (error) {
        const code = failure(error);
        return refusals.includes(code) ? await refuse(code) : result('REVIEW', 'PRESS_UNCERTAIN', 'OPEN');
      }
      for (let poll = 1; poll <= maxPolls; poll++) {
        await wait(settleMs);
        seen = await look(tab);
        if (!here(seen.url)) return await refuse('TARGET_PAGE_MISMATCH');
        input = field(seen);
        if (input || named(seen.items, recipe.open.at(-1)!).some(item => !earlier.has(key(item)))) break;
      }
      if (input) break;
    }
    if (!input) return await refuse('FILE_INPUT_UNKNOWN');
    if (seen.identity === 'IDENTITY_UNKNOWN') {
      // An open dialog can hide the profile link, so the account is read once more from the settings page.
      const refused = await signedIn();
      if (refused) return { ...refused, tab: await leave(tab) ? refused.tab : 'OPEN' };
    } else {
      await wait(settleMs);
    }
    // The dialog can still have been loading, so its field has to be the only one a second time.
    seen = await look(tab);
    input = here(seen.url) ? field(seen) : undefined;
    if (!input) return await refuse('FILE_INPUT_UNKNOWN');
    if (seen.identity === 'IDENTITY_MISMATCH') return await refuse(seen.identity);
  } catch {
    return result('REVIEW', 'TAB_UNVERIFIED', 'OPEN');
  }

  try {
    const reply = await call('upload_file', { profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: input.ref,
      files: files.map(file => file.name), operationId: randomUUID() });
    // The dialog replaces its field after a choice, so the preview is the proof and not the field.
    if (reply.assigned !== true || reply.fileCount !== files.length) throw new Error('UPLOAD_UNCERTAIN');
  } catch (error) {
    return refusals.includes(failure(error)) ? refuse(failure(error)) : result('REVIEW', 'UPLOAD_UNCERTAIN', 'OPEN');
  }
  try {
    for (let poll = 1; poll <= maxPolls; poll++) {
      await wait(settleMs);
      seen = await look(tab);
      const shown = named(seen.items.filter(item => item.role === 'dialog'), recipe.preview);
      // The feed behind the dialog can have arrows with the same name.
      const head = shown.length === 1 ? seen.items.slice(seen.items.indexOf(shown[0]) + 1).slice(0, 10) : [];
      if (here(seen.url) && seen.identity !== 'IDENTITY_MISMATCH' && named(head, recipe.next).length > 0) {
        return result('PREPARED', 'PREVIEW_READY', 'OPEN');
      }
    }
  } catch { /* The file was given to the page, but the page no longer proves the preview. */ }
  return result('REVIEW', 'PREVIEW_UNVERIFIED', 'OPEN');
}

// Opens a chosen target for the owner in a background tab that stays open. On a real
// site it only checks the target's own page: which composer opens there, for whom it
// would post and what a chosen file triggers are unknown, so no file is given to it.
// The test composer names its active account, and gets the files only if that is the
// target. Nothing here can press, type, publish, schedule, save or switch an account.
export async function prepare(target: Found & { platform: string; profile: string }, files: Choice[], call: Mcp,
  test?: string, wait = pause): Promise<Prepared> {
  const site = socialSites.get(target.platform)!;
  const home = site.home?.(target.target);
  if (!home) return { status: 'REFUSED', reason: 'TARGET_ADDRESS_UNKNOWN', tab: 'NONE' };
  const { profile } = target;
  const health = await call('health', {});
  if (!(await profiles(async () => health)).includes(profile)) return { status: 'REFUSED', reason: 'PROFILE_NOT_LISTED', tab: 'NONE' };
  if (test && !interactive(health, profile)) return { status: 'REFUSED', reason: 'UPLOAD_NOT_PERMITTED', tab: 'NONE' };
  const address = test ? test + '/composer/' + target.platform : home;

  let tab: ReturnType<typeof ownedTab>;
  try {
    tab = ownedTab(await call('new_tab', { profile, url: address, active: false }), profile);
  } catch (error) {
    // Harness can refuse after the tab opened, so this never says that nothing happened.
    return { status: 'REVIEW', reason: policyCodes.includes((error as { code?: string }).code ?? '') ? 'SITE_POLICY_DENIED' : 'TAB_OUTCOME_UNCERTAIN', tab: 'OPEN' };
  }
  // Nothing was given to the page yet, so its tab can go.
  const refuse = async (reason: string): Promise<Prepared> => {
    const closed = await call('close_tab', { profile, tabId: tab.tabId }).then(reply => reply.closed === true, () => false);
    return { status: 'REFUSED', reason, tab: closed ? 'CLOSED' : 'OPEN' };
  };
  const samePage = (address: unknown) => {
    const url = new URL(String(address));
    return url.origin === new URL(home).origin && site.identify(url)?.target === target.target;
  };
  const look = async () => {
    const page = await call('snapshot', { profile, tabId: tab.tabId, maxChars: 40000, maxElements: 500 });
    if (page.profile !== profile || page.browserId !== tab.browserId || page.connectionId !== tab.connectionId) throw new Error('TAB_UNVERIFIED');
    const items = Array.isArray(page.elements) ? page.elements as Item[] : [];
    const active = items.filter(item => /^Active account: /.test(clean(item.name)));
    return { page, items, // A site may lead its own administrators to another page of the same target.
      here: sameAddress(page.url, address) || (!test && samePage(page.url)),
      identity: active.length !== 1 ? 'IDENTITY_UNKNOWN'
        : clean(active[0].name) === 'Active account: ' + target.label && sameAddress(active[0].href, home) ? null : 'IDENTITY_MISMATCH' };
  };

  let input: Item;
  let seen: Awaited<ReturnType<typeof look>>;
  try {
    for (let poll = 1; ; poll++) {
      seen = await look();
      if ((seen.here && (!test || seen.identity !== 'IDENTITY_UNKNOWN')) || poll === maxPolls) break;
      await wait(settleMs);
    }
    if (!seen.here) return await refuse('TARGET_PAGE_MISMATCH');
    if (!test) return { status: 'HANDOFF', reason: site.autosaves ? 'DRAFT_AUTOSAVE' : 'COMPOSER_UNKNOWN', tab: 'OPEN' };
    if (seen.identity) return await refuse(seen.identity);
    const inputs = seen.items.filter(item => item.uploadTarget === true && !item.disabled);
    if (inputs.length !== 1 || !inputs[0].ref || !accepts(inputs[0], files)) return await refuse('FILE_INPUT_UNKNOWN');
    [input] = inputs;
  } catch {
    // The tab may not be ours any more. It is left alone.
    return { status: 'REVIEW', reason: 'TAB_UNVERIFIED', tab: 'OPEN' };
  }

  try {
    const reply = await call('upload_file', { profile, tabId: tab.tabId, snapshotId: seen.page.snapshotId, ref: input.ref,
      files: files.map(file => file.name), operationId: randomUUID() });
    if (reply.assigned !== true || reply.fileCount !== files.length || reply.selectionRetained !== true) throw new Error('UPLOAD_UNCERTAIN');
  } catch (error) {
    const { code = '' } = error as { code?: string };
    return refusals.includes(code) ? refuse(code) : { status: 'REVIEW', reason: 'UPLOAD_UNCERTAIN', tab: 'OPEN' };
  }
  try {
    for (let poll = 1; ; poll++) {
      seen = await look();
      const shown = seen.items.map(item => clean(item.name));
      if (seen.here && !seen.identity && files.every(file => shown.filter(name => name === 'Preview: ' + file.name).length === 1)) {
        return { status: 'PREPARED', reason: 'FILES_ATTACHED', tab: 'OPEN' };
      }
      if (poll === maxPolls) break;
      await wait(settleMs);
    }
  } catch { /* The files were assigned, but the page no longer proves it. */ }
  return { status: 'REVIEW', reason: 'PREVIEW_UNVERIFIED', tab: 'OPEN' };
}
