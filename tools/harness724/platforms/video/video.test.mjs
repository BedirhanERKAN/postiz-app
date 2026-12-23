// The adapter against fictional sites in memory. No browser, network, account or real file.
//   node --test tools/harness724/platforms/video/video.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepare } from './index.mjs';
import { CHANNEL, fakeDriver, HANDLE, PROFILE } from './fake-driver.mjs';

const clip = { name: 'clip-1.mp4', type: 'video/mp4', size: 12608 }, photo = { name: 'photo-1.png', type: 'image/png', size: 126192 };
const inputs = {
  youtube: { platform: 'youtube', profile: PROFILE, account: CHANNEL, title: 'Deneme başlığı', description: 'Deneme açıklaması\n#deneme', files: [clip], madeForKids: false, allowDraft: true },
  tiktok: { platform: 'tiktok', profile: PROFILE, account: HANDLE, title: 'Deneme başlığı', description: 'Deneme açıklaması #deneme', files: [clip], allowDraft: true },
};
const run = async (platform, options, change = {}) => {
  const driver = fakeDriver(options), result = await prepare(driver, { ...inputs[platform], ...change });
  return { driver, result, count: tool => driver.log.filter(call => call.tool === tool).length };
};
const short = ({ status, reason, tab }) => [status, reason, tab];

for (const language of ['tr', 'en']) {
  test(`YouTube reaches the last screen and stops there (${language})`, async () => {
    const { driver, result, count } = await run('youtube', { language }, { files: [clip, photo] });
    assert.deepEqual(result, { status: 'PREPARED', reason: 'FINAL_SCREEN', tab: 'OPEN', video: 'YES', cover: 'YES', text: 'PROVEN', finalScreen: true });
    assert.deepEqual(driver.pressed, Array(3).fill(language === 'tr' ? 'İleri' : 'Next'), 'only Next is ever pressed');
    const [tab] = driver.tabs.values();
    assert.deepEqual([tab.file, tab.cover, tab.step, tab.texts], ['clip-1.mp4', 'photo-1.png', 3, { title: inputs.youtube.title, description: inputs.youtube.description }]);
    assert.match(tab.kids, /^(Hayır|No)/);
    assert.deepEqual([count('new_tab'), count('upload_file')], [1, 2]);
  });
  test(`TikTok reaches the last screen without a single press (${language})`, async () => {
    const { driver, result, count } = await run('tiktok', { language });
    assert.deepEqual(result, { status: 'PREPARED', reason: 'FINAL_SCREEN', tab: 'OPEN', video: 'YES', cover: null, text: 'PROVEN', finalScreen: true });
    assert.deepEqual([driver.pressed, count('click'), count('set_checked'), count('upload_file')], [[], 0, 0, 1]);
    assert.equal(driver.tabs.size, 1, 'both account tabs are closed');
    assert.equal([...driver.tabs.values()][0].texts.caption, 'Deneme başlığı\nDeneme açıklaması #deneme');
  });
}

test('the declaration for children follows the owner', async () => {
  const { driver } = await run('youtube', {}, { madeForKids: true });
  assert.match([...driver.tabs.values()][0].kids, /^Evet/);
});

test('a wrong request opens nothing', async () => {
  for (const [platform, change, reason] of [
    ['youtube', { platform: 'instagram' }, 'PLATFORM_UNSUPPORTED'], ['youtube', { platform: 'toString' }, 'PLATFORM_UNSUPPORTED'], ['youtube', { profile: '' }, 'PROFILE_INVALID'],
    ['youtube', { account: '@kanal' }, 'ACCOUNT_INVALID'], ['tiktok', { account: '@Hesap' }, 'ACCOUNT_INVALID'],
    ['youtube', { files: [] }, 'MEDIA_INVALID'], ['youtube', { files: [clip, clip] }, 'MEDIA_INVALID'], ['youtube', { files: [{ ...clip, name: '../clip.mp4' }] }, 'MEDIA_INVALID'],
    ['youtube', { files: [{ ...clip, size: 5 * 1024 * 1024 + 1 }] }, 'MEDIA_INVALID'], ['youtube', { files: [clip, { ...photo, size: 2_000_001 }] }, 'MEDIA_INVALID'],
    ['youtube', { files: [photo] }, 'IMAGE_UNSUPPORTED'], ['tiktok', { files: [photo] }, 'IMAGE_UNSUPPORTED'], ['tiktok', { files: [clip, photo] }, 'COVER_UNSUPPORTED'],
    ['youtube', { title: '' }, 'TEXT_INVALID'], ['youtube', { title: 'a'.repeat(101) }, 'TEXT_INVALID'], ['youtube', { description: '<b>' }, 'TEXT_INVALID'], ['tiktok', { title: 'a\nb' }, 'TEXT_INVALID'],
    ['tiktok', { title: '', description: '' }, 'TEXT_INVALID'], ['tiktok', { description: 'a'.repeat(2001) }, 'TEXT_INVALID'], ['tiktok', { description: 'a\u0000' }, 'TEXT_INVALID'],
    ['youtube', { madeForKids: undefined }, 'AUDIENCE_REQUIRED'], ['youtube', { allowDraft: undefined }, 'DRAFT_AUTOSAVE'], ['tiktok', { allowDraft: 'yes' }, 'DRAFT_AUTOSAVE'],
  ]) {
    const { driver, result } = await run(platform, {}, change);
    assert.deepEqual([...short(result), driver.log.length], ['REFUSED', reason, 'NONE', 0], reason + ' ' + JSON.stringify(change).slice(0, 80));
  }
  assert.equal((await prepare(fakeDriver(), undefined)).reason, 'PLATFORM_UNSUPPORTED');
});

