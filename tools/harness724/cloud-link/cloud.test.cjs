// The whole way without SSH, network, Chrome or Instagram: the real controller in cloud mode, the real cloud end as a
// child process in place of ssh, the real link and the preview130 bridge with its fictional Instagram.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash, generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

const output = process.env.H724_TEST_BUILD;
assert.ok(output);
const { fixtures } = require(join(output, 'apps/backend/src/services/harness724/fixtures.js'));
const { previews } = require(join(output, 'apps/backend/src/services/harness724/preview130.js'));
const { Harness724Controller } = require(join(output, 'apps/backend/src/api/routes/harness724.controller.js'));
const { PrismaService } = require(join(output, 'libraries/nestjs-libraries/src/database/prisma/prisma.service.js'));
const png = fixtures.get('harness724:pixel.png').bytes;
const image = { name: 'photo-1.png', type: 'image/png', size: png.length, sha256: createHash('sha256').update(png).digest('hex') };
const allowed = { integration: 'ig', profile: 'Test', account: 'kurgu.kahve' };
const wait = ms => new Promise(done => setTimeout(done, ms));
let app, url, base, cloud, mac, keys, config, link, stops, channels;

before(async () => {
  link = await import('./link.mjs');
  class TestModule {}
  Module({ controllers: [Harness724Controller], providers: [{ provide: PrismaService, useValue: {
    userOrganization: { findFirst: async ({ where }) => { assert.deepEqual(where.role.in, ['SUPERADMIN']); return where.organizationId === 'org' ? { id: 'm' } : null; } },
    integration: { findFirst: async ({ where }) => { assert.equal(where.refreshNeeded, false); return channels.find(item => item.id === where.id) ?? null; },
      findMany: async ({ where, select }) => {
        // Credentials of a channel are never read.
        assert.deepEqual([where.organizationId, where.disabled, where.deletedAt, where.inBetweenSteps, where.refreshNeeded, Object.keys(select)], ['org', false, null, false, false, ['id', 'name', 'profile']]);
        return channels.filter(item => where.id.in.includes(item.id) && where.providerIdentifier.in.includes(item.providerIdentifier)).map(({ id, name, profile }) => ({ id, name, profile }));
      } },
  } }] })(TestModule);
  app = await NestFactory.create(TestModule, { logger: false });
  app.use((req, _res, next) => { req.user = { id: req.headers['x-user'] ?? 'owner' }; req.org = { id: req.headers['x-org'] ?? 'org' }; next(); });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl() + '/harness724';
});
after(() => app.close());

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'postiz724-cloud-'));
  [cloud, mac] = ['cloud', 'mac'].map(name => join(base, name));
  for (const folder of [cloud, mac, join(base, 'handoff')]) mkdirSync(folder, { mode: 0o700 });
  keys = generateKeyPairSync('ed25519');
  writeFileSync(join(base, 'key.pem'), keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  writeFileSync(join(base, 'cloud.json'), JSON.stringify({ version: 1, link: 'pilot', key: join(base, 'key.pem'), channels: [allowed] }), { mode: 0o600 });
  config = { version: 1, link: 'pilot', dir: mac, operator: 'owner', key: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), channels: [allowed],
    ssh: { host: 'cloud.invalid', port: 22, user: 'preview', identity: '/none/id', knownHosts: '/none/known hosts' } };
  channels = [{ id: 'ig', name: 'Kurgu Kahve', providerIdentifier: 'instagram', internalId: '1', profile: 'Kurgu.Kahve', token: 'canary' }, { id: 'other', providerIdentifier: 'instagram', internalId: '2', profile: 'baska' }];
  Object.assign(process.env, { POSTIZ_HARNESS724_MODE: 'cloud', POSTIZ_HARNESS724_OWNER: 'owner', POSTIZ_HARNESS724_LEDGER: join(base, 'runs.sqlite'), POSTIZ_HARNESS724_HANDOFF: join(base, 'handoff'),
    POSTIZ_HARNESS724_PREVIEW130_DIR: cloud, POSTIZ_HARNESS724_CLOUD_LINK: join(base, 'cloud.json'), POSTIZ_HARNESS724_TEST_COMPOSER: 'http://127.0.0.1:4725' });
  stops = [];
});
afterEach(async () => { for (const stop of stops.reverse()) await stop(); });

