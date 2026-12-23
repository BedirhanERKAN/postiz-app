import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DIAGNOSIS, prepare } from './index.mjs';
import { fakeDriver } from './fake-meta.mjs';

const png = { name: 'photo-1.png', type: 'image/png' }, mp4 = { name: 'clip-1.mp4', type: 'video/mp4' };
const caption = 'TEST - yayınlama. Şöyle bir ığdır denemesi #test';
const base = { test: true, profile: 'Test', caption };
const INPUT = {
  'instagram post': { ...base, platform: 'instagram', kind: 'post', account: 'kurgu.kahve', file: png },
  'instagram reel': { ...base, platform: 'instagram', kind: 'reel', account: 'kurgu.kahve', file: mp4 },
  'facebook post': { ...base, platform: 'facebook', kind: 'post', account: 'Kurgu Kahve', pageId: '100000000000001', instagram: 'kurgu.kahve', file: png },
  'facebook video': { ...base, platform: 'facebook', kind: 'post', account: 'Kurgu Kahve', pageId: '100000000000001', file: mp4 },
  'facebook reel': { ...base, platform: 'facebook', kind: 'reel', account: 'Kurgu Kahve', pageId: '100000000000001', instagram: 'kurgu.kahve', file: mp4 },
};
const run = async (name, scenario, more = {}) => {
  const input = { ...INPUT[name], ...more.input }, driver = fakeDriver({ input, scenario, language: more.language });
  if (more.cancelAt) driver.cancelAt(more.cancelAt);
  return { driver, input, result: await prepare(driver, input), count: tool => driver.calls.filter(call => call.tool === tool).length };
};

for (const name of Object.keys(INPUT)) for (const language of ['tr', 'en']) test(`${name} reaches the last screen and stays there (${language})`, async () => {
  const { driver, input, result, count } = await run(name, 'ok', { language });
  assert.equal(result.outcome, 'READY', JSON.stringify(result));
  assert.deepEqual([result.reason, result.step, result.account, result.attached, result.media, result.caption, result.final, result.tab.state], [null, 'FINAL', 'VERIFIED', 'YES', 'ACCEPTED', 'PROVEN', 'SEEN', 'OPEN']);
  assert.equal(result.counter, input.platform === 'instagram' ? 'MATCHES' : 'NOT_SEEN');
  assert.deepEqual([count('upload_file'), count('fill'), count('close_tab')], [1, 1, 0]);
  assert.ok(!driver.site.log.some(pressed => /paylas|share|yayinla|publish|planla|schedule|taslak|draft/.test(pressed)));
  assert.equal(driver.site.tabs.get(result.tab.tabId).typed, caption);
  assert.ok(![caption, input.account, input.file.name, 'https'].some(secret => JSON.stringify(result).includes(secret)));
});

test('a post without a menu step, a notice or a caption also works', async () => {
  assert.equal((await run('instagram post', 'no-menu')).result.outcome, 'READY');
  assert.equal((await run('instagram reel', 'no-notice')).result.outcome, 'READY');
  const { result, count } = await run('instagram post', 'ok', { input: { caption: '' } });
  assert.deepEqual([result.outcome, result.caption, count('fill')], ['READY', 'NONE', 0]);
  assert.equal((await run('instagram post', 'ok', { input: { caption: 'TEST\n\n#iki satır' } })).result.caption, 'PROVEN');
});

test('the Facebook post goes to the page alone', async () => {
  const both = await run('facebook post', 'ok'), alone = await run('facebook post', 'page-only');
  assert.deepEqual(both.result.presses, ['picker', 'placement', 'picker']);
  assert.deepEqual(alone.result.presses, []);
  assert.equal(both.driver.site.tabs.get(both.result.tab.tabId).linked, false);
});

test('an out-of-date reference is looked up again, and nothing happens twice', async () => {
  const { result, driver } = await run('instagram reel', 'stale', { input: { caption: '' } });
  // The upload is never tried again, not even after a clear refusal.
  assert.deepEqual([result.outcome, result.attached, result.reason], ['REFUSED', 'NO', 'STALE_REFERENCE']);
  assert.deepEqual(driver.site.log, ['olustur', 'gonderi']);
});

const BEFORE = { // Nothing was given to the page, and its tab is closed again.
  'instagram post': { 'no-harness': 'HARNESS_UNAVAILABLE', 'old-version': 'HARNESS_VERSION', 'old-extension': 'HARNESS_VERSION', 'profile-missing': 'PROFILE_NOT_LISTED', 'read-only': 'PROFILE_READ_ONLY',
    'domain-denied': 'DOMAIN_DENIED', 'login': 'LOGIN_REQUIRED', 'checkpoint': 'CHECKPOINT', 'wrong-account': 'IDENTITY_MISMATCH', 'no-identity': 'IDENTITY_UNKNOWN', 'account-switched': 'IDENTITY_MISMATCH',
    'dialog-open': 'COMPOSER_BLOCKED', 'file-field': 'OTHER_FILE_FIELD', 'no-field': 'FILE_INPUT_UNKNOWN', 'preview-only': 'PREVIEW_ONLY', 'upload-refused': 'UPLOAD_DENIED' },
  'facebook post': { 'login': 'LOGIN_REQUIRED', 'wrong-account': 'IDENTITY_MISMATCH', 'no-identity': 'IDENTITY_UNKNOWN', 'other-asset': 'IDENTITY_MISMATCH', 'dialog-open': 'COMPOSER_BLOCKED',
    'unclear-placement': 'PLACEMENT_UNKNOWN', 'no-field': 'FILE_INPUT_UNKNOWN', 'preview-only': 'PREVIEW_ONLY' },
};
for (const [name, cases] of Object.entries(BEFORE)) for (const [scenario, reason] of Object.entries(cases)) test(`${name}, ${scenario}: ${reason}`, async () => {
  const { driver, result, count } = await run(name, scenario);
  assert.deepEqual([result.outcome, result.reason, result.attached], ['REFUSED', reason, 'NO'], JSON.stringify(result));
  assert.equal(result.diagnosis, DIAGNOSIS[reason]);
  assert.equal(driver.site.tabs.size, 0);
  assert.equal(count('upload_file'), scenario === 'upload-refused' ? 1 : 0);
});

