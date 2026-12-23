// A whole pilot for each platform with the unchanged Browser Assistants 1.3.0 from a private copy of the checkout: its stdio
// client, gateway, owner rules and upload route. Real are also the bridge, the lock, the teams' adapters and the owner's half.
// Chrome is a double that answers with the teams' fictional sites, and the test user approves in place of root.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test gateway.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runJob } from '../preview130/bridge.mjs';
import { fakeSite } from '../preview130/fake-sites.mjs';
import { approve, checkScope, MINUTES, ORIGINS, restore } from './pilot-owner.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const version = source && existsSync(join(source, 'package.json')) && JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')).version;
const skip = version === '1.3.0' && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
let app, support, WebSocket;
if (!skip) {
  app = realpathSync(mkdtempSync(join(tmpdir(), 'h724g-')));
  execFileSync('/usr/bin/tar', ['-x', '-C', app], { input: execFileSync('git', ['-C', source, 'archive', 'HEAD', 'package.json', 'server', 'extension', 'scripts', 'tests'], { maxBuffer: 1 << 28 }) });
  symlinkSync(join(source, 'node_modules'), join(app, 'node_modules'));
  support = await import(pathToFileURL(join(app, 'tests/lease-support.mjs')));
  ({ WebSocket } = createRequire(join(app, 'package.json'))('ws'));
}
const uid = process.getuid(), png = Buffer.from('89504e470d0a1a0a00', 'hex'), mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]);
const image = { name: 'photo-1.png', type: 'image/png', data: png }, clip = { name: 'clip-1.mp4', type: 'video/mp4', data: mp4 };
const posts = {
  instagram: { account: 'kurgu.kahve', files: [image] }, facebook: { account: '100000000000001', files: [image] }, linkedin: { account: '4242', files: [image] }, x: { account: 'kurgu_x', files: [image] },
  youtube: { account: 'UC' + 'a'.repeat(22), files: [clip], title: 'Deneme başlığı', kids: false }, tiktok: { account: 'test.hesabi', files: [clip] },
};
const PUBLISHES = /payla|share|yayınla|publish|^post$|^gönder|planla|zamanla|schedule|taslak|draft|kaydet|save/i;

