// Page reading, matching and storage against scripted synthetic pages. No browser and no network.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { build, newLedger, withLocalHarness, root } = require('./support.cjs');
const service = join(build, 'apps/backend/src/services/harness724');
const { discover, fold, socialSites } = require(join(service, 'discovery.js'));
const { inventory, match } = require(join(service, 'inventory.js'));

const link = (name, href) => ({ role: 'link', name, href });
const button = name => ({ role: 'button', name });
const facebook = 'https://www.facebook.com';
const page = (platform, lines, elements = [], change = {}) => ({ url: socialSites.get(platform).url, lines, elements, ...change });
const refuse = code => { throw Object.assign(new Error('page text must not leak'), { code }); };

// One synthetic Chrome profile. pages lists what successive snapshots show; the last one repeats.
function chrome(pages, change = {}) {
  const calls = [];
  let shown = 0;
  const identity = { profile: 'İş', browserId: 'browser-1', connectionId: 'connection-1' };
  const tools = {
    health: () => ({ status: 'ready', profiles: ['İş', 'Proje A'], accessMode: 'etkileşim' }),
    new_tab: args => ({ ...identity, tabId: 7, url: args.url, owned: true }),
    snapshot: args => {
      const { lines, elements, url, ...rest } = pages[Math.min(shown++, pages.length - 1)];
      const text = lines.join('\n').slice(0, args.maxChars);
      return { ...identity, url, snapshotId: 's' + shown, text, textOffset: 0, hasMoreText: false, canContinue: false, elements, limitations: {}, ...rest };
    },
    scroll: () => ({ ...identity, scrolled: true }),
    get_state: args => ({ ...identity, tabId: args.tabId, url: facebook, owned: true }),
    list_tabs: () => ({ ...identity, tabs: [] }),
    close_tab: args => ({ ...identity, closed: true, tabId: args.tabId }),
    ...change,
  };
  const call = async (tool, args) => {
    calls.push({ tool, args });
    return tools[tool](args);
  };
  return { call, calls, tools: () => calls.map(item => item.tool) };
}
const read = (platform, session, profile = 'İş') => discover(platform, profile, session.call, async () => {});
const managed = (names, first = 900001) => ({
  lines: names.flatMap(name => [name, 'Create post']),
  elements: names.flatMap((name, index) => [link(name, `${facebook}/profile.php?id=${first + index}`), button('Create post')]),
});

test('discovery: the fictional 9 Facebook, 22 YouTube and 4 of 20 LinkedIn targets are read through the real schemas', async () => {
  await withLocalHarness(root, async call => {
    const run = platform => discover(platform, 'Synthetic A', call, async () => {});
    const pages = await run('facebook');
    assert.deepEqual([pages.status, pages.targets.length, pages.total, pages.gaps], ['PARTIAL', 9, null, ['TOTAL_NOT_STATED']]);
    assert.equal(pages.targets.some(item => item.label === 'Örnek Öneri'), false);
    assert.deepEqual([pages.targets[0].target, pages.targets[8].target], ['id:900000000001', 'handle:kurgu.sahtegunesturizm']);

    // The switcher states no total, so 22 is never called all of them.
    const channels = await run('youtube');
    assert.deepEqual([channels.status, channels.targets.length, channels.total], ['PARTIAL', 22, null]);
    assert.ok(channels.gaps.includes('TOTAL_NOT_STATED'));
    assert.equal(new Set(channels.targets.map(item => item.target)).size, 22);

    const linkedin = await run('linkedin');
    assert.deepEqual([linkedin.status, linkedin.targets.length, linkedin.total], ['PARTIAL', 4, 20]);
    assert.deepEqual(linkedin.gaps.sort(), ['ENTRIES_MISSING', 'LIST_COLLAPSED', 'ROLE_UNPROVEN']);
    assert.deepEqual(linkedin.targets.map(item => item.target),
      ['handle:ornekkahve', 'handle:kurgucicekcilik', 'handle:isiltiornekoptik', 'handle:hayalifirin']);

    for (const platform of ['instagram', 'tiktok']) {
      const own = await run(platform);
      assert.deepEqual([own.status, own.targets.map(item => item.target), own.gaps], ['PARTIAL', ['handle:ornekkahve'], ['SWITCHER_CLOSED']]);
    }
    assert.deepEqual((await discover('facebook', 'Synthetic B', call, async () => {})).gaps, ['LOGIN_REQUIRED']);
    assert.deepEqual((await discover('linkedin', 'Synthetic B', call, async () => {})).gaps, ['MISSING_PERMISSION']);
  });
});

test('discovery: only the exact profile is used, in one background tab that is closed again', async () => {
  const list = managed(['Kurgu Sayfa']);
  const session = chrome([page('facebook', ['Yönettiğin Sayfalar (1)', ...list.lines], list.elements)]);
  assert.equal((await read('facebook', session)).status, 'COMPLETE');
  assert.deepEqual(session.tools(), ['health', 'new_tab', 'snapshot', 'snapshot', 'close_tab']);
  assert.ok(session.calls.slice(1).every(item => item.args.profile === 'İş'));
  assert.equal(session.calls[1].args.active, false);
  assert.equal(session.calls.at(-1).args.tabId, 7);
  for (const name of ['is', 'İŞ', 'Proje']) await assert.rejects(read('facebook', chrome([]), name), /PROFILE_NOT_LISTED/);
});

test('discovery: every unbound or redirected snapshot is refused and its contents dropped', async () => {
  const list = managed(['Kurgu Sayfa']);
  const good = page('facebook', ['Pages you manage (1)', ...list.lines], list.elements);
  for (const [change, gap] of [
    [{ profile: 'Proje A' }, 'TAB_UNVERIFIED'], [{ browserId: 'browser-2' }, 'TAB_UNVERIFIED'], [{ connectionId: 'connection-2' }, 'TAB_UNVERIFIED'],
    [{ url: facebook + '.example.invalid/pages/' }, 'PAGE_REDIRECTED'], [{ url: facebook + '/marketplace/' }, 'PAGE_REDIRECTED'],
    [{ url: facebook + '/login/?next=x' }, 'LOGIN_REQUIRED'], [{ url: facebook + '/checkpoint/1' }, 'VERIFICATION_REQUIRED'],
  ]) {
    const session = chrome([{ ...good, ...change }]);
    const result = await read('facebook', session);
    assert.deepEqual([result.status, result.targets, result.gaps], ['BLOCKED', [], [gap]], JSON.stringify(change));
    assert.equal(session.tools().at(-1), 'close_tab');
  }
  // A binding lost between two reads drops what the first one showed.
  const lost = await read('facebook', chrome([good, { ...good, connectionId: 'connection-2' }]));
  assert.deepEqual([lost.status, lost.targets], ['BLOCKED', []]);
  const google = await read('youtube', chrome([page('youtube', ['Sign in'], [], { url: 'https://accounts.google.com/ServiceLogin' })]));
  assert.deepEqual(google.gaps, ['LOGIN_REQUIRED']);
});

