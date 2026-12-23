// Offline. Every session here is fictional; real.test.mjs uses the real Harness 1.3.0 processes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cancelJob, checkRequest, createJob, readBridge, readStatus } from './ipc.mjs';
import { approvalCommand, runJob, watch } from './bridge.mjs';
import { SCENARIOS } from './fake-instagram.mjs';
import { checkScript } from './session.mjs';

const FAKE = fileURLToPath(new URL('./fake-session.mjs', import.meta.url)), BRIDGE = fileURLToPath(new URL('./bridge.mjs', import.meta.url));
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40, 1)]);
const mp4 = Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from('ftypisom'), Buffer.alloc(40, 2)]);
const PNG = { name: 'photo-1.png', type: 'image/png', data: png }, MP4 = { name: 'clip-1.mp4', type: 'video/mp4', data: mp4, colors: ['#209f40', '#2040c0'] };
const post = (files = [PNG, MP4]) => ({ profile: 'Test Profili', account: 'kurgu.kahve', files });
const time = { settle: 4, polls: 6, approval: 10, tab: 30_000, tabPoll: 5, look: 20 };
const until = async (check, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const value = await check(); if (value) return value; if (Date.now() > end) throw new Error('timeout'); await new Promise(done => setTimeout(done, 5)); } };
const place = () => { const directory = mkdtempSync(join(tmpdir(), 'h724-ipc-')); return { directory, log: join(directory, 'calls.log') }; };
const calls = log => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
const options = ({ directory, log }, scenario, more = {}) => ({ directory, mock: true, script: FAKE, app: '-', node: process.execPath, guard: false, time,
  lease: [process.execPath, FAKE, 'upload-lease', 'status'], env: { H724_FAKE_SCENARIO: scenario, H724_FAKE_LOG: log }, ...more });
async function run(scenario, files, more) {
  const at = place(), job = await createJob(at.directory, post(files));
  return { ...at, job, status: await runJob(options(at, scenario, more), job), calls: calls(at.log) };
}
const count = (list, tool) => list.filter(call => call.tool === tool).length;