async function setup(t, platform, { scenario = 'ok', more, owner = {}, hook } = {}) {
  const dir = support.folder(), set = support.settings(dir), gateway = await support.gatewayProcess(dir, set);
  const { files, ...post } = { ...posts[platform], ...more }, job = randomUUID(), directory = mkdtempSync(join(tmpdir(), 'h724-ipc-')), folder = join(directory, job);
  const request = { version: 2, job, createdAt: new Date().toISOString(), platform, profile: 'Test', text: 'Sentetik deneme #test\nİkinci satır', title: '', label: 'Kurgu Kahve', kids: null, ...post,
    files: files.map(({ name, type, data }) => ({ name, type, size: data.length, sha256: createHash('sha256').update(data).digest('hex') })) };
  mkdirSync(join(folder, 'files'), { recursive: true, mode: 0o700 });
  for (const { name, data } of files) writeFileSync(join(folder, 'files', name), data, { mode: 0o600 });
  writeFileSync(join(folder, 'request.json'), JSON.stringify(request), { mode: 0o600 });

  // Chrome's side of the gateway. The site is one of the teams' fictional ones.
  const site = fakeSite({ scenario, request }), seen = [], owners = new Map();
  const socket = new WebSocket(gateway.url.replace('http:', 'ws:') + '/bridge', { origin: 'chrome-extension://' + 'a'.repeat(32) });
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'hello', version: 1, token: set.bridgeToken, browserId: randomUUID(), browserName: 'Test', extensionVersion: '1.3.0', targetRouting: 1, capabilities: ['profiles-v1', 'local-upload-v1', 'upload-lease-v1', 'frames-v1', 'execution-v1', 'conditions-v1', 'preview-video-v1'] }));
  await once(socket, 'message');
  socket.on('message', async raw => {
    const { type, id, method, params, clientId } = JSON.parse(raw);
    if (type !== 'command') return;
    seen.push({ method, params });
    const reply = value => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'result', id, ...value })); };
    const state = tabId => ({ tabId, owned: true, owner: owners.get(tabId), url: site.tabs.get(tabId).url, title: 't', loadState: 'complete' });
    try {
      await hook?.(method, params, s);
      const args = { ...params, profile: 'Test' };
      let result;
      if (method === 'new_tab') { const { tabId } = await site.call(method, { ...args, active: false }); owners.set(tabId, clientId); result = state(tabId); }
      else if (method === 'list_tabs') result = { tabs: [...owners].filter(([, owned]) => owned === clientId).map(([tabId]) => state(tabId)) };
      else if (method === 'get_state') result = state(params.tabId);
      else if (method === 'navigate') { await site.call(method, args); result = state(params.tabId); }
      else if (method === 'upload_file') {
        assert.deepEqual(params.files.map(file => Buffer.from(file.data, 'base64')), files.map(file => file.data));
        result = { ...await site.call(method, { ...args, files: params.files.map(file => file.name), operationId: randomUUID() }) };
      } else {
        result = await site.call(method, args);
        // The page script always says whether a field is sensitive.
        if (method === 'snapshot') result.elements = result.elements.map(item => ({ sensitive: false, ...item, ...(item.uploadTarget ? { tag: 'input', type: 'file' } : {}) }));
        if (method === 'close_tab' && result.closed) owners.delete(params.tabId);
      }
      // Like the shipped extension: an action carries the tab's state, an observation the page's address.
      if (['verify', 'scroll', 'click', 'fill', 'set_checked', 'upload_file'].includes(method)) { const now = state(params.tabId); result = { ...result, url: now.url, ...(method === 'verify' ? {} : { state: now }) }; }
      reply({ result });
    } catch (error) { reply({ error: { code: error.code ?? 'TEST_ERROR', message: 'x' } }); }
  });
  t.after(() => { socket.terminate(); gateway.child.kill('SIGKILL'); });

  const client = join(dir, 'client.json');
  writeFileSync(client, JSON.stringify({ version: 1, url: gateway.url, token: set.token, clientId: 'local' }), { mode: 0o600 });
  const env = { BROWSER_ASSISTANTS_CLIENT: client, BROWSER_ASSISTANTS_UPLOAD_SOCKET: set.socket }, stop = new AbortController();
  const s = { dir, set, site, url: gateway.url, request, seen, stop, directory, job, policy: () => readFileSync(set.policyPath, 'utf8'), count: method => seen.filter(call => call.method === method).length };
  const options = { directory, app, node: process.execPath, env, guard: false, lease: [process.execPath, join(app, 'scripts/cli.mjs'), 'upload-lease', 'status'], time: { settle: 10, polls: 12, approval: 10, tab: 50, tabPoll: 10, look: 60 },
    pilot: { root: dir, approverUid: uid, pollMs: 20, askMs: 4000, media: true }, onApproval(pilot) {
      s.pilot = pilot;
      if (owner) s.owner = approve({ root: dir, uid, userUid: uid, path: pilot.path, settleMs: 300, media: true, signal: stop.signal, say() {}, confirm: async code => code === pilot.code, ...owner }).catch(error => ({ error: error.message }));
    } };
  return Object.assign(s, { options, run: more => runJob({ ...options, ...more }, job), clean() {
    assert.equal(s.policy(), set.policy, 'the owner’s rules are the old ones');
    assert.deepEqual(site.pressed.filter(name => PUBLISHES.test(name)), [], 'nothing that publishes is pressed');
    assert.equal(site.tabs.size, 0, 'no tab stays open');
  } });
}

for (const platform of Object.keys(posts)) test(`${platform}: approved pilot through the real gateway to the last screen`, { skip, timeout: 60_000 }, async t => {
  const s = await setup(t, platform), status = await s.run();
  assert.deepEqual([status.outcome, status.reason, status.cleanup], ['PREVIEWED', null, { tabs: 'CLOSED', lease: 'ENDED' }], JSON.stringify([status, s.seen.slice(-3)]).slice(0, 1500));
  assert.deepEqual([status.final.screen, status.final.text, status.files[0].attached, s.count('upload_file')], ['SHOWN', 'YES', 'YES', 1]);
  assert.deepEqual(await s.owner, { reason: 'DONE', policy: 'RESTORED' });
  assert.match(s.seen.find(call => call.method === 'upload_file').params.files[0].name, /^p724-/);
  s.clean();
});

