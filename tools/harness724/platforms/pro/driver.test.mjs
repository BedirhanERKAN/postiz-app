import test from 'node:test';
import assert from 'node:assert/strict';
import { lockDriver, readPermit } from './driver.mjs';
import { fakeDriver } from './fake-driver.mjs';
import { prepare } from './index.mjs';

const sha256 = 'a'.repeat(64), text = 'Sentetik deneme\n\n#sentetik', soon = (ms = 60_000) => new Date(Date.now() + ms).toISOString();
const file = { name: 'p724-0a1b2c3d.png', type: 'image/png', size: 2048, sha256 };
const permits = {
  x: { test: true, platform: 'x', profile: 'Deneme', origin: 'https://x.com', account: 'kurgu_x', text, files: [file] },
  linkedin: { test: true, platform: 'linkedin', profile: 'Deneme', origin: 'https://www.linkedin.com', account: '4242', accountName: 'Kurgu Kahve', text, files: [file] },
};
const DASHBOARD = 'https://www.linkedin.com/company/4242/admin/dashboard/', PUBLISHED = 'https://www.linkedin.com/company/4242/admin/page-posts/published/';

function locked(platform, { is, permit = {}, digest = async () => sha256, signal } = {}) {
  const site = fakeDriver({ is }), full = { ...permits[platform], expiresAt: soon(), ...permit };
  return { site, full, driver: lockDriver({ permit: full, send: site.call, tools: site.tools, digest, signal, time: site.time }) };
}
const refused = (promise, code) => assert.rejects(promise, { code });
const at = (seen, name) => seen.elements.find(item => item.name === name).ref;

for (const platform of ['x', 'linkedin']) test(`${platform}: the adapter reaches the last screen through the lock, and seal() ends it there`, async () => {
  const { site, full, driver } = locked(platform), result = await prepare(driver, full);
  assert.deepEqual([result.outcome, result.reason, result.media, result.text], ['READY', null, 'SHOWN', 'EXACT']);
  driver.seal();
  const { tabId } = result, target = { profile: 'Deneme', tabId }, seen = await driver.call('snapshot', target), before = site.calls.length;
  for (const item of seen.elements) await refused(driver.call('click', { ...target, snapshotId: seen.snapshotId, ref: item.ref }), 'PUBLISH_LOCKED');
  for (const tool of ['new_tab', 'navigate', 'fill', 'upload_file', 'verify']) await refused(driver.call(tool, target), 'PUBLISH_LOCKED');
  assert.equal(site.calls.length, before, 'nothing of this reached Harness');
  assert.equal((await driver.call('close_tab', target)).closed, true);
});

test('no control of the last screen can be pressed, sealed or not', async () => {
  for (const platform of ['x', 'linkedin']) {
    const { site, full, driver } = locked(platform), { tabId } = await prepare(driver, full), target = { profile: 'Deneme', tabId };
    const seen = await driver.call('snapshot', target), before = site.pressed.length;
    for (const item of seen.elements.filter(item => item.role === 'button' && !['Medya ekle'].includes(item.name))) await refused(driver.call('click', { ...target, snapshotId: seen.snapshotId, ref: item.ref }), 'PUBLISH_LOCKED');
    assert.equal(site.pressed.length, before);
    assert.ok(driver.controls().some(item => /yayınla/i.test(item.name)));
  }
});

test('profile, address, tab, tool and arguments are held to the permit', async () => {
  const { site, driver } = locked('linkedin'), profile = 'Deneme';
  await refused(driver.call('new_tab', { profile: 'Baska', url: DASHBOARD }), 'PROFILE_LOCKED');
  for (const url of ['https://www.linkedin.com/feed/', DASHBOARD.replace('4242', '4243'), 'https://x.com/home', DASHBOARD + '?x=1', null, undefined]) await refused(driver.call('new_tab', { profile, url }), 'DOMAIN_DENIED');
  for (const tool of ['press', 'screenshot', 'select', 'upload_lease', 'reload', 'constructor']) await refused(driver.call(tool, { profile }), 'TOOL_NOT_ALLOWED');
  await refused(driver.call('snapshot', { profile, tabId: 5 }), 'TAB_UNVERIFIED');
  assert.equal(site.calls.length, 0);
  const { tabId } = await driver.call('new_tab', { profile, url: DASHBOARD }), target = { profile, tabId };
  await refused(driver.call('navigate', { ...target, url: PUBLISHED.replace('4242', '4243') }), 'DOMAIN_DENIED');
  await driver.call('navigate', { ...target, url: PUBLISHED });
  const seen = await driver.call('snapshot', target), click = { ...target, snapshotId: seen.snapshotId, ref: at(seen, 'Medya ekle') };
  await refused(driver.call('click', { ...click, frameId: 'f' }), 'PUBLISH_LOCKED');
  await refused(driver.call('click', { ...click, snapshotId: 'eski' }), 'STALE_SNAPSHOT');
  await refused(driver.call('click', { ...click, ref: 'e999' }), 'STALE_REFERENCE');
  const fill = { ...target, snapshotId: seen.snapshotId, ref: at(seen, 'İçerik oluşturmak için metin düzenleyici') };
  await refused(driver.call('fill', { ...fill, value: text + '!' }), 'PUBLISH_LOCKED');
  await driver.call('fill', { ...fill, value: text });
  await refused(driver.call('fill', { ...fill, value: text }), 'PUBLISH_LOCKED');
  await refused(driver.call('navigate', { ...target, url: PUBLISHED }), 'PUBLISH_LOCKED');
});

