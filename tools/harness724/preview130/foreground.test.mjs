// Bringing the own video tab to the front: once, only after everything is proven, and otherwise not at all.
// No Chrome here. The browser is the fictional one, and small scripts stand in for osascript.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJob } from './ipc.mjs';
import { runJob } from './bridge.mjs';
import { fakeInstagram } from './fake-instagram.mjs';
import { preview } from './flow.mjs';
import { chromeTab, SCRIPT } from './foreground.mjs';

const HOME = 'https://www.instagram.com/', SETTINGS = HOME + 'accounts/edit/';
const profile = 'Test Profili', account = 'kurgu.kahve', time = { settle: 1, polls: 4, approval: 2, tab: 60, tabPoll: 2, look: 1 };
const clip = { name: 'clip-1.mp4', type: 'video/mp4', sha256: 'b'.repeat(64), colors: ['#209f40', '#2040c0'] }, photo = { name: 'photo-1.png', type: 'image/png', sha256: 'a'.repeat(64) };

// One preview in memory. `change[tool]` alters what Harness answers, `answer(action)` what macOS answers.
async function run({ files = [clip], scenario = 'never-visible', change = {}, answer = action => action === 'look' ? 'FOUND' : 'SHOWN', shows = true, more } = {}) {
  let saved = null, front = null, reason = null;
  const calls = [], asked = [], store = { read: () => saved, write: value => { saved = value; }, front: () => front };
  const fake = fakeInstagram({ scenario, account, profile, store, log: call => calls.push(call) });
  const report = { status: { state: 'STARTING', files: files.map(() => ({ attached: 'NO', playback: null })), cleanup: { tabs: 'NONE', lease: 'NOT_REQUESTED' } },
    async set(value) { Object.assign(report.status, value); if (value.state) states.push(value.state); }, async file(at, value) { Object.assign(report.status.files[at], value); } }, states = [];
  const foreground = async (action, tabId, url) => {
    asked.push({ action, tabId, url, uploads: calls.filter(call => call.tool === 'upload_file').length, requested: calls.some(call => call.action === 'request') });
    if (action === 'show' && shows) front = tabId;
    more?.({ action, leave: () => { front = null; } });
    return answer(action);
  };
  const call = async (tool, args) => { const reply = await fake.call(tool, args); return change[tool]?.(reply, args, { asked, calls }) ?? reply; };
  try { await preview({ request: { profile, account, files }, call, report, ledger: { opening: false, tabs: [], lease: {}, save() {} }, approval() {}, halted: async () => null, time, foreground }); }
  catch (error) { reason = error.message; }
  return { reason, calls, asked, states, files: report.status.files, shown: asked.filter(item => item.action === 'show'), count: tool => calls.filter(item => item.tool === tool).length };
}
const uploaded = calls => calls.some(call => call.tool === 'upload_file');

test('found before the permission is asked for, shown once after the file, then proven by frames and colours', async () => {
  const { reason, asked, files, states, calls } = await run();
  assert.equal(reason, null);
  const video = calls.find(call => call.tool === 'upload_file').tabId;
  assert.deepEqual(asked, [{ action: 'look', tabId: 1, url: SETTINGS, uploads: 0, requested: false }, { action: 'show', tabId: video, url: HOME, uploads: 1, requested: true }]);
  assert.deepEqual([files[0].playback, files[0].discarded], ['PROVEN', 'CONFIRMED']);
  assert.ok(!states.includes('AWAITING_TAB'), 'the owner is not asked for anything');
  assert.ok(calls.every(call => call.tool !== 'new_tab' || call.active === false));
  assert.ok(calls.findIndex(call => call.tool === 'upload_lease' && call.action === 'status') > calls.findIndex(call => call.tool === 'upload_file'), 'the permission is read again right before');
});

test('a tab that is already visible, and a picture, are left alone', async () => {
  const visible = await run({ scenario: 'ok' });
  assert.deepEqual([visible.reason, visible.shown.length, visible.files[0].playback], [null, 0, 'PROVEN']);
  const picture = await run({ files: [photo] });
  assert.deepEqual([picture.reason, picture.asked.length], [null, 0]);
  const both = await run({ files: [photo, clip] });
  assert.deepEqual([both.reason, both.shown.length, both.asked.length], [null, 1, 2]);
});

