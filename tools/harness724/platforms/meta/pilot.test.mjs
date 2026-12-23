import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkScope, digest, lockedDriver, pilot } from './pilot.mjs';
import { fakeDriver } from './fake-meta.mjs';

const bytes = Buffer.from('89504e470d0a1a0a', 'hex'), uploads = mkdtempSync(join(tmpdir(), 'h724-pilot-'));
writeFileSync(join(uploads, 'photo-1.png'), bytes); writeFileSync(join(uploads, 'other.png'), 'x'); symlinkSync('photo-1.png', join(uploads, 'link.png'));
const make = more => ({ platform: 'instagram', kind: 'post', profile: 'Test', origin: 'https://www.instagram.com', account: 'kurgu.kahve', caption: 'TEST #test',
  file: { name: 'photo-1.png', type: 'image/png', sha256: createHash('sha256').update(bytes).digest('hex') }, expires: new Date(Date.now() + 300_000).toISOString(), ...more });
const facebook = more => make({ platform: 'facebook', origin: 'https://business.facebook.com', account: 'Kurgu Kahve', pageId: '100000000000001', instagram: 'kurgu.kahve', ...more });
const time = { settle: 0, polls: 4, mediaPolls: 5 };
const start = (scope, scenario) => { const fake = fakeDriver({ input: scope, scenario }); return { fake, session: { call: fake.call }, count: tool => fake.calls.filter(call => call.tool === tool).length }; };

for (const scope of [make(), facebook()]) test(`${scope.platform}: the approved scope reaches the last screen, and then the driver is closed`, async () => {
  const { fake, session, count } = start(scope), result = await pilot({ scope, approval: digest(scope), session, uploads, time });
  assert.deepEqual([result.outcome, count('upload_file'), count('fill'), count('close_tab')], ['READY', 1, 1, 0], JSON.stringify(result));
  assert.equal(fake.site.tabs.get(result.tab.tabId).typed, scope.caption);
});

test('every value of the scope is part of the approval', async () => {
  const scope = facebook(), approved = digest(scope);
  for (const change of [{ profile: 'Baska' }, { account: 'Baska' }, { pageId: '100000000000002' }, { instagram: 'baska' }, { kind: 'reel' }, { caption: 'TEST 2' }, { expires: new Date(Date.now() + 301_000).toISOString() },
    { file: { ...scope.file, sha256: 'a'.repeat(64) } }, { file: { ...scope.file, name: 'other.png' } }]) {
    const { fake, session } = start(scope), result = await pilot({ scope: { ...scope, ...change }, approval: approved, session, uploads, time });
    assert.deepEqual([result.outcome, result.reason, fake.calls.length], ['REFUSED', 'PILOT_NOT_APPROVED', 0], JSON.stringify(change));
  }
});

test('an open, wrong or too long scope is refused', () => {
  for (const change of [{ origin: 'https://instagram.com' }, { origin: 'https://business.facebook.com' }, { expires: undefined }, { expires: 'x' }, { expires: new Date(Date.now() + 660_000).toISOString() }, { publish: true }, { file: { name: 'photo-1.png', type: 'image/png' } }])
    assert.throws(() => checkScope(make(change)), change.expires === 'x' ? undefined : { message: 'PILOT_INVALID' }, JSON.stringify(change));
  assert.throws(() => checkScope(make({ expires: new Date(Date.now() - 1).toISOString() })), { message: 'APPROVAL_EXPIRED' });
});

test('a wrong file or account ends before the page gets anything', async () => {
  for (const [scope, scenario, reason] of [[make({ file: { ...make().file, sha256: 'a'.repeat(64) } }), 'ok', 'FILE_MISMATCH'], [make({ file: { ...make().file, name: 'link.png' } }), 'ok', 'FILE_MISMATCH'], [make(), 'wrong-account', 'IDENTITY_MISMATCH'], [facebook(), 'other-asset', 'IDENTITY_MISMATCH']]) {
    const { session, count } = start(scope, scenario), result = await pilot({ scope, approval: digest(scope), session, uploads, time });
    assert.deepEqual([result.outcome, result.reason, result.attached, result.tab.state, count('upload_file')], ['REFUSED', reason, 'NO', 'CLOSED', 0]);
  }
});

// The lock on its own, with a caller that tries what the adapter never would.
const locked = (scope, scenario, more) => { const { fake, count } = start(scope, scenario); return { fake, count, driver: lockedDriver({ scope, call: fake.call, uploads, time, ...more }) }; };
const see = async (driver, tabId) => { const page = await driver.call('snapshot', { profile: 'Test', tabId, maxChars: 40000, maxElements: 500 }); return { page, ref: (name, role) => ({ profile: 'Test', tabId, snapshotId: page.snapshotId, ref: page.elements.find(item => (role ? item.role === role : true) && item.name === name)?.ref }), field: { profile: 'Test', tabId, snapshotId: page.snapshotId, ref: page.elements.find(item => item.uploadTarget)?.ref } }; };
const LOCKED = { code: 'PILOT_LOCKED' }, operationId = 'a0b7cff8-87ec-4ddd-93b0-b953b66d6427';

