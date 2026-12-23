// Version 2 of a job on the six fictional sites: the real bridge, lock and team adapters in one process, the fictional
// session in its own. No Harness, Chrome, network or account.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runJob } from './bridge.mjs';
import { locked, lockedDriver } from './final.mjs';
import { CAPABILITY, permitReason, plainSupport, readSupport, supportReason, textDigest, wanted } from '../pilot/final-screen.mjs';
import { checkRequest, firstStatus, readStatus } from './ipc.mjs';

const FAKE = fileURLToPath(new URL('./fake-session.mjs', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgYGAAAAAEAAGjChXjAAAAAElFTkSuQmCC', 'base64');
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]);
const file = (name, type, data) => ({ name, type, data });
const image = file('photo-1.png', 'image/png', png), clip = file('clip-1.mp4', 'video/mp4', mp4);
const text = 'Sentetik deneme #test\nİkinci satır';
const posts = {
  instagram: { account: 'kurgu.kahve', files: [image] }, facebook: { account: '100000000000001', files: [image] }, linkedin: { account: '4242', files: [image] }, x: { account: 'kurgu_x', files: [image] },
  youtube: { account: 'UC' + 'a'.repeat(22), files: [clip], title: 'Deneme başlığı', kids: false }, tiktok: { account: 'test.hesabi', files: [clip] },
};
// Every name that publishes on one of the sites, in both languages of the fakes.
const PUBLISHES = /payla|share|yayınla|publish|^post$|^gönder|planla|zamanla|schedule|taslak|draft|kaydet|save/i;

function write(directory, platform, more = {}) {
  const job = randomUUID(), folder = join(directory, job), { files, ...post } = { ...posts[platform], ...more };
  mkdirSync(join(folder, 'files'), { recursive: true, mode: 0o700 });
  for (const item of files) writeFileSync(join(folder, 'files', item.name), item.data, { mode: 0o600 });
  writeFileSync(join(folder, 'request.json'), JSON.stringify({ version: 2, job, createdAt: new Date().toISOString(), platform, profile: 'Test', text, title: '', label: 'Kurgu Kahve', kids: null, ...post,
    files: files.map(({ name, type, data }) => ({ name, type, size: data.length, sha256: createHash('sha256').update(data).digest('hex') })) }), { mode: 0o600 });
  return job;
}
async function run(platform, { scenario = 'ok', more, options, before, look = 40 } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'h724-final-')), log = join(directory, 'log.jsonl'), job = write(directory, platform, more);
  before?.(directory, job);
  const status = await runJob({ directory, mock: true, script: FAKE, app: '-', node: process.execPath, guard: false, lease: [process.execPath, FAKE, 'upload-lease', 'status'],
    env: { H724_FAKE_SCENARIO: scenario, H724_FAKE_LOG: log }, time: { settle: 5, polls: 8, approval: 5, tab: 50, tabPoll: 5, look }, ...options }, job);
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  assert.deepEqual(calls.filter(call => call.pressed && PUBLISHES.test(call.pressed)), [], 'nothing that publishes is ever pressed');
  assert.deepEqual(await readStatus(directory, job), JSON.parse(JSON.stringify(status)));
  return { status, calls, count: tool => calls.filter(call => call.tool === tool).length };
}

for (const platform of Object.keys(posts)) {
  test(`${platform}: the last screen is shown, nothing is pressed there, and the tab is closed`, async () => {
    const { status, count } = await run(platform);
    assert.deepEqual([status.outcome, status.reason, status.cleanup], ['PREVIEWED', null, { tabs: 'CLOSED', lease: 'ENDED' }], JSON.stringify(status));
    assert.deepEqual([status.final.text, status.final.screen], ['YES', 'SHOWN']);
    assert.deepEqual(status.files.map(item => [item.attached, item.preview, item.discarded]), [['YES', 'SHOWN', 'TAB_CLOSED']]);
    assert.equal(count('upload_file'), 1);
    assert.equal(JSON.stringify(status).includes('Sentetik'), false, 'the text never leaves in a status');
  });
  test(`${platform}: another account ends before the page gets anything`, async () => {
    const { status, count } = await run(platform, { scenario: 'wrong-account' });
    assert.deepEqual([status.outcome, count('upload_file'), count('fill')], ['REFUSED', 0, 0], status.reason);
    assert.match(status.reason, /^IDENTITY_/);
  });
  test(`${platform}: an unclear upload is a review and is not repeated`, async () => {
    const { status, count } = await run(platform, { scenario: 'upload-unclear' });
    assert.deepEqual([status.outcome, status.reason, count('upload_file')], ['REVIEW', 'UPLOAD_UNCERTAIN', 1]);
  });
}

