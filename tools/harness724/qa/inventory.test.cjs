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
  elements: names.map((name, index) => link(name, `${facebook}/profile.php?id=${first + index}`)),
});

test('discovery: the fictional 9 Facebook, 22 YouTube and 4 of 20 LinkedIn targets are read through the real schemas', async () => {
  await withLocalHarness(root, async call => {
    const run = platform => discover(platform, 'Synthetic A', call, async () => {});
    const pages = await run('facebook');
    assert.deepEqual([pages.status, pages.targets.length, pages.total, pages.gaps], ['COMPLETE', 9, 9, []]);
    assert.equal(pages.targets.some(item => item.label === 'Örnek Öneri'), false);
    assert.equal(pages.targets[0].target, 'id:900000000001');

    // The switcher states no total, so 22 is never called all of them.
    const channels = await run('youtube');
    assert.deepEqual([channels.status, channels.targets.length, channels.total], ['PARTIAL', 22, null]);
    assert.ok(channels.gaps.includes('TOTAL_NOT_STATED'));
    assert.equal(new Set(channels.targets.map(item => item.target)).size, 22);

    const linkedin = await run('linkedin');
    assert.deepEqual([linkedin.status, linkedin.targets.length, linkedin.total], ['PARTIAL', 4, 20]);
    assert.deepEqual(linkedin.gaps.sort(), ['ENTRIES_MISSING', 'LIST_COLLAPSED']);
    assert.deepEqual(linkedin.targets.map(item => item.target), ['id:70001', 'id:70002', 'id:70003', 'id:70004']);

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
  const uncertain = chrome([], { new_tab: () => refuse('ACTION_TIMEOUT'), list_tabs: () => ({ tabs: [
    { tabId: 9, owned: true, profile: 'İş' }, { tabId: 10, owned: false, profile: 'İş' }, { tabId: 11, owned: true, profile: 'Proje A' }] }) });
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

  // A LinkedIn company link without the admin address is somebody else's page.
  const company = 'https://www.linkedin.com/company/';
  const linkedin = await read('linkedin', chrome([page('linkedin', ['My pages (1)', 'Kurgu', 'Takip Edilen', 'Start a post'],
    [link('Kurgu', company + '5001/admin/'), link('Takip Edilen', company + 'takip/')])]));
  assert.deepEqual([linkedin.status, linkedin.targets.map(item => item.target)], ['COMPLETE', ['id:5001']]);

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
  // Two addresses for one visible place: neither can be trusted.
  const one = await read('facebook', chrome([page('facebook', ['Pages you manage (1)', 'Kurgu Sayfa', 'Create post', 'Discover', 'Kurgu Sayfa', 'Follow'], list.elements)]));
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