const send = async (path, body, headers = {}) => {
  const response = await fetch(url + path, body === undefined ? { headers } : { method: 'POST', body, headers: { 'content-type': typeof body === 'string' ? 'application/json' : 'application/octet-stream', ...headers } });
  return { status: response.status, body: await response.json() };
};
const stage = () => send('/preview130/media?' + new URLSearchParams({ ...image, size: String(image.size) }), png);
const start = (change = {}, headers) => send('/preview130', JSON.stringify({ integrationId: 'ig', profile: 'Test', target: 'handle:kurgu.kahve', files: [image], ...change }), headers);
const until = async (what, check, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(50)) { const value = await check(); if (value) return value; } assert.fail('Timed out: ' + what); };
const final = id => until('final state', async () => { const { body } = await send('/preview130/' + id); return ['WAITING', 'RUNNING'].includes(body.status) ? null : body; });
const local = (id, name = 'status.json') => { try { return JSON.parse(readFileSync(join(mac, id, name), 'utf8')); } catch { return null; } };
const server = id => JSON.parse(readFileSync(join(cloud, id, 'status.json'), 'utf8'));
const events = () => readFileSync(join(mac, 'cloud-link.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line).event);
const dials = [];
function run(options = {}) {
  const stop = new AbortController();
  dials.length = 0;
  const done = link.runLink({ config, signal: stop.signal, pace: 60, retry: 100, dial() {
    const child = spawn(process.env.H724_CLOUD_NODE ?? process.execPath, [join(__dirname, 'end.mjs'), 'serve', '--link', 'pilot', '--dir', cloud], { stdio: ['pipe', 'pipe', 'inherit'] });
    dials.push(child); return child;
  }, ...options });
  stops.push(async () => { stop.abort(); await done.catch(() => {}); });
  return done;
}
function bridge(scenario = 'ok', pace = '40') {
  const child = spawn(process.execPath, [join(__dirname, '../preview130/bridge.mjs'), 'mock', '--dir', mac, '--scenario', scenario, '--pace', pace], { stdio: 'ignore' });
  stops.push(() => new Promise(done => { if (child.exitCode !== null) return done(); child.once('close', done); child.kill('SIGTERM'); }));
}
const ready = () => until('bridge seen by the cloud', () => existsSync(join(cloud, 'bridge.json')) && JSON.parse(readFileSync(join(cloud, 'bridge.json'))).state === 'READY');
async function begin(scenario, pace) {
  bridge(scenario, pace); run(); await ready();
  assert.equal((await stage()).status, 201);
  const { status, body } = await start();
  assert.equal(status, 201, JSON.stringify(body));
  return body.id;
}
function sealed(change = {}, request = {}, key = keys.privateKey) {
  const job = randomUUID(), at = Date.now();
  const payload = JSON.stringify({ purpose: 'postiz-preview130-cloud', version: 1, link: 'pilot', org: 'org', operator: 'owner', integration: 'ig', expiresAt: new Date(at + 120_000).toISOString(),
    request: { version: 1, job, createdAt: new Date(at).toISOString(), platform: 'instagram', profile: 'Test', account: 'kurgu.kahve', files: [image], ...request }, ...change });
  return [job, JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), key).toString('base64') })];
}

test('cloud link: a job from the cloud panel runs through the bridge on the Mac and comes back VERIFIED', async () => {
  const id = await begin();
  const result = await final(id);
  assert.deepEqual([result.status, result.imageVerified], ['VERIFIED', true], JSON.stringify(result));
  assert.deepEqual([local(id).cleanup, local(id).files[0].discarded], [{ tabs: 'CLOSED', lease: 'ENDED' }, 'CONFIRMED']);
  await until('report', () => existsSync(join(mac, id, 'reported')));
  const log = readFileSync(join(mac, 'cloud-link.jsonl'), 'utf8');
  assert.deepEqual(log.trim().split('\n').map(line => JSON.parse(line).event), ['TAKEN', 'REPORTED']);
  assert.doesNotMatch(log, /kurgu|photo|Test|sha/);
  assert.ok(!readdirSync(join(cloud, id)).includes('cloud') && !JSON.stringify(result).includes(mac));
});

test('cloud link: another signed-in account is refused on the Mac before any file is given', async () => {
  const { SCENARIOS } = await import('../preview130/fake-instagram.mjs');
  const name = Object.keys(SCENARIOS).find(item => /account|identity/.test(item));
  const id = await begin(name);
  const result = await final(id);
  assert.deepEqual([result.status, result.reason, local(id).files[0].attached], ['REFUSED', 'IDENTITY_MISMATCH', 'NO'], name);
});

