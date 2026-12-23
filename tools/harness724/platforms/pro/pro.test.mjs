import test from 'node:test';
import assert from 'node:assert/strict';
import { discard, prepare, readInput } from './index.mjs';
import { fakeDriver } from './fake-driver.mjs';

const file = (name, type) => ({ name, type, size: 2048, sha256: 'a'.repeat(64) });
const PNG = file('sentetik-1.png', 'image/png'), PNG2 = file('sentetik-2.png', 'image/png'), MP4 = file('sentetik.mp4', 'video/mp4');
const text = 'Sentetik deneme metni 1/2 + 100% & ğüşiöç\n\nİkinci paragraf 🙂';
const post = { x: { platform: 'x', profile: 'Deneme', account: 'Kurgu_X' }, linkedin: { platform: 'linkedin', profile: 'Deneme', account: '4242', accountName: 'Kurgu Kahve' } };
const body = text + '\n\n#sentetik #deneme';
const FINAL = /^(?:Post|Yayınla|Gönder|Gönderi yayınla|Gönderiyi (?:planla|zamanla))$/;

async function run(platform, is, more = {}, options = {}) {
  const driver = fakeDriver({ is, ...options }), result = await prepare(driver, { ...post[platform], text, hashtags: ['sentetik', '#deneme'], ...more });
  // True for every run, whatever happened in it.
  assert.ok(!driver.pressed.some(name => FINAL.test(name)), 'no publish or schedule button');
  assert.ok(driver.calls.every(({ tool }) => driver.tools.includes(tool) && !['press', 'screenshot'].includes(tool)));
  for (const tool of ['fill', 'upload_file']) assert.ok(driver.calls.filter(call => call.tool === tool).length <= 1, tool + ' at most once');
  const printed = JSON.stringify(result);
  for (const secret of ['kurgu', 'sentetik', 'http', 'Deneme']) assert.ok(!printed.toLowerCase().includes(secret.toLowerCase()), 'the result names nobody: ' + secret);
  return { driver, result, used: tool => driver.calls.filter(call => call.tool === tool) };
}
const READY = { outcome: 'READY', reason: null, account: 'VERIFIED', text: 'EXACT', finalButton: 'ENABLED_NOT_PRESSED', tabs: 'OPEN' };

for (const platform of ['x', 'linkedin']) for (const turkish of [true, false]) {
  for (const [kind, files] of [['text', []], ['image', [PNG]], ['two images', [PNG, PNG2]], ['video', [MP4]]]) {
    test(`${platform} ${kind} reaches the final screen (${turkish ? 'Turkish' : 'English'})`, async () => {
      const { driver, result, used } = await run(platform, 'ok', { files }, { turkish });
      assert.deepEqual(result, { ...READY, platform, tabId: result.tabId, media: files.length ? 'SHOWN' : 'NONE' });
      const [tab] = driver.tabs.values();
      assert.deepEqual([...driver.tabs.keys()], [result.tabId], 'only the composer stays open');
      assert.equal(tab.text, body);
      assert.deepEqual(tab.files, files.map(item => item.name));
      if (platform === 'x') assert.deepEqual([driver.pressed, used('fill')], [[], []], 'nothing is pressed or typed on X');
      else assert.deepEqual(driver.pressed, files.length ? turkish ? ['Medya ekle', 'İleri'] : ['Add media', 'Next'] : []);
      assert.equal(await discard(driver, { profile: 'Deneme', tabId: result.tabId }), true);
      assert.equal(driver.tabs.size, 0);
    });
  }
  test(`${platform} takes media without text`, async () => {
    const { result } = await run(platform, 'ok', { text: '', hashtags: [], files: [PNG] });
    assert.deepEqual([result.outcome, result.text, result.media], ['READY', 'NONE', 'SHOWN']);
  });
}
test('linkedin opens the composer with its button when there is no link', async () => {
  const { driver, result } = await run('linkedin', 'start-button');
  assert.equal(result.outcome, 'READY');
  assert.deepEqual(driver.pressed, ['Gönderi başlat']);
});