const { files: [picture], ...insta } = posts.instagram;
for (const [scenario, reason, asked] of [['other-session', 'LEASE_OTHER_SESSION', true], ['other-target', 'APPROVAL_SCOPE', true], ['text-changed', 'TEXT_CHANGED', true], ['permit-expired', 'APPROVAL_EXPIRED', true],
  ['no-version', 'HARNESS_VERSION', false], ['gateway-130', 'FINAL_GATEWAY_MISSING', false], ['extension-old', 'FINAL_EXTENSION_MISSING', false]]) {
  test(`permit contract: ${scenario} gives the page neither file nor text`, async () => {
    for (const platform of ['instagram', 'youtube']) {
      const { status, count } = await run(platform, { scenario });
      assert.deepEqual([status.outcome, status.reason, status.files[0].attached, status.final.text, count('upload_file'), count('fill'), count('upload_lease') > 0], ['REFUSED', reason, 'NO', 'NO', 0, 0, asked], platform + JSON.stringify(status));
      if (!asked) assert.equal(count('new_tab'), 0);
    }
  });
}

test('permit contract: every field, both clocks and both halves count', () => {
  const request = { ...insta, profile: 'Test', text, title: '', files: [{ name: picture.name, sha256: 'b'.repeat(64) }] }, ask = wanted(request, 'https://www.instagram.com'), held = { requestId: 'r', session: 's', end: performance.now() + 1000 };
  const good = { state: 'active', remainingMs: 1000, scope: { ...ask, requestId: 'r', session: 's' } }, change = more => ({ ...good, scope: { ...good.scope, ...more } });
  assert.equal(permitReason(good, ask, held), null);
  for (const [answer, reason] of [[null, 'APPROVAL_EXPIRED'], [{ ...good, state: 'pending' }, 'APPROVAL_EXPIRED'], [{ ...good, remainingMs: 0 }, 'APPROVAL_EXPIRED'], [{ ...good, remainingMs: 3600_000 }, 'APPROVAL_EXPIRED'], [{ ...good, remainingMs: undefined }, 'APPROVAL_EXPIRED'],
    [{ state: 'active', remainingMs: 1000 }, 'LEASE_OTHER_SESSION'], [change({ session: 'x' }), 'LEASE_OTHER_SESSION'], [change({ purpose: undefined }), 'APPROVAL_SCOPE'], [change({ profile: 'Diger' }), 'APPROVAL_SCOPE'], [change({ origin: 'https://x.com' }), 'APPROVAL_SCOPE'],
    [change({ account: 'baska' }), 'APPROVAL_SCOPE'], [change({ files: {} }), 'APPROVAL_SCOPE'], [change({ files: { ...ask.files, 'b.png': 'c' } }), 'APPROVAL_SCOPE'], [change({ textSha256: textDigest({ text, title: 'a' }) }), 'TEXT_CHANGED'], [change({ textSha256: undefined }), 'TEXT_CHANGED']]) {
    assert.equal(permitReason(answer, ask, held), reason, JSON.stringify(answer));
  }
  assert.equal(permitReason(good, ask, { ...held, end: performance.now() - 1 }), 'APPROVAL_EXPIRED');
  const browser = more => ({ browserName: 'Test', versionMatchesServer: true, capabilities: [CAPABILITY], ...more }), health = more => ({ server: 'browser-assistants', version: '1.5.0', gatewayCapabilities: [CAPABILITY], browsers: [browser()], ...more });
  for (const [value, reason] of [[health(), null], [health({ version: '1.3.0' }), 'FINAL_GATEWAY_MISSING'], [health({ version: undefined }), 'HARNESS_VERSION'], [health({ version: '1.5' }), 'HARNESS_VERSION'], [health({ server: 'x' }), 'HARNESS_VERSION'], [null, 'HARNESS_VERSION'],
    [health({ gatewayCapabilities: undefined }), 'FINAL_GATEWAY_MISSING'], [health({ browsers: [browser({ capabilities: [] })] }), 'FINAL_EXTENSION_MISSING'], [health({ browsers: [browser({ versionMatchesServer: false })] }), 'FINAL_EXTENSION_MISSING'], [health({ browsers: [browser({ browserName: 'Diger' })] }), 'FINAL_EXTENSION_MISSING']]) {
    assert.equal(supportReason(readSupport(value), 'Test'), reason); assert.equal(supportReason(plainSupport(readSupport(value), ['Test']), 'Test'), reason);
  }
});

test('text alone works where a site takes it, and an Instagram video is a Reel', async () => {
  for (const platform of ['x', 'linkedin']) assert.equal((await run(platform, { more: { files: [] } })).status.outcome, 'PREVIEWED');
  assert.equal((await run('instagram', { more: { files: [clip] } })).status.outcome, 'PREVIEWED');
});