test('cloud link: a lost connection discards the open preview, ends the permission and is reported afterwards', async () => {
  const id = await begin('ok', '600');
  await until('open preview', () => local(id)?.state === 'SHOWING');
  dials.at(-1).kill('SIGKILL');
  await until('cleanup', () => local(id)?.state === 'DONE');
  assert.deepEqual([local(id).outcome, local(id).cleanup, local(id).files[0].discarded], ['CANCELLED', { tabs: 'CLOSED', lease: 'ENDED' }, 'CONFIRMED']);
  const { status, reason } = await final(id);
  assert.deepEqual([status, reason, dials.length > 1], ['FAILED', 'LINK_LOST', true]);
  // The bridge's own record stays as it was. Only the link knows who wrote the cancel, and the server gets that.
  assert.deepEqual([local(id).reason, server(id).reason, events()], ['CANCELLED_BY_PANEL', 'LINK_LOST', ['TAKEN', 'LINK_LOST', 'REPORTED']]);
});

for (const drop of [false, true]) test('cloud link: an explicit cancel keeps its reason' + (drop ? ', also when the connection breaks right after it' : ''), async () => {
  const id = await begin('ok', '300');
  await until('open preview', () => local(id)?.state === 'SHOWING');
  writeFileSync(join(cloud, id, 'cancel'), '', { mode: 0o600 });
  await until('the cancel arrives', () => existsSync(join(mac, id, 'cancel')));
  if (drop) dials.at(-1).kill('SIGKILL');
  const { status, reason } = await final(id);
  assert.deepEqual([status, reason, server(id).reason, local(id).reason, local(id).cleanup], ['FAILED', 'CANCELLED_BY_PANEL', 'CANCELLED_BY_PANEL', 'CANCELLED_BY_PANEL', { tabs: 'CLOSED', lease: 'ENDED' }]);
  await until('report', () => existsSync(join(mac, id, 'reported')));
  assert.deepEqual([existsSync(join(mac, id, 'lost')), events(), dials.length > 1], [false, ['TAKEN', 'CANCELLED', 'REPORTED'], drop]);
});

test('cloud link: after a long silence the server tells a lost connection from a stopped bridge', async () => {
  const beat = at => writeFileSync(join(cloud, 'bridge.json'), JSON.stringify({ version: 1, state: 'READY', mock: true, job: null, updatedAt: new Date(at).toISOString() }), { mode: 0o600 });
  const later = Date.now() + 3 * 60_000;
  // Nothing about the job for three minutes. The link itself is silent, still reports, or does not exist as in local mode.
  for (const [renewed, sealed, expected] of [[false, () => '', 'LINK_LOST'], [true, () => '', 'BRIDGE_STOPPED'], [false, undefined, 'BRIDGE_STOPPED']]) {
    beat(Date.now());
    assert.equal((await stage()).status, 201);
    const { body: { id } } = await start();
    writeFileSync(join(cloud, id, 'status.json'), JSON.stringify({ version: 1, job: id, seq: 5, mock: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), state: 'SHOWING', file: 0, until: null, outcome: null, reason: null,
      files: [{ name: image.name, type: image.type, attached: 'YES', preview: 'SHOWN', notice: null, playback: null, playbackReason: null, discarded: 'NO' }], cleanup: { tabs: 'OPEN', lease: 'OPEN' } }), { mode: 0o600 });
    if (renewed) beat(later);
    const store = previews(process.env.POSTIZ_HARNESS724_LEDGER + '.cloud.loopback', cloud, true, () => later, sealed);
    try {
      const { status, reason } = await store.status('org', 'owner', id);
      assert.deepEqual([status, reason, existsSync(join(cloud, id, 'cancel'))], ['FAILED', expected, true]);
    } finally { store.close(); }
  }
});