test('X: text and file wait for the approved account, and another account ends the job', async () => {
  const { site, driver } = locked('x'), profile = 'Deneme', compose = 'https://x.com/intent/post?text=' + encodeURIComponent(text);
  await refused(driver.call('new_tab', { profile, url: compose }), 'ACCOUNT_LOCKED');
  assert.equal(site.calls.length, 0);
  const home = await driver.call('new_tab', { profile, url: 'https://x.com/home' });
  const seen = await driver.call('snapshot', { profile, tabId: home.tabId });
  await refused(driver.call('upload_file', { profile, tabId: home.tabId, snapshotId: seen.snapshotId, ref: seen.elements.find(item => item.uploadTarget).ref, files: [file.name] }), 'ACCOUNT_LOCKED');
  await refused(driver.call('new_tab', { profile, url: compose + '%20ek' }), 'DOMAIN_DENIED');
  const other = locked('x', { is: 'wrong-account' }), tab = await other.driver.call('new_tab', { profile, url: 'https://x.com/home' });
  await other.driver.call('snapshot', { profile, tabId: tab.tabId });
  await refused(other.driver.call('new_tab', { profile, url: compose }), 'ACCOUNT_LOCKED');
});

test('X: an account that changes while the composer is open gets no file', async () => {
  const { driver } = locked('x', { is: 'account-switched' }), profile = 'Deneme', home = async () => {
    const { tabId } = await driver.call('new_tab', { profile, url: 'https://x.com/home' });
    await driver.call('snapshot', { profile, tabId });
  };
  await home();
  const { tabId } = await driver.call('new_tab', { profile, url: 'https://x.com/intent/post?text=' + encodeURIComponent(text) }), target = { profile, tabId };
  const seen = await driver.call('snapshot', target), field = seen.elements.findLast(item => item.uploadTarget).ref;
  await home();
  await refused(driver.call('upload_file', { ...target, snapshotId: seen.snapshotId, ref: field, files: [file.name] }), 'ACCOUNT_LOCKED');
});

test('a changed or missing staged file, a missing rule and a second file never reach the page', async () => {
  for (const digest of [async () => 'b'.repeat(64), async () => { throw new Error('ENOENT'); }]) for (const platform of ['x', 'linkedin']) {
    const { site, full, driver } = locked(platform, { digest }), result = await prepare(driver, full);
    assert.deepEqual([result.reason, result.media, result.tabs], ['FILE_CHANGED', 'NONE', 'CLOSED']);
    assert.ok(!site.calls.some(call => call.tool === 'upload_file'));
  }
  const none = locked('x', { is: 'no-grant' });
  assert.deepEqual([(await prepare(none.driver, none.full)).reason, none.site.calls.length], ['UPLOAD_NOT_PERMITTED', 0]);
  // An adapter asked for something else than the permit.
  const swapped = locked('linkedin'), result = await prepare(swapped.driver, { ...swapped.full, files: [{ ...file, name: 'baska.png' }] });
  assert.deepEqual([result.reason, swapped.site.calls.some(call => call.tool === 'upload_file')], ['UPLOAD_TARGET_REJECTED', false]);
});

test('time and cancel stop everything but closing', async () => {
  const stop = new AbortController(), runs = [[locked('linkedin', { permit: { expiresAt: soon(150) } }), 'APPROVAL_EXPIRED', () => new Promise(done => setTimeout(done, 200))], [locked('linkedin', { signal: stop.signal }), 'CANCELLED_BY_OWNER', () => stop.abort()]];
  for (const [{ driver }, code, act] of runs) {
    const target = { profile: 'Deneme', tabId: (await driver.call('new_tab', { profile: 'Deneme', url: DASHBOARD })).tabId };
    await act();
    for (const tool of ['snapshot', 'navigate', 'fill', 'upload_file', 'health']) await refused(driver.call(tool, target), code);
    assert.equal((await driver.call('close_tab', target)).closed, true);
  }
});

test('a permit has to be exact, for a test, and at most ten minutes long', () => {
  const good = { ...permits.linkedin, expiresAt: soon() };
  assert.equal(readPermit(good).body, text);
  for (const [change, code] of [[{ test: false }, 'PERMIT_INVALID'], [{ publish: true }, 'PERMIT_INVALID'], [{ hashtags: ['ek'] }, 'PERMIT_INVALID'], [{ origin: 'https://linkedin.com' }, 'PERMIT_INVALID'], [{ origin: undefined }, 'PERMIT_INVALID'],
    [{ expiresAt: soon(11 * 60_000) }, 'PERMIT_INVALID'], [{ expiresAt: undefined }, 'PERMIT_INVALID'], [{ expiresAt: soon(-1) }, 'APPROVAL_EXPIRED'], [{ account: 'ada-kurgu' }, 'REQUEST_INVALID'], [{ accountName: '' }, 'REQUEST_INVALID']])
    assert.throws(() => readPermit({ ...good, ...change }), { code }, JSON.stringify(change));
  const mine = { ...good, files: [{ ...file }] }, held = readPermit(mine);
  mine.files[0].sha256 = 'c'.repeat(64);
  assert.equal(held.files[0].sha256, sha256);
});