test('a tab that stays open, a dead session and a cancel are never a success', async () => {
  const stuck = await run('linkedin', { scenario: 'tab-stuck' });
  assert.deepEqual([stuck.status.outcome, stuck.status.reason], ['REVIEW', 'TAB_LEFT_OPEN']);
  const dead = await run('youtube', { scenario: 'session-dies' });
  assert.equal(dead.status.outcome, 'REVIEW');
  const cancelled = await run('x', { before: (directory, job) => writeFileSync(join(directory, job, 'cancel'), '') });
  assert.deepEqual([cancelled.status.outcome, cancelled.status.reason, cancelled.count('new_tab')], ['CANCELLED', 'CANCELLED_BY_PANEL', 0]);
});

test('the real session of 1.3.0 is refused before it is started', async () => {
  for (const platform of Object.keys(posts)) {
    const { status, calls } = await run(platform, { options: { mock: false } });
    assert.deepEqual([status.outcome, status.reason, status.cleanup, calls], ['REFUSED', 'FINAL_NOT_PERMITTED', { tabs: 'NONE', lease: 'NOT_REQUESTED' }, []]);
  }
});

test('a platform without an adapter, and an adapter that only claims success', async () => {
  assert.deepEqual((await run('x', { options: { adapters: new Map() } })).status.reason, 'ADAPTER_REQUIRED');
  const claims = new Map([['x', { origins: ['https://x.com'], input: value => value, prepare: async () => ({ outcome: 'READY' }) }]]);
  const { status } = await run('x', { options: { adapters: claims } });
  assert.deepEqual([status.outcome, status.reason], ['REFUSED', 'FINAL_UNVERIFIED']);
});

// ---- The lock alone, against an adapter that wants to publish ----
function driver(elements, { url = 'https://x.com/', given = false, owns = () => true } = {}) {
  const calls = [], request = { profile: 'Test', text: 'Merhaba', title: '', files: [{ name: 'a.png', type: 'image/png' }] };
  const status = firstStatus(randomUUID(), request.files, true, true);
  if (given) status.files[0].attached = 'YES';
  const report = { status, set: async change => Object.assign(status, change), file: async (index, change) => Object.assign(status.files[index], change) };
  const lock = lockedDriver({ request, adapter: { origins: ['https://x.com'], owns }, report, ledger: { tabs: [1], save() {} }, halted: async () => null, time: { settle: 1, polls: 2 },
    call: async (tool, args) => { calls.push(tool); return tool === 'snapshot' ? { url, snapshotId: 's', elements } : tool === 'new_tab' ? { tabId: 2, owned: true, profile: 'Test' } : {}; } });
  return { lock, calls, status, async press(ref, more) { await lock.call('snapshot', { tabId: 1 }); return lock.call('click', { profile: 'Test', tabId: 1, snapshotId: 's', ref, ...more }); } };
}
const refused = code => error => error.code === code;

test('the lock refuses every publishing name, whatever the adapter asks for', async () => {
  const names = ['Paylaş', 'Share', 'Şimdi paylaş', 'Share now', 'Yayınla', 'Publish', 'Gönder', 'Gönderi yayınla', 'Gönderiyi planla', 'Planla', 'Zamanla', 'Schedule', 'Schedule post', 'Post all', 'Post now', 'Tweet', 'Kaydet', 'Save', 'Save draft',
    'Taslağı kaydet', 'PAYLAŞ', ' paylaş ', 'PaylaşPaylaş', 'Submit', 'Onayla', ''];
  for (const name of names) {
    const { calls, press, lock } = driver([{ ref: 'e1', role: 'button', name }]);
    await assert.rejects(press('e1'), refused('PUBLISH_LOCKED'), name);
    assert.deepEqual([calls, lock.refused()], [['snapshot'], 'PUBLISH_LOCKED'], name);
  }
  // The opening entry of an empty page has the name that publishes later.
  for (const name of ['Post', 'Gönderi']) {
    await driver([{ ref: 'e1', role: 'button', name }]).press('e1');
    await assert.rejects(driver([{ ref: 'e1', role: 'button', name }], { given: true }).press('e1'), refused('PUBLISH_LOCKED'));
  }
  assert.deepEqual(['İleri', 'Next', 'Oluştur', 'Medya ekle', 'Start a post', 'Gönderi başlat', 'Gönderi oluştur', 'Tamam'].filter(name => locked(name, true)), []);
});

