// The owner's half alone, on a folder of the test user in place of the root-owned one. No Browser Assistants, browser or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { approve, checkScope, ORIGINS, restore, scopeDigest } from './pilot-owner.mjs';
import { openPilot } from './pilot.mjs';
import { adapters } from '../preview130/adapters.mjs';

const uid = process.getuid(), png = Buffer.from('89504e470d0a1a0a00', 'hex'), sha = value => createHash('sha256').update(value).digest('hex');
const pause = ms => new Promise(done => setTimeout(done, ms));
const until = async check => { for (const end = Date.now() + 5000; ; await pause(10)) { if (await check()) return; assert.ok(Date.now() < end, 'in time'); } };
const POLICY = '{ "version": 1,\n  "block": ["bank.example"], "profiles": { "Test": { "traffic": "metadata" } } }\n';

function setup({ policy = POLICY, request = {}, askMs = 1500, staleMs } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'h724-root-'))), folder = mkdtempSync(join(tmpdir(), 'h724-pilot-')), said = [], codes = [];
  chmodSync(root, 0o755);
  if (policy !== null) writeFileSync(join(root, 'policy.json'), policy, { mode: 0o644 });
  const job = { job: randomUUID(), platform: 'linkedin', profile: 'Test', account: '4242', label: 'Kurgu Kahve', kids: null, title: '', text: 'Sentetik #test\nİkinci satır 🙂', files: [{ name: 'photo-1.png', type: 'image/png', size: png.length, sha256: sha(png) }], ...request };
  const pilot = openPilot({ root, approverUid: uid, pollMs: 10, askMs, staleMs }, job, job.files.length ? png : null, folder);
  const stop = new AbortController();
  const run = more => approve({ root, uid, userUid: uid, path: pilot.path, settleMs: 5, media: true, signal: stop.signal, say: text => said.push(text), confirm: async code => { codes.push(code); return code === pilot.code; }, ...more });
  const read = name => JSON.parse(readFileSync(join(root, name), 'utf8')), text = () => existsSync(join(root, 'policy.json')) ? readFileSync(join(root, 'policy.json'), 'utf8') : null;
  return { root, folder, pilot, job, said, codes, stop, run, read, text, never: async () => null, scope: () => JSON.parse(readFileSync(pilot.path, 'utf8')).scope };
}

test('the rule exists only between approval and use, and the old rules come back byte for byte', async () => {
  const s = setup(), running = s.run();
  assert.ok(await s.pilot.wait(s.never) <= Date.now() + 600_000);
  assert.equal(s.pilot.halted(), null);
  const [name] = s.pilot.request.files.map(file => file.name), during = s.read('policy.json');
  assert.match(name, /^p724-[0-9a-f]{8}\.png$/);
  assert.deepEqual([during.localUploads, during.profiles, during.block], [[{ profile: 'Test', origin: 'https://www.linkedin.com', files: { [name]: sha(png) } }], { Test: { traffic: 'off' } }, ['bank.example']]);
  assert.deepEqual(readFileSync(join(s.root, 'uploads', name)), png);
  s.pilot.used();
  await until(() => s.read('policy.json').localUploads.length === 0);
  assert.equal(s.read('policy.json').profiles.Test.traffic, 'off', 'no recording until the tab is closed');
  assert.equal(await s.pilot.end(), 'ENDED');
  assert.deepEqual([await running, s.text(), s.pilot.halted(), readdirSync(join(s.root, 'uploads'))], [{ reason: 'DONE', policy: 'RESTORED' }, POLICY, 'APPROVAL_REVOKED', []]);
  // Everything that is approved was on the owner's screen, and the answer holds neither text nor account.
  for (const shown of ['linkedin', 'https://www.linkedin.com', 'Test', '4242', 'Kurgu Kahve', name, sha(png), 'Sentetik #test', 'İkinci satır 🙂', '10 dakika']) assert.ok(s.said[0].includes(shown), shown);
  const answer = readFileSync(join(s.root, 'pilot724', s.pilot.requestId + '.json'), 'utf8');
  assert.ok(!answer.includes('Sentetik') && !answer.includes('4242'));
  await assert.rejects(s.run(), /REQUEST_CLOSED/, 'one approval, one use');
});