test('discovery: tab failures are never retried and cleanup closes only owned tabs of this session', async () => {
  const uncertain = chrome([], { new_tab: () => refuse('ACTION_TIMEOUT'), list_tabs: () => ({ profile: 'İş', tabs: [
    { tabId: 9, owned: true }, { tabId: 10, owned: false }] }) });
  const result = await read('facebook', uncertain);
  assert.deepEqual([result.status, result.gaps, result.parent], ['BLOCKED', ['TAB_OUTCOME_UNCERTAIN'], null]);
  assert.deepEqual(uncertain.tools(), ['health', 'new_tab', 'list_tabs', 'close_tab']);
  assert.equal(uncertain.calls.at(-1).args.tabId, 9);
  for (const code of ['DOMAIN_DENIED', 'READ_ONLY', 'PROFILE_DISABLED']) {
    // Harness hides a refused tab, so an empty list still warns.
    assert.deepEqual((await read('facebook', chrome([], { new_tab: () => refuse(code) }))).gaps, ['SITE_POLICY_DENIED', 'TAB_NOT_CLOSED'], code);
  }
  const list = managed(['Kurgu Sayfa']);
  const stuck = await read('facebook', chrome([page('facebook', ['Pages you manage (1)', ...list.lines], list.elements)],
    { close_tab: () => refuse('ACTION_TIMEOUT') }));
  assert.deepEqual([stuck.status, stuck.gaps], ['COMPLETE', ['TAB_NOT_CLOSED']]);
});

test('discovery: feed, suggested and followed pages are never managed targets', async () => {
  const list = managed(['Kurgu Sayfa', 'İkinci Kurgu']);
  const noise = [link('Akış Sayfası', facebook + '/akissayfasi'), link('Önerilen', facebook + '/onerilensayfa'), link('Yabancı', 'https://example.invalid/profile.php?id=900009')];
  const base = ['Akış Sayfası', 'Create post', 'Pages you manage (2)', ...list.lines];
  const result = await read('facebook', chrome([page('facebook', [...base, 'Suggested for you', 'Önerilen', 'Create post', 'Yabancı', 'Create post'], [...list.elements, ...noise])]));
  assert.deepEqual([result.status, result.targets.map(item => item.label)], ['COMPLETE', ['Kurgu Sayfa', 'İkinci Kurgu']]);

  // An unknown heading ends the list, and an entry with Follow instead of page controls is left out.
  const unknown = await read('facebook', chrome([page('facebook', [...base, 'Popular near you', 'Önerilen', 'Create post'], [...list.elements, ...noise, { role: 'heading', name: 'Popular near you' }])]));
  assert.equal(unknown.targets.length, 2);
  const unproven = await read('facebook', chrome([page('facebook', [...base, 'Önerilen', 'Follow'], [...list.elements, ...noise])]));
  assert.deepEqual([unproven.status, unproven.targets.length, unproven.gaps], ['PARTIAL', 2, ['UNPROVEN_ENTRIES']]);

  // A company outside the managed section is somebody else's page, whatever its address.
  const company = 'https://www.linkedin.com/company/';
  const linkedin = await read('linkedin', chrome([page('linkedin', ['My pages (1)', 'Kurgu', 'Start a post', 'Takip Edilen'],
    [link('Kurgu', company + '5001/admin/'), link('Takip Edilen', company + 'takip/')])]));
  assert.deepEqual([linkedin.status, linkedin.targets.map(item => item.target)], ['PARTIAL', ['id:5001']]);

  const instagram = 'https://www.instagram.com/';
  const authors = [link('yazar', instagram + 'yazar/'), link("yazar's profile picture", instagram + 'yazar/'), link('Profile', instagram + 'explore/')];
  assert.deepEqual((await read('instagram', chrome([page('instagram', [], authors)]))).gaps, ['LIST_NOT_FOUND']);
  const two = await read('instagram', chrome([page('instagram', [], [link('Profile', instagram + 'bir/'), link('Profil', instagram + 'iki/')])]));
  assert.deepEqual([two.targets, two.gaps.includes('AMBIGUOUS_ENTRIES')], [[], true]);
});

test('discovery: duplicate labels are kept apart by id or left out', async () => {
  const list = managed(['Kurgu Sayfa', 'Kurgu Sayfa']);
  const both = await read('facebook', chrome([page('facebook', ['Pages you manage (2)', ...list.lines], list.elements)]));
  assert.deepEqual([both.status, both.targets.map(item => item.target)], ['COMPLETE', ['id:900001', 'id:900002']]);
  // Only the link with page controls after it belongs to the managed entry.
  const outside = await read('facebook', chrome([page('facebook', ['Pages you manage (1)', 'Kurgu Sayfa', 'Create post', 'Discover', 'Kurgu Sayfa', 'Follow'], list.elements.slice(0, 3))]));
  assert.deepEqual([outside.status, outside.targets.map(item => item.target)], ['COMPLETE', ['id:900001']]);
  // Two addresses for one visible place: neither can be trusted.
  const one = await read('facebook', chrome([page('facebook', ['Pages you manage (1)', 'Kurgu Sayfa', 'Create post'], list.elements)]));
  assert.deepEqual([one.targets, one.gaps.sort()], [[], ['AMBIGUOUS_ENTRIES', 'ENTRIES_MISSING', 'LIST_EMPTY']]);
});

test('discovery: a name repeated outside the list cannot lend its link to a managed entry', async () => {
  const elsewhere = 'https://example.invalid/kurgu';
  for (const elements of [[link('Kurgu', facebook + '/kurgu.hayran')], [link('Kurgu', elsewhere), link('Kurgu', facebook + '/kurgu.hayran')]]) {
    const result = await read('facebook', chrome([page('facebook',
      ['Pages you manage (1)', 'Kurgu', 'Create post', 'Suggested for you', 'Kurgu', 'Follow'], elements)]));
    assert.deepEqual([result.status, result.targets], ['BLOCKED', []]);
  }
  // Under unlisted headings, contact buttons and stray handles are no proof.
  const message = await read('facebook', chrome([page('facebook', ['Pages you manage', 'Bizim', 'Create post', 'Pages for you', 'Kurgu', 'Message', 'Management consultant'],
    [link('Bizim', facebook + '/bizim.sayfa'), link('Kurgu', facebook + '/kurgu.hayran')])]));
  assert.deepEqual(message.targets.map(item => item.label), ['Bizim']);
  const other = await read('youtube', chrome([page('youtube', ['Your channels', 'Bizim', '@bizim', '3 subscribers', 'Recommended for you', 'Kurgu', '@kurgu'])]));
  assert.deepEqual(other.targets.map(item => item.handle), ['bizim']);
});