test('cloud link: changed, foreign, expired and repeated jobs are refused', async () => {
  const code = (change, request, key, now) => { const [job, value] = sealed(change, request, key); try { link.checkSealed(config, job, value, now); return 'TAKEN'; } catch (error) { return error.message; } };
  assert.equal(code(), 'TAKEN');
  assert.equal(code({}, {}, generateKeyPairSync('ed25519').privateKey), 'SIGNATURE_INVALID');
  assert.equal(code({ link: 'else' }), 'REQUEST_INVALID');
  assert.equal(code({ operator: 'someone' }), 'OWNER_MISMATCH');
  assert.equal(code({ integration: 'other' }), 'TARGET_NOT_ALLOWED');
  assert.equal(code({}, { profile: 'Else' }), 'TARGET_NOT_ALLOWED');
  assert.equal(code({}, { account: 'baska' }), 'TARGET_NOT_ALLOWED');
  assert.equal(code({}, { caption: 'x' }), 'REQUEST_INVALID');
  assert.equal(code({ expiresAt: new Date(Date.now() + 3_600_000).toISOString() }), 'REQUEST_INVALID');
  assert.equal(code({}, {}, undefined, Date.now() + 121_000), 'REQUEST_EXPIRED');
  const [job, value] = sealed(), changed = JSON.parse(value);
  assert.throws(() => link.checkSealed(config, job, JSON.stringify({ ...changed, payload: changed.payload.replace('kurgu.kahve', 'kurgu_kahve') })), /SIGNATURE_INVALID/);
  assert.throws(() => link.checkSealed(config, randomUUID(), value), /REQUEST_INVALID/);

  // A cloud that sends the same job twice, and one whose file is not the signed one.
  const talk = async (offers, data) => {
    const asked = [], { PassThrough } = require('node:stream'), { EventEmitter } = require('node:events');
    writeFileSync(join(mac, 'bridge.json'), JSON.stringify({ version: 1, state: 'READY', mock: true, updatedAt: new Date().toISOString() }), { mode: 0o600 });
    run({ dial() {
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
      child.stdin.on('data', chunk => { for (const line of String(chunk).trim().split('\n')) {
        const message = JSON.parse(line); asked.push(message);
        child.stdout.write(JSON.stringify(message.ask === 'hello' ? { version: 1, link: 'pilot' } : message.ask === 'next' ? offers.shift() ?? { job: null } : message.ask === 'file' ? { data } : { cancel: false }) + '\n');
      } });
      return child;
    } });
    return asked;
  };
  const [bad, badValue] = sealed();
  const asked = await talk([{ job: bad, sealed: badValue }, { job: bad, sealed: badValue }, { job: '../../x', sealed: badValue }], Buffer.from('other').toString('base64'));
  await until('three refusals', () => existsSync(join(mac, 'cloud-link.jsonl')) && readFileSync(join(mac, 'cloud-link.jsonl'), 'utf8').split('"REFUSED"').length === 4);
  assert.deepEqual(asked.filter(item => item.ask === 'status').map(item => item.status.reason), ['FILE_INVALID', 'REQUEST_REPLAYED']);
  assert.ok(!existsSync(join(mac, bad, 'request.json')) && !existsSync(join(base, 'x')));
});

test('cloud link: the cloud routes accept only the owner, the listed channel and the preview', async () => {
  writeFileSync(join(cloud, 'bridge.json'), JSON.stringify({ version: 1, state: 'READY', mock: true, updatedAt: new Date().toISOString() }), { mode: 0o600 });
  assert.equal((await stage()).status, 201);
  assert.equal((await start({}, { 'x-user': 'someone' })).status, 403);
  assert.equal((await start({}, { 'x-org': 'stranger' })).status, 403);
  assert.equal((await start({}, { impersonate: 'owner' })).status, 403);
  assert.deepEqual((await start({ target: 'handle:baska' })).body.message, 'CHANNEL_MISMATCH');
  assert.deepEqual((await start({ profile: 'Else' })).body.message, 'TARGET_UNCONFIRMED');
  assert.deepEqual((await start({ integrationId: 'other', target: 'handle:baska' })).body.message, 'TARGET_UNCONFIRMED');
  // Every other Harness route stays closed in this mode, and local mode still refuses a request through a proxy.
  assert.equal((await send('/inventory')).status, 404);
  process.env.POSTIZ_HARNESS724_CLOUD_LINK = '';
  assert.equal((await start()).status, 503);
  process.env.POSTIZ_HARNESS724_MODE = 'local';
  assert.equal((await start({}, { 'x-forwarded-for': '10.0.0.1' })).status, 403);
  assert.deepEqual(readdirSync(cloud), ['bridge.json']);
});