// What each fictional situation must lead to: outcome, reason, tabs, permission, upload calls.
const expected = {
  'ok': ['PREVIEWED', null, 'CLOSED', 'ENDED', 2], 'no-notice': ['PREVIEWED', null, 'CLOSED', 'ENDED', 2], 'background-tab': ['PREVIEWED', null, 'CLOSED', 'ENDED', 2],
  'never-visible': ['REVIEW', 'PLAYBACK_NOT_PROVEN', 'CLOSED', 'ENDED', 2], 'not-playing': ['REVIEW', 'PLAYBACK_NOT_PROVEN', 'CLOSED', 'ENDED', 2],
  'other-notice': ['REVIEW', 'PREVIEW_UNVERIFIED', 'CLOSED', 'ENDED', 2],
  'wrong-account': ['REFUSED', 'IDENTITY_MISMATCH', 'CLOSED', 'NOT_REQUESTED', 0], 'account-switched': ['REFUSED', 'IDENTITY_MISMATCH', 'CLOSED', 'ENDED', 0],
  'login': ['REFUSED', 'LOGIN_REQUIRED', 'CLOSED', 'NOT_REQUESTED', 0], 'profile-missing': ['REFUSED', 'PROFILE_NOT_LISTED', 'NONE', 'NOT_REQUESTED', 0],
  'old-extension': ['REFUSED', 'HARNESS_VERSION', 'NONE', 'NOT_REQUESTED', 0], 'read-only': ['REFUSED', 'PROFILE_READ_ONLY', 'NONE', 'NOT_REQUESTED', 0],
  'not-approved': ['REFUSED', 'APPROVAL_NOT_GIVEN', 'CLOSED', 'ENDED', 0], 'other-scope': ['REFUSED', 'APPROVAL_SCOPE', 'CLOSED', 'ENDED', 0],
  'lease-busy': ['REFUSED', 'LEASE_BUSY', 'CLOSED', 'NOT_REQUESTED', 0],
  'dialog-open': ['REFUSED', 'COMPOSER_BLOCKED', 'CLOSED', 'ENDED', 0], 'file-field': ['REFUSED', 'OTHER_FILE_FIELD', 'CLOSED', 'ENDED', 0],
  'upload-refused': ['REFUSED', 'ACCOUNT_NOT_VERIFIED', 'CLOSED', 'ENDED', 1], 'upload-unclear': ['REVIEW', 'UPLOAD_UNCERTAIN', 'CLOSED', 'ENDED', 1],
  'no-preview': ['REVIEW', 'PREVIEW_UNVERIFIED', 'CLOSED', 'ENDED', 1], 'discard-missing': ['REVIEW', 'DISCARD_UNVERIFIED', 'CLOSED', 'ENDED', 1],
  'tab-stuck': ['REVIEW', 'TAB_LEFT_OPEN', 'UNVERIFIED', 'ENDED', 1], 'permission-stuck': ['REVIEW', 'LEASE_END_UNVERIFIED', 'CLOSED', 'UNVERIFIED', 2],
  'session-dies': ['REVIEW', 'HARNESS_UNAVAILABLE', 'UNVERIFIED', 'ENDED', 1],
};
test('every situation: outcome, cleanup and one upload for each file at most', { concurrency: 6 }, async t => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(SCENARIOS).sort());
  await Promise.all(Object.entries(expected).map(([scenario, [outcome, reason, tabs, lease, uploads]]) => t.test(scenario, async () => {
    const { status, calls: list } = await run(scenario, undefined, scenario === 'never-visible' ? { time: { ...time, tab: 100 } } : {});
    assert.deepEqual([status.state, status.outcome, status.reason, status.cleanup, count(list, 'upload_file')], ['DONE', outcome, reason, { tabs, lease }, uploads], JSON.stringify(status));
    const names = list.filter(call => call.tool === 'upload_file').map(call => call.files[0]);
    assert.equal(new Set(names).size, names.length, 'no file is given twice');
    if (outcome === 'REFUSED') assert.ok(status.files.every(file => file.attached === 'NO'));
    if (lease === 'NOT_REQUESTED') assert.equal(count(list, 'end'), 0, 'another session keeps its permission');
    assert.ok(list.every(call => call.tool !== 'new_tab' || (call.active === false && /^https:\/\/www\.instagram\.com\/(?:accounts\/edit\/)?$/.test(call.url))));
  })));
});

test('good run: account before approval and before each file, notice once, all discarded', async () => {
  const { status, calls: list } = await run('ok'), order = list.map(call => call.tool + (call.url?.endsWith('/edit/') ? ':account' : call.action ? ':' + call.action : ''));
  assert.deepEqual(status.files, [
    { name: 'photo-1.png', type: 'image/png', attached: 'YES', preview: 'SHOWN', notice: null, playback: null, playbackReason: null, discarded: 'CONFIRMED' },
    { name: 'clip-1.mp4', type: 'video/mp4', attached: 'YES', preview: 'SHOWN', notice: 'confirmed', playback: 'PROVEN', playbackReason: null, discarded: 'CONFIRMED' }]);
  assert.ok(order.indexOf('new_tab:account') < order.indexOf('upload_lease:request'));
  assert.equal(order.filter(name => name === 'new_tab:account').length, 3);
  for (const at of order.flatMap((name, i) => name === 'upload_file' ? [i] : [])) assert.ok(order.lastIndexOf('new_tab:account', at) > order.lastIndexOf('upload_file', at - 1), 'fresh check for each file');
  assert.equal(count(list, 'preview_video'), 1);
  assert.equal(count(list, 'end'), 1);
  assert.deepEqual([...new Set(list.map(call => call.tool))].sort(), ['click', 'close_tab', 'end', 'health', 'list_tabs', 'new_tab', 'preview_video', 'snapshot', 'upload_file', 'upload_lease']);
});