test('X and LinkedIn take text alone without any change of the rules', { skip, timeout: 60_000 }, async t => {
  for (const platform of ['x', 'linkedin']) {
    const s = await setup(t, platform, { more: { files: [] } }), status = await s.run();
    assert.deepEqual([status.outcome, status.reason, (await s.owner).policy], ['PREVIEWED', null, 'UNCHANGED']);
    s.clean();
  }
});

test('without the pilot, without an approval and with a wrong code no page is opened', { skip, timeout: 60_000 }, async t => {
  await Promise.all([
    [{}, { pilot: null }, 'FINAL_NOT_PERMITTED'], [{ owner: null }, { pilot: 'short' }, 'APPROVAL_NOT_GIVEN'], [{ owner: { confirm: async () => false } }, { pilot: 'short' }, 'APPROVAL_NOT_GIVEN'],
  ].map(async ([config, change, reason]) => {
    const s = await setup(t, 'linkedin', config), status = await s.run(change.pilot === 'short' ? { pilot: { ...s.options.pilot, askMs: 400 } } : change);
    assert.deepEqual([status.outcome, status.reason, status.cleanup, s.count('new_tab')], ['REFUSED', reason, { tabs: 'NONE', lease: 'NOT_REQUESTED' }, 0]);
    s.clean();
  }));
});

test('another account is refused before the file, and the permission ends', { skip, timeout: 60_000 }, async t => {
  const s = await setup(t, 'instagram', { scenario: 'wrong-account' }), status = await s.run();
  assert.deepEqual([status.outcome, status.reason, status.cleanup, s.count('upload_file')], ['REFUSED', 'IDENTITY_MISMATCH', { tabs: 'CLOSED', lease: 'ENDED' }, 0]);
  s.clean();
});

test('the end of the time and the owner’s Ctrl+C stop the work at the next step', { skip, timeout: 60_000 }, async t => {
  const revoked = await setup(t, 'youtube', { hook: (method, _params, s) => { if (method === 'fill') s.stop.abort(); return method === 'fill' && support.pause(400); } });
  const first = await revoked.run();
  assert.deepEqual([first.outcome, first.reason, first.cleanup], ['REVIEW', 'APPROVAL_REVOKED', { tabs: 'CLOSED', lease: 'ENDED' }]);
  assert.equal((await revoked.owner).reason, 'REVOKED'); assert.equal(revoked.count('fill'), 1); revoked.clean();
  const expired = await setup(t, 'youtube', { owner: { windowMs: 700 }, hook: method => method === 'snapshot' && support.pause(150) });
  const second = await expired.run();
  assert.match(second.reason, /^APPROVAL_(?:EXPIRED|REVOKED)$/); assert.equal((await expired.owner).reason, 'EXPIRED'); expired.clean();
});

test('after the one use the real gateway refuses the same file, also for another local session', { skip, timeout: 60_000 }, async t => {
  let s; const answers = [];
  s = await setup(t, 'linkedin', { hook: async (method, _params, now) => {
    if (method !== 'fill' || answers.length) return; // The text comes after the file on LinkedIn.
    await support.until(() => JSON.parse(now.policy()).localUploads?.length === 0);
    const headers = { Host: 'localhost', 'Content-Type': 'application/json', Authorization: 'Bearer ' + now.set.token, 'X-Browser-Assistants-Session': 'local-baska-0000' };
    const { uploadRequest } = await import(pathToFileURL(join(app, 'server/upload.mjs')));
    answers.push(await uploadRequest(now.set.socket, '/upload/permissions', headers, undefined, AbortSignal.timeout(3000)));
  } });
  const status = await s.run();
  assert.deepEqual([status.outcome, answers], ['PREVIEWED', [[]]]); s.clean();
});