test('discovery: a second managed heading or an unloaded list is never a clean read', async () => {
  const list = managed(['Bir', 'İki', 'Üç']);
  const two = await read('facebook', chrome([page('facebook', ['Pages you manage (1)', 'Bir', 'Create post', 'Pages you manage (2)', 'İki', 'Üç'], list.elements)]));
  assert.deepEqual([two.status, two.targets, two.gaps.includes('AMBIGUOUS_ENTRIES')], ['BLOCKED', [], true]);
  const loading = page('facebook', ['Pages you manage', 'Loading']);
  const unloaded = await read('facebook', chrome([loading]));
  assert.deepEqual([unloaded.status, unloaded.gaps.includes('LIST_EMPTY')], ['BLOCKED', true]);
  const late = await read('facebook', chrome([loading, loading, page('facebook', ['Pages you manage (3)', ...list.lines], list.elements)]));
  assert.deepEqual([late.status, late.targets.length], ['COMPLETE', 3]);
  const none = await read('facebook', chrome([page('facebook', ['Pages you manage (0)'])]));
  assert.deepEqual([none.status, none.total], ['COMPLETE', 0]);
});

test('discovery: slow lists are awaited and long ones scrolled only within limits and permission', async () => {
  const at = (names, first) => { const list = managed(names, first); return page('facebook', ['Pages you manage (4)', ...list.lines], list.elements); };
  const empty = page('facebook', ['Loading']);
  const first = at(['Bir', 'İki'], 900001), second = at(['Üç', 'Dört'], 900003);
  const session = chrome([empty, first, first, second]);
  const all = await read('facebook', session);
  assert.deepEqual([all.status, all.targets.length, session.tools().filter(tool => tool === 'scroll').length], ['COMPLETE', 4, 1]);

  const still = chrome([first]);
  const some = await read('facebook', still);
  assert.deepEqual([some.status, some.targets.length, some.gaps], ['PARTIAL', 2, ['ENTRIES_MISSING']]);
  assert.equal(still.tools().filter(tool => tool === 'scroll').length, 1);

  const readOnly = chrome([first], { health: () => ({ status: 'ready', profiles: ['İş'], accessMode: 'etkileşim', profilePolicies: { 'İş': { accessMode: 'salt-okuma' } } }) });
  assert.ok((await read('facebook', readOnly)).gaps.includes('LOAD_NOT_PERMITTED'));
  assert.equal(readOnly.tools().includes('scroll'), false);
  const denied = chrome([first], { scroll: () => refuse('READ_ONLY') });
  assert.ok((await read('facebook', denied)).gaps.includes('LOAD_NOT_PERMITTED'));
  assert.equal(denied.tools().filter(tool => tool === 'scroll').length, 1);

  // An endless list stops at the scroll limit.
  let index = 0;
  const endless = chrome([], { snapshot: () => {
    const list = managed(['Sayfa ' + index], 900001 + index);
    index++;
    return { profile: 'İş', browserId: 'browser-1', connectionId: 'connection-1', url: socialSites.get('facebook').url,
      text: ['Pages you manage', ...list.lines].join('\n'), elements: list.elements };
  } });
  const bounded = await read('facebook', endless);
  assert.ok(bounded.gaps.includes('LOAD_LIMIT') && bounded.gaps.includes('TOTAL_NOT_STATED'));
  assert.equal(endless.tools().filter(tool => tool === 'scroll').length, 10);
  assert.equal(endless.tools().some(tool => ['click', 'navigate', 'press', 'fill', 'select'].includes(tool)), false);
});

test('discovery: long text is continued in bounded segments and a cut page is never complete', async () => {
  const list = managed(['Kurgu Sayfa', 'İkinci Kurgu']);
  const parts = [['Pages you manage (2)', 'Kurgu Sayfa', 'Create post', ''].join('\n'), ['İkinci Kurgu', 'Create post'].join('\n')];
  const identity = { profile: 'İş', browserId: 'browser-1', connectionId: 'connection-1', url: socialSites.get('facebook').url, elements: list.elements };
  const session = chrome([], { snapshot: args => args.snapshotId
    ? { ...identity, text: parts[1], hasMoreText: false } : { ...identity, snapshotId: 'first', text: parts[0], hasMoreText: true, canContinue: true } });
  const joined = await read('facebook', session);
  assert.deepEqual([joined.status, joined.targets.length], ['COMPLETE', 2]);
  assert.equal(session.calls.find(item => item.args.snapshotId).args.snapshotId, 'first');

  for (const change of [{ hasMoreText: true, canContinue: false }, { limitations: { incompleteRoots: 'NODE_LIMIT' } },
    { elements: [...list.elements, ...Array(498).fill(button('x'))] }]) {
    const cut = await read('facebook', chrome([page('facebook', ['Pages you manage (2)', ...list.lines], list.elements, change)]));
    assert.deepEqual([cut.status, cut.gaps], ['PARTIAL', ['PAGE_CUT']], JSON.stringify(change).slice(0, 60));
  }
  // Harness 1.1.0 names no next segment when it cuts the text.
  const long = ['Tüm kanallar', ...Array.from({ length: 1400 }, (_, index) => ['Kurgu Kanal ' + index, '@kurgukanal' + index, 'Abone yok']).flat()].join('\n').slice(0, 40000);
  const silent = await read('youtube', chrome([], { snapshot: () => ({ ...identity, url: 'https://www.youtube.com/account', text: long, elements: [], truncated: true }) }));
  assert.ok(silent.gaps.includes('PAGE_CUT'));
  const stale = await read('facebook', chrome([], { snapshot: args => args.snapshotId ? refuse('STALE_SNAPSHOT')
    : { ...identity, snapshotId: 'first', text: parts[0], hasMoreText: true, canContinue: true } }));
  assert.ok(stale.gaps.includes('PAGE_CUT'));
});

test('discovery: YouTube prefers a stable id and reports channels without a handle', async () => {
  const youtube = 'https://www.youtube.com';
  const id = 'UC' + 'a'.repeat(22);
  const result = await read('youtube', chrome([page('youtube', ['Kanallarınız', 'Bir Kanal', '@birkanal', '1,2 B abone', 'İki Kanal', '@ikikanal • 5 abone',
    'Üç Kanal', '9 abone', 'Abonelikler', 'Yabancı', '@yabanci'], [
    link('Bir Kanal @birkanal 1,2 B abone', `${youtube}/channel/${id}`), link('İki Kanal @ikikanal • 5 abone', `${youtube}/signin?pageid=123456789`)])]));
  assert.deepEqual(result.targets.map(item => [item.target, item.label, item.handle]),
    [['id:' + id, 'Bir Kanal', 'birkanal'], ['page:123456789', 'İki Kanal', 'ikikanal']]);
  assert.ok(result.gaps.includes('UNIDENTIFIED_ENTRIES'));
});

