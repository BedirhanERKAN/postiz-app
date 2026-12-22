// Preparing a chosen target against scripted pages. No browser and no network.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { join } = require('node:path');
const { build, newLedger } = require('./support.cjs');
const service = join(build, 'apps/backend/src/services/harness724');
const { choices, onLoopback, prepare, preview: share, testComposer } = require(join(service, 'composer.js'));
const { inventory } = require(join(service, 'inventory.js'));

const base = 'http://127.0.0.1:4725';
const target = { platform: 'linkedin', profile: 'İş', target: 'handle:kurgu', handle: 'kurgu', label: 'Kurgu' };
const file = { name: 'photo-1.png', type: 'image/png', size: 100, sha256: 'a'.repeat(64) };
const refuse = code => { throw Object.assign(new Error('page text must not leak'), { code }); };
const active = (label = 'Kurgu', path = '/linkedin/company/kurgu/') => ({ role: 'link', name: 'Active account: ' + label, href: base + path });
const input = change => ({ ref: 'e2', role: 'textbox', type: 'file', name: 'Files', uploadTarget: true, accept: 'image/png,video/mp4', multiple: true, ...change });
const preview = { role: 'group', name: 'Preview: photo-1.png' };

function chrome({ elements = [active(), input()], after = [...elements, preview], url, tools: change = {} } = {}) {
  const calls = [];
  let given = false, opened;
  const identity = { profile: 'İş', browserId: 'browser-1', connectionId: 'connection-1' };
  const tools = {
    health: () => ({ status: 'ready', profiles: ['İş'], accessMode: 'etkileşim' }),
    new_tab: args => { opened = args.url; return { ...identity, tabId: 7, owned: true, url: args.url }; },
    snapshot: () => ({ ...identity, url: url ?? opened, snapshotId: 's' + calls.length, text: '', elements: given ? after : elements }),
    upload_file: args => { given = true; return { ...identity, assigned: true, fileCount: args.files.length, selectionRetained: true, siteUpload: 'unverified' }; },
    close_tab: () => ({ closed: true }), ...change,
  };
  const call = async (tool, args) => { calls.push({ tool, args }); return tools[tool](args); };
  return { call, calls, tools: () => calls.map(item => item.tool) };
}
const run = (session, item = target, files = [file], test = base) =>
  prepare(item, files, test ? onLoopback(test, session.call) : session.call, test, async () => {});