test('cloud link: the panel gets only listed, active channels that still carry the listed name', async () => {
  assert.deepEqual(await send(''), { status: 200, body: { mode: 'cloud', drafts: [], pilotEnabled: false, profiles: [], test: true,
    channels: [{ id: 'ig', name: 'Kurgu Kahve', profile: 'Test', account: 'kurgu.kahve', target: 'handle:kurgu.kahve' }] } });
  for (const headers of [{ 'x-user': 'someone' }, { 'x-org': 'stranger' }, { impersonate: 'owner' }]) assert.equal((await send('', undefined, headers)).status, 403);
  channels[0].profile = 'renamed';
  assert.deepEqual((await send('')).body.channels, []);
  channels[0].profile = null;
  assert.deepEqual((await send('')).body.channels, []);
  channels = [];
  assert.deepEqual((await send('')).body.channels, []);
  writeFileSync(join(base, 'cloud.json'), '{}');
  assert.equal((await send('')).status, 503);
});

test('cloud link: fixed ssh arguments, a strict config, bounded lines and nothing extra in a report', async () => {
  const args = link.sshArguments(config.ssh);
  assert.deepEqual(args.slice(-3), ['--', 'cloud.invalid', 'postiz-preview130']);
  for (const option of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'ClearAllForwardings=yes', 'IdentityAgent=none', 'UserKnownHostsFile="/none/known hosts"']) assert.ok(args.includes(option), option);
  assert.equal(link.checkConfig(config), config);
  for (const change of [{ command: 'x' }, { channels: [] }, { key: 'AAAA' }, { ssh: { ...config.ssh, host: '-oProxyCommand=x' } }, { ssh: { ...config.ssh, options: [] } }, { ssh: { ...config.ssh, identity: '/x/${HOME}' } }]) assert.throws(() => link.checkConfig({ ...config, ...change }), /CONFIG_INVALID/);
  const report = link.outgoing({ version: 1, job: 'j', seq: 1, state: 'DONE', reason: 'see https://x', cookie: 'canary', files: [{ name: 'a.png', type: 'image/png', attached: 'NO', path: 'canary' }], cleanup: { tabs: 'NONE', lease: 'NONE', tabId: 'canary' } });
  assert.doesNotMatch(JSON.stringify(report), /canary|https/);

  const child = spawn(process.env.H724_CLOUD_NODE ?? process.execPath, [join(__dirname, 'end.mjs'), 'serve', '--link', 'pilot', '--dir', cloud], { stdio: ['pipe', 'pipe', 'inherit'] });
  const line = link.connect(child);
  await assert.rejects(line.call('shell', { command: 'id' }), /ASK_UNKNOWN/);
  await assert.rejects(line.call('toString'), /ASK_UNKNOWN/);
  await assert.rejects(line.call('file', { job: '../..', name: 'key.pem' }), /JOB_UNKNOWN/);
  await assert.rejects(line.call('status', { job: randomUUID(), status: null }), /JOB_UNKNOWN/);
  await assert.rejects(line.call('hello', { filler: 'x'.repeat(70_000) }), /LINK_LOST/);
});

test('cloud link: the documented commands work, and stopping the link discards the open preview', async () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const printed = execFileSync(process.env.H724_CLOUD_NODE ?? process.execPath, [join(__dirname, 'end.mjs'), 'keygen', '--key', join(base, 'new.pem')], { encoding: 'utf8' });
  const path = join(base, 'link.json');
  const ssh = { ...config.ssh, identity: join(base, 'id'), knownHosts: join(base, 'known_hosts') };
  const check = mode => { writeFileSync(path, JSON.stringify({ ...config, ssh, key: printed.trim().split('\n').at(-1) })); require('node:fs').chmodSync(path, mode);
    return spawnSync(process.execPath, [join(__dirname, 'link.mjs'), 'check', '--config', path], { encoding: 'utf8' }); };
  // A missing key ends here and never turns into another key.
  assert.equal(check(0o600).stderr, 'SSH_FILE_MISSING\n');
  for (const file of [ssh.identity, ssh.knownHosts]) writeFileSync(file, 'synthetic', { mode: 0o600 });
  assert.deepEqual([check(0o600).stdout, check(0o644).stderr], ['Allowed: @kurgu.kahve in Chrome profile Test\n', 'CONFIG_NOT_PRIVATE\n']);

  const id = await begin('ok', '300');
  await until('open preview', () => local(id)?.state === 'SHOWING');
  await stops.at(-1)();
  await until('cleanup', () => local(id)?.state === 'DONE');
  assert.deepEqual([local(id).outcome, local(id).cleanup, local(id).files[0].discarded], ['CANCELLED', { tabs: 'CLOSED', lease: 'ENDED' }, 'CONFIRMED']);
});