test('pilot: the Facebook sidebar shortcuts neither duplicate nor replace the managed entries', async () => {
  const names = Array.from({ length: 9 }, (_, index) => 'Kurgu ' + 'ABCDEFGHI'[index]);
  const id = index => String(61500000000001 + index);
  // The fourth and the last two entries have an address name, and each row has a picture and a name link.
  const address = index => [3, 7, 8].includes(index) ? `${facebook}/kurgu.${index}` : `${facebook}/profile.php?id=${id(index)}`;
  const lines = ['Sayfalar', ...names.slice(0, 4), 'Yönettiğin Sayfalar', ...names.flatMap(name => [name, 'Gönderi oluştur']), 'Keşfet', 'Yabancı', 'Takip Et'];
  const managedLinks = suffix => names.flatMap((name, index) => [link(name, address(index)), ...suffix.map(item => link(name, address(index) + item)), button('Gönderi oluştur')]);
  const wanted = names.map((_, index) => [3, 7, 8].includes(index) ? 'handle:kurgu.' + index : 'id:' + id(index));
  for (const suffix of [[], [''], ['#']]) {
    const elements = [...names.slice(0, 4).map((name, index) => link(name, `${facebook}/${id(index)}`)), ...managedLinks(suffix), link('Yabancı', facebook + '/yabanci')];
    const result = await read('facebook', chrome([page('facebook', lines, elements)]));
    assert.deepEqual([result.status, result.total, result.gaps], ['PARTIAL', null, ['TOTAL_NOT_STATED']]);
    assert.deepEqual(result.targets.map(item => item.target), wanted);
  }
  // Two different pages share a name: the shortcut's id never replaces the listed ones.
  const twin = await read('facebook', chrome([page('facebook',
    ['Sayfalar', 'Kurgu', 'Yönettiğin Sayfalar', 'Kurgu', 'Gönderi oluştur', 'Kurgu', 'Gönderi oluştur'],
    [link('Kurgu', `${facebook}/${id(1)}`), link('Kurgu', `${facebook}/profile.php?id=${id(0)}`), button('Gönderi oluştur'), link('Kurgu', `${facebook}/profile.php?id=${id(1)}`), button('Gönderi oluştur')])]));
  assert.deepEqual(twin.targets.map(item => item.target), ['id:' + id(0), 'id:' + id(1)]);
  // Links and places can be equal in number and still not belong together. An icon has no text.
  const [icon, own, fan] = ['100001', '100002', '100003'].map(value => link('Kurgu', `${facebook}/${value}`));
  const post = button('Gönderi oluştur');
  const kurgu = ['Kurgu', 'Gönderi oluştur'];
  for (const [lines, elements, targets] of [
    [['Yönettiğin Sayfalar (1)', ...kurgu, 'Keşfet', 'Kurgu'], [icon, own, post], ['id:100002']],
    [['Yönettiğin Sayfalar (1)', ...kurgu], [icon, button('Kurgu'), post, button('Keşfet')], []],
    [['Yönettiğin Sayfalar (2)', ...kurgu, ...kurgu, 'Keşfet', 'Kurgu'], [icon, button('Menü'), icon, post, own, post, fan], ['id:100001', 'id:100002']],
  ]) {
    const result = await read('facebook', chrome([page('facebook', lines, elements)]));
    assert.deepEqual(result.targets.map(item => item.target), targets);
    assert.equal(result.status, targets.length ? 'COMPLETE' : 'BLOCKED');
  }
  const menu = await read('facebook', chrome([page('facebook', ['Yönettiğin Sayfalar (1)', ...kurgu], [icon, { role: 'menuitem', name: 'Kurgu' }, post])]));
  assert.deepEqual([menu.status, menu.targets], ['BLOCKED', []]);
  // The closing line also names a menu entry above the list, so it proves nothing.
  const twice = await read('facebook', chrome([page('facebook', ['Yönettiğin Sayfalar (1)', ...kurgu, 'Keşfet'],
    [icon, link('Keşfet', facebook + '/discover/x'), own, button('Kurgu olarak gönderi oluştur'), link('Keşfet', facebook + '/discover/x')])]));
  assert.deepEqual([twice.status, twice.targets], ['BLOCKED', []]);
  // A number can be a name, and a row without any link is reported.
  const number = await read('facebook', chrome([page('facebook', ['Yönettiğin Sayfalar', '1907', 'Gönderi oluştur', 'Bağsız', 'Gönderi oluştur'],
    [link('1907', facebook + '/100009'), link('3', facebook + '/100009'), post, button('Bağsız'), post])]));
  assert.deepEqual([number.targets.map(item => item.label), number.gaps], [['1907'], ['TOTAL_NOT_STATED', 'UNIDENTIFIED_ENTRIES']]);
  // A notification link of the page itself is part of the row.
  const notice = await read('facebook', chrome([page('facebook', ['Yönettiğin Sayfalar (1)', 'Kurgu', '2 bildirim', 'Gönderi oluştur'],
    [own, link('2 bildirim', own.href), post])]));
  assert.deepEqual([notice.status, notice.targets.map(item => item.label)], ['COMPLETE', ['Kurgu']]);
  // A managed entry without its own link is left out, not given the shortcut's.
  const missing = await read('facebook', chrome([page('facebook', ['Sayfalar', 'Kurgu', 'Yönettiğin Sayfalar', 'Kurgu', 'Gönderi oluştur'],
    [link('Kurgu', `${facebook}/${id(1)}`)])]));
  assert.deepEqual([missing.targets, missing.gaps.includes('AMBIGUOUS_ENTRIES')], [[], true]);
});

test('pilot: the YouTube account page lists 22 channels below its own controls', async () => {
  const names = Array.from({ length: 22 }, (_, index) => 'Kurgu ' + (index + 1));
  const lines = ['Tüm kanallar', 'Kanallarınızı arayın', 'Kanal oluştur', ...names.flatMap((name, index) => [name, '@kurgu.' + (index + 1), index % 2 ? '13 abone' : 'Abone yok'])];
  const at = (address, extra = []) => read('youtube', chrome([page('youtube', [...lines, ...extra], [], { url: address })]));
  const result = await at('https://www.youtube.com/account', ['Hakkında', 'Yabancı', '@yabanci']);
  assert.deepEqual([result.status, result.total, result.gaps], ['PARTIAL', null, ['TOTAL_NOT_STATED']]);
  assert.deepEqual(result.targets.map(item => item.target), names.map((_, index) => 'handle:kurgu.' + (index + 1)));
  const nameless = await read('youtube', chrome([page('youtube', ['Tüm kanallar', 'Kanal oluştur', 'Kurgu', 'Abone yok', 'Bir', '@birkanal', '13 abone'])]));
  assert.deepEqual([nameless.targets.map(item => item.handle), nameless.gaps.includes('UNIDENTIFIED_ENTRIES')], [['birkanal'], true]);
  const mixed = await read('youtube', chrome([page('youtube', ['Tüm kanallar', 'Kurgu TV', '@kurgu·tv', 'Bir', '@birkanal · 5 abone', 'İki', '5 abone'])]));
  assert.deepEqual([mixed.targets.map(item => item.handle), mixed.gaps.includes('UNIDENTIFIED_ENTRIES')], [['kurgu·tv', 'birkanal'], true]);
  for (const address of ['https://www.youtube.com/account_advanced', 'https://www.youtube.com/', 'https://m.youtube.com/account', 'http://www.youtube.com/account',
    'https://www.youtube.com.example.invalid/account', 'https://www.youtube.com:8443/account']) {
    assert.deepEqual((await at(address)).gaps, ['PAGE_REDIRECTED'], address);
  }
  // A handle cut off at the end of the readable text is not another account.
  const cut = await read('youtube', chrome([page('youtube', ['Tüm kanallar', 'Bir', '@birkanal', '13 abone', 'İki', '@ikik'], [], { hasMoreText: true })]));
  assert.deepEqual([cut.targets.map(item => item.handle), cut.gaps.includes('PAGE_CUT')], [['birkanal'], true]);
});