const AFTER = { // The file is in the page: the tab stays open and nothing is repeated.
  'instagram post': { 'upload-unclear': 'UPLOAD_UNCERTAIN', 'no-preview': 'PREVIEW_UNVERIFIED', 'rejected': 'MEDIA_REJECTED', 'foreign': 'UNEXPECTED_DIALOG', 'click-unclear': 'CLICK_UNCERTAIN', 'stuck': 'STEP_STUCK',
    'no-caption-field': 'CAPTION_FIELD_UNKNOWN', 'caption-present': 'CAPTION_NOT_EMPTY', 'caption-reverted': 'CAPTION_UNPROVEN', 'editor-ignores': 'CAPTION_UNPROVEN', 'final-disabled': 'FINAL_DISABLED', 'final-lost': 'FINAL_LOST', 'two-finals': 'FINAL_AMBIGUOUS' },
  'instagram reel': { 'foreign': 'UNEXPECTED_DIALOG', 'rejected': 'MEDIA_REJECTED' },
  'facebook post': { 'upload-unclear': 'UPLOAD_UNCERTAIN', 'rejected': 'MEDIA_REJECTED', 'no-media-proof': 'MEDIA_UNVERIFIED', 'no-caption-field': 'CAPTION_FIELD_UNKNOWN', 'final-disabled': 'FINAL_DISABLED', 'scheduled': 'SCHEDULE_ACTIVE' },
  'facebook reel': { 'click-unclear': 'CLICK_UNCERTAIN', 'stuck': 'STEP_STUCK' },
};
for (const [name, cases] of Object.entries(AFTER)) for (const [scenario, reason] of Object.entries(cases)) test(`${name}, ${scenario}: ${reason}`, async () => {
  const { driver, result, count } = await run(name, scenario);
  if (scenario === 'click-unclear') assert.ok(driver.site.log.length <= 4);
  assert.deepEqual([result.outcome, result.reason, result.tab.state], ['REVIEW', reason, 'OPEN'], JSON.stringify(result));
  assert.equal(result.diagnosis, DIAGNOSIS[reason]);
  assert.deepEqual([count('upload_file'), count('close_tab')], [1, 0]);
  assert.ok(count('fill') <= 1);
});

test('an unconfirmed fill is not repeated, the page decides', async () => {
  const { result, count } = await run('instagram post', 'fill-unconfirmed');
  assert.deepEqual([result.outcome, result.caption, count('fill')], ['READY', 'PROVEN', 1]);
});

test('a tab that may exist or would not close is reported', async () => {
  assert.equal((await run('instagram post', 'tab-unclear')).result.tab.state, 'UNVERIFIED');
  const input = INPUT['instagram post'], driver = fakeDriver({ input, scenario: 'tab-stuck' });
  driver.cancelAt('COMPOSER');
  assert.equal((await prepare(driver, input)).tab.state, 'UNVERIFIED');
});

test('a stop before the upload closes the tab, later it leaves the tab to the owner', async () => {
  const early = await run('instagram post', 'ok', { cancelAt: 'COMPOSER' }), late = await run('instagram post', 'ok', { cancelAt: 'EDITING' });
  assert.deepEqual([early.result.outcome, early.result.attached, early.result.tab.state], ['CANCELLED', 'NO', 'CLOSED']);
  assert.deepEqual([late.result.outcome, late.result.reason, late.result.attached, late.result.tab.state], ['REVIEW', 'CANCELLED_BY_OWNER', 'YES', 'OPEN']);
});

test('a wrong request never reaches the browser', async () => {
  const instagram = INPUT['instagram post'], facebook = INPUT['facebook post'];
  for (const input of [undefined, { ...instagram, test: undefined }, { ...instagram, publish: true }, { ...instagram, scheduleAt: '2026-12-24' }, { ...instagram, platform: 'threads' }, { ...instagram, kind: 'reel' },
    { ...instagram, file: mp4 }, { ...instagram, file: { ...png, name: '../a.png' } }, { ...instagram, file: { ...png, type: 'video/mp4' } }, { ...instagram, account: '@Kurgu' }, { ...instagram, pageId: '100000000000001' },
    { ...instagram, caption: 'a'.repeat(2201) }, { ...instagram, caption: 'a\tb' }, { ...facebook, pageId: undefined }, { ...facebook, account: 'A, B' }]) {
    const driver = { call: () => assert.fail('The browser was used') };
    assert.equal((await prepare(driver, input)).reason, 'INPUT_INVALID');
  }
});

test('every reason has a diagnosis, and no final word can be pressed', () => {
  const source = readFileSync(new URL('./index.mjs', import.meta.url), 'utf8');
  for (const [, code] of source.matchAll(/stop\('([A-Z_]+)'\)|, '([A-Z_]+)'\)/g)) if (code) assert.ok(DIAGNOSIS[code], code);
  const allowed = source.slice(source.indexOf('const PRESS'), source.indexOf('const FINAL'));
  assert.ok(!/paylas|share|yayinla|publish|planla|schedule|taslak|draft|kaydet|save/.test(allowed));
  assert.equal(source.match(/call\('click'/g).length, 1);
});
