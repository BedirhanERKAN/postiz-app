// The lock of driver.mjs against an adapter that asks for things it may not have. No browser, network or account.
//   node --test tools/harness724/platforms/video/driver.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprint, lockScope, scopedDriver } from './driver.mjs';
import { prepare } from './index.mjs';
import { CHANNEL, fakeDriver, HANDLE, OTHER, PROFILE } from './fake-driver.mjs';

const bytes = Buffer.from('synthetic video for a test'), sha256 = createHash('sha256').update(bytes).digest('hex');
const uploads = mkdtempSync(join(tmpdir(), 'h724v-')), clip = { name: 'p724-0a1b2c3d.mp4', type: 'video/mp4', size: bytes.length, sha256 };
writeFileSync(join(uploads, clip.name), bytes);
const START = Date.parse('2026-12-23T10:00:00.000Z');
const base = { version: 1, job: randomUUID(), test: true, createdAt: '2026-12-23T10:00:00.000Z', expiresAt: '2026-12-23T10:10:00.000Z', profile: PROFILE, allowDraft: true, files: [clip] };
const requests = {
  youtube: { ...base, platform: 'youtube', origin: 'https://studio.youtube.com', account: CHANNEL, title: 'Deneme', description: 'Deneme #deneme', madeForKids: false },
  tiktok: { ...base, platform: 'tiktok', origin: 'https://www.tiktok.com', account: HANDLE, title: '', description: 'Deneme #deneme', madeForKids: null },
};
function setup(platform, { scenario, change, folder = uploads, clock = { now: START }, signal } = {}) {
  const site = fakeDriver({ scenario }), scope = lockScope({ ...requests[platform], ...change }, START);
  const driver = scopedDriver({ scope, call: site.call, uploads: folder, now: () => clock.now, wait: site.wait, signal });
  const count = tool => site.log.filter(call => call.tool === tool).length;
  // Opens the upload page and reads it, like the adapter does.
  const enter = async () => {
    if (platform === 'tiktok') { const home = await driver.call('new_tab', { url: 'https://www.tiktok.com/' }); await driver.call('snapshot', home); await driver.call('close_tab', home); }
    const { tabId } = await driver.call('new_tab', { url: platform === 'youtube' ? `https://studio.youtube.com/channel/${CHANNEL}/videos/upload?d=ud` : 'https://www.tiktok.com/tiktokstudio/upload' });
    return tabId;
  };
  const find = async (tabId, rule) => { const page = await driver.call('snapshot', { tabId }), item = page.elements.find(rule); return { tabId, snapshotId: page.snapshotId, ref: item?.ref }; };
  const give = async tabId => driver.call('upload_file', { ...await find(tabId, item => item.uploadTarget), files: [clip.name], operationId: randomUUID() });
  return { site, scope, driver, count, enter, find, give, clock };
}

for (const platform of ['youtube', 'tiktok']) test(`${platform}: the adapter reaches the last screen through the lock, which sees it too`, async () => {
  const { site, scope, driver, count } = setup(platform);
  assert.equal(await driver.final(), false);
  const result = await prepare(driver, scope);
  assert.deepEqual([result.status, result.reason, result.text, driver.refused()], ['PREPARED', 'FINAL_SCREEN', 'PROVEN', null]);
  assert.equal(await driver.final(), true);
  assert.deepEqual([driver.tabs().length, count('upload_file'), site.pressed.length], [1, 1, platform === 'youtube' ? 3 : 0]);
  // The text no longer matches: the lock takes its word back, whatever the adapter said.
  for (const tab of site.tabs.values()) tab.texts = {};
  const { conditions } = site.log.findLast(call => call.tool === 'verify');
  await driver.call('verify', { tabId: driver.tabs()[0], conditions });
  assert.equal(await driver.final(), false);
});