test('a killed bridge leaves no tab, no rule and no success', { skip, timeout: 60_000 }, async t => {
  const s = await setup(t, 'linkedin', { owner: null }), code = `import { runJob } from ${JSON.stringify(new URL('../preview130/bridge.mjs', import.meta.url).href)};
    await runJob({ ...${JSON.stringify({ ...s.options, onApproval: undefined, guard: true, time: { ...s.options.time, look: 60_000 } })}, onApproval: pilot => process.stdout.write('PILOT ' + pilot.path + ' ' + pilot.code + '\\n') }, ${JSON.stringify(s.job)});`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...s.options.env } });
  let text = ''; child.stdout.on('data', chunk => { text += chunk; });
  const [, path] = await support.until(() => /PILOT (\S+) \S+\n/.exec(text), 10_000);
  const owner = approve({ root: s.dir, uid, userUid: uid, path, settleMs: 300, media: true, say() {}, confirm: async () => true });
  const status = () => JSON.parse(readFileSync(join(s.directory, s.job, 'status.json'), 'utf8'));
  await support.until(() => status().state === 'SHOWING', 20_000);
  child.kill('SIGKILL');
  await support.until(() => status().state === 'DONE', 20_000);
  assert.deepEqual([status().outcome, status().reason, status().cleanup, (await owner).policy], ['REVIEW', 'BRIDGE_STOPPED', { tabs: 'CLOSED', lease: 'ENDED' }, 'RESTORED']);
  s.clean();
  assert.ok(readdirSync(join(s.dir, 'pilot724')).every(name => name !== 'active.json'));
});