test('playback without known colours is only "moving", and the tab is asked for', async () => {
  const { colors: _colors, ...clip } = MP4;
  const { status } = await run('ok', [clip]);
  assert.deepEqual([status.outcome, status.files[0].playback, status.files[0].playbackReason], ['PREVIEWED', 'MOVING', 'colors_missing']);
  const at = place(), job = await createJob(at.directory, post([MP4])), seen = new Set();
  const running = runJob(options(at, 'background-tab', { time: { ...time, tabPoll: 300 } }), job);
  await until(async () => { const now = await readStatus(at.directory, job); if (now) seen.add(now.state); return now?.state === 'DONE'; });
  assert.equal((await running).outcome, 'PREVIEWED');
  assert.ok(seen.has('AWAITING_TAB'), [...seen].join());
});

test('cancel by the panel or the owner: discarded, closed, permission over', async () => {
  const slow = { ...time, look: 5000, approval: 500 };
  const stopAt = async (state, act) => {
    const at = place(), job = await createJob(at.directory, post()), stop = new AbortController();
    const running = runJob(options(at, 'ok', { time: slow }), job, stop.signal);
    await until(async () => (await readStatus(at.directory, job))?.state === state);
    await act(at, job, stop);
    return { status: await running, list: calls(at.log) };
  };
  const [panel, owner, early] = await Promise.all([
    stopAt('SHOWING', ({ directory }, job) => cancelJob(directory, job)), stopAt('SHOWING', (_at, _job, stop) => stop.abort()),
    stopAt('AWAITING_APPROVAL', ({ directory }, job) => cancelJob(directory, job))]);
  assert.deepEqual([panel.status.outcome, panel.status.reason, panel.status.cleanup, panel.status.files[0].discarded], ['CANCELLED', 'CANCELLED_BY_PANEL', { tabs: 'CLOSED', lease: 'ENDED' }, 'CONFIRMED']);
  assert.deepEqual([owner.status.outcome, owner.status.reason, owner.status.cleanup], ['CANCELLED', 'CANCELLED_BY_OWNER', { tabs: 'CLOSED', lease: 'ENDED' }]);
  assert.deepEqual([early.status.outcome, count(early.list, 'upload_file'), early.status.cleanup.lease], ['CANCELLED', 0, 'ENDED']);
  assert.equal(count(panel.list, 'upload_file'), 1, 'the second file is not started');
});

test('killed bridge: the guard closes the tab, ends the permission and says so', async () => {
  const at = place(), job = await createJob(at.directory, post());
  const child = spawn(process.execPath, [BRIDGE, 'mock', '--dir', at.directory, '--pace', '20', '--look', '60'], { stdio: 'ignore' });
  await until(async () => (await readStatus(at.directory, job))?.state === 'SHOWING');
  child.kill('SIGKILL');
  const status = await until(async () => { const now = await readStatus(at.directory, job); return now?.state === 'DONE' && now; });
  assert.deepEqual([status.outcome, status.reason, status.cleanup, status.files[0].attached, status.files[0].discarded], ['REVIEW', 'BRIDGE_STOPPED', { tabs: 'CLOSED', lease: 'ENDED' }, 'YES', 'TAB_CLOSED']);
});