test('only an exact, short and synthetic request is locked, and later changes do not reach it', () => {
  const request = structuredClone(requests.youtube);
  for (const [change, code] of [[{ test: false }, 'REQUEST_INVALID'], [{ publish: true }, 'REQUEST_INVALID'], [{ version: 2 }, 'REQUEST_INVALID'], [{ job: 'x' }, 'REQUEST_INVALID'], [{ files: [{ ...clip, sha256: 'x' }] }, 'REQUEST_INVALID'],
    [{ expiresAt: '2026-12-23T10:10:00.001Z' }, 'REQUEST_INVALID'], [{ createdAt: '2026-12-23T10:02:00.000Z' }, 'REQUEST_INVALID'], [{ expiresAt: 'soon' }, 'REQUEST_INVALID'],
    [{ origin: 'https://www.youtube.com' }, 'ORIGIN_INVALID'], [{ origin: 'https://www.tiktok.com' }, 'ORIGIN_INVALID'], [{ platform: 'instagram' }, 'ORIGIN_INVALID'],
    [{ account: 'x' }, 'ACCOUNT_INVALID'], [{ madeForKids: null }, 'AUDIENCE_REQUIRED'], [{ files: [] }, 'MEDIA_INVALID'], [{ files: [clip, { ...clip, name: 'a.png', type: 'image/png' }] }, 'MEDIA_INVALID']]) {
    assert.throws(() => lockScope({ ...request, ...change }, START), { code }, JSON.stringify(change).slice(0, 80));
  }
  assert.throws(() => lockScope(request, START + 600_000), { code: 'APPROVAL_EXPIRED' });
  const scope = lockScope(request, START), print = fingerprint(scope);
  request.account = OTHER; request.files[0].sha256 = '0'.repeat(64);
  assert.deepEqual([scope.account, scope.files[0].sha256, fingerprint(scope)], [CHANNEL, sha256, print]);
  assert.throws(() => { scope.title = 'x'; }, TypeError);
  for (const change of [{ profile: 'Baska' }, { account: OTHER }, { title: 'x' }, { description: 'x' }, { madeForKids: true }, { expiresAt: '2026-12-23T10:09:00.000Z' }, { files: [{ ...clip, sha256: '0'.repeat(64) }] }]) {
    assert.notEqual(fingerprint(lockScope({ ...requests.youtube, ...change }, START)), print);
  }
});

test('other tools, addresses, profiles and tabs are refused, and one refusal ends the run', async () => {
  for (const [tool, args, code] of [['press', { key: 'Enter' }, 'TOOL_NOT_ALLOWED'], ['navigate', { url: 'https://studio.youtube.com/' }, 'TOOL_NOT_ALLOWED'], ['screenshot', {}, 'TOOL_NOT_ALLOWED'], ['upload_lease', { action: 'request' }, 'TOOL_NOT_ALLOWED'],
    ['new_tab', { url: 'https://example.com/' }, 'DOMAIN_DENIED'], ['new_tab', { url: `https://studio.youtube.com/channel/${OTHER}/videos/upload?d=ud` }, 'DOMAIN_DENIED'], ['new_tab', { url: 'https://www.tiktok.com/' }, 'DOMAIN_DENIED'],
    ['health', { profile: 'Baska' }, 'PROFILE_NOT_LISTED'], ['snapshot', { tabId: 99 }, 'TAB_UNVERIFIED'], ['close_tab', { tabId: 99 }, 'TAB_UNVERIFIED']]) {
    const { driver, site } = setup('youtube');
    await assert.rejects(driver.call(tool, args), { code });
    await assert.rejects(driver.call('health'), { code });
    assert.equal(site.log.length, 0, tool);
  }
});

test('nothing that publishes, saves, plans or chooses an audience can be pressed', async () => {
  for (const [name, tool] of [['Geri', 'click'], ['Kaydet', 'click'], ['Planla', 'click'], ['Herkese açık', 'click'], ['Herkese açık', 'set_checked'], ['Özel', 'set_checked'], ['İçerik', 'click']]) {
    const s = setup('youtube'), tabId = await s.enter(); await s.give(tabId);
    for (let step = 0; step < 3; step++) await s.driver.call('click', await s.find(tabId, item => item.name === 'İleri'));
    const target = await s.find(tabId, item => item.name === name); assert.ok(target.ref, name);
    await assert.rejects(s.driver.call(tool, { ...target, checked: true }), { code: 'PUBLISH_LOCKED' }, name);
    assert.deepEqual([s.site.pressed.length, s.count('set_checked'), s.driver.refused(), await s.driver.final()], [3, 0, 'PUBLISH_LOCKED', false]);
  }
  for (const name of ['Yayınla', 'Taslağı kaydet', 'Sil']) {
    const s = setup('tiktok'), tabId = await s.enter(); await s.give(tabId);
    for (let i = 0; i < 6; i++) await s.driver.call('snapshot', { tabId });
    await assert.rejects(s.driver.call('click', await s.find(tabId, item => item.name === name)), { code: 'PUBLISH_LOCKED' }, name);
    assert.deepEqual([s.site.pressed, s.driver.refused()], [[], 'PUBLISH_LOCKED']);
  }
  const s = setup('youtube'), tabId = await s.enter(); await s.give(tabId);
  await assert.rejects(s.driver.call('set_checked', { ...await s.find(tabId, item => /^Evet/.test(item.name)), checked: true }), { code: 'PUBLISH_LOCKED' }, 'the other declaration');
});