test('composer: files reach the one verified input of the chosen active account and nothing is pressed', async () => {
  const session = chrome();
  assert.deepEqual(await run(session), { status: 'PREPARED', reason: 'FILES_ATTACHED', tab: 'OPEN' });
  assert.deepEqual(session.tools(), ['health', 'new_tab', 'snapshot', 'upload_file', 'snapshot']);
  assert.deepEqual(session.calls[1].args, { profile: 'İş', url: base + '/composer/linkedin', active: false });
  const { operationId, ...args } = session.calls[3].args;
  assert.match(operationId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(args, { profile: 'İş', tabId: 7, snapshotId: 's3', ref: 'e2', files: ['photo-1.png'] });
});

test('composer: an unknown or different account, address or file field gets no file', async () => {
  for (const [change, reason] of [
    [{ elements: [input()] }, 'IDENTITY_UNKNOWN'], [{ elements: [active(), active(), input()] }, 'IDENTITY_UNKNOWN'],
    [{ elements: [active('Başka', '/linkedin/company/baska/'), input()] }, 'IDENTITY_MISMATCH'],
    // The same name with another address is another account.
    [{ elements: [active('Kurgu', '/linkedin/company/kurgu-2/'), input()] }, 'IDENTITY_MISMATCH'],
    [{ elements: [active('Kurgu', '/facebook/kurgu'), input()] }, 'IDENTITY_MISMATCH'],
    [{ elements: [{ ...active(), href: 'https://www.linkedin.com/company/kurgu/' }, input()] }, 'IDENTITY_MISMATCH'],
    [{ elements: [active()] }, 'FILE_INPUT_UNKNOWN'], [{ elements: [active(), input(), input()] }, 'FILE_INPUT_UNKNOWN'],
    [{ elements: [active(), input({ accept: '' })] }, 'FILE_INPUT_UNKNOWN'], [{ elements: [active(), input({ accept: 'video/*' })] }, 'FILE_INPUT_UNKNOWN'],
    [{ elements: [active(), input({ disabled: true })] }, 'FILE_INPUT_UNKNOWN'], [{ elements: [active(), input({ uploadTarget: undefined })] }, 'FILE_INPUT_UNKNOWN'],
    [{ url: base + '/composer/facebook' }, 'TARGET_PAGE_MISMATCH'], [{ url: 'https://www.linkedin.com/company/kurgu/' }, 'TARGET_PAGE_MISMATCH'],
  ]) {
    const session = chrome(change);
    assert.deepEqual(await run(session), { status: 'REFUSED', reason, tab: 'CLOSED' }, JSON.stringify(change));
    assert.equal(session.tools().includes('upload_file'), false);
  }
  const single = chrome({ elements: [active(), input({ multiple: false })] });
  assert.equal((await run(single, target, [file, { ...file, name: 'b.png' }])).reason, 'FILE_INPUT_UNKNOWN');
  const readOnly = chrome({ tools: { health: () => ({ status: 'ready', profiles: ['İş'], accessMode: 'salt-okuma' }) } });
  assert.deepEqual([(await run(readOnly)).reason, readOnly.tools()], ['UPLOAD_NOT_PERMITTED', ['health']]);
});

test('composer: a refusal is final, an unclear upload is never repeated and a lost tab is left alone', async () => {
  for (const code of ['UPLOAD_UNAVAILABLE', 'UPLOAD_DENIED', 'STALE_SNAPSHOT', 'READ_ONLY']) {
    const session = chrome({ tools: { upload_file: () => refuse(code) } });
    assert.deepEqual(await run(session), { status: 'REFUSED', reason: code, tab: 'CLOSED' });
  }
  for (const upload of [() => refuse('COMMAND_TIMEOUT_UNCERTAIN'), () => refuse('UPLOAD_ASSIGNMENT_UNCERTAIN'), () => refuse(), () => ({ assigned: true, fileCount: 2, selectionRetained: true }),
    () => ({ assigned: true, fileCount: 1, selectionRetained: false })]) {
    const session = chrome({ tools: { upload_file: upload } });
    assert.deepEqual(await run(session), { status: 'REVIEW', reason: 'UPLOAD_UNCERTAIN', tab: 'OPEN' });
    assert.equal(session.tools().filter(tool => tool === 'upload_file').length, 1);
    assert.equal(session.tools().includes('close_tab'), false);
  }
  assert.equal((await run(chrome({ after: [active(), input()] }))).reason, 'PREVIEW_UNVERIFIED');
  assert.equal((await run(chrome({ after: [active('Başka'), input(), preview] }))).reason, 'PREVIEW_UNVERIFIED');
  const foreign = chrome({ tools: { snapshot: () => ({ profile: 'İş', browserId: 'browser-2', connectionId: 'connection-1' }) } });
  assert.deepEqual([await run(foreign), foreign.tools().includes('close_tab')], [{ status: 'REVIEW', reason: 'TAB_UNVERIFIED', tab: 'OPEN' }, false]);
  assert.equal((await run(chrome({ tools: { new_tab: () => refuse('DOMAIN_DENIED') } }))).reason, 'SITE_POLICY_DENIED');
});

test('composer: a real site only gets its own page opened, whatever it shows', async () => {
  for (const [item, url, reason] of [
    [target, 'https://www.linkedin.com/company/kurgu/', 'COMPOSER_UNKNOWN'],
    [{ ...target, platform: 'facebook', target: 'id:900000000001' }, 'https://www.facebook.com/profile.php?id=900000000001', 'COMPOSER_UNKNOWN'],
    [{ ...target, platform: 'youtube', target: 'handle:kurgu' }, 'https://www.youtube.com/@kurgu', 'DRAFT_AUTOSAVE'],
  ]) {
    const session = chrome();
    assert.deepEqual(await run(session, item, [file], null), { status: 'HANDOFF', reason, tab: 'OPEN' });
    assert.deepEqual(session.tools(), ['health', 'new_tab', 'snapshot']);
    assert.equal(session.calls[1].args.url, url);
  }
  assert.equal((await run(chrome({ url: 'https://www.facebook.com/profile.php?id=2' }), { ...target, platform: 'facebook', target: 'id:1' }, [], null)).reason, 'TARGET_PAGE_MISMATCH');
  assert.equal((await run(chrome({ url: 'https://www.linkedin.com/company/kurgu/admin/dashboard/' }), target, [], null)).reason, 'COMPOSER_UNKNOWN');
  assert.equal((await run(chrome({ url: 'https://www.linkedin.com/company/123/admin/dashboard/' }), target, [], null)).reason, 'TARGET_PAGE_MISMATCH');
  for (const item of [{ ...target, platform: 'youtube', target: 'page:12345' }, { ...target, platform: 'instagram' }]) {
    const session = chrome();
    assert.deepEqual([(await run(session, item)).reason, session.tools()], ['TARGET_ADDRESS_UNKNOWN', []]);
  }
});

// Instagram's shape: a settings page with a picture field of its own, and a home page whose dialog opens in two presses.
const site = 'https://www.instagram.com/';
const me = (name = 'kurgu') => ({ ref: 'me', role: 'link', name: 'Profile', href: site + name + '/' });
const picture = { ref: 'picture', role: 'textbox', type: 'file', name: '', uploadTarget: true, accept: 'image/jpeg,image/png' };
const create = { ref: 'create', role: 'link', name: 'Create', href: site + '#' };
const entry = { ref: 'post', role: 'link', name: 'Post', href: site + '#' };
const dialog = { role: 'dialog', name: 'Create new post' };
const media = { ref: 'media', role: 'textbox', type: 'file', name: '', uploadTarget: true, accept: 'image/jpeg,image/png,video/mp4', multiple: true };
const next = { ref: 'next', role: 'button', name: 'Next' };
function instagram(change = {}) {
  const { edit = [me(), picture], home = [me(), create], menu = [...home, entry], opened = [...home, dialog, media], cropped = [...home, { role: 'dialog', name: 'Crop' }, next],
    editUrl = site + 'accounts/edit/', tools: more = {} } = change;
  const calls = [];
  const urls = new Map();
  let stage = 0, edits = 0;
  const identity = { profile: 'İş', browserId: 'browser-1', connectionId: 'connection-1' };
  const tools = {
    health: () => ({ status: 'ready', profiles: ['İş'], accessMode: 'etkileşim' }),
    new_tab: args => {
      urls.set(urls.size + 1, args.url);
      if (args.url.includes('edit')) edits++;
      return { ...identity, tabId: urls.size, owned: true, url: args.url };
    },
    snapshot: ({ tabId }) => ({ ...identity, snapshotId: 's', ...(urls.get(tabId).includes('edit')
      ? { url: editUrl, elements: typeof edit === 'function' ? edit(edits) : edit } : { url: site, elements: [home, menu, opened, cropped][stage] }) }),
    click: () => { stage++; return { clicked: true }; },
    // The real dialog replaces its field, so the selection is not retained.
    upload_file: () => { stage = 3; return { assigned: true, fileCount: 1, selectionRetained: false }; },
    close_tab: () => ({ closed: true }), ...more,
  };
  const call = async (tool, args) => { calls.push({ tool, args }); return tools[tool](args); };
  return { call, calls, count: tool => calls.filter(item => item.tool === tool).length };
}
const handle = { platform: 'instagram', profile: 'İş', target: 'handle:kurgu', handle: 'kurgu', label: 'kurgu' };
const shown = session => share(handle, [file], session.call, async () => {});

test('preview: the file goes only to the new dialog field and the run ends at the preview', async () => {
  const session = instagram();
  assert.deepEqual(await shown(session), { status: 'PREPARED', reason: 'PREVIEW_READY', tab: 'OPEN' });
  assert.deepEqual(session.calls.filter(item => item.tool === 'click').map(item => item.args.ref), ['create', 'post']);
  assert.deepEqual(session.calls.filter(item => item.tool === 'upload_file').map(item => [item.args.ref, item.args.tabId]), [['media', 2]]);
  assert.deepEqual(session.calls.filter(item => item.tool === 'close_tab').map(item => item.args.tabId), [1]);
  // Turkish names, and a site that opens the dialog with the first press.
  const turkish = [{ ...me(), name: 'Profil' }, { ...create, name: 'Oluştur' }];
  const direct = [...turkish, { role: 'dialog', name: 'Yeni gönderi oluştur' }, media];
  const short = instagram({ home: turkish, menu: direct, cropped: [...turkish, { role: 'dialog', name: 'Kırp' }, { ...next, name: 'İleri' }] });
  assert.equal((await shown(short)).reason, 'PREVIEW_READY');
  assert.equal(short.count('click'), 1);
});

test('preview: the menu entry "GönderiGönderi" is pressed only as the one new entry after Create', async () => {
  const home = [{ ...me(), name: 'Profil' }, { ...create, name: 'Oluştur' }];
  const double = { ...entry, name: 'GönderiGönderi' };
  const at = (menu, start = home) => instagram({ home: start, menu, opened: [...start, { role: 'dialog', name: 'Yeni gönderi oluştur' }, media],
    cropped: [...start, { role: 'dialog', name: 'Kırp' }, { ...next, name: 'İleri' }] });
  const session = at([...home, double]);
  assert.equal((await shown(session)).reason, 'PREVIEW_READY');
  assert.deepEqual(session.calls.filter(item => item.tool === 'click').map(item => item.args.ref), ['create', 'post']);
  // Two entries, other wording, a link elsewhere, or one that was there before Create are never pressed.
  for (const [menu, start] of [[[...home, double, { ...double, ref: 'x' }]], [[...home, double, { ...entry, ref: 'x', name: 'Gönderi' }]],
    [[...home, { ...double, name: 'GönderiGönderiGönderi' }]], [[...home, { ...double, name: 'Gönderi Gönderi' }]], [[...home, { ...double, name: 'GönderiGönderiler' }]],
    [[...home, { ...double, href: site + 'p/1/' }]], [[...home, double], [...home, double]]]) {
    const other = at(menu, start);
    assert.deepEqual([(await shown(other)).reason, other.count('click'), other.count('upload_file')], ['COMPOSER_UNKNOWN', 1, 0], JSON.stringify(menu.slice(2)));
  }
  // Without Create nothing is pressed at all.
  const alone = at([home[0], double], [home[0], double]);
  assert.deepEqual([(await shown(alone)).reason, alone.count('click')], ['COMPOSER_UNKNOWN', 0]);
});

test('preview: a dialog that hides the profile link needs a second look at the settings page', async () => {
  const hidden = { opened: [dialog, media], cropped: [{ role: 'dialog', name: 'Crop' }, next] };
  const session = instagram(hidden);
  assert.equal((await shown(session)).reason, 'PREVIEW_READY');
  assert.equal(session.calls.filter(item => item.tool === 'new_tab' && item.args.url.includes('edit')).length, 2);
  // The account was switched while the composer opened.
  const switched = instagram({ ...hidden, edit: round => [me(round === 1 ? 'kurgu' : 'baska')] });
  assert.deepEqual([(await shown(switched)).reason, switched.count('upload_file')], ['IDENTITY_MISMATCH', 0]);
  const visible = instagram({ opened: [me('baska'), dialog, media] });
  assert.deepEqual([(await shown(visible)).reason, visible.count('upload_file')], ['IDENTITY_MISMATCH', 0]);
});

test('preview: an unproven account, control, dialog or field gets no file', async () => {
  for (const [change, reason] of [
    [{ edit: [me('baska')] }, 'IDENTITY_MISMATCH'], [{ edit: [picture] }, 'IDENTITY_UNKNOWN'], [{ edit: [me(), me('baska')] }, 'IDENTITY_UNKNOWN'],
    [{ editUrl: site + 'accounts/login/' }, 'LOGIN_REQUIRED'], [{ editUrl: site }, 'TARGET_PAGE_MISMATCH'], [{ editUrl: 'https://example.invalid/accounts/edit/' }, 'TARGET_PAGE_MISMATCH'],
    [{ home: [me('baska'), create] }, 'IDENTITY_MISMATCH'], [{ home: [me(), create, { role: 'dialog', name: 'Notifications' }] }, 'COMPOSER_BLOCKED'],
    [{ home: [me()] }, 'COMPOSER_UNKNOWN'], [{ home: [me(), create, { ...create, ref: 'x' }] }, 'COMPOSER_UNKNOWN'], [{ home: [me(), { ...create, href: site + 'create/' }] }, 'COMPOSER_UNKNOWN'],
    [{ menu: [me(), create] }, 'COMPOSER_UNKNOWN'], [{ opened: [me(), media] }, 'FILE_INPUT_UNKNOWN'], [{ opened: [me(), dialog, picture] }, 'FILE_INPUT_UNKNOWN'],
    [{ opened: [me(), dialog, media, media] }, 'FILE_INPUT_UNKNOWN'], [{ opened: [me(), media, dialog] }, 'FILE_INPUT_UNKNOWN'], [{ opened: [me(), { role: 'dialog', name: 'Edit photo' }, media] }, 'FILE_INPUT_UNKNOWN'],
  ]) {
    const session = instagram(change);
    const result = await shown(session);
    assert.deepEqual([result.status, result.reason, session.count('upload_file')], ['REFUSED', reason, 0], JSON.stringify(change));
  }
  const readOnly = instagram({ tools: { health: () => ({ status: 'ready', profiles: ['İş'], accessMode: 'salt-okuma' }) } });
  assert.deepEqual([(await shown(readOnly)).reason, readOnly.calls.length], ['UPLOAD_NOT_PERMITTED', 1]);
});

test('preview: a chat field or a late dialog never receives the file, and feed arrows do not hide the preview', async () => {
  const chat = { ...media, ref: 'chat', accept: 'image/*,video/*' };
  const present = instagram({ home: [me(), create, chat] });
  assert.deepEqual([(await shown(present)).reason, present.count('click'), present.count('upload_file')], ['OTHER_FILE_FIELD', 0, 0]);
  for (const opened of [[me(), dialog, media, chat], [me(), chat, dialog], [me(), dialog, { ...media, disabled: true }]]) {
    const session = instagram({ opened });
    assert.deepEqual([(await shown(session)).reason, session.count('upload_file')], ['FILE_INPUT_UNKNOWN', 0]);
  }
  // A chat field shows first and the composer's own one follows.
  let looks = 0;
  const base = instagram();
  const late = instagram({ tools: { snapshot: async args => {
    const reply = await base.call('snapshot', args);
    if (!reply.elements.includes(media)) return reply;
    return { ...reply, elements: looks++ ? [me(), dialog, media, chat] : [me(), dialog, chat] };
  }, new_tab: args => base.call('new_tab', args), click: args => base.call('click', args) } });
  assert.deepEqual([(await shown(late)).reason, late.count('upload_file')], ['FILE_INPUT_UNKNOWN', 0]);
  const arrow = { ref: 'arrow', role: 'button', name: 'Next' };
  const feed = instagram({ home: [me(), create, arrow], cropped: [{ role: 'dialog', name: 'Crop' }, next, me(), create, arrow] });
  assert.equal((await shown(feed)).reason, 'PREVIEW_READY');
  // Without the dialog's own button the arrow is no proof.
  const only = instagram({ cropped: [arrow, me(), { role: 'dialog', name: 'Crop' }] });
  assert.equal((await shown(only)).reason, 'PREVIEW_UNVERIFIED');
});

test('preview: unclear presses, uploads and previews are not repeated, and nothing after the preview is pressed', async () => {
  const press = instagram({ tools: { click: () => refuse('COMMAND_TIMEOUT_UNCERTAIN') } });
  assert.deepEqual([(await shown(press)).reason, press.count('click'), press.count('upload_file')], ['PRESS_UNCERTAIN', 1, 0]);
  const upload = instagram({ tools: { upload_file: () => refuse('UPLOAD_ASSIGNMENT_UNCERTAIN') } });
  assert.deepEqual([await shown(upload), upload.count('upload_file')], [{ status: 'REVIEW', reason: 'UPLOAD_UNCERTAIN', tab: 'OPEN' }, 1]);
  for (const cropped of [[me(), dialog, media], [me(), { role: 'dialog', name: 'Crop' }], [me('baska'), { role: 'dialog', name: 'Crop' }, next]]) {
    const session = instagram({ cropped });
    assert.deepEqual(await shown(session), { status: 'REVIEW', reason: 'PREVIEW_UNVERIFIED', tab: 'OPEN' });
    assert.deepEqual([session.count('upload_file'), session.count('click')], [1, 2]);
  }
});

test('composer: files, the test address and loopback addresses are checked', async () => {
  assert.deepEqual(choices([{ ...file, extra: 1 }]), [file]);
  for (const bad of [undefined, [], Array.from({ length: 5 }, (_, index) => ({ ...file, name: index + '.png' })), [file, file], [{ ...file, name: '../a.png' }],
    [{ ...file, name: 'a.pdf', type: 'application/pdf' }], [{ ...file, type: 'video/mp4' }], [{ ...file, size: 5 * 1024 * 1024 + 1 }], [{ ...file, sha256: 'x' }], [null]]) {
    assert.throws(() => choices(bad), /MEDIA_INVALID/);
  }
  for (const address of ['https://127.0.0.1:4725', 'http://localhost:4725', 'http://127.0.0.1:4725/', 'http://127.0.0.1.example.invalid:4725', 'https://www.linkedin.com']) {
    process.env.POSTIZ_HARNESS724_TEST_COMPOSER = address;
    assert.throws(testComposer, address);
  }
  delete process.env.POSTIZ_HARNESS724_TEST_COMPOSER;
  assert.equal(testComposer(), undefined);
  // With a test composer no call can carry a real address.
  const session = chrome();
  const call = onLoopback(base, session.call);
  assert.equal((await call('new_tab', { url: 'https://www.linkedin.com/feed/' })).url, 'https://www.linkedin.com/feed/');
  assert.equal(session.calls[0].args.url, base + '/linkedin/feed/');
  await assert.rejects(call('new_tab', { url: 'https://example.invalid/' }));
  assert.equal(session.calls.length, 1);
});

test('composer: only a fresh target with the compared id is reserved, once', () => {
  const clock = { now: Date.parse('2026-01-01T00:00:00Z') };
  const store = inventory(newLedger(), () => clock.now);
  try {
    const save = targets => {
      const token = store.begin('t', 'İş', 'linkedin');
      store.save('t', 'İş', 'linkedin', token, { status: 'PARTIAL', parent: 'p', targets, total: null, gaps: [] });
      store.release(token);
    };
    save([target]);
    const [{ key }] = store.view('t', []).targets;
    const reserve = (id = target.target, org = 't') => store.reserve(org, key, id, [file], 'op');
    assert.throws(() => reserve('handle:kurgu-2'), /TARGET_CHANGED/);
    assert.throws(() => reserve(undefined, 'other'), /TARGET_UNKNOWN/);
    clock.now += 16 * 60 * 1000;
    assert.throws(reserve, /TARGET_STALE/);
    assert.equal(store.view('t', []).targets[0].preparable, false);
    save([target]);
    const { run: first } = reserve();
    assert.throws(() => reserve(), /PREPARATION_OPEN/);
    assert.throws(() => store.clear('t', first, 'OUTCOME_UNCERTAIN', 'op'), /RESET_REFUSED/);
    store.settle(first, { status: 'PREPARED', reason: 'FILES_ATTACHED', tab: 'OPEN' });
    assert.throws(() => reserve(), /PREPARATION_OPEN/);
    assert.throws(() => store.clear('t', first, 'UPLOAD_UNCERTAIN', 'op'), /RESET_REFUSED/);
    assert.throws(() => store.clear('other', first, 'FILES_ATTACHED', 'op'), /RESET_REFUSED/);
    store.clear('t', first, 'FILES_ATTACHED', 'op');
    store.settle(reserve().run, { status: 'REFUSED', reason: 'IDENTITY_MISMATCH', tab: 'CLOSED' });
    reserve();
    // A target that left the list is not used.
    clock.now += 1000;
    save([{ ...target, target: 'handle:baska' }]);
    assert.throws(() => reserve(), /TARGET_STALE/);
  } finally { store.close(); }
});