test('macOS cannot find or control the tab: no permission is asked for and no file is given', async () => {
  for (const code of ['NOT_ALLOWED', 'NOT_RUNNING', 'TAB_NOT_FOUND', 'TAB_NOT_UNIQUE', 'ADDRESS_DIFFERS', 'TIMEOUT', 'UNKNOWN', undefined]) {
    const { reason, calls, count } = await run({ answer: () => code });
    assert.deepEqual([reason, uploaded(calls), calls.some(call => call.action === 'request')], ['FOREGROUND_UNAVAILABLE', false, false], code);
    assert.equal(count('new_tab'), count('close_tab'), code);
  }
});

test('one attempt for each video, whatever macOS answers', async () => {
  for (const code of ['TAB_NOT_FOUND', 'TAB_NOT_UNIQUE', 'TAB_MOVED', 'ADDRESS_DIFFERS', 'NOT_ALLOWED', 'TIMEOUT', 'FAILED']) {
    const { reason, shown, files, states, count } = await run({ shows: false, answer: action => action === 'look' ? 'FOUND' : code });
    assert.deepEqual([reason, shown.length, files[0].playback, files[0].discarded], ['PLAYBACK_NOT_PROVEN', 1, 'NOT_PROVEN', 'CONFIRMED'], code);
    assert.ok(states.includes('AWAITING_TAB') && count('upload_file') === 1, code);
  }
  // macOS says "shown", but the tab is not in front for Harness: that is no proof.
  const claimed = await run({ shows: false });
  assert.deepEqual([claimed.reason, claimed.shown.length], ['PLAYBACK_NOT_PROVEN', 1]);
});

test('the owner goes back to another tab: the focus is not taken a second time', async () => {
  const { reason, shown, files } = await run({ more: ({ action, leave }) => { if (action === 'show') setTimeout(leave, 0); } });
  assert.deepEqual([reason, shown.length, files[0].playback], ['PLAYBACK_NOT_PROVEN', 1, 'NOT_PROVEN']);
});

test('nothing is shown unless the permission, the account, the preview and the tab are proven', async () => {
  const state = more => (reply, args, { calls }) => args.tabId && uploaded(calls) ? { ...reply, ...more } : reply;
  const lease = more => (reply, args) => args.action === 'status' ? { ...reply, ...more } : reply;
  const cases = {
    'permission over': { upload_lease: lease({ state: 'none' }) }, 'permission of another session': { upload_lease: lease({ requestId: 'another-request' }) },
    'permission without a number': { upload_lease: lease({ requestId: undefined }) },
    'permission for another account': { upload_lease: lease({ account: 'baska.hesap' }) }, 'permission for another profile': { upload_lease: lease({ profile: 'Baska' }) },
    'permission for another site': { upload_lease: lease({ origin: 'https://example.test' }) },
    'another tab number': { get_state: state({ tabId: 99 }) }, 'not our tab': { get_state: state({ owned: false }) }, 'another profile': { get_state: state({ profile: 'Baska' }) },
    'another browser': { get_state: state({ browserId: 'other' }) }, 'another connection': { get_state: state({ connectionId: 'other' }) },
    'another page': { get_state: state({ url: HOME + 'baska.hesap/' }) }, 'another site': { get_state: state({ url: 'https://example.test/' }) }, 'no address': { get_state: state({ url: '' }) },
    'no preview open': { snapshot: (reply, _args, { calls }) => uploaded(calls) ? { ...reply, elements: reply.elements.filter(item => item.role !== 'dialog') } : reply },
    'account changed in the page': { snapshot: (reply, _args, { calls }) => uploaded(calls) ? { ...reply, elements: reply.elements.map(item => item.name === 'Profil' ? { ...item, href: HOME + 'baska.hesap/' } : item) } : reply },
  };
  for (const [name, change] of Object.entries(cases)) {
    const { shown, files, calls } = await run({ change });
    assert.deepEqual([shown.length, files[0].playback, calls.filter(call => call.tool === 'upload_file').length], [0, 'NOT_PROVEN', 1], name);
  }
});