test('only the approved text, once, in its own field', async () => {
  const title = item => /başlık/.test(item.name), description = item => /bahsedin/.test(item.name);
  for (const [rule, value] of [[title, 'Başka'], [title, requests.youtube.description], [description, requests.youtube.title], [description, requests.youtube.description + ' ']]) {
    const s = setup('youtube'), tabId = await s.enter(); await s.give(tabId);
    await assert.rejects(s.driver.call('fill', { ...await s.find(tabId, rule), value }), { code: 'TEXT_NOT_APPROVED' });
    assert.equal(s.count('fill'), 0);
  }
  const s = setup('youtube'), tabId = await s.enter(); await s.give(tabId);
  await s.driver.call('fill', { ...await s.find(tabId, title), value: requests.youtube.title });
  await assert.rejects(s.driver.call('fill', { ...await s.find(tabId, title), value: requests.youtube.title }), { code: 'ALREADY_DONE' });
});

test('only the approved bytes, once, and only as long as the staged copy is still the same', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'h724v-')), path = join(folder, clip.name);
  const missing = setup('youtube', { folder }); await assert.rejects(missing.give(await missing.enter()), { code: 'FILE_NOT_STAGED' });
  writeFileSync(path, Buffer.alloc(bytes.length)); const changed = setup('youtube', { folder }); await assert.rejects(changed.give(await changed.enter()), { code: 'FILE_DIFFERENT' });
  const linked = mkdtempSync(join(tmpdir(), 'h724v-')); symlinkSync(join(uploads, clip.name), join(linked, clip.name));
  const link = setup('youtube', { folder: linked }); await assert.rejects(link.give(await link.enter()), { code: 'FILE_NOT_STAGED' });
  for (const s of [missing, changed, link]) assert.equal(s.count('upload_file'), 0);
  const s = setup('youtube'), tabId = await s.enter(), field = await s.find(tabId, item => item.uploadTarget);
  await assert.rejects(s.driver.call('upload_file', { ...field, files: ['other.mp4'] }), { code: 'UPLOAD_TARGET_REJECTED' });
  const unclear = setup('tiktok', { scenario: 'upload-unclear' }), tab = await unclear.enter(), again = await unclear.find(tab, item => item.uploadTarget);
  const send = () => unclear.driver.call('upload_file', { ...again, files: [clip.name], operationId: randomUUID() });
  await assert.rejects(send(), { code: 'ACTION_TIMEOUT' }); await assert.rejects(send(), { code: 'ALREADY_DONE' });
  assert.equal(unclear.count('upload_file'), 1);
});

test('the lock proves the account by itself', async () => {
  for (const [platform, scenario, code] of [['youtube', 'wrong-account', 'IDENTITY_MISMATCH'], ['tiktok', 'wrong-account', 'IDENTITY_UNKNOWN'], ['tiktok', 'logged-out', 'IDENTITY_UNKNOWN']]) {
    const s = setup(platform, { scenario });
    await assert.rejects(s.give(await s.enter()), { code }); assert.equal(s.count('upload_file'), 0);
  }
  const s = setup('tiktok'), { tabId } = await s.driver.call('new_tab', { url: 'https://www.tiktok.com/tiktokstudio/upload' });
  await assert.rejects(s.give(tabId), { code: 'IDENTITY_UNKNOWN' }, 'nobody read the home page');
});

test('after the approved time or a cancel only own tabs can be closed', async () => {
  const s = setup('youtube'), tabId = await s.enter(); await s.give(tabId);
  s.clock.now = START + 600_000;
  await assert.rejects(s.driver.call('snapshot', { tabId }), { code: 'APPROVAL_EXPIRED' });
  await assert.rejects(s.driver.call('new_tab', { url: 'https://example.com/' }), { code: 'APPROVAL_EXPIRED' });
  assert.equal((await s.driver.call('close_tab', { tabId })).closed, true);
  const stop = new AbortController(), c = setup('youtube', { signal: stop.signal }), tab = await c.enter(); stop.abort();
  await assert.rejects(c.give(tab), { code: 'CANCELLED' }); assert.equal((await c.driver.call('close_tab', { tabId: tab })).closed, true);
});

test('the command line shows a request and starts nothing', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'h724v-')), 'request.json'), now = Date.now();
  const request = { ...requests.tiktok, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString() };
  writeFileSync(path, JSON.stringify(request));
  const start = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('./pilot.mjs', import.meta.url)), ...args], { encoding: 'utf8' });
  const print = fingerprint(lockScope(request)), shown = start('show', path), run = start('run', path, '--scope', print);
  assert.deepEqual([shown.status, shown.stdout.trim().split('\n').at(-1)], [0, 'scope ' + print]);
  assert.deepEqual([run.status, run.stdout, run.stderr.trim(), existsSync(path + '.' + request.job + '.claim')], [1, '', 'USE_SHARED_BRIDGE', false]);
});