test('pilot: the LinkedIn Manage section gives 4 of 20 and no admin rights, and the feed gives nothing', async () => {
  const names = ['Kurgu A', 'Kurgu B', 'Kurgu C', 'Kurgu D'];
  const company = slug => `https://www.linkedin.com/company/${slug}/`;
  const elements = [...names.map((name, index) => link(name, company('kurgu-' + index))), button('Tümünü göster (20)'), link('Akış Şirketi', company('akis'))];
  const at = (lines, address = 'https://www.linkedin.com/feed/foryou/') => read('linkedin', chrome([page('linkedin', lines, elements, { url: address })]));
  const wanted = names.map((_, index) => 'handle:kurgu-' + index);
  const result = await at(['Yönet', ...names, 'Tümünü göster (20)', 'Advertise on LinkedIn', 'Akış Şirketi', '1.204 takipçi']);
  assert.deepEqual([result.status, result.total, result.gaps.sort()], ['PARTIAL', 20, ['ENTRIES_MISSING', 'LIST_COLLAPSED', 'ROLE_UNPROVEN']]);
  assert.deepEqual(result.targets.map(item => item.target), wanted);
  // Without the collapse line, the first unrelated line still ends the section.
  for (const end of ['Advertise on LinkedIn', 'Bilinmeyen satır']) {
    const open = await at(['Yönet', names[0], '3 bildirim', ...names.slice(1), end, 'Akış Şirketi']);
    assert.deepEqual([open.targets.map(item => item.target), open.total], [wanted, null], end);
  }
  // The company's own posts repeat its name, and a namesake in the feed has another address.
  const posts = [link('Kurgu A', company('kurgu-0')), link('Kurgu B', company('baska-b'))];
  const feed = await read('linkedin', chrome([page('linkedin', ['Yönet', ...names, 'Tümünü göster (20)', 'Kurgu A', 'Kurgu B', 'Kurgu C'], [...elements, ...posts])]));
  assert.deepEqual([feed.targets.map(item => item.target), feed.gaps.includes('AMBIGUOUS_ENTRIES')], [wanted, false]);
  // A row that is no link does not take the address of a namesake below it.
  const plain = await read('linkedin', chrome([page('linkedin', ['Yönet', 'Kurgu B', 'Tümünü göster (20)', 'Kurgu B'], [button('Kurgu B'), button('Tümünü göster (20)'), posts[1]])]));
  assert.deepEqual([plain.targets, plain.gaps.includes('AMBIGUOUS_ENTRIES')], [[], true]);
  assert.deepEqual((await at(['Akış Şirketi', 'Advertise on LinkedIn'])).gaps, ['LIST_NOT_FOUND']);
  for (const address of ['https://www.linkedin.com/feed/update/1/', 'https://linkedin.com/feed/foryou/']) {
    assert.deepEqual((await at(['Yönet', ...names], address)).gaps, ['PAGE_REDIRECTED'], address);
  }
  assert.deepEqual((await read('facebook', chrome([page('facebook', ['Yönettiğin Sayfalar'], [], { url: facebook + '/pages/?category=liked' })]))).gaps, ['PAGE_REDIRECTED']);
});

// The Manage section with 4 of 20 companies, and the dialog that its button opens.
const company = index => 'https://www.linkedin.com/company/kurgu-' + index + '/';
const listed = Array.from({ length: 20 }, (_, index) => index === 19 ? 'Kurgu 5' : 'Kurgu ' + index);
function manage(change = {}) {
  const { names = listed, address = company, more = [], label = 'Tümünü göster (20)', opener = {}, dialog = 'Yönet (20)', title = 'Yönet (20)' } = change;
  const four = listed.slice(0, 4);
  const lines = ['Yönet', ...four, label, 'Advertise on LinkedIn', 'Akış Şirketi'];
  const elements = [...four.map((name, index) => link(name, company(index))), { ...button(label), ref: 'e5', ...opener }, link('Akış Şirketi', 'https://www.linkedin.com/company/akis/')];
  const url = 'https://www.linkedin.com/feed/foryou/';
  const closed = page('linkedin', lines, elements, { url });
  const open = page('linkedin', [...lines, title, ...names], [...elements, ...(dialog ? [{ role: 'dialog', name: dialog }] : []),
    ...names.flatMap((name, index) => [link(name, address(index)), link(name, address(index))]), ...more], { url });
  let pressed = false;
  return chrome([], { snapshot: () => ({ profile: 'İş', browserId: 'browser-1', connectionId: 'connection-1', url, snapshotId: 'now',
    text: (pressed ? open : closed).lines.join('\n'), elements: (pressed ? open : closed).elements }),
    click: () => { pressed = true; return { clicked: true }; }, ...change.tools });
}
const expanded = session => discover('linkedin', 'İş', session.call, async () => {}, true);
const presses = session => session.calls.filter(item => item.tool === 'click');

test('expand: one allowed press reads all 20 companies with their own ids', async () => {
  const session = manage({ more: [link('Akış Şirketi', 'https://www.linkedin.com/company/akis/'), link('Yabancı', company('yabanci'))] });
  const result = await expanded(session);
  assert.deepEqual([result.status, result.total, result.targets.length, result.gaps], ['PARTIAL', 20, 20, ['ROLE_UNPROVEN']]);
  // Two companies called "Kurgu 5" stay apart, and picture and name links are one entry.
  assert.deepEqual(result.targets.filter(item => item.label === 'Kurgu 5').map(item => item.target), ['handle:kurgu-5', 'handle:kurgu-19']);
  assert.deepEqual(presses(session).map(item => item.args), [{ profile: 'İş', tabId: 7, snapshotId: 'now', ref: 'e5' }]);
  assert.equal(session.tools().at(-1), 'close_tab');
  // Notification counts between names are no entries, and feed posts that load meanwhile do not matter.
  const busy = manage({ names: listed.flatMap((name, index) => index === 3 ? [name, '2 bildirim'] : [name]), address: index => company(index > 4 ? index - 1 : index),
    more: [{ role: 'button', name: 'Takip et' }] });
  assert.equal((await expanded(busy)).targets.length, 20);
  // Without the request nothing is pressed.
  const plain = manage();
  assert.equal((await read('linkedin', plain)).targets.length, 4);
  assert.equal(presses(plain).length, 0);
});