test('a post with a file is refused unless a test says otherwise, and nothing is written', async () => {
  for (const media of [undefined, false, 'true', 1]) {
    const s = setup();
    await assert.rejects(s.run({ media }), /MEDIA_PILOT_CLOSED/);
    assert.deepEqual([s.text(), s.said, s.codes, existsSync(join(s.root, 'pilot724')), existsSync(join(s.root, 'uploads'))], [POLICY, [], [], false, false]);
  }
  // The command has no way to say so.
  const text = readFileSync(new URL('./pilot-owner.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(text.slice(text.indexOf('async function main')), /media/);
  assert.doesNotMatch(readFileSync(new URL('../preview130/bridge.mjs', import.meta.url), 'utf8').match(/pilot: values\.pilot[^\n]+/)[0], /media/);
});

test('an approval serves one request: neither a copy nor another text can use it', async () => {
  const text = { platform: 'x', account: 'kurgu_x', files: [] }, s = setup({ request: text }), running = s.run();
  await s.pilot.wait(s.never);
  const folder = join(s.root, 'pilot724'), other = openPilot({ root: s.root, approverUid: uid, pollMs: 10, askMs: 80 }, { ...s.job, text: 'Başka metin' }, null, mkdtempSync(join(tmpdir(), 'h724-pilot-')));
  await assert.rejects(other.wait(s.never), /APPROVAL_NOT_GIVEN/);
  assert.equal(other.halted(), 'APPROVAL_EXPIRED');
  const copied = { ...JSON.parse(readFileSync(join(folder, s.pilot.requestId + '.json'), 'utf8')), requestId: other.requestId };
  writeFileSync(join(folder, other.requestId + '.json'), JSON.stringify(copied), { mode: 0o644 });
  await assert.rejects(other.wait(s.never), /APPROVAL_SCOPE/);
  await s.pilot.end(); await running;
});

test('when the owner’s process dies the permission ends within seconds, not after ten minutes', async () => {
  const s = setup({ request: { platform: 'x', account: 'kurgu_x', files: [] }, staleMs: 300 });
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { approve } from ${JSON.stringify(new URL('./pilot-owner.mjs', import.meta.url).href)};
    await approve({ root: ${JSON.stringify(s.root)}, uid: ${uid}, userUid: ${uid}, path: ${JSON.stringify(s.pilot.path)}, beatMs: 50, say() {}, confirm: async () => true });`], { stdio: 'inherit' });
  await s.pilot.wait(s.never);
  await pause(500);
  assert.equal(s.pilot.halted(), null, 'it holds while the owner is there');
  child.kill('SIGKILL');
  await pause(500);
  assert.equal(s.pilot.halted(), 'APPROVAL_OWNER_GONE');
  assert.deepEqual([s.text(), restore({ root: s.root, uid })], [POLICY, { reason: 'RESTORED_BY_OWNER', policy: 'UNCHANGED' }]);
});

test('text alone changes no rule at all', async () => {
  const s = setup({ request: { platform: 'x', account: 'kurgu_x', files: [] } }), running = s.run();
  await s.pilot.wait(s.never);
  assert.equal(s.text(), POLICY);
  assert.deepEqual([await s.pilot.end(), await running], ['ENDED', { reason: 'DONE', policy: 'UNCHANGED' }]);
});

test('the time runs out, and the owner can end it before', async () => {
  const late = setup(), running = late.run({ windowMs: 300 });
  await late.pilot.wait(late.never);
  assert.deepEqual([await running, late.text()], [{ reason: 'EXPIRED', policy: 'RESTORED' }, POLICY]);
  assert.match(late.pilot.halted(), /^APPROVAL_/);
  const early = setup(), other = early.run();
  await early.pilot.wait(early.never);
  early.stop.abort();
  assert.deepEqual([await other, early.text(), early.pilot.halted()], [{ reason: 'REVOKED', policy: 'RESTORED' }, POLICY, 'APPROVAL_REVOKED']);
});

test('without the right code, in time and for an open request, nothing is written', async () => {
  const untouched = s => assert.deepEqual([s.text(), existsSync(join(s.root, 'uploads')), existsSync(join(s.root, 'pilot724'))], [POLICY, false, false]);
  const wrong = setup();
  await assert.rejects(wrong.run({ confirm: async () => false }), /NOT_CONFIRMED/); untouched(wrong);
  const closed = setup();
  await assert.rejects(closed.run({ confirm: async () => { assert.equal(await closed.pilot.end(), 'NOT_REQUESTED'); return true; } }), /REQUEST_CLOSED/); untouched(closed);
  const silent = setup({ askMs: 50 });
  await assert.rejects(silent.pilot.wait(silent.never), /APPROVAL_NOT_GIVEN/); untouched(silent);
  const old = setup(), value = JSON.parse(readFileSync(old.pilot.path, 'utf8'));
  value.scope.createdAt -= 4 * 60_000; writeFileSync(old.pilot.path, JSON.stringify(value));
  await assert.rejects(old.run(), /REQUEST_EXPIRED/); untouched(old);
});

test('what the owner approved is what the bridge asked for, to the letter', async () => {
  for (const change of [{ account: '9999' }, { text: 'Başka metin' }, { profile: 'Diger' }, { title: 'a' }, { label: 'Baska' }, { platform: 'x', origin: ORIGINS.x }]) {
    const s = setup(), value = JSON.parse(readFileSync(s.pilot.path, 'utf8'));
    Object.assign(value.scope, change); writeFileSync(s.pilot.path, JSON.stringify(value)); // Exchanged between question and approval.
    const running = s.run({ confirm: async () => true });
    await assert.rejects(s.pilot.wait(s.never), /APPROVAL_SCOPE/, JSON.stringify(change));
    assert.match(s.pilot.halted(), /APPROVAL_EXPIRED/);
    await s.pilot.end(); await running;
    assert.equal(s.text(), POLICY);
  }
  const s = setup(), value = JSON.parse(readFileSync(s.pilot.path, 'utf8'));
  value.data = Buffer.from('89504e470d0a1a0a01', 'hex').toString('base64'); writeFileSync(s.pilot.path, JSON.stringify(value));
  await assert.rejects(s.run(), /FILE_DIFFERENT/);
});

test('an answer that others could have written is no answer', async () => {
  const s = setup(), folder = join(s.root, 'pilot724'), path = join(folder, s.pilot.requestId + '.json');
  mkdirSync(folder, { mode: 0o755 });
  writeFileSync(path, JSON.stringify({ version: 1, requestId: s.pilot.requestId, scopeSha256: scopeDigest(s.scope()), approvedAt: Date.now(), expiresAt: Date.now() + 1000 }), { mode: 0o644 });
  chmodSync(path, 0o666);
  await assert.rejects(s.pilot.wait(s.never), /APPROVAL_SCOPE/);
  const foreign = setup();
  const other = openPilot({ root: foreign.root, approverUid: uid + 1, pollMs: 10, askMs: 60 }, { ...foreign.job }, png, mkdtempSync(join(tmpdir(), 'h724-pilot-')));
  await assert.rejects(other.wait(foreign.never), /APPROVAL_NOT_GIVEN|APPROVAL_SCOPE/);
  const long = setup(); mkdirSync(join(long.root, 'pilot724'), { mode: 0o755 });
  writeFileSync(join(long.root, 'pilot724', long.pilot.requestId + '.json'), JSON.stringify({ version: 1, requestId: long.pilot.requestId, scopeSha256: scopeDigest(long.scope()), approvedAt: Date.now(), expiresAt: Date.now() + 3600_000 }), { mode: 0o644 });
  await assert.rejects(long.pilot.wait(long.never), /APPROVAL_SCOPE/, 'never longer than ten minutes');
});

test('a killed owner process is taken back by restore, and blocks another pilot until then', async () => {
  const s = setup();
  const code = `import { approve } from ${JSON.stringify(new URL('./pilot-owner.mjs', import.meta.url).href)};
    await approve({ root: ${JSON.stringify(s.root)}, uid: ${uid}, userUid: ${uid}, path: ${JSON.stringify(s.pilot.path)}, settleMs: 5, media: true, say() {}, confirm: async () => { setTimeout(() => process.kill(process.pid, 'SIGKILL'), 150); return true; } });`;
  assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', code]).signal, 'SIGKILL');
  assert.equal(s.read('policy.json').localUploads.length, 1, 'the rule is left behind');
  await assert.rejects(s.run(), /PILOT_ACTIVE/);
  assert.deepEqual([restore({ root: s.root, uid }), s.text(), restore({ root: s.root, uid }), readdirSync(join(s.root, 'uploads'))], [{ reason: 'RESTORED_BY_OWNER', policy: 'RESTORED' }, POLICY, null, []]);
});

test('rules somebody else changed meanwhile are kept, and that is no clean end', async () => {
  const s = setup(), running = s.run();
  await s.pilot.wait(s.never);
  writeFileSync(join(s.root, 'policy.json'), JSON.stringify({ ...s.read('policy.json'), block: ['bank.example', 'new.example'] }));
  assert.equal(await s.pilot.end(), 'UNVERIFIED');
  assert.equal((await running).policy, 'CHANGED');
  assert.deepEqual([s.read('policy.json').localUploads, s.read('policy.json').block], [[], ['bank.example', 'new.example']]);
});

test('a missing rule file is missing again, an unsafe or broken one stops everything', async () => {
  const none = setup({ policy: null }), running = none.run();
  await none.pilot.wait(none.never); await none.pilot.end(); await running;
  assert.equal(none.text(), null);
  const broken = setup({ policy: '{' });
  await assert.rejects(broken.run(), /POLICY_INVALID/); assert.equal(broken.text(), '{');
  const open = setup(); chmodSync(join(open.root, 'policy.json'), 0o666);
  await assert.rejects(open.run(), /POLICY_UNSAFE/);
  const folder = setup(); chmodSync(folder.root, 0o777);
  await assert.rejects(folder.run(), /FOLDER_UNSAFE/);
  const link = setup(), path = join(link.folder, 'link.json'); symlinkSync(link.pilot.path, path);
  await assert.rejects(link.run({ path }), /REQUEST_INVALID/);
});

test('a scope has no room for anything else', () => {
  const s = setup(), scope = s.scope();
  assert.equal(checkScope(scope), scope);
  for (const change of [{ publish: true }, { minutes: 60 }, { origin: 'https://evil.example' }, { platform: 'threads' }, { account: '../a' }, { text: 'a\u202eb' }, { text: 'a\u001b[2J' }, { text: 'a\u200bb' }, { label: 'a\nb' }, { title: 'a\nb' }, { profile: '' },
    { file: { ...scope.file, name: 'policy.json' } }, { file: { ...scope.file, size: 6e6 } }, { file: null, text: '' }]) assert.throws(() => checkScope({ ...scope, ...change }), /SCOPE_INVALID/, JSON.stringify(change));
  for (const [platform, { origins }] of adapters) assert.deepEqual(origins, [ORIGINS[platform]], 'one site for one approval');
});

test('the command runs nowhere but on the owner’s Mac as root, and needs no file of ours', () => {
  const file = fileURLToPath(new URL('./pilot-owner.mjs', import.meta.url)), text = readFileSync(file, 'utf8');
  assert.ok([...text.matchAll(/from '([^']+)'/g)].every(([, name]) => name.startsWith('node:')));
  assert.doesNotMatch(text, /node:(?:http|https|net|child_process)|fetch\(|process\.env\.(?!SUDO_UID)/);
  const run = spawnSync(process.execPath, [file, 'restore'], { encoding: 'utf8' });
  assert.equal(run.status, 2); assert.match(run.stderr, process.platform === 'darwin' ? /ROOT_NEEDED/ : /MAC_ONLY/);
});