// ---- What 1.3.0 can and cannot promise ----
const killed = (s, path, more) => { // The owner's half in a process of its own, so that it can die.
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { approve } from ${JSON.stringify(new URL('./pilot-owner.mjs', import.meta.url).href)};
    await approve({ root: ${JSON.stringify(s.dir)}, uid: ${uid}, userUid: ${uid}, path: ${JSON.stringify(path)}, ...${JSON.stringify(more)}, say() {}, confirm: async () => true });`], { stdio: 'inherit' });
  return child;
};

test('a post with a file is refused on every platform before anything is asked, opened or changed', { skip, timeout: 60_000 }, async t => {
  await Promise.all(Object.keys(posts).map(async platform => {
    const s = await setup(t, platform), status = await s.run({ pilot: { root: s.dir, approverUid: uid } });
    assert.deepEqual([status.outcome, status.reason, status.cleanup, status.files[0].attached, s.pilot, s.seen.length, existsSync(join(s.dir, 'pilot724'))], ['REFUSED', 'FINAL_GATEWAY_MISSING', { tabs: 'NONE', lease: 'NOT_REQUESTED' }, 'NO', undefined, 0, false]);
    s.clean();
  }));
});

test('why: a rule of 1.3.0 serves another local session, also after its time and the death of the owner’s process', { skip, timeout: 60_000 }, async t => {
  const s = await setup(t, 'youtube', { owner: null }), [file] = s.request.files, folder = mkdtempSync(join(tmpdir(), 'h724-pilot-')), path = join(folder, 'request.json'), name = 'p724-0a1b2c3d.mp4';
  const scope = checkScope({ version: 1, requestId: randomUUID(), job: s.job, createdAt: Date.now(), minutes: MINUTES, platform: 'youtube', origin: ORIGINS.youtube, profile: 'Test', account: s.request.account, label: 'Kurgu', kids: false, text: '', title: 'Deneme', file: { name, type: file.type, size: file.size, sha256: file.sha256 } });
  writeFileSync(path, JSON.stringify({ scope, data: mp4.toString('base64') }), { mode: 0o600 });
  const owner = killed(s, path, { settleMs: 50, windowMs: 400, media: true });
  await support.until(() => existsSync(join(s.dir, 'pilot724', scope.requestId + '.json')));
  owner.kill('SIGKILL');
  await support.pause(900); // Its time is long over.
  const upload = async session => {
    const { tabId } = await session.call('new_tab', { profile: 'Test', url: `${ORIGINS.youtube}/channel/${s.request.account}/videos/upload?d=ud` }), seen = await session.call('snapshot', { profile: 'Test', tabId });
    return session.call('upload_file', { profile: 'Test', tabId, snapshotId: seen.snapshotId, ref: seen.elements.find(item => item.uploadTarget).ref, files: [name], operationId: randomUUID() });
  };
  const other = await support.session(s.dir, s.set, s.url, { args: ['baska'] }); t.after(() => other.close());
  assert.equal((await upload(other)).assigned, true, 'the gap that keeps media closed. If this ever fails, the gateway has learned to bind a rule');
  assert.equal(restore({ root: s.dir, uid }).policy, 'RESTORED');
  assert.match((await upload(other)).error, /^UPLOAD_/, 'only taking the rule back ends it');
  assert.equal(s.policy(), s.set.policy);
});

test('text pilot: another local session gets neither the tab nor an upload, and the job goes on', { skip, timeout: 60_000 }, async t => {
  for (const platform of ['x', 'linkedin']) {
    let other; const answers = [];
    const s = await setup(t, platform, { more: { files: [] }, hook: async (method, params, now) => {
      if (method !== 'verify' || other) return;
      other = await support.session(now.dir, now.set, now.url, { args: ['baska'] });
      const at = { profile: 'Test', tabId: params.tabId };
      answers.push((await other.tools()).includes('browser_upload_file'), ...await Promise.all([other.call('snapshot', at), other.call('close_tab', at), other.call('get_state', at)]).then(all => all.map(reply => Boolean(reply.error))));
    } });
    t.after(() => other?.close());
    const status = await s.run();
    assert.deepEqual([status.outcome, status.reason, answers, s.count('upload_file')], ['PREVIEWED', null, [false, true, true, true], 0], JSON.stringify(status));
    s.clean();
  }
});

test('text pilot: an adapter that wants to upload is stopped, even beside a rule of the owner for something else', { skip, timeout: 60_000 }, async t => {
  const s = await setup(t, 'x', { more: { files: [] } });
  const greedy = new Map([['x', { origins: ['https://x.com'], owns: () => true, input: value => value, async prepare(driver) {
    assert.equal(driver.tools.includes('upload_file'), false);
    const { tabId } = await driver.call('new_tab', { url: 'https://x.com/home' }), seen = await driver.call('snapshot', { profile: 'Test', tabId });
    await driver.call('upload_file', { profile: 'Test', tabId, snapshotId: seen.snapshotId, ref: seen.elements.find(item => item.uploadTarget).ref, files: ['sahibin.png'], operationId: randomUUID() });
  } }]]);
  const status = await s.run({ adapters: greedy });
  assert.deepEqual([status.outcome, status.reason, s.count('upload_file'), status.cleanup], ['REFUSED', 'UPLOAD_TARGET_REJECTED', 0, { tabs: 'CLOSED', lease: 'ENDED' }]);
  s.clean();
});

test('text pilot: the death of the owner’s process stops the job, and only restore allows the next one', { skip, timeout: 60_000 }, async t => {
  let owner;
  const s = await setup(t, 'linkedin', { owner: null, more: { files: [] }, hook: async method => { if (method === 'fill') { owner.kill('SIGKILL'); await support.pause(700); } } });
  const status = await s.run({ pilot: { ...s.options.pilot, media: undefined, staleMs: 400 }, onApproval(pilot) { s.pilot = pilot; owner = killed(s, pilot.path, { beatMs: 50 }); } });
  assert.deepEqual([status.outcome, status.reason, status.cleanup, s.count('fill')], ['REVIEW', 'APPROVAL_OWNER_GONE', { tabs: 'CLOSED', lease: 'UNVERIFIED' }, 1], JSON.stringify(status));
  await assert.rejects(approve({ root: s.dir, uid, userUid: uid, path: s.pilot.path, say() {}, confirm: async () => true }), /PILOT_ACTIVE/);
  assert.deepEqual(restore({ root: s.dir, uid }), { reason: 'RESTORED_BY_OWNER', policy: 'UNCHANGED' });
  s.clean();
});
