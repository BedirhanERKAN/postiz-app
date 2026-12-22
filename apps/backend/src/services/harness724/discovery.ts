import { digest, ownedTab, profiles } from './workflow';
import type { Mcp } from './workflow';
import { policyCodes } from './local';

type Item = { role?: string; name?: string; type?: string; href?: string };
type Page = { lines: string[]; items: Item[]; cut: boolean; textCut: boolean };
export type Found = { target: string; label: string; handle: string };
type Entry = Found & { at: number; size: number };
type View = {
  recognised: boolean; found: Found[]; total: number | null;
  collapsed: boolean; cut: boolean; ambiguous: number; unidentified: number; unproven: number;
};
export type Reading = {
  status: 'COMPLETE' | 'PARTIAL' | 'BLOCKED'; parent: string | null;
  targets: Found[]; total: number | null; gaps: string[];
};
type Site = {
  url: string;
  // Postiz channel types that publish to this kind of target.
  providers: string[];
  // Headings that open the managed list, and lines that end it, compared after fold().
  start?: string; stop?: string;
  // A whole line that only a managed entry carries. Suggested pages have Like, Follow or Message instead.
  proof?: RegExp;
  lazy?: boolean;
  // Ids here are the ones Postiz stores, so a different id is a different account.
  sameIds?: boolean;
  read?: 'links' | 'handles';
  identify: (url: URL) => { target: string; handle: string } | null;
};

// İ, ı and accented letters compare equal to their plain forms.
export const fold = (value: string) => value.normalize('NFKD').toLowerCase().replace(/ı/g, 'i').replace(/\p{M}/gu, '');
const clean = (value: unknown) => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
const byId = (id: string, handle = '') => ({ target: 'id:' + id, handle });
const byHandle = (handle: string) => ({ target: 'handle:' + handle.toLowerCase(), handle: handle.toLowerCase() });

const facebookPaths = ['pages', 'groups', 'watch', 'marketplace', 'events', 'gaming', 'friends', 'help', 'notifications',
  'messages', 'reel', 'reels', 'stories', 'hashtag', 'login', 'policies', 'business', 'settings', 'bookmarks', 'photo',
  'search', 'memories', 'saved', 'privacy', 'profile.php'];
const instagramPaths = ['explore', 'reels', 'direct', 'accounts', 'stories', 'about', 'legal'];

// Each page is opened by address only. Nothing on it is clicked, so a closed
// menu stays closed and is reported as a gap.
export const socialSites = new Map<string, Site>([
  ['facebook', {
    url: 'https://www.facebook.com/pages/?category=your_pages', providers: ['facebook'], read: 'links', lazy: true,
    start: 'pages you manage|yonettigin(?:iz)? sayfalar',
    stop: 'discover|liked pages|suggested.*|pages you (?:may like|follow)|kesfet|begenilen sayfalar|.*onerilen.*',
    proof: /^(?:create (?:a )?post|promote|switch(?: now)?|manage page|gonderi olustur|one cikar|gecis yap|sayfayi yonet)$/,
    identify: url => {
      const id = url.pathname === '/profile.php' ? url.searchParams.get('id')
        : /^\/(?:pages\/[^/]+\/|[^/]+-)(\d{8,20})\/?$/.exec(url.pathname)?.[1];
      if (id) return /^\d{5,20}$/.test(id) ? byId(id) : null;
      const handle = /^\/([A-Za-z0-9.]{5,50})\/?$/.exec(url.pathname)?.[1];
      return handle && !facebookPaths.includes(handle.toLowerCase()) ? byHandle(handle) : null;
    },
  }],
  ['youtube', {
    url: 'https://www.youtube.com/channel_switcher', providers: ['youtube'], read: 'handles', lazy: true, sameIds: true,
    start: 'your channels|channels|(?:select|choose) a channel|switch account|kanallariniz|kanallarim|kanallar|kanal sec(?:in)?|hesap degistir',
    stop: 'subscriptions|explore|settings|more from youtube|abonelikler|kesfet|ayarlar',
    identify: url => {
      const channel = /^\/channel\/(UC[\w-]{22})\/?$/.exec(url.pathname)?.[1];
      const page = url.searchParams.get('pageid') ?? '';
      return channel ? byId(channel) : /^\d{5,30}$/.test(page) ? { target: 'page:' + page, handle: '' } : null;
    },
  }],
  ['linkedin', {
    url: 'https://www.linkedin.com/feed/', providers: ['linkedin-page'], read: 'links', sameIds: true,
    start: 'my pages|your pages|pages (?:you|i) manage|sayfalarim|sayfalariniz|yonettig(?:im|in|iniz) sayfalar',
    stop: 'recent|groups|events|saved items|discover more|newsletters|start a post|gruplar|etkinlikler|kaydedilen.*|gonderi baslat|daha fazlasini kesfet',
    // Only an administrator is given the admin address of a page.
    identify: url => {
      const slug = /^\/(?:company|showcase)\/([\w%-]{1,100})\/admin(?:\/|$)/.exec(url.pathname)?.[1];
      return !slug ? null : /^\d+$/.test(slug) ? byId(slug) : byHandle(slug);
    },
  }],
  ['instagram', {
    url: 'https://www.instagram.com/', providers: ['instagram', 'instagram-standalone'],
    identify: url => {
      const handle = /^\/([A-Za-z0-9._]{1,30})\/$/.exec(url.pathname)?.[1];
      return handle && !instagramPaths.includes(handle.toLowerCase()) ? byHandle(handle) : null;
    },
  }],
  ['tiktok', {
    url: 'https://www.tiktok.com/', providers: ['tiktok', 'tiktok-business'],
    identify: url => {
      const handle = /^\/@([A-Za-z0-9._]{2,24})\/?$/.exec(url.pathname)?.[1];
      return handle ? byHandle(handle) : null;
    },
  }],
]);