// Nothing reached the page: STOPPED, no tab left.
for (const [platform, is, reason, files = []] of [
  ['x', 'login', 'LOGIN_REQUIRED'], ['x', 'wrong-account', 'IDENTITY_MISMATCH'], ['x', 'no-identity', 'IDENTITY_UNKNOWN'], ['x', 'domain-denied', 'DOMAIN_DENIED'],
  ['x', 'read-only', 'PROFILE_READ_ONLY'], ['x', 'old-extension', 'HARNESS_VERSION'], ['x', 'no-grant', 'UPLOAD_NOT_PERMITTED', [PNG]], ['x', 'traffic-on', 'UPLOAD_NOT_PERMITTED', [PNG]],
  ['linkedin', 'login', 'LOGIN_REQUIRED'], ['linkedin', 'not-admin', 'IDENTITY_MISMATCH'], ['linkedin', 'other-page', 'COMPOSER_UNKNOWN'], ['linkedin', 'other-actor', 'IDENTITY_UNKNOWN'], ['linkedin', 'similar-page', 'IDENTITY_UNKNOWN'], ['linkedin', 'member-of-page', 'IDENTITY_UNKNOWN'],
  ['linkedin', 'old-draft', 'COMPOSER_NOT_EMPTY'], ['linkedin', 'preview-session', 'PREVIEW_ONLY'], ['linkedin', 'upload-denied', 'UPLOAD_DENIED', [PNG]], ['linkedin', 'no-grant', 'UPLOAD_NOT_PERMITTED', [MP4]],
]) test(`${platform} ${is} stops before anything is given`, async () => {
  const { driver, result } = await run(platform, is, { files });
  assert.deepEqual([result.outcome, result.reason, result.text, result.media, result.tabId], ['STOPPED', reason, 'NONE', 'NONE', null]);
  assert.equal(driver.tabs.size, 0);
  if (reason === 'UPLOAD_NOT_PERMITTED') assert.ok(!driver.calls.some(({ tool }) => tool === 'new_tab'), 'no page is opened');
});

// The page may have received something: REVIEW, never repeated.
for (const [platform, is, reason, files = [], given = {}] of [
  ['x', 'text-changed', 'TEXT_UNVERIFIED', [], { text: 'UNCERTAIN' }], ['x', 'two-windows', 'COMPOSER_BLOCKED'], ['x', 'account-switched', 'IDENTITY_MISMATCH'],
  ['x', 'two-fields', 'FILE_INPUT_UNKNOWN', [PNG]], ['x', 'one-file', 'FILE_INPUT_UNKNOWN', [PNG, PNG2]], ['x', 'outside-field', 'FILE_INPUT_UNKNOWN', [PNG], { media: 'NONE' }], ['x', 'upload-denied', 'UPLOAD_DENIED', [PNG], { media: 'NONE' }],
  ['x', 'upload-unclear', 'UPLOAD_UNCERTAIN', [PNG], { media: 'UNCERTAIN' }], ['x', 'media-hidden', 'MEDIA_UNVERIFIED', [MP4], { media: 'GIVEN' }], ['x', 'button-off', 'FINAL_SCREEN_UNVERIFIED'],
  ['linkedin', 'fill-unclear', 'TEXT_UNCERTAIN', [], { text: 'UNCERTAIN' }], ['linkedin', 'upload-unclear', 'UPLOAD_UNCERTAIN', [MP4], { media: 'UNCERTAIN', text: 'NONE' }],
  ['linkedin', 'no-next', 'MEDIA_UNVERIFIED', [PNG], { media: 'GIVEN', text: 'NONE' }],
  ['linkedin', 'media-hidden', 'MEDIA_UNVERIFIED', [PNG], { media: 'GIVEN', text: 'EXACT' }], ['linkedin', 'button-off', 'FINAL_SCREEN_UNVERIFIED'],
]) test(`${platform} ${is} ends as REVIEW`, async () => {
  const { driver, result } = await run(platform, is, { files });
  assert.deepEqual([result.outcome, result.reason, result.tabs, result.finalButton], ['REVIEW', reason, 'CLOSED', 'NOT_SEEN']);
  for (const [key, value] of Object.entries(given)) assert.equal(result[key], value, key);
  assert.equal(driver.tabs.size, 0);
});
test('a tab that cannot be closed, or never got a number, is reported', async () => {
  for (const [is, reason] of [['tab-stuck', 'TAB_LEFT_OPEN'], ['tab-lost', 'ACTION_TIMEOUT']]) {
    const { result } = await run('x', is);
    assert.deepEqual([result.outcome, result.reason, result.tabs], ['REVIEW', reason, 'UNVERIFIED']);
  }
});
test('a cancel stops the work and still closes the tab', async () => {
  const driver = fakeDriver(), stop = new AbortController(), call = driver.call;
  driver.signal = stop.signal;
  driver.call = async (tool, args) => { const reply = await call(tool, args); if (tool === 'navigate') stop.abort(); return reply; };
  const result = await prepare(driver, { ...post.linkedin, text });
  assert.deepEqual([result.outcome, result.reason, result.tabs, driver.tabs.size], ['STOPPED', 'CANCELLED', 'CLOSED', 0]);
});