test('Ctrl+C in the real command: same cleanup, bridge marked as stopped', async () => {
  const at = place(), job = await createJob(at.directory, post());
  const child = spawn(process.execPath, [BRIDGE, 'mock', '--dir', at.directory, '--pace', '20', '--look', '60'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let text = ''; child.stdout.on('data', chunk => { text += chunk; });
  await until(async () => (await readStatus(at.directory, job))?.state === 'SHOWING');
  assert.equal((await readBridge(at.directory)).state, 'BUSY');
  child.kill('SIGINT');
  await new Promise(done => child.once('exit', done));
  const { outcome, cleanup } = await readStatus(at.directory, job);
  assert.deepEqual({ outcome, cleanup }, { outcome: 'CANCELLED', cleanup: { tabs: 'CLOSED', lease: 'ENDED' } });
  assert.equal((await readBridge(at.directory)).state, 'STOPPED');
  assert.ok(!text.includes('sudo'), 'a mock never prints a real command');
});

test('the Terminal names the step that failed, the status does not', async () => {
  const at = place(), job = await createJob(at.directory, post([PNG]));
  const child = spawn(process.execPath, [BRIDGE, 'mock', '--dir', at.directory, '--pace', '5', '--look', '0', '--scenario', 'upload-refused'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let text = ''; child.stdout.on('data', chunk => { text += chunk; });
  const status = await until(async () => { const now = await readStatus(at.directory, job); return now?.state === 'DONE' && now; });
  child.kill('SIGINT'); await new Promise(done => child.once('exit', done));
  assert.match(text, /: upload_file answered ACCOUNT_NOT_VERIFIED \(ATTACHING\)\./);
  assert.ok(!JSON.stringify(status).includes('upload_file'));
});

test('a job runs once; one left behind by a dead bridge is closed and not repeated', async () => {
  const at = place(), job = await createJob(at.directory, post([PNG]));
  const both = await Promise.all([runJob(options(at, 'ok'), job), runJob(options(at, 'ok'), job)]);
  assert.equal(both.filter(Boolean).length, 1);
  assert.equal(await runJob(options(at, 'ok'), job), null);
  assert.equal(count(calls(at.log), 'upload_file'), 1);
  const left = await createJob(at.directory, post([PNG])), folder = join(at.directory, left), old = new Date(Date.now() - 120_000).toISOString();
  writeFileSync(join(folder, 'claim'), '');
  writeFileSync(join(folder, 'status.json'), JSON.stringify({ ...both.find(Boolean), job: left, state: 'SHOWING', outcome: null, updatedAt: old, cleanup: { tabs: 'OPEN', lease: 'OPEN' } }), { mode: 0o600 });
  const stop = new AbortController(), running = watch(options(at, 'ok'), stop.signal);
  const status = await until(async () => { const now = await readStatus(at.directory, left); return now.state === 'DONE' && now; });
  stop.abort(); await running;
  assert.deepEqual([status.outcome, status.reason, status.cleanup], ['REVIEW', 'BRIDGE_STOPPED', { tabs: 'UNVERIFIED', lease: 'ENDED' }]);
  assert.equal(count(calls(at.log), 'upload_file'), 1);
});

test('job folder taken away while a preview is open: the cleanup still runs', async () => {
  const at = place(), job = await createJob(at.directory, post([PNG]));
  const running = runJob(options(at, 'ok', { time: { ...time, look: 400 } }), job);
  await until(async () => (await readStatus(at.directory, job))?.state === 'SHOWING');
  renameSync(join(at.directory, job), join(at.directory, 'moved'));
  const status = await running, list = calls(at.log);
  assert.deepEqual([status.outcome, status.cleanup], ['REVIEW', { tabs: 'CLOSED', lease: 'ENDED' }]);
  assert.equal(count(list, 'end'), 1); assert.equal(count(list, 'new_tab'), count(list, 'close_tab'));
});

test('request: only the exact contract, nothing that could steer the browser', () => {
  const job = randomUUID(), good = { version: 1, job, createdAt: new Date().toISOString(), platform: 'instagram', profile: 'Test', account: 'kurgu.kahve',
    files: [{ name: 'a.png', type: 'image/png', size: 48, sha256: 'a'.repeat(64) }, { name: 'b.mp4', type: 'video/mp4', size: 48, sha256: 'b'.repeat(64), colors: ['#209f40', '#2040c0'] }] };
  assert.deepEqual(checkRequest(good, job), good);
  const [a, b] = good.files;
  for (const [name, change] of Object.entries({
    tool: { tool: 'click' }, url: { url: 'https://example.test/' }, share: { share: true }, version: { version: 2 }, other: { job: randomUUID() }, platform: { platform: 'tiktok' },
    handle: { account: '@kurgu.kahve' }, upper: { account: 'Kurgu' }, path: { account: 'a/b' }, profile: { profile: ' Test' }, hidden: { profile: 'Te\u200bst' }, none: { files: [] },
    future: { createdAt: new Date(Date.now() + 3_600_000).toISOString() }, twice: { files: [a, { ...a, name: 'c.png' }] }, three: { files: [a, b, b] }, dots: { files: [{ ...a, name: '../a.png' }] },
    jpeg: { files: [{ ...a, name: 'a.jpg', type: 'image/jpeg' }] }, mixed: { files: [{ ...a, name: 'a.mp4' }] }, big: { files: [{ ...a, size: 5 * 1024 * 1024 + 1 }] },
    digest: { files: [{ ...a, sha256: 'A'.repeat(64) }] }, extra: { files: [{ ...a, path: '/etc' }] }, coloured: { files: [{ ...a, colors: b.colors }] }, similar: { files: [{ ...b, colors: ['#209f40', '#219f40'] }] },
  })) assert.throws(() => checkRequest({ ...good, ...change }, job), /REQUEST_INVALID/, name);
  for (const key of Object.keys(good)) { const { [key]: _gone, ...rest } = good; assert.throws(() => checkRequest(rest, job), /REQUEST_INVALID/, key); }
  assert.throws(() => checkRequest({ ...good, createdAt: new Date(Date.now() - 11 * 60_000).toISOString() }, job), /REQUEST_EXPIRED/);
});

test('files: changed, linked or foreign ones never reach a session', async () => {
  const attempt = async change => {
    const at = place(), job = await createJob(at.directory, post([PNG])), file = join(at.directory, job, 'files', 'photo-1.png');
    change(file, join(at.directory, job));
    const status = await runJob(options(at, 'ok'), job);
    assert.equal(calls(at.log).length, 0);
    return status.outcome + ' ' + status.reason;
  };
  assert.equal(await attempt(file => writeFileSync(file, Buffer.concat([png.subarray(0, 47), Buffer.from('x')]))), 'REFUSED FILE_INVALID');
  assert.equal(await attempt(file => { renameSync(file, file + '.real'); symlinkSync(file + '.real', file); }), 'REFUSED FILE_INVALID');
  assert.equal(await attempt(file => linkSync(file, file + '.second')), 'REFUSED FILE_INVALID');
  assert.equal(await attempt((_file, folder) => chmodSync(join(folder, 'files'), 0o755)), 'REFUSED FILE_INVALID');
  assert.equal(await attempt((_file, folder) => writeFileSync(join(folder, 'request.json'), '{"version":1}')), 'REFUSED REQUEST_INVALID');
  await assert.rejects(createJob(place().directory, post([{ ...PNG, name: '../x.png' }])), /REQUEST_INVALID/);
});

test('status: no address, account, id, digest, path or page text; files are private', async () => {
  const { directory, job, status } = await run('ok'), text = JSON.stringify(status);
  for (const hidden of ['http', 'instagram', 'kurgu', 'onizleme', directory, 'tabId', 'requestId', 'sha256', 'Kırp']) assert.ok(!text.includes(hidden), hidden);
  assert.ok(!/[a-f0-9]{64}/.test(text));
  for (const name of ['request.json', 'status.json', 'claim']) assert.equal(statSync(join(directory, job, name)).mode & 0o777, 0o600, name);
  const open = join(place().directory, 'open'); mkdirSync(open); chmodSync(open, 0o755);
  await assert.rejects(createJob(open, post()), /FOLDER_NOT_PRIVATE/);
});

test('owner command: every value quoted; only the reviewed session script', () => {
  const scope = { requestId: randomUUID(), session: 'local-onizleme-1', profile: "Ali'nin İşi; id", origin: 'https://www.instagram.com', account: 'kurgu', minutes: 10, files: { 'a.png': 'a'.repeat(64) } };
  assert.ok(approvalCommand(scope).includes(`--profile 'Ali'\\''nin İşi; id' --origin https://www.instagram.com --account kurgu --minutes 10 --file a.png=${'a'.repeat(64)}`));
  assert.throws(() => checkScript(FAKE), { code: 'HARNESS_VERSION' });
  assert.throws(() => checkScript('/nonexistent/preview-session.mjs'), { code: 'SESSION_SCRIPT_MISSING' });
});