// Confirmed on a Mac: the dialog comes first, ends with "Kapat", and the section under it is still there.
test('pilot: only the dialog of the LinkedIn double list is read', async () => {
  const names = Array.from({ length: 20 }, (_, index) => 'Kurgu ' + index);
  const four = names.slice(0, 4);
  const url = 'https://www.linkedin.com/feed/foryou/';
  const under = { lines: ['Yönet', ...four, 'Tümünü göster (20)', 'Advertise on LinkedIn', 'Akış Şirketi'],
    elements: [...four.map((name, index) => link(name, company(index))), { ...button('Tümünü göster (20)'), ref: 'e5' }, link('Akış Şirketi', company('akis'))] };
  const read20 = async (inside, more = {}) => {
    let pressed = false;
    const at = () => pressed
      ? { lines: ['Yönet (20)', ...inside, 'Kapat', ...under.lines], elements: [{ role: 'dialog', name: 'Yönet (20)' }, ...inside.map(name => link(name, company(names.indexOf(name)))), button('Kapat'), ...under.elements] }
      : under;
    const session = chrome([], { snapshot: () => ({ profile: 'İş', browserId: 'browser-1', connectionId: 'connection-1', url, snapshotId: 'now', text: at().lines.join('\n'), elements: at().elements }),
      click: () => { pressed = true; return { clicked: true }; }, ...more });
    return { result: await expanded(session), session };
  };
  const { result, session } = await read20(names);
  assert.deepEqual([result.status, result.total, result.gaps], ['PARTIAL', 20, ['ROLE_UNPROVEN']]);
  assert.deepEqual(result.targets.map(item => [item.label, item.target]), names.map((name, index) => [name, 'handle:kurgu-' + index]));
  assert.equal(presses(session).length, 1);
  // The four entries under the dialog never fill up a dialog that lacks them or any other entry.
  for (const inside of [names.slice(0, 16), names.slice(4), names.slice(0, 19), []]) {
    const { result: short } = await read20(inside);
    assert.deepEqual([short.targets.length, short.gaps.includes('EXPAND_UNPROVEN')], [4, true], String(inside.length));
  }
});

test('expand: any other button, a link or a read-only profile is never pressed', async () => {
  for (const label of ['Tümünü göster (21)', 'Show all 20', 'Show all (20) pages', 'Tümünü göster']) {
    const session = manage({ label });
    assert.equal((await expanded(session)).targets.length, 4, label);
    assert.equal(presses(session).length, 0, label);
  }
  assert.equal(presses(manage({ label: 'Show all (20)' })).length, 0);
  for (const opener of [{ role: 'link', href: 'https://www.linkedin.com/manage/' }, { disabled: true }, { ref: undefined }]) {
    const session = manage({ opener });
    assert.ok((await expanded(session)).gaps.includes('EXPAND_UNAVAILABLE'));
    assert.equal(presses(session).length, 0);
  }
  const readOnly = manage({ tools: { health: () => ({ status: 'ready', profiles: ['İş'], accessMode: 'etkileşim', profilePolicies: { 'İş': { accessMode: 'salt-okuma' } } }) } });
  assert.ok((await expanded(readOnly)).gaps.includes('EXPAND_NOT_PERMITTED'));
  assert.equal(presses(readOnly).length, 0);
  for (const [code, gap] of [['READ_ONLY', 'EXPAND_NOT_PERMITTED'], ['COMMAND_TIMEOUT_UNCERTAIN', 'EXPAND_UNCERTAIN']]) {
    const session = manage({ tools: { click: () => refuse(code) } });
    const result = await expanded(session);
    assert.deepEqual([result.targets.length, result.gaps.includes(gap), presses(session).length], [4, true, 1], code);
  }
});

test('expand: a dialog that is not provably the same list changes nothing', async () => {
  for (const change of [{ dialog: '' }, { address: index => company('baska-' + index) },
    { names: [...listed, 'Kurgu 20'] }, { names: ['Yabancı 1', 'Yabancı 2'], address: index => company('yabanci-' + index) }]) {
    const result = await expanded(manage(change));
    assert.deepEqual([result.targets.length, result.gaps.includes('EXPAND_UNPROVEN'), result.gaps.includes('LIST_COLLAPSED')], [4, true, true], JSON.stringify(change));
  }
  // Fewer than counted, or a dialog that also holds suggestions, is not the managed list.
  const mixed = heading => ({ names: [...listed.slice(0, 17), heading, 'Yabancı 1', 'Yabancı 2', 'Yabancı 3'],
    address: index => index === 17 ? 'https://www.linkedin.com/feed/' : company(index) });
  for (const change of [{ names: listed.slice(0, 12) }, { title: 'Yönet (21)' }, { title: 'Yönettiğin sayfalar' }, { title: 'Yönet' },
    ...['Önerilen sayfalar', 'Bunlar da ilgini çekebilir', 'Takip edilen sayfalar', 'Ziyaret et'].map(mixed)]) {
    const result = await expanded(manage(change));
    assert.deepEqual([result.targets.length, result.gaps.includes('EXPAND_UNPROVEN')], [4, true], JSON.stringify(change));
  }
});

test('pilot: a lost, closed or foreign tab is never closed by number and its contents are dropped', async () => {
  const list = managed(['Kurgu Sayfa']);
  const good = page('facebook', ['Pages you manage (1)', ...list.lines], list.elements);
  const failing = code => { let count = 0; return chrome([good], { snapshot: args => count++ ? refuse(code)
    : { profile: 'İş', browserId: 'browser-1', connectionId: 'connection-1', url: good.url, text: good.lines.join('\n'), elements: good.elements } }); };
  for (const code of ['TAB_ACCESS_DENIED', 'USER_TAB_PROTECTED']) {
    const session = failing(code);
    const result = await read('facebook', session);
    assert.deepEqual([result.status, result.targets, result.gaps], ['BLOCKED', [], ['TAB_NOT_OWNED']], code);
    assert.deepEqual(session.tools(), ['health', 'new_tab', 'snapshot', 'snapshot']);
  }
  const closed = failing('TAB_CLOSED');
  const ended = await read('facebook', closed);
  assert.deepEqual([ended.status, ended.gaps.includes('READ_FAILED'), ended.gaps.includes('TAB_NOT_CLOSED')], ['BLOCKED', true, false]);
  assert.equal(closed.tools().includes('close_tab'), false);
  const foreign = { ...good, browserId: 'browser-2' };
  for (const state of [{ browserId: 'browser-2' }, { owned: false }, { profile: 'Proje A' }]) {
    const session = chrome([foreign], { get_state: () => ({ profile: 'İş', browserId: 'browser-1', connectionId: 'c', tabId: 7, owned: true, ...state }) });
    assert.deepEqual((await read('facebook', session)).gaps, ['TAB_UNVERIFIED', 'TAB_NOT_CLOSED']);
    assert.equal(session.tools().includes('close_tab'), false);
  }
  // Every tab this session opened is tried, and a list for another profile closes nothing.
  const two = { new_tab: () => refuse('ACTION_TIMEOUT'), list_tabs: () => ({ profile: 'İş', tabs: [{ tabId: 9, owned: true }, { tabId: 12, owned: true }] }) };
  const both = chrome([], { ...two, close_tab: args => args.tabId === 9 ? refuse('ACTION_TIMEOUT') : { closed: true } });
  assert.deepEqual((await read('facebook', both)).gaps, ['TAB_OUTCOME_UNCERTAIN', 'TAB_NOT_CLOSED']);
  assert.deepEqual(both.calls.filter(item => item.tool === 'close_tab').map(item => item.args.tabId), [9, 12]);
  const other = chrome([], { ...two, list_tabs: () => ({ profile: 'Proje A', tabs: [{ tabId: 9, owned: true }] }) });
  await read('facebook', other);
  assert.equal(other.tools().includes('close_tab'), false);
});