test('the lock refuses other tools, sites, tabs, texts, files and every publishing control', async () => {
  const { driver, fake, count } = locked(make());
  for (const [tool, args] of [['press', { profile: 'Test', tabId: 1, key: 'Enter' }], ['new_tab', { profile: 'Test', url: 'https://example.com/', active: false }], ['new_tab', { profile: 'Test', url: 'https://www.instagram.com/baska/', active: false }],
    ['new_tab', { profile: 'Baska', url: 'https://www.instagram.com/', active: false }], ['snapshot', { profile: 'Test', tabId: 7 }]]) await assert.rejects(driver.call(tool, args), LOCKED);
  assert.equal(fake.calls.length, 0);
  const { tabId } = await driver.call('new_tab', { profile: 'Test', url: 'https://www.instagram.com/', active: false });
  await assert.rejects(driver.call('new_tab', { profile: 'Test', url: 'https://www.instagram.com/', active: false }), LOCKED);
  await assert.rejects(driver.call('navigate', { profile: 'Test', tabId, url: 'https://www.instagram.com/' }), LOCKED);
  await assert.rejects(driver.call('scroll', { profile: 'Test', tabId, deltaX: 0, deltaY: 600 }), LOCKED);
  let view = await see(driver, tabId);
  await assert.rejects(driver.call('click', view.ref('Paylaş')), LOCKED);
  await assert.rejects(driver.call('click', view.ref('akis.yazari')), LOCKED);
  await assert.rejects(driver.call('click', { profile: 'Test', tabId, screenshotId: 'x', x: 1, y: 1 }), LOCKED);
  await driver.call('click', view.ref('Oluştur')); view = await see(driver, tabId);
  await driver.call('click', view.ref('GönderiGönderi')); view = await see(driver, tabId);
  await assert.rejects(driver.call('upload_file', { ...view.field, files: ['other.png'], operationId }), LOCKED);
  await driver.call('upload_file', { ...view.field, files: ['photo-1.png'], operationId }); view = await see(driver, tabId);
  await assert.rejects(driver.call('upload_file', { ...view.field, files: ['photo-1.png'], operationId }), LOCKED);
  await assert.rejects(driver.call('click', view.ref('Oluştur')), LOCKED); // Opening controls end with the file.
  await driver.call('click', view.ref('İleri')); view = await see(driver, tabId);
  await driver.call('click', view.ref('İleri')); view = await see(driver, tabId);
  const field = view.ref('Açıklama yaz...');
  await assert.rejects(driver.call('fill', { ...field, value: 'baska metin' }), LOCKED);
  await driver.call('fill', { ...field, value: 'TEST #test' });
  await assert.rejects(driver.call('fill', { ...field, value: 'TEST #test' }), LOCKED);
  view = await see(driver, tabId);
  for (const item of view.page.elements.filter(item => item.name === 'Paylaş')) await assert.rejects(driver.call('click', { profile: 'Test', tabId, snapshotId: view.page.snapshotId, ref: item.ref }), LOCKED);
  driver.seal();
  await assert.rejects(driver.call('click', view.ref('Geri')), LOCKED);
  await see(driver, tabId);
  assert.deepEqual([count('upload_file'), count('fill')], [1, 1]);
  assert.deepEqual(fake.site.log, ['olustur', 'gonderi', 'ileri', 'ileri']);
});

test('the lock reads the account by itself, for each site', async () => {
  for (const scenario of ['wrong-account', 'no-identity']) {
    const { driver, fake } = locked(make(), scenario), { tabId } = await driver.call('new_tab', { profile: 'Test', url: 'https://www.instagram.com/', active: false }), view = await see(driver, tabId);
    await assert.rejects(driver.call('click', { ...view.field, ref: 'e1' }), { code: 'ACCOUNT_NOT_VERIFIED' });
    assert.deepEqual(fake.site.log, []);
  }
  const { driver } = locked(facebook(), 'other-asset');
  await assert.rejects(driver.call('new_tab', { profile: 'Test', url: 'https://business.facebook.com/latest/home?asset_id=99999999', active: false }), LOCKED);
  const { tabId } = await driver.call('new_tab', { profile: 'Test', url: 'https://business.facebook.com/latest/home?asset_id=100000000000001', active: false }), view = await see(driver, tabId);
  const other = view.page.elements.find(item => item.href?.includes('/composer/')).href;
  await assert.rejects(driver.call('navigate', { profile: 'Test', tabId, url: other }), LOCKED);
  await assert.rejects(driver.call('navigate', { profile: 'Test', tabId, url: other.replace('99999999', '100000000000001') }), LOCKED); // Not a link of this page.
});

test('time ends the job by either clock, but the tab can still be closed', async () => {
  for (const name of ['wall', 'monotonic', 'back']) {
    let wall = Date.now(), monotonic = 0;
    const { driver, count } = locked(make(), 'ok', { clock: { wall: () => wall, monotonic: () => monotonic } });
    const { tabId } = await driver.call('new_tab', { profile: 'Test', url: 'https://www.instagram.com/', active: false });
    assert.equal(await driver.halted(), null);
    if (name === 'wall') wall += 301_000; else if (name === 'monotonic') monotonic += 301_000; else wall -= 60_000;
    assert.equal(await driver.halted(), 'APPROVAL_EXPIRED');
    await assert.rejects(driver.call('snapshot', { profile: 'Test', tabId }), { code: 'APPROVAL_EXPIRED' });
    assert.equal((await driver.call('close_tab', { profile: 'Test', tabId })).closed, true);
    assert.equal(count('snapshot'), 0);
  }
});

test('the command only shows a scope, a live run is refused even with the right digest', () => {
  const scope = make(), path = join(uploads, 'scope.json'), script = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
  writeFileSync(path, JSON.stringify(scope));
  const command = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  assert.ok(command('show', path).stdout.includes(digest(scope)));
  const run = command('run', path, '--approve', digest(scope));
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^USE_SHARED_BRIDGE/);
});