const settleMs = 750;
const maxPolls = 5;
const maxScrolls = 10;
const maxSegments = 4;
const maxElements = 500;
const maxMs = 90 * 1000;
const loginHosts = ['accounts.google.com'];
const permission = /(?:do(?:n['’]?t| not) have (?:permission|access)|not authorized|access denied|isn['’]?t available|yetkiniz yok|izniniz yok|erisim engellendi|kullanilamiyor)/;
const stopWith = (gap: string) => Object.assign(new Error('BLOCKED'), { gap });

function identified(site: Site, item: Item) {
  try {
    const url = new URL(item.href ?? '');
    return url.origin === new URL(site.url).origin ? site.identify(url) : null;
  } catch {
    return null;
  }
}

// "Show all 20 pages" states a total. "Show more" only says that entries are hidden.
function collapsedList(line: string) {
  const text = fold(line);
  if (!/^(?:(?:show|see|view|load) (?:all|more|\d+ more)\b|tumunu (?:gor|goster)|daha fazla|\d+ \S+ tumunu)/.test(text)) return null;
  return { total: /more|daha/.test(text) ? null : amount(/\d[\d.,]*/.exec(text)?.[0]) };
}
const amount = (value?: string) => value ? Number(value.replace(/[.,]/g, '')) : null;

const subscribers = (line = '') => /(?:^|[•·|] ?)[\d.,]+ ?\S* (?:subscribers?|abone)$/.test(fold(line));

function linkEntries(site: Site, { lines, items }: Page) {
  const names = new Map<string, { targets: Map<string, Found>; links: number; foreign: boolean }>();
  for (const item of items) {
    const name = clean(item.name);
    if (!name || !item.href) continue;
    const entry = names.get(name) ?? { targets: new Map(), links: 0, foreign: false };
    names.set(name, entry);
    const identity = identified(site, item);
    entry.links++;
    if (identity) entry.targets.set(identity.target, { ...identity, label: name });
    else entry.foreign = true;
  }
  return [...names].filter(([, { targets }]) => targets.size).map(([name, { targets, links, foreign }]) => {
    const places: { at: number; size: number }[] = [];
    lines.forEach((_, at) => {
      for (let size = 1, text = lines[at]; size <= 8 && text && name.startsWith(text); text += ' ' + lines[at + size], size++) {
        if (text === name) places.push({ at, size });
        if (at + size >= lines.length) break;
      }
    });
    // A snapshot does not say where a link sits. Where the address alone proves
    // nothing, every place with this name must have its own link to one target.
    const certain = !site.proof || (!foreign && (targets.size > 1 || links >= places.length));
    return { targets: [...targets.values()], places, certain };
  });
}

function handleEntries(site: Site, { lines, items }: Page): Entry[] {
  return lines.flatMap((line, index) => {
    const handle = /^@([\p{L}\p{N}_.-]{3,30})(?:\s*[•·|].*)?$/u.exec(line)?.[1].toLowerCase();
    if (!handle || !index || lines[index - 1].startsWith('@')) return [];
    const ids = new Set(items.filter(item => clean(item.name).toLowerCase().split(/[\s•·|]+/).includes('@' + handle))
      .map(item => identified(site, item)?.target).filter(Boolean));
    return [{ target: ids.size === 1 ? [...ids][0]! : 'handle:' + handle, handle, label: lines[index - 1], at: index - 1, size: 2 }];
  });
}

// Reads one list section. An entry needs its own label inside the section and an
// address of the right kind, so posts and suggestions elsewhere never count.
function section(site: Site, page: Page, from: number, total: number | null): View {
  const { lines, items } = page;
  const groups = site.read === 'handles'
    ? handleEntries(site, page).map(entry => ({ targets: [entry as Found], places: [{ at: entry.at, size: entry.size }], certain: true }))
    : linkEntries(site, page);
  const places = new Set(groups.flatMap(group => group.places.map(place => place.at)));
  const covered = new Set(groups.flatMap(group => group.places.flatMap(place => Array.from({ length: place.size }, (_, index) => place.at + index))));
  const headings = new Set(items.filter(item => item.role === 'heading').map(item => clean(item.name)));
  const boundary = new RegExp('^(?:' + site.stop + '|' + site.start + ')\\b[^\\p{L}]*$', 'u');
  let end = from + 1;
  let more: ReturnType<typeof collapsedList> = null;
  for (; end < lines.length; end++) {
    if (covered.has(end)) continue;
    more = collapsedList(lines[end]);
    if (more || headings.has(lines[end]) || boundary.test(fold(lines[end]))) break;
    // In the switcher only a channel's own lines may follow one another.
    if (site.read === 'handles' && !subscribers(lines[end]) && !subscribers(lines[end + 1])) break;
  }
  const inside = (at: number) => at > from && at < end;
  const proven = (at: number, size: number) => {
    if (!site.proof) return true;
    for (let index = at + size; index < end && !places.has(index); index++) if (site.proof.test(fold(lines[index]))) return true;
    return false;
  };
  const view: View = { recognised: true, found: [], total: total ?? more?.total ?? null, collapsed: Boolean(more),
    cut: page.cut || (page.textCut && end === lines.length), ambiguous: 0, unidentified: 0, unproven: 0 };
  for (const group of groups) {
    const here = group.places.filter(place => inside(place.at));
    if (!here.length) continue;
    const valid = here.filter(place => proven(place.at, place.size));
    // Equal labels are only told apart when each one has its own proven place in this list.
    const apart = group.targets.length === 1 || (here.length === group.targets.length && valid.length === here.length &&
      (!site.proof || group.places.length === here.length));
    if (!group.certain || !apart) view.ambiguous += here.length;
    else if (!valid.length) view.unproven++;
    else group.targets.forEach((target, index) =>
      view.found.push({ target: target.target, handle: target.handle, label: lines[here[index].at].slice(0, 200) }));
  }
  if (site.read === 'handles') {
    const counts = lines.slice(from, end).filter(line => subscribers(line)).length;
    view.unidentified = Math.max(0, counts - view.found.length);
  }
  return view;
}

const nothing: View = { recognised: false, found: [], total: null, collapsed: false, cut: false, ambiguous: 0, unidentified: 0, unproven: 0 };

export function parse(platform: string, page: Page): View {
  const site = socialSites.get(platform)!;
  if (!site.read) {
    // The site's own Profile link names the signed-in account. Author links in a feed do not.
    const own = new Map<string, Found>();
    for (const item of page.items) {
      const identity = identified(site, item);
      if (identity && /^(?:.{0,80}(?:profile picture|profil resmi|profil fotografi) )?(?:profile|profil)$/.test(fold(clean(item.name)))) {
        own.set(identity.target, { ...identity, label: identity.handle });
      }
    }
    return { ...nothing, recognised: own.size > 0, found: own.size === 1 ? [...own.values()] : [], ambiguous: own.size > 1 ? own.size : 0 };
  }
  const heading = new RegExp('^(?:' + site.start + ')\\s*[(·:-]?\\s*(\\d[\\d.,]*)?\\)?$');
  const views = page.lines.flatMap((line, index) => {
    const match = heading.exec(fold(line));
    return match ? [section(site, page, index, amount(match[1]))] : [];
  });
  if (!views.length) return nothing;
  // A menu item can repeat the heading, but two headings with content cannot both be the managed list.
  const filled = views.filter(view => view.found.length || view.total !== null || view.collapsed ||
    view.ambiguous || view.unidentified || view.unproven);
  return filled.length > 1 ? { ...nothing, recognised: true, ambiguous: filled.length } : filled[0] ?? views[0];
}

// Reads the targets one exact Chrome profile can see on one platform. It opens
// its own background tab, never clicks, types or navigates, and closes the tab.
export async function discover(platform: string, profile: string, call: Mcp,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))): Promise<Reading> {
  const site = socialSites.get(platform)!;
  const health = await call('health', {});
  if (!(await profiles(async () => health)).includes(profile)) throw new Error('PROFILE_NOT_LISTED');
  const policy = (health.profilePolicies as Record<string, { accessMode?: string }> | undefined)?.[profile];
  const scrollable = (policy ?? health).accessMode === 'etkileşim';
  const deadline = Date.now() + maxMs;
  const expected = new URL(site.url);
  const gaps = new Set<string>();
  let tab: ReturnType<typeof ownedTab> | undefined;
  let view = nothing;
  let found = new Map<string, Found>();

  const step: Mcp = (tool, args) => {
    if (Date.now() > deadline) throw stopWith('LOAD_LIMIT');
    return call(tool, { profile, ...args });
  };
  async function load(): Promise<Page> {
    const page: Page = { lines: [], items: [], cut: false, textCut: false };
    let text = '';
    let snapshotId: unknown;
    for (let segment = 1; ; segment++) {
      let part: Record<string, unknown>;
      try {
        // Account pages only need the site's own links, so almost no feed text is requested.
        part = await step('snapshot', { tabId: tab!.tabId, maxChars: site.read ? 40000 : 100, maxElements, ...(snapshotId ? { snapshotId } : {}) });
      } catch (error) {
        // The text changed between two segments. The next poll starts over.
        if (!snapshotId || (error as { code?: string }).code !== 'STALE_SNAPSHOT') throw error;
        page.textCut = true;
        break;
      }
      // Harness binds a snapshot to the requested tab and does not repeat the tab id.
      if (part.profile !== profile || part.browserId !== tab!.browserId || part.connectionId !== tab!.connectionId) throw stopWith('TAB_UNVERIFIED');
      const url = new URL(String(part.url));
      if (loginHosts.includes(url.hostname) || /^\/(?:login|accounts\/login|uas\/login|authwall|signin)\b/.test(url.pathname)) throw stopWith('LOGIN_REQUIRED');
      if (/\/(?:checkpoint|challenge|captcha)\b/.test(url.pathname)) throw stopWith('VERIFICATION_REQUIRED');
      if (url.origin !== expected.origin || url.pathname.replace(/\/$/, '') !== expected.pathname.replace(/\/$/, '')) throw stopWith('PAGE_REDIRECTED');
      if (!snapshotId) {
        page.items = Array.isArray(part.elements) ? part.elements : [];
        page.cut = page.items.length >= maxElements || Boolean((part.limitations as { incompleteRoots?: string } | undefined)?.incompleteRoots);
      }
      text += String(part.text ?? '');
      if (!part.hasMoreText || !site.read) break;
      if (!part.canContinue || segment === maxSegments) {
        page.textCut = true;
        break;
      }
      snapshotId = part.snapshotId;
    }
    page.lines = text.split('\n').map(clean).filter(Boolean);
    return page;
  }

  try {
    tab = ownedTab(await step('new_tab', { url: site.url, active: false }), profile);
    let page: Page;
    let previous = '';
    for (let poll = 1; ; poll++) {
      page = await load();
      view = parse(platform, page);
      const current = JSON.stringify(view);
      // A heading without entries is usually a list that is still loading.
      if (((view.found.length || view.total === 0) && current === previous) || poll === maxPolls) break;
      previous = current;
      await wait(settleMs);
    }
    found = new Map(view.found.map(item => [item.target, item]));
    if (!view.recognised) {
      const login = page.items.some(item => item.type === 'password' || /^(?:log in|sign in|giris yap|oturum ac)$/.test(fold(clean(item.name))));
      throw stopWith(login ? 'LOGIN_REQUIRED' : permission.test(fold(page.lines.slice(0, 40).join(' '))) ? 'MISSING_PERMISSION' : 'LIST_NOT_FOUND');
    }
    // Scrolling loads the rest of a long list. It only runs where the owner's
    // rules allow it, and stops as soon as a round shows nothing new.
    const unread = () => found.size > 0 && !view.collapsed && (view.total === null || found.size < view.total);
    for (let round = 1; site.lazy && unread(); round++) {
      if (!scrollable) {
        gaps.add('LOAD_NOT_PERMITTED');
        break;
      }
      const size = found.size;
      const { total } = view;
      try {
        await step('scroll', { tabId: tab.tabId, deltaY: 3000 });
      } catch (error) {
        if (!policyCodes.includes((error as { code?: string }).code ?? '')) throw error;
        gaps.add('LOAD_NOT_PERMITTED');
        break;
      }
      await wait(settleMs);
      const next = parse(platform, await load());
      // A list that scrolled out of view adds nothing and does not undo what was read.
      if (!next.recognised) break;
      view = { ...next, total: next.total ?? total, cut: view.cut || next.cut, ambiguous: Math.max(view.ambiguous, next.ambiguous),
        unidentified: Math.max(view.unidentified, next.unidentified), unproven: Math.max(view.unproven, next.unproven) };
      for (const item of next.found) found.set(item.target, item);
      if (found.size === size) break;
      if (round === maxScrolls) {
        gaps.add('LOAD_LIMIT');
        break;
      }
    }
  } catch (error) {
    const { code, gap } = error as { code?: string; gap?: string };
    gaps.add(gap ?? (policyCodes.includes(code ?? '') ? 'SITE_POLICY_DENIED' : tab ? 'READ_FAILED' : 'TAB_OUTCOME_UNCERTAIN'));
    if (gap === 'TAB_UNVERIFIED') {
      found.clear();
      view = nothing;
    }
  }

  if (view.recognised) {
    if (!site.read) gaps.add('SWITCHER_CLOSED');
    else if (view.total === null) gaps.add('TOTAL_NOT_STATED');
    else if (found.size < view.total) gaps.add('ENTRIES_MISSING');
    else if (found.size > view.total) gaps.add('COUNT_MISMATCH');
    if (view.collapsed) gaps.add('LIST_COLLAPSED');
    if (view.cut) gaps.add('PAGE_CUT');
    if (view.ambiguous) gaps.add('AMBIGUOUS_ENTRIES');
    if (view.unidentified) gaps.add('UNIDENTIFIED_ENTRIES');
    if (view.unproven) gaps.add('UNPROVEN_ENTRIES');
  }
  // Reading no entries is not proof that there are none, unless the page counts zero.
  const empty = !found.size && view.total !== 0;
  if (view.recognised && empty) gaps.add('LIST_EMPTY');
  const status = !view.recognised || empty ? 'BLOCKED' : gaps.size ? 'PARTIAL' : 'COMPLETE';
  try {
    // This MCP session is new, so every tab it owns was opened above.
    const own = tab ? [tab.tabId] : (((await call('list_tabs', { profile })).tabs ?? []) as { tabId: number; owned?: boolean; profile?: string }[])
      .filter(item => item.owned === true && item.profile === profile).map(item => item.tabId);
    // Harness hides a tab that its site rules refuse, so an empty list proves nothing.
    if (!own.length) throw new Error('TAB_NOT_CLOSED');
    for (const tabId of own) if ((await call('close_tab', { profile, tabId })).closed !== true) throw new Error('TAB_NOT_CLOSED');
  } catch {
    gaps.add('TAB_NOT_CLOSED');
  }
  return { status, targets: [...found.values()], total: view.total, gaps: [...gaps],
    // Harness does not say who is signed in. The Chrome installation is the parent it can prove.
    parent: tab ? digest(tab.browserId).slice(0, 24) : null };
}