test('the lock has no way around a name', async () => {
  const button = [{ ref: 'e1', role: 'button', name: 'İleri' }, { ref: 'e2', role: 'link', name: 'İleri', href: 'https://evil.example/' }, { ref: 'e3', role: 'radio', name: 'Herkese açık' }, { ref: 'e4', role: 'textbox', name: 'Metin' }];
  for (const tool of ['press', 'press_key', 'evaluate', 'upload_lease', 'screenshot', 'type', 'constructor']) await assert.rejects(driver(button).lock.call(tool, {}), refused('TOOL_NOT_ALLOWED'), tool);
  await assert.rejects(driver(button).press('e1', { screenshotId: 'x' }), refused('PUBLISH_LOCKED'));
  await assert.rejects(driver(button).press('e1', { snapshotId: 'old' }), refused('STALE_SNAPSHOT'));
  await assert.rejects(driver(button).press('e9'), refused('STALE_REFERENCE'));
  await assert.rejects(driver(button).press('e2'), refused('DOMAIN_DENIED'));
  await assert.rejects(driver(button).press('e3'), refused('PUBLISH_LOCKED'));
  await assert.rejects(driver(button).press('e1', { tabId: 7 }), refused('TAB_UNVERIFIED'), 'a tab of the owner');
  await assert.rejects(driver(button).lock.call('new_tab', { url: 'https://evil.example/' }), refused('DOMAIN_DENIED'));
  await assert.rejects(driver(button).lock.call('new_tab', { url: 'https://x.com/intent/post?text=baska' }), refused('PUBLISH_LOCKED'));
  const other = driver(button, { url: 'https://accounts.example/' });
  await assert.rejects(other.press('e1'), refused('STALE_REFERENCE'), 'nothing on another site can be pressed');
  const fill = driver(button); await fill.lock.call('snapshot', { tabId: 1 });
  await assert.rejects(fill.lock.call('fill', { tabId: 1, snapshotId: 's', ref: 'e4', value: 'başka metin' }), refused('PUBLISH_LOCKED'));
});

test('the lock itself wants to see the approved account before anything is given, and never another one', async () => {
  const page = [{ ref: 'e1', role: 'textbox', name: 'Metin' }, { ref: 'e2', role: 'textbox', name: '', uploadTarget: true }];
  for (const owns of [() => null, () => false]) {
    for (const [tool, args] of [['fill', { ref: 'e1', value: 'Merhaba' }], ['upload_file', { ref: 'e2', files: ['a.png'] }]]) {
      const { lock, calls } = driver(page, { owns }); await lock.call('snapshot', { tabId: 1 });
      await assert.rejects(lock.call(tool, { tabId: 1, snapshotId: 's', ...args }), refused('ACCOUNT_LOCKED'));
      assert.deepEqual([calls, lock.refused()], [['snapshot'], 'ACCOUNT_LOCKED']);
    }
    await assert.rejects(driver(page, { owns }).lock.call('new_tab', { url: 'https://x.com/intent/post?text=Merhaba' }), refused('ACCOUNT_LOCKED'));
  }
  const answers = [true, false, true], { lock } = driver(page, { owns: () => answers.shift() });
  for (let i = 0; i < 3; i++) await lock.call('snapshot', { tabId: 1 });
  await assert.rejects(lock.call('fill', { tabId: 1, snapshotId: 's', ref: 'e1', value: 'Merhaba' }), refused('ACCOUNT_LOCKED'));
});

test('a request of version 2 is checked field by field, and version 1 stays as it was', () => {
  const job = randomUUID(), base = { version: 2, job, createdAt: new Date().toISOString(), platform: 'x', profile: 'Test', account: 'kurgu_x', files: [], text: 'a', title: '', label: 'X', kids: null };
  assert.equal(checkRequest(base, job).platform, 'x');
  for (const change of [{ publish: true }, { scheduleAt: 'now' }, { platform: 'threads' }, { text: '' }, { text: 'a'.repeat(12_001) }, { text: 'a\0' }, { kids: 'no' }, { account: '../x' }, { version: 3 }, { version: 1 }]) {
    assert.throws(() => checkRequest({ ...base, ...change }, job), /REQUEST_INVALID/, JSON.stringify(change).slice(0, 40));
  }
});

test('the lock and the adapters have no other way to a browser', () => {
  for (const name of ['final.mjs', 'adapters.mjs']) assert.doesNotMatch(readFileSync(new URL(name, import.meta.url), 'utf8'), /playwright|puppeteer|cookie|fetch\(|node:https?/i);
  for (const team of readdirSync(new URL('../platforms/', import.meta.url))) assert.doesNotMatch(readFileSync(new URL(`../platforms/${team}/index.mjs`, import.meta.url), 'utf8'), /from '(?:playwright|puppeteer|node:https?|node:net)|fetch\(/i);
});