test('matching: Turkish spelling, variants and typos are suggestions with a stated reason', () => {
  assert.equal(fold('IŞILTI İĞDE'), fold('ışıltı iğde'));
  const reason = (label, name, handle = '') => match({ label, handle }, name)?.reason;
  assert.equal(reason('IŞILTI ÇİÇEK', 'ışıltı çiçek'), 'NAME');
  assert.equal(reason('isilti-cicek', 'Işıltı Çiçek'), 'NAME');
  assert.equal(reason('Bambaşka', 'Işıltı Çiçek', 'isilti.cicek'), 'HANDLE');
  assert.equal(reason('Işıltı Çiçek Resmi Kanalı TR', 'Işıltı Çiçek'), 'VARIANT');
  assert.equal(reason('Işıltı Çiçekk', 'Işıltı Çiçek'), 'FUZZY');
  assert.equal(reason('Deneme Şubesi 1', 'Deneme Şubesi 2'), undefined);
  assert.equal(reason('Kahve', 'Kahvaltı Evi'), undefined);
  assert.equal(reason('Resmi', 'Official'), undefined);
});

const target = (id, label, handle = '') => ({ target: 'id:' + id, label, handle });
const reading = (targets, change = {}) => ({ status: 'COMPLETE', parent: 'parent-1', targets, total: targets.length, gaps: [], ...change });
function open(clock = { now: Date.parse('2026-01-01T00:00:00Z') }) {
  const file = newLedger();
  const store = inventory(file, () => clock.now);
  const save = (org, profile, platform, result) => {
    const token = store.begin(org, profile, platform);
    try { store.save(org, profile, platform, token, result); } finally { store.release(token); }
    clock.now += 1000;
  };
  const row = (org, label, platform) => store.view(org, []).targets.find(item => item.label === label && (!platform || item.platform === platform));
  return { file, store, clock, save, row };
}

test('storage: tenant, profile, platform and parent rows stay apart and foreign keys are unknown', () => {
  const { store, save, row, file } = open();
  try {
    for (const org of ['tenant-a', 'tenant-b']) for (const profile of ['İş', 'Proje A']) for (const platform of ['facebook', 'linkedin']) {
      save(org, profile, platform, reading([target(1, 'Kurgu Sayfa')]));
    }
    assert.equal(store.view('tenant-a', []).targets.length, 4);
    assert.equal(store.view('tenant-c', []).targets.length, 0);
    for (const org of ['tenant-a', 'tenant-b']) store.addBrand(org, 'Kurgu Sayfa', []);
    const own = row('tenant-a', 'Kurgu Sayfa');
    const foreign = row('tenant-b', 'Kurgu Sayfa');
    const [brand] = store.view('tenant-a', []).brands;
    const [foreignBrand] = store.view('tenant-b', []).brands;
    assert.notEqual(own.key, foreign.key);
    assert.throws(() => store.confirm('tenant-a', foreign.key, brand.id, 'op', true), /TARGET_UNKNOWN/);
    assert.throws(() => store.reject('tenant-a', foreign.key, brand.id, 'op'), /TARGET_UNKNOWN/);
    assert.throws(() => store.confirm('tenant-a', own.key, foreignBrand.id, 'op', true), /BRAND_UNKNOWN/);
    const draft = { id: 'draft-a', revision: 'r1', provider: 'facebook', internalId: '1', handle: null };
    assert.throws(() => store.associate('tenant-a', draft, foreign.key, 'op'), /TARGET_UNKNOWN/);
    // The same profile name on another Chrome installation starts over.
    save('tenant-a', 'İş', 'facebook', reading([target(1, 'Kurgu Sayfa')], { parent: 'parent-2' }));
    assert.deepEqual(store.view('tenant-a', []).targets.filter(item => item.profile === 'İş' && item.platform === 'facebook').map(item => item.state).sort(), ['NOT_SEEN', 'SEEN']);
    const db = new DatabaseSync(file);
    try {
      const columns = db.prepare("SELECT name FROM pragma_table_info('inventory_targets')").all().map(item => item.name);
      assert.deepEqual(columns, ['key', 'org', 'profile', 'platform', 'parent', 'target', 'label', 'handle', 'first', 'last']);
    } finally { db.close(); }
  } finally { store.close(); }
});

test('storage: suggestions never confirm themselves and ambiguous ones need a second look', () => {
  const { store, save, row } = open();
  try {
    save('t', 'İş', 'facebook', reading([target(1, 'Örnek Kahve'), target(2, 'ORNEK KAHVE'), target(3, 'Tekil')]));
    save('t', 'İş', 'youtube', reading([target(4, 'Örnek Kahve TV', 'tekil')]));
    store.addBrand('t', 'Örnek Kahve', ['ÖK']);
    store.addBrand('t', 'Tekil', []);
    const view = store.view('t', []);
    assert.ok(view.targets.every(item => item.brand === null));
    const [coffee, single] = ['Örnek Kahve', 'Tekil'].map(name => view.brands.find(item => item.name === name).id);
    const double = row('t', 'ORNEK KAHVE');
    assert.deepEqual(double.warnings, ['DUPLICATE_LABEL']);
    assert.throws(() => store.confirm('t', double.key, coffee, 'op', false), /AMBIGUOUS_TARGET/);
    store.confirm('t', double.key, coffee, 'op', true);
    assert.throws(() => store.confirm('t', row('t', 'Örnek Kahve').key, coffee, 'op', false), /AMBIGUOUS_TARGET/);
    // Label points at one brand and handle at another.
    const mixed = row('t', 'Örnek Kahve TV');
    assert.deepEqual([mixed.warnings, mixed.suggestions.length], [['BRAND_COLLISION'], 2]);
    assert.throws(() => store.confirm('t', mixed.key, coffee, 'op', false), /AMBIGUOUS_TARGET/);
    store.reject('t', mixed.key, single, 'op');
    assert.deepEqual([row('t', 'Örnek Kahve TV').warnings, row('t', 'Örnek Kahve TV').suggestions.length], [[], 1]);
    store.confirm('t', mixed.key, coffee, 'op', false);
    assert.throws(() => store.confirm('t', mixed.key, single, 'op', true), /TARGET_HAS_BRAND/);
    store.reject('t', mixed.key, coffee, 'op');
    assert.equal(row('t', 'Örnek Kahve TV').brand, null);
  } finally { store.close(); }
});