test('a wrong request never reaches the driver', async () => {
  const x = { ...post.x, text }, bad = [
    [{ ...x, platform: 'facebook' }, 'PLATFORM_UNSUPPORTED'], [undefined, 'PLATFORM_UNSUPPORTED'], [{ ...x, platform: 'constructor' }, 'PLATFORM_UNSUPPORTED'], [{ ...x, account: 'a/b' }, 'REQUEST_INVALID'], [{ ...x, profile: '' }, 'REQUEST_INVALID'],
    [{ ...post.linkedin, text, account: 'kurgu-kahve' }, 'REQUEST_INVALID'], [{ ...post.linkedin, text, accountName: undefined }, 'REQUEST_INVALID'],
    [{ ...x, text: 'a\u202eb' }, 'TEXT_INVALID'], [{ ...x, text: 5 }, 'TEXT_INVALID'], [{ ...x, text: 'a\n' }, 'TEXT_INVALID'], [{ ...x, text: 'a'.repeat(281) }, 'TEXT_TOO_LONG'], [{ ...x, text: '🙂'.repeat(141) }, 'TEXT_TOO_LONG'], [{ ...post.linkedin, text: 'a'.repeat(2001) }, 'TEXT_TOO_LONG'],
    [{ ...x, hashtags: ['iki kelime'] }, 'HASHTAG_INVALID'], [{ ...x, hashtags: ['123'] }, 'HASHTAG_INVALID'], [{ ...x, text: ' ' }, 'POST_EMPTY'],
    [{ ...x, files: [PNG, MP4] }, 'MEDIA_MIX_UNSUPPORTED'], [{ ...x, files: [PNG, PNG] }, 'FILE_INVALID'], [{ ...x, files: [file('../a.png', 'image/png')] }, 'FILE_INVALID'], [{ ...x, files: [file('a.png', 'video/mp4')] }, 'FILE_INVALID'],
    [{ ...x, files: [{ ...PNG, size: 6 * 1024 * 1024 }] }, 'FILE_INVALID'], [{ ...x, files: [{ ...PNG, sha256: 'x' }] }, 'FILE_INVALID'], [{ ...x, files: [null] }, 'FILE_INVALID'],
  ];
  for (const [input, reason] of bad) {
    const driver = fakeDriver(), result = await prepare(driver, input);
    assert.deepEqual([result.outcome, result.reason, driver.calls.length], ['STOPPED', reason, 0], reason);
  }
  assert.equal((await prepare(null, x)).reason, 'DRIVER_INVALID');
  assert.equal((await prepare({ ...fakeDriver(), tools: ['health'] }, x)).reason, 'HARNESS_TOOLS_MISSING');
});
test('a hashtag already in the text is not added twice, and a link counts as 23 on X', () => {
  assert.equal(readInput({ ...post.x, text: 'Deneme #Bir', hashtags: ['bir', '#iki', 'iki'] }).body, 'Deneme #Bir\n\n#iki');
  assert.ok(readInput({ ...post.x, text: 'a'.repeat(256) + ' https://ornek.test/' + 'b'.repeat(60) }));
});