test('without the switch nothing changes: macOS is never asked', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'h724-ipc-')), front = join(directory, 'front'), fake = fileURLToPath(new URL('./fake-session.mjs', import.meta.url));
  const colors = clip.colors, data = Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from('ftypisom'), Buffer.alloc(40, 2)]);
  const options = { directory, mock: true, script: fake, app: '-', node: process.execPath, guard: false, time: { ...time, settle: 4, approval: 10, tab: 200 },
    lease: [process.execPath, fake, 'upload-lease', 'status'], env: { H724_FAKE_SCENARIO: 'never-visible', H724_FAKE_FRONT: front } };
  const job = () => createJob(directory, { profile, account, files: [{ name: clip.name, type: clip.type, data, colors }] });
  const off = await runJob(options, await job());
  assert.deepEqual([off.outcome, off.reason, off.files[0].playbackReason], ['REVIEW', 'PLAYBACK_NOT_PROVEN', 'tab_hidden']);
  // The same through the separate session process, with the switch.
  const asked = [], on = await runJob({ ...options, foreground: async (action, tabId) => { asked.push(action); if (action === 'show') writeFileSync(front, String(tabId)); return action === 'look' ? 'FOUND' : 'SHOWN'; } }, await job());
  assert.deepEqual([on.outcome, on.reason, on.files[0].playback, on.cleanup, asked], ['PREVIEWED', null, 'PROVEN', { tabs: 'CLOSED', lease: 'ENDED' }, ['look', 'show']], JSON.stringify(on));
  assert.ok(!JSON.stringify(on).includes('tabId'));
});

test('osascript gets exactly one number and one address, and only known answers count', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'h724-osa-')), log = join(folder, 'log');
  const tool = (name, text) => { const path = join(folder, name); writeFileSync(path, '#!/bin/sh\n' + text + '\n'); chmodSync(path, 0o700); return path; };
  const good = tool('good', `for a in "$@"; do printf '%s\\n' "$a"; done >> '${log}'; echo SHOWN`);
  for (const [action, tabId, url] of [['close', 5, HOME], ['show', '5', HOME], ['show', 0, HOME], ['show', -1, HOME], ['show', 1.5, HOME], ['show', NaN, HOME], ['show', undefined, HOME],
    ['show', 5, 'https://www.instagram.com.example.test/'], ['show', 5, 'http://www.instagram.com/'], ['show', 5, 'javascript:alert(1)'], ['show', 5, HOME + '?a=" & quit'], ['show', 5, '']]) {
    assert.equal(await chromeTab(action, tabId, url, { command: good }), 'INVALID', String([action, tabId, url]));
  }
  assert.ok(!existsSync(log), 'osascript was not even started');
  assert.equal(await chromeTab('show', 1234567, HOME, { command: good }), 'SHOWN');
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [SCRIPT, 'show', '1234567', HOME]);
  assert.equal(await chromeTab('look', 7, HOME, { command: tool('odd', 'echo "SHOWN and more"') }), 'UNKNOWN');
  assert.equal(await chromeTab('look', 7, HOME, { command: tool('bad', 'echo FOUND; exit 1') }), 'FAILED');
  assert.equal(await chromeTab('look', 7, HOME, { command: tool('slow', 'exec sleep 5'), ms: 100 }), 'TIMEOUT');
  assert.equal(await chromeTab('look', 7, HOME, { command: join(folder, 'missing') }), 'FAILED');
});

test('the AppleScript only reads tab numbers and changes the one tab and its window', () => {
  const code = readFileSync(SCRIPT, 'utf8').split('\n').filter(line => !line.trim().startsWith('--')).join('\n');
  assert.ok(!/javascript|execute|system events|keystroke|key code|do shell script|make new|close|delete|reload|quit|title|\bname\b|set url/i.test(code));
  assert.equal(code.match(/\bURL of\b/g).length, 1);
  assert.deepEqual([...code.matchAll(/^\s*(?:if .* then )?set ((?:active tab index|minimized|index|URL|bounds|visible)[^\n]*?) to/gm)].map(match => match[1]),
    ['active tab index of window id holder', 'minimized of window id holder', 'index of window id holder']);
  assert.ok(code.indexOf('is not wantedAddress') < code.indexOf('set active tab index') && code.indexOf('hits is not 1') < code.indexOf('set active tab index'));
  if (existsSync('/usr/bin/osacompile') && existsSync('/Applications/Google Chrome.app')) execFileSync('/usr/bin/osacompile', ['-o', join(mkdtempSync(join(tmpdir(), 'h724-osa-')), 'check.scpt'), SCRIPT]);
  const mock = spawnSync(process.execPath, [fileURLToPath(new URL('./bridge.mjs', import.meta.url)), 'mock', '--dir', tmpdir(), '--foreground'], { encoding: 'utf8' });
  assert.equal(mock.status, 2, 'a mock never touches the owner\'s Chrome'); assert.match(mock.stderr, /Usage/);
});