test('storage: brand names and aliases are unique after folding and aliases feed suggestions', () => {
  const { store, save, row } = open();
  try {
    store.addBrand('t', 'Işıltı Optik', ['IO Gözlük']);
    store.addBrand('t', 'Başka Marka', []);
    assert.throws(() => store.addBrand('t', 'Üçüncü', ['ISILTI  OPTIK']), /ALIAS_IN_USE/);
    assert.throws(() => store.addBrand('t', 'Başka Marka', ['io gozluk']), /ALIAS_IN_USE/);
    for (const name of ['', '  ', '!!!', 'x'.repeat(101)]) assert.throws(() => store.addBrand('t', name, []), /BRAND_INVALID/);
    assert.equal(store.view('t', []).brands.length, 2);
    store.addBrand('t', 'isilti optik', ['Göz Evi']);
    assert.deepEqual(store.view('t', []).brands.find(item => item.name === 'Işıltı Optik').aliases, ['Göz Evi', 'IO Gözlük']);
    save('t', 'İş', 'tiktok', reading([target(1, 'gozevi', 'gozevi')]));
    assert.deepEqual(row('t', 'gozevi').suggestions.map(item => [item.name, item.reason]), [['Işıltı Optik', 'ALIAS']]);
  } finally { store.close(); }
});

test('storage: names that agree across platforms are grouped until a brand covers them', () => {
  const { store, save } = open();
  try {
    save('t', 'İş', 'facebook', reading([target(1, 'Örnek Kahve'), target(2, 'Yalnız Sayfa')]));
    save('t', 'Proje A', 'youtube', reading([target(3, 'ORNEK KAHVE TV')]));
    save('t', 'İş', 'instagram', reading([target(4, 'ornekkahve', 'ornekkahve')]));
    assert.deepEqual(store.view('t', []).groups, [{ name: 'Örnek Kahve', platforms: ['facebook', 'instagram', 'youtube'], count: 3 }]);
    store.addBrand('t', 'Örnek Kahve', []);
    assert.deepEqual(store.view('t', []).groups, []);
  } finally { store.close(); }
});

test('storage: refresh marks missing, blocked and old targets and keeps decisions', () => {
  const { store, save, row, clock } = open();
  try {
    save('t', 'İş', 'facebook', reading([target(1, 'Kalan'), target(2, 'Giden')]));
    store.addBrand('t', 'Kalan', []);
    const [brand] = store.view('t', []).brands;
    store.confirm('t', row('t', 'Kalan').key, brand.id, 'op', false);
    save('t', 'İş', 'facebook', reading([target(1, 'Kalan Yeni Ad')], { status: 'PARTIAL', total: 2, gaps: ['ENTRIES_MISSING'] }));
    assert.deepEqual([row('t', 'Giden').state, row('t', 'Kalan Yeni Ad').state, row('t', 'Kalan Yeni Ad').brand], ['NOT_SEEN', 'SEEN', brand.id]);
    let [scan] = store.view('t', []).scans;
    assert.deepEqual([scan.status, scan.observed, scan.total, scan.gaps], ['PARTIAL', 1, 2, ['ENTRIES_MISSING']]);
    assert.throws(() => store.confirm('t', row('t', 'Giden').key, brand.id, 'op', true), /TARGET_STALE/);

    const { succeeded } = scan;
    save('t', 'İş', 'facebook', reading([], { status: 'BLOCKED', parent: null, total: null, gaps: ['LOGIN_REQUIRED'] }));
    [scan] = store.view('t', []).scans;
    assert.deepEqual([scan.status, scan.succeeded, scan.observed, row('t', 'Kalan Yeni Ad').state], ['BLOCKED', succeeded, 1, 'STALE']);
    save('t', 'İş', 'facebook', reading([target(1, 'Kalan')]));
    assert.equal(row('t', 'Kalan').state, 'SEEN');
    clock.now += 25 * 60 * 60 * 1000;
    assert.equal(row('t', 'Kalan').state, 'STALE');
    assert.equal(store.view('t', []).scans[0].stale, true);
  } finally { store.close(); }
});

test('storage: one refresh runs at a time and a replaced one cannot save', () => {
  const { store, clock } = open();
  try {
    const first = store.begin('t', 'İş', 'facebook');
    assert.throws(() => store.begin('t', 'İş', 'facebook'), /REFRESH_RUNNING/);
    for (const args of [['other', 'İş', 'facebook'], ['t', 'Proje A', 'facebook'], ['t', 'İş', 'youtube']]) store.begin(...args);
    clock.now += 11 * 60 * 1000;
    const second = store.begin('t', 'İş', 'facebook');
    assert.throws(() => store.save('t', 'İş', 'facebook', first, reading([target(1, 'Geç')])), /REFRESH_RUNNING/);
    store.release(first);
    store.save('t', 'İş', 'facebook', second, reading([target(1, 'Yeni')]));
    store.release(second);
    assert.deepEqual(store.view('t', []).targets.map(item => item.label), ['Yeni']);
    store.release(store.begin('t', 'İş', 'facebook'));
  } finally { store.close(); }
});

test('drafts: a target needs the platform, a confirmed brand, a fresh read and no known mismatch', () => {
  const { store, save, row, clock } = open();
  try {
    save('t', 'İş', 'linkedin', reading([target(100200300, 'Kurgu')]));
    store.addBrand('t', 'Kurgu', []);
    const [brand] = store.view('t', []).brands;
    const { key } = row('t', 'Kurgu');
    const draft = { id: 'draft-a', revision: 'r1', provider: 'linkedin-page', internalId: '100200300', handle: null };
    assert.throws(() => store.associate('t', draft, key, 'op'), /TARGET_UNCONFIRMED/);
    store.confirm('t', key, brand.id, 'op', false);
    assert.throws(() => store.associate('t', { ...draft, provider: 'youtube' }, key, 'op'), /PLATFORM_MISMATCH/);
    assert.throws(() => store.associate('t', { ...draft, internalId: '999' }, key, 'op'), /CHANNEL_MISMATCH/);
    store.associate('t', draft, key, 'op');
    const saved = change => store.view('t', [{ ...draft, ...change }]).associations[0];
    assert.deepEqual(saved({}), { draft: 'draft-a', key, identity: 'ID_MATCH', authorized: false, problem: null });
    save('t', 'İş', 'facebook', reading([target(100200300, 'Kurgu')]));
    const facebookKey = row('t', 'Kurgu', 'facebook').key;
    store.confirm('t', facebookKey, brand.id, 'op', false);
    const other = { ...draft, id: 'draft-b', provider: 'facebook', internalId: '999' };
    store.associate('t', other, facebookKey, 'op');
    assert.equal(store.view('t', [other]).associations[0].identity, 'UNPROVEN');
    assert.equal(saved({ internalId: 'opaque' }).identity, 'UNPROVEN');
    assert.equal(saved({ revision: 'r2' }).problem, 'DRAFT_CHANGED');
    assert.equal(saved({ internalId: '999' }).problem, 'CHANNEL_MISMATCH');
    store.reject('t', key, brand.id, 'op');
    assert.equal(saved({}).problem, 'BRAND_CHANGED');
    store.confirm('t', key, brand.id, 'op', false);
    clock.now += 25 * 60 * 60 * 1000;
    assert.equal(saved({}).problem, 'TARGET_STALE');
    assert.throws(() => store.associate('t', draft, key, 'op'), /TARGET_STALE/);
  } finally { store.close(); }
});