test('everything unproven before the file refuses, and gives no file', async () => {
  for (const [platform, scenario, reason, tab = 'CLOSED'] of [
    ['youtube', 'offline', 'HARNESS_UNAVAILABLE', 'NONE'], ['youtube', 'old-version', 'HARNESS_VERSION', 'NONE'], ['youtube', 'old-extension', 'HARNESS_VERSION', 'NONE'],
    ['youtube', 'no-profile', 'PROFILE_NOT_LISTED', 'NONE'], ['youtube', 'read-only', 'PROFILE_READ_ONLY', 'NONE'], ['tiktok', 'traffic', 'UPLOAD_NOT_PERMITTED', 'NONE'],
    ['youtube', 'wrong-account', 'IDENTITY_MISMATCH'], ['tiktok', 'wrong-account', 'IDENTITY_MISMATCH'], ['tiktok', 'logged-out', 'IDENTITY_UNKNOWN'],
    ['youtube', 'no-access', 'FILE_INPUT_UNKNOWN'], ['youtube', 'login', 'LOGIN_REQUIRED'], ['youtube', 'no-field', 'FILE_INPUT_UNKNOWN'], ['youtube', 'two-fields', 'FILE_INPUT_UNKNOWN'],
    ['youtube', 'huge-page', 'PAGE_TOO_LARGE'], ['youtube', 'reconnected', 'TAB_UNVERIFIED'], ['tiktok', 'dialog-first', 'UNEXPECTED_DIALOG'],
  ]) {
    const { result, count, driver } = await run(platform, { scenario });
    assert.deepEqual([...short(result), result.video, count('upload_file'), driver.tabs.size], ['REFUSED', reason, tab, 'NO', 0, 0], platform + ' ' + scenario);
  }
  for (const platform of ['youtube', 'tiktok']) {
    const { result } = await run(platform, { scenario: 'no-grant' });
    assert.deepEqual([...short(result), result.video], ['REFUSED', 'UPLOAD_DENIED', 'CLOSED', 'NO']);
  }
});

test('an unclear tab is left for review', async () => {
  assert.deepEqual(short((await run('youtube', { scenario: 'site-denied' })).result), ['REVIEW', 'DOMAIN_DENIED', 'OPEN']);
  assert.deepEqual(short((await run('youtube', { scenario: ['no-field', 'tab-stuck'] })).result), ['REVIEW', 'FILE_INPUT_UNKNOWN', 'OPEN']);
  assert.deepEqual(short((await run('tiktok', { scenario: 'tab-stuck' })).result), ['REVIEW', 'TAB_LEFT_OPEN', 'OPEN']);
});

test('everything unproven after the file is a review: tab open, no second file, nothing else pressed', async () => {
  for (const [platform, scenario, reason, video = 'YES'] of [
    ['youtube', 'upload-unclear', 'UPLOAD_UNCERTAIN', 'UNCERTAIN'], ['tiktok', 'upload-unclear', 'UPLOAD_UNCERTAIN', 'UNCERTAIN'],
    ['youtube', 'upload-limit', 'EDITOR_UNKNOWN'], ['youtube', 'fill-refused', 'FILL_NOT_CONFIRMED'], ['tiktok', 'text-changed', 'TEXT_UNPROVEN'], ['youtube', 'text-changed', 'TEXT_UNPROVEN'],
    ['tiktok', 'text-changed-late', 'TEXT_UNPROVEN'], ['youtube', 'next-disabled', 'STEP_UNKNOWN'], ['youtube', 'early-save', 'STEP_UNKNOWN'], ['youtube', 'click-unclear', 'STEP_UNCERTAIN'], ['youtube', 'step-stuck', 'STEP_UNCERTAIN'],
    ['tiktok', 'never-ready', 'FINAL_NOT_READY'], ['tiktok', 'dialog-after', 'UNEXPECTED_DIALOG'], ['tiktok', 'account-switched', 'IDENTITY_MISMATCH'],
  ]) {
    const { result, count, driver } = await run(platform, { scenario });
    assert.deepEqual([...short(result), result.video, result.finalScreen, count('upload_file')], ['REVIEW', reason, 'OPEN', video, false, 1], platform + ' ' + scenario);
    assert.ok(driver.pressed.length <= 1 && driver.pressed.every(name => name === 'İleri'), scenario);
    assert.equal(driver.tabs.size, 1);
  }
  const { result } = await run('youtube', { scenario: 'no-cover-field' }, { files: [clip, photo] });
  assert.deepEqual([...short(result), result.cover], ['REVIEW', 'COVER_INPUT_UNKNOWN', 'OPEN', 'NO']);
});

test('a cancel stops before the next action', async () => {
  const after = tool => log => log.some(call => call.tool === tool);
  for (const [tool, expected] of [['new_tab', ['REFUSED', 'CANCELLED', 'CLOSED']], ['upload_file', ['REVIEW', 'CANCELLED', 'OPEN']], ['fill', ['REVIEW', 'CANCELLED', 'OPEN']]]) {
    const { result, driver } = await run('youtube', { halted: after(tool) });
    assert.deepEqual(short(result), expected, tool);
    assert.deepEqual(driver.pressed, []);
  }
});

test('the result carries no page text, address, account or tab number, and the code no other press', async () => {
  const { result } = await run('youtube');
  assert.deepEqual(Object.keys(result), ['status', 'reason', 'tab', 'video', 'cover', 'text', 'finalScreen']);
  const code = readFileSync(new URL('./index.mjs', import.meta.url), 'utf8');
  assert.equal(code.match(/call\('click'/g).length, 1);
  assert.doesNotMatch(code, /playwright|puppeteer|selenium|webdriver|googleapis|open\.tiktokapis|cookie/i);
});
