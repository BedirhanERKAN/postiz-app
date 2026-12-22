import { digest, ownedTab, profiles } from './workflow';
import type { Mcp } from './workflow';
import { policyCodes } from './local';

type Item = { role?: string; name?: string; type?: string; href?: string };
type Page = { lines: string[]; items: Item[]; cut: boolean; textCut: boolean };
export type Found = { target: string; label: string; handle: string };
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
  // Other pages of the same origin that the site itself opens for this address.
  redirects?: string[];
  // Postiz channel types that publish to this kind of target.
  providers: string[];
  // Headings that open the managed list, and lines that end it, compared after fold().
  start?: string; stop?: string;
  // A whole line that only a managed entry carries. Suggested pages have Like, Follow or Message instead.
  proof?: RegExp;
  // Controls between the heading and the first entry, and extra lines an entry may have.
  // With rows set, any other line ends the list.
  controls?: RegExp; rows?: RegExp;
  // The page lists entries without saying which role the signed-in account has.
  roleUnproven?: boolean;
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

// A count beside an entry can be a link of its own and is never its name.
const notices = /^\d+\+?(?: (?:new |yeni )?(?:notifications?|bildirim|messages?|mesaj))?$/;
const facebookPaths = ['pages', 'groups', 'watch', 'marketplace', 'events', 'gaming', 'friends', 'help', 'notifications',
  'messages', 'reel', 'reels', 'stories', 'hashtag', 'login', 'policies', 'business', 'settings', 'bookmarks', 'photo',
  'search', 'memories', 'saved', 'privacy', 'profile.php', 'insights', 'adsmanager'];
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
      // A bare number in the address is the same id that profile.php takes.
      const id = url.pathname === '/profile.php' ? url.searchParams.get('id')
        : /^\/(?:pages\/[^/]+\/|[^/]+-)(\d{8,20})\/?$/.exec(url.pathname)?.[1] ?? /^\/(\d+)\/?$/.exec(url.pathname)?.[1];
      if (id) return /^\d{5,20}$/.test(id) ? byId(id) : null;
      const handle = /^\/([A-Za-z0-9.]{5,50})\/?$/.exec(url.pathname)?.[1];
      return handle && !facebookPaths.includes(handle.toLowerCase()) ? byHandle(handle) : null;
    },
  }],
  ['youtube', {
    url: 'https://www.youtube.com/channel_switcher', redirects: ['/account'], providers: ['youtube'], read: 'handles', lazy: true, sameIds: true,
    start: 'your channels|all channels|tum kanallar|channels|(?:select|choose) a channel|switch account|kanallariniz|kanallarim|kanallar|kanal sec(?:in)?|hesap degistir',
    stop: 'subscriptions|explore|settings|more from youtube|abonelikler|kesfet|ayarlar',
    controls: /^(?:search (?:for )?your channels|create (?:a )?channel|kanallarinizi arayin|kanal olustur)$/,
    rows: /(?:^|[•·|] ?)(?:[\d.,]+ ?\S* (?:subscribers?|abone)|no subscribers|abone yok)$/,
    identify: url => {
      const channel = /^\/channel\/(UC[\w-]{22})\/?$/.exec(url.pathname)?.[1];
      const page = url.searchParams.get('pageid') ?? '';
      return channel ? byId(channel) : /^\d{5,30}$/.test(page) ? { target: 'page:' + page, handle: '' } : null;
    },
  }],
  ['linkedin', {
    url: 'https://www.linkedin.com/feed/', redirects: ['/feed/foryou/'], providers: ['linkedin-page'], read: 'links', sameIds: true,
    start: 'manage|yonet|my pages|your pages|pages (?:you|i) manage|sayfalarim|sayfalariniz|yonettig(?:im|in|iniz) sayfalar',
    stop: 'advertise on linkedin|linkedin.{0,4} reklam.*|recent|groups|events|saved items|discover more|newsletters|start a post|gruplar|etkinlikler|kaydedilen.*|gonderi baslat|daha fazlasini kesfet',
    // The feed also links to companies, so only a notification count may stand between two entries.
    rows: notices, roleUnproven: true,
    identify: url => {
      const slug = /^\/(?:company|showcase)\/([\w%-]{1,100})(?:\/admin(?:\/.*)?)?\/?$/.exec(url.pathname)?.[1];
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
// The tab is not ours any more, for example because its user pinned or moved it.
const lostCodes = ['TAB_ACCESS_DENIED', 'USER_TAB_PROTECTED'];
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

type Place = { at: number; size: number; name: string; found: Found | null };
// Links side by side that lead to one target, such as a picture and a name.
type Row = { found: Found | null; names: Set<string>; proven: boolean; index: number };

function linkRows(site: Site, items: Item[]) {
  let before: string | undefined;
  const links = items.map(item => {
    const name = clean(item.name);
    const identity = item.href && name ? identified(site, item) : null;
    // A bare number after an entry's own link is a count. Anywhere else it can be a name such as 1907.
    const count = notices.test(fold(name)) && (!/^\d+$/.test(name) || identity?.target === before);
    before = identity?.target ?? before;
    return { name, identity: count ? null : identity };
  });
  const names = new Set(links.filter(link => link.identity).map(link => link.name));
  const rows: Row[] = [];
  let open: Row | undefined;
  links.forEach(({ name, identity }, index) => {
    if (site.proof?.test(fold(name))) {
      if (open) open.proven = true;
      open = undefined;
    } else if (identity && open?.found?.target === identity.target) {
      open.names.add(name);
    } else if (identity || (!['img', 'heading'].includes(items[index].role ?? '') && names.has(name))) {
      // An entry that is a button, a menu item or leads elsewhere has no target, and the link above it is not its own.
      open = { found: identity && { ...identity, label: name }, names: new Set([name]), proven: false, index };
      rows.push(open);
    }
  });
  return { rows, names };
}

function linkPlaces({ lines }: Page, names: Set<string>): Place[] {
  return [...names].flatMap(name => {
    const places: Place[] = [];
    lines.forEach((_, at) => {
      for (let size = 1, text = lines[at]; size <= 8 && text && name.startsWith(text); text += ' ' + lines[at + size], size++) {
        if (text === name) places.push({ at, size, name, found: null });
        if (at + size >= lines.length) break;
      }
    });
    return places;
  });
}

function handleEntries(site: Site, { lines, items }: Page): Place[] {
  return lines.flatMap((line, index) => {
    const handle = /^@([\p{L}\p{N}_.·-]{3,30})(?:\s*[•|].*|\s+·.*)?$/u.exec(line)?.[1].toLowerCase();
    if (!handle || !index || lines[index - 1].startsWith('@') || site.rows?.test(fold(lines[index - 1]))) return [];
    const ids = new Set(items.filter(item => clean(item.name).toLowerCase().split(/[\s•|]+/).includes('@' + handle))
      .map(item => identified(site, item)?.target).filter(Boolean));
    return [{ at: index - 1, size: 2, name: lines[index - 1], found: { target: ids.size === 1 ? [...ids][0]! : 'handle:' + handle, handle, label: lines[index - 1] } }];
  });
}

// Ties each visible name to its own link. A snapshot does not say where a link sits, and
// the same name can also be a shortcut, a suggestion or an icon without text. Page order
// is therefore only used between links and names that carry the same evidence.
function locate(entries: Place[], rows: Row[], proven: (entry: Place) => boolean, anchor: number, inside: (entry: Place) => boolean) {
  if (rows.some(row => row.proven)) {
    // The control that proves a managed entry is in the element list too, after the entry's link.
    for (const name of new Set(entries.map(entry => entry.name))) {
      const places = entries.filter(entry => entry.name === name && proven(entry));
      const links = rows.filter(row => row.proven && row.names.has(name));
      if (links.length === places.length) places.forEach((place, index) => { place.found = links[index].found; });
    }
    return;
  }
  const here = entries.filter(inside).sort((a, b) => b.at - a.at || b.size - a.size);
  if (anchor >= 0) {
    // Go back from the line that ends the section. Its entries are the nearest links before it.
    const names = new Set(here.map(entry => entry.name));
    const links = rows.filter(row => row.index < anchor && [...row.names].some(name => names.has(name)));
    for (const place of here) if (links.at(-1)?.names.has(place.name)) place.found = links.pop()!.found;
    return;
  }
  // Without either evidence, a name must have a link for every place and only one target.
  for (const place of here) {
    const links = rows.filter(row => row.names.has(place.name));
    if (new Set(links.map(row => row.found?.target)).size === 1 &&
      links.length >= entries.filter(entry => entry.name === place.name).length) place.found = links[0].found;
  }
}

// Reads one list section. An entry needs its own label inside the section and an
// address of the right kind, so posts and suggestions elsewhere never count.
function section(site: Site, page: Page, from: number, total: number | null): View {
  const { lines, items } = page;
  const { rows, names } = linkRows(site, site.read === 'links' ? items : []);
  const entries = site.read === 'handles' ? handleEntries(site, page) : linkPlaces(page, names);
  const places = new Set(entries.map(entry => entry.at));
  const covered = new Set(entries.flatMap(entry => Array.from({ length: entry.size }, (_, index) => entry.at + index)));
  const headings = new Set(items.filter(item => item.role === 'heading').map(item => clean(item.name)));
  const boundary = new RegExp('^(?:' + site.stop + '|' + site.start + ')\\b[^\\p{L}]*$', 'u');
  const extra = (line = '') => Boolean(site.rows?.test(fold(line)));
  let end = from + 1;
  let listed = false;
  let more: ReturnType<typeof collapsedList> = null;
  for (; end < lines.length; end++) {
    if (covered.has(end)) {
      listed = true;
      continue;
    }
    more = collapsedList(lines[end]);
    if (more || headings.has(lines[end]) || boundary.test(fold(lines[end]))) break;
    if (!listed && site.controls?.test(fold(lines[end]))) continue;
    // A channel without a handle is still a row when its subscriber count follows.
    if (site.rows && !extra(lines[end]) && !(site.read === 'handles' && extra(lines[end + 1]))) break;
  }
  const inside = (at: number) => at > from && at < end;
  const proven = ({ at, size }: Place) => {
    if (!site.proof) return true;
    // A control beyond the edge of the list belongs to something else.
    const limit = at < from ? from : at < end ? end : lines.length;
    for (let index = at + size; index < limit && !places.has(index); index++) if (site.proof.test(fold(lines[index]))) return true;
    return false;
  };
  // A closing line that is also a menu entry elsewhere does not say where the section ends.
  const closing = items.flatMap((item, index) => clean(item.name) === lines[end] ? [index] : []);
  if (site.read === 'links') locate(entries, rows, proven, closing.length === 1 ? closing[0] : -1, entry => inside(entry.at));
  const view: View = { recognised: true, found: [], total: total ?? more?.total ?? null, collapsed: Boolean(more),
    cut: page.cut || (page.textCut && end >= lines.length - 1), ambiguous: 0, unidentified: 0, unproven: 0 };
  const here = entries.filter(entry => inside(entry.at));
  const valid = here.filter(entry => proven(entry));
  for (const { found, at } of valid) if (found) view.found.push({ target: found.target, handle: found.handle, label: lines[at].slice(0, 200) });
  // One line can start two names. It is settled when either of them is.
  const settled = new Set(valid.filter(entry => entry.found).map(entry => entry.at));
  const validNames = new Set(valid.map(entry => entry.name));
  view.ambiguous = new Set(valid.filter(entry => !settled.has(entry.at)).map(entry => entry.at)).size;
  view.unproven = new Set(here.filter(entry => !validNames.has(entry.name) && !settled.has(entry.at)).map(entry => entry.at)).size;
  if (site.read === 'handles') {
    view.unidentified = lines.filter((line, at) => inside(at) && extra(line) && !covered.has(at) && !covered.has(at - 1)).length;
  } else if (site.proof) {
    // The same control twice without a new name between belongs to an entry that has no link.
    let seen: Set<string> | undefined;
    for (let at = from + 1; at < end; at++) {
      const line = fold(lines[at]);
      if (places.has(at)) seen = new Set();
      else if (site.proof.test(line)) {
        if (!seen || seen.has(line)) {
          view.unidentified++;
          seen = new Set();
        }
        seen.add(line);
      }
    }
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
  let cleanup: 'close' | 'check' | 'leave' = 'close';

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
      const known = [expected.pathname, ...site.redirects ?? []].some(path => path.replace(/\/$/, '') === url.pathname.replace(/\/$/, ''));
      // The site may drop its own parameters, but a different value is a different list.
      const changed = [...expected.searchParams].some(([key, value]) => url.searchParams.getAll(key).some(item => item !== value));
      if (url.origin !== expected.origin || !known || changed) throw stopWith('PAGE_REDIRECTED');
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
    // A handle at the cut may have lost its end and would name another account.
    if (page.textCut && page.lines.at(-1)?.startsWith('@')) page.lines.pop();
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
    const lost = lostCodes.includes(code ?? '');
    gaps.add(gap ?? (policyCodes.includes(code ?? '') ? 'SITE_POLICY_DENIED' : lost ? 'TAB_NOT_OWNED' : tab ? 'READ_FAILED' : 'TAB_OUTCOME_UNCERTAIN'));
    if (gap === 'TAB_UNVERIFIED') cleanup = 'check';
    // A tab somebody took over is theirs, and a closed one needs nothing.
    if (lost || code === 'TAB_CLOSED') cleanup = 'leave';
    if (gap === 'TAB_UNVERIFIED' || lost) {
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
    if (site.roleUnproven && found.size) gaps.add('ROLE_UNPROVEN');
  }
  // Reading no entries is not proof that there are none, unless the page counts zero.
  const empty = !found.size && view.total !== 0;
  if (view.recognised && empty) gaps.add('LIST_EMPTY');
  const status = !view.recognised || empty ? 'BLOCKED' : gaps.size ? 'PARTIAL' : 'COMPLETE';
  try {
    let own: number[] = [];
    if (!tab) {
      // This MCP session is new, so every tab it owns was opened above. Harness
      // names the profile once for the whole list.
      const listed = await call('list_tabs', { profile });
      if (listed.profile !== profile) throw new Error('TAB_NOT_CLOSED');
      own = ((listed.tabs ?? []) as { tabId: number; owned?: boolean }[]).filter(item => item.owned === true).map(item => item.tabId);
      // Harness hides a tab that its site rules refuse, so an empty list proves nothing.
      if (!own.length) throw new Error('TAB_NOT_CLOSED');
    } else if (cleanup !== 'leave') {
      // After a mismatch the same number can be a tab of another Chrome.
      const current = cleanup === 'check' ? ownedTab(await call('get_state', { profile, tabId: tab.tabId }), profile) : tab;
      if (current.tabId !== tab.tabId || current.browserId !== tab.browserId) throw new Error('TAB_NOT_CLOSED');
      own = [tab.tabId];
    }
    for (const tabId of own) {
      const closed = await call('close_tab', { profile, tabId }).then(reply => reply.closed === true,
        error => (error as { code?: string }).code === 'TAB_CLOSED');
      if (!closed) gaps.add('TAB_NOT_CLOSED');
    }
  } catch (error) {
    if ((error as { code?: string }).code !== 'TAB_CLOSED') gaps.add('TAB_NOT_CLOSED');
  }
  return { status, targets: [...found.values()], total: view.total, gaps: [...gaps],
    // Harness does not say who is signed in. The Chrome installation is the parent it can prove.
    parent: tab ? digest(tab.browserId).slice(0, 24) : null };
}
