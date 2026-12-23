// The preview130 routes with the real controller, ledger and folders. No Harness, Chrome or network:
// the test itself writes the bridge's two files, as described in preview130/CONTRACT.md.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { test, before, after, beforeEach } = require('node:test');
const { createHash, randomUUID } = require('node:crypto');
const { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

const output = process.env.H724_TEST_BUILD;
assert.ok(output);
const service = join(output, 'apps/backend/src/services/harness724');
const { fixtures, clipColors } = require(join(service, 'fixtures.js'));
const { inventory } = require(join(service, 'inventory.js'));
const { previewFiles, previews, previewResult } = require(join(service, 'preview130.js'));
const { keyFor } = require(join(service, 'workflow.js'));
const { Harness724Controller } = require(join(output, 'apps/backend/src/api/routes/harness724.controller.js'));
const { PrismaService } = require(join(output, 'libraries/nestjs-libraries/src/database/prisma/prisma.service.js'));

// The bridge's own files, once they are beside this one.
const tools = process.env.H724_PREVIEW130_TOOLS ?? join(__dirname, 'preview130');
const skip = !existsSync(join(tools, 'bridge.mjs')) && 'needs the bridge in tools/harness724/preview130';
const minute = 60 * 1000;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const png = fixtures.get('harness724:pixel.png').bytes;
const mp4 = fixtures.get('harness724:clip.mp4').bytes;
const choice = (name, type, bytes) => ({ name, type, size: bytes.length, sha256: sha(bytes) });
const image = choice('photo-1.png', 'image/png', png);
const video = choice('clip-1.mp4', 'video/mp4', mp4);
const known = { ...video, colors: ['#209f40', '#2040c0'] };
const iso = (offset = 0) => new Date(Date.now() + offset).toISOString();
let app, url, base, file, shared, handoff, uploads, channels;

before(async () => {
  class TestModule {}
  Module({ controllers: [Harness724Controller], providers: [{ provide: PrismaService, useValue: {
    userOrganization: { findFirst: async ({ where }) => {
      if (process.env.POSTIZ_HARNESS724_MODE === 'local') assert.deepEqual(where.role.in, ['SUPERADMIN']);
      return where.organizationId === 'stranger' ? null : { id: 'm' };
    } },
    integration: { findFirst: async ({ where, select }) => {
      // Credentials of a channel are never read.
      assert.deepEqual(Object.keys(select).sort(), ['internalId', 'profile', 'providerIdentifier']);
      const row = channels.find(item => Object.entries(where).every(([key, value]) => item[key] === value));
      return row ? Object.fromEntries(Object.keys(select).map(key => [key, row[key]])) : null;
    } },
    post: { findFirst: async () => null, findMany: async () => [] },
  } }] })(TestModule);
  app = await NestFactory.create(TestModule, { logger: false });
  app.use((req, _res, next) => {
    req.user = { id: req.headers['x-user'] ?? 'owner' };
    req.org = { id: req.headers['x-org'] ?? 'tenant-a' };
    if (req.headers['x-cookie']) req.cookies = { impersonate: 'someone' };
    next();
  });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl() + '/harness724/preview130';
});
after(() => app.close());

const channel = (id, providerIdentifier, profile, change = {}) => ({ id, organizationId: 'tenant-a', disabled: false, deletedAt: null, inBetweenSteps: false,
  providerIdentifier, internalId: '178' + id.length, profile, token: 'canary', ...change });
function listed(platform, target, profile = 'Test', now = Date.now) {
  const store = inventory(file, now);
  try {
    const token = store.begin('tenant-a', profile, platform);
    store.save('tenant-a', profile, platform, token, { status: 'PARTIAL', parent: 'chrome-1', total: null, gaps: ['SWITCHER_CLOSED'],
      targets: [{ target, label: target.replace(/^\w+:/, ''), handle: /^handle:(.+)$/.exec(target)?.[1] ?? '' }] });
    store.release(token);
  } finally { store.close(); }
}
const bridge = (change = {}) => writeFileSync(join(shared, 'bridge.json'), JSON.stringify({ version: 1, state: 'READY', mock: false, job: null, updatedAt: iso(), ...change }), { mode: 0o600 });

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'postiz724-preview130-'));
  [handoff, shared, uploads] = ['handoff', 'shared', 'uploads'].map(name => join(base, name));
  for (const folder of [handoff, shared, uploads, join(base, 'run')]) mkdirSync(folder, { mode: 0o700 });
  file = join(base, 'runs.sqlite');
  delete process.env.POSTIZ_HARNESS724_TEST_COMPOSER;
  Object.assign(process.env, { POSTIZ_HARNESS724_MODE: 'local', POSTIZ_HARNESS724_OWNER: 'owner', POSTIZ_HARNESS724_LEDGER: file, POSTIZ_HARNESS724_SCHEMA_ROOT: base,
    POSTIZ_HARNESS724_HANDOFF: handoff, POSTIZ_HARNESS724_PREVIEW130_DIR: shared, POSTIZ_HARNESS724_UPLOAD_SOCKET: join(base, 'run/s') });
  channels = [channel('ig', 'instagram', 'Kurgu.Kahve')];
  listed('instagram', 'handle:kurgu.kahve');
  bridge();
});

// Only the macOS check is simulated.
async function send(path = '', options = {}) {
  const actual = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...actual, value: 'darwin' });
  try {
    const response = await fetch(url + path, options);
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
  } finally { Object.defineProperty(process, 'platform', actual); }
}
const stage = (item, bytes, headers = {}) => send('/media?' + new URLSearchParams({ name: item.name, type: item.type, size: item.size, sha256: item.sha256 }),
  { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...headers }, body: bytes });
const start = (change = {}, headers = {}) => send('', { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify({ integrationId: 'ig', profile: 'Test', target: 'handle:kurgu.kahve', files: [image], ...change }) });
const jobs = () => readdirSync(shared).filter(name => name !== 'bridge.json');
const refused = async (answer, status, message) => {
  const { status: actual, body } = await answer;
  assert.deepEqual([actual, body.message], [status, message], JSON.stringify(body));
};
async function begin(files = [image], bytes = [png]) {
  for (const [index, item] of files.entries()) assert.deepEqual([(await stage(item, bytes[index])).status], [201]);
  const answer = await start({ files });
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
  return answer.body;
}

const attached = (item, change = {}) => ({ name: item.name, type: item.type, attached: 'YES', preview: 'SHOWN', notice: null,
  playback: item.type === 'video/mp4' ? 'PROVEN' : null, playbackReason: null, discarded: 'CONFIRMED', ...change });
const fresh = item => attached(item, { attached: 'NO', preview: 'NOT_SEEN', playback: null, discarded: 'NO' });
const report = (id, files, change = {}) => ({ version: 1, job: id, seq: 3, mock: false, createdAt: iso(), updatedAt: iso(), state: 'DONE', file: null, until: null,
  outcome: 'PREVIEWED', reason: null, files, cleanup: { tabs: 'CLOSED', lease: 'ENDED' }, ...change });
const write = (id, value) => writeFileSync(join(shared, id, 'status.json'), typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 });

test('preview130: chosen files become one private job, and the panel follows it to VERIFIED', async () => {
  const run = await begin([image, video], [png, mp4]);
  assert.deepEqual(run, { id: run.id, status: 'WAITING' });
  const folder = join(shared, run.id);
  assert.deepEqual([jobs(), readdirSync(folder).sort(), readdirSync(join(folder, 'files')).sort()], [[run.id], ['files', 'request.json'], ['clip-1.mp4', 'photo-1.png']]);
  assert.deepEqual([folder, join(folder, 'files'), join(folder, 'request.json'), join(folder, 'files/photo-1.png'), join(folder, 'files/clip-1.mp4')]
    .map(path => lstatSync(path).mode & 0o777), [0o700, 0o700, 0o600, 0o600, 0o600]);
  assert.deepEqual([sha(readFileSync(join(folder, 'files/photo-1.png'))), sha(readFileSync(join(folder, 'files/clip-1.mp4')))], [image.sha256, video.sha256]);
  const { createdAt, ...request } = JSON.parse(readFileSync(join(folder, 'request.json'), 'utf8'));
  // The clip's colours are unknown, so none are claimed. Nothing about the person, organization or channel is handed over.
  assert.deepEqual(request, { version: 1, job: run.id, platform: 'instagram', profile: 'Test', account: 'kurgu.kahve', files: [image, video] });
  assert.ok(Date.now() - Date.parse(createdAt) < minute);
  // The transfer moved, so one copy is left.
  assert.deepEqual(readdirSync(join(handoff, 'preview130', keyFor('tenant-a', 'owner'))), []);

  const follow = async (state, files, change) => {
    write(run.id, report(run.id, files, { state, outcome: null, cleanup: { tabs: 'OPEN', lease: 'OPEN' }, ...change }));
    const { status, cache, body } = await send('/' + run.id);
    assert.deepEqual([status, cache, body.id], [200, 'no-store', run.id]);
    return body;
  };
  const none = [fresh(image), fresh(video)];
  for (const state of ['STARTING', 'CHECKING_ACCOUNT']) assert.deepEqual(await follow(state, none), { id: run.id, status: 'WAITING' });
  const approval = await follow('AWAITING_APPROVAL', none, { until: iso(3 * minute) });
  assert.equal(approval.status, 'WAITING');
  assert.match(approval.notice, /approve on this Mac within (?:3 min 0|2 min 5\d) s\.$/);
  for (const state of ['OPENING', 'ATTACHING', 'SHOWING', 'DISCARDING', 'CLEANING']) assert.deepEqual(await follow(state, [attached(image), fresh(video)]), { id: run.id, status: 'RUNNING' });
  // Once a file was given, no later step reads as "nothing was given yet".
  assert.equal((await follow('CHECKING_ACCOUNT', [attached(image), fresh(video)])).status, 'RUNNING');
  assert.match((await follow('AWAITING_TAB', [attached(image), attached(video, { playback: null })])).notice, /Open the new tab/);

  write(run.id, report(run.id, [attached(image), attached(video)]));
  const done = { id: run.id, status: 'VERIFIED', imageVerified: true, videoVerified: true };
  assert.deepEqual((await send('/' + run.id)).body, done);
  // A final answer survives whatever is written later, and the next preview can start.
  write(run.id, report(run.id, none, { outcome: 'REFUSED', reason: 'LEASE_BUSY' }));
  assert.deepEqual((await send('/' + run.id)).body, done);
  assert.equal(existsSync(join(folder, 'cancel')), false);
  assert.notEqual((await begin()).id, run.id);
});

test('preview130: the bridge accepts the job folder', { skip }, async () => {
  const ipc = await import(pathToFileURL(join(tools, 'ipc.mjs')));
  await ipc.checkDirectory(shared);
  const { id } = await begin([image, known], [png, mp4]);
  assert.deepEqual(await ipc.waitingJobs(shared), [id]);
  const request = await ipc.readRequest(shared, id, Date.now());
  assert.deepEqual(request.files, [image, known]);
  assert.equal(await ipc.checkFiles(shared, request), join(shared, id, 'files'));
  const writer = await ipc.claim(shared, ipc.firstStatus(id, request.files, false));
  assert.equal((await send('/' + id)).body.status, 'WAITING');
  await writer.finish({ outcome: 'REFUSED', reason: 'IDENTITY_MISMATCH' });
  assert.deepEqual((await send('/' + id)).body, { id, status: 'REFUSED', reason: 'IDENTITY_MISMATCH', imageVerified: false, videoVerified: false });
});

test('preview130: only the owner reaches it, directly, in local mode, and only their own runs', async () => {
  const { id } = await begin();
  for (const [headers, status] of [[{ 'x-user': 'other' }, 403], [{ 'x-org': 'stranger' }, 403], [{ 'x-forwarded-for': '203.0.113.1' }, 403], [{ forwarded: 'for=203.0.113.1' }, 403],
    [{ impersonate: 'someone' }, 403], [{ 'x-cookie': '1' }, 403]]) {
    assert.deepEqual([(await start({}, headers)).status, (await stage(image, png, headers)).status, (await send('/' + id, { headers })).status], [status, status, status], JSON.stringify(headers));
  }
  await refused(send('/' + id, { headers: { 'x-org': 'tenant-b' } }), 404, 'PREVIEW_UNKNOWN');
  await refused(send('/' + randomUUID()), 404, 'PREVIEW_UNKNOWN');
  await refused(send('/..%2f..%2fetc'), 404, 'PREVIEW_UNKNOWN');
  process.env.POSTIZ_HARNESS724_MODE = 'offline';
  assert.deepEqual([(await start()).status, (await stage(image, png)).status, (await send('/' + id)).status], [404, 404, 404]);
  process.env.POSTIZ_HARNESS724_MODE = 'local';
  for (const value of [undefined, 'relative/folder']) {
    if (value === undefined) delete process.env.POSTIZ_HARNESS724_PREVIEW130_DIR; else process.env.POSTIZ_HARNESS724_PREVIEW130_DIR = value;
    await refused(start(), 503, 'PREVIEW_UNAVAILABLE');
  }
  // A shared folder that others can read, or a link to one, is not used.
  process.env.POSTIZ_HARNESS724_PREVIEW130_DIR = shared;
  chmodSync(shared, 0o755);
  assert.equal((await start()).status, 503);
  chmodSync(shared, 0o700);
  symlinkSync(shared, join(base, 'link'));
  process.env.POSTIZ_HARNESS724_PREVIEW130_DIR = join(base, 'link') + '/';
  assert.equal((await start()).status, 503);
  assert.deepEqual(jobs(), [id]);
});

test('preview130: the channel, its account, the profile and the target must all be the same', async () => {
  channels.push(channel('off', 'instagram', 'kurgu.kahve', { disabled: true }), channel('gone', 'instagram', 'kurgu.kahve', { deletedAt: new Date() }),
    channel('half', 'instagram', 'kurgu.kahve', { inBetweenSteps: true }), channel('theirs', 'instagram', 'kurgu.kahve', { organizationId: 'tenant-b' }),
    channel('second', 'instagram', 'kurgu.cicek'), channel('nameless', 'instagram', null), channel('yt', 'youtube', 'kurgukahve'),
    channel('fb', 'facebook', 'kurgu.kahve'), channel('x', 'x', 'kurgu.kahve'));
  listed('facebook', 'handle:kurgu.sayfa');
  listed('instagram', 'handle:kurgu.eski', 'Old', () => Date.now() - 16 * minute);
  await stage(image, png);
  for (const [change, status, message] of [
    ...['off', 'gone', 'half', 'theirs', 'missing'].map(integrationId => [{ integrationId }, 404, 'CHANNEL_UNKNOWN']),
    [{ integrationId: 'second' }, 409, 'CHANNEL_MISMATCH'], [{ integrationId: 'nameless' }, 409, 'CHANNEL_UNPROVEN'],
    [{ integrationId: 'yt' }, 409, 'DRAFT_AUTOSAVE'], [{ integrationId: 'fb', target: 'handle:kurgu.sayfa' }, 409, 'COMPOSER_UNKNOWN'], [{ integrationId: 'x' }, 409, 'COMPOSER_UNKNOWN'],
    [{ target: 'handle:kurgu.sayfa' }, 409, 'PLATFORM_MISMATCH'], [{ profile: 'Old', target: 'handle:kurgu.eski' }, 409, 'TARGET_STALE'],
    ...[{ profile: 'Other' }, { target: 'handle:Kurgu.Kahve' }, { target: 'kurgu.kahve' }, { target: '@kurgu.kahve' }, { target: 'handle:kurgu.kahve ' }].map(change => [change, 404, 'TARGET_UNKNOWN']),
  ]) await refused(start(change), status, message);
  // A later list without this account takes the right to use it away.
  listed('instagram', 'handle:kurgu.cicek');
  await refused(start(), 409, 'TARGET_STALE');
  assert.deepEqual(jobs(), []);
});

test('preview130: a request has exactly four keys and one PNG, one MP4, or one of each', async () => {
  for (const change of [{ checked: true }, { url: 'https://example.invalid' }, { integrationId: '' }, { integrationId: { not: '' } }, { profile: 'x'.repeat(61) }, { target: ['handle:kurgu.kahve'] }, { files: undefined }]) {
    await refused(start(change), 400, 'PREVIEW_INVALID');
  }
  for (const files of [[], {}, null, 'photo-1.png', [null], [image, image], [image, { ...image, name: 'photo-2.png' }], [image, video, { ...image, name: 'c.png' }],
    [{ ...image, type: 'image/jpeg', name: 'a.jpg' }], [{ ...image, type: 'constructor' }], [{ ...image, name: '../photo-1.png' }], [{ ...image, name: '/etc/passwd' }], [{ ...image, name: 'photo-1.mp4' }],
    [{ ...image, colors: known.colors }], ...[[], ['#209f40'], ['#209f40', '#209f41'], ['#209F40', '#2040C0'], ['green', 'blue'], '#209f40', null, Array(5).fill('#209f40')].map(colors => [{ ...video, colors }]),
    [{ ...image, sha256: 'x' }], [{ ...image, size: 1.5 }], [{ ...image, size: 3 * 1024 * 1024 }, { ...video, size: 3 * 1024 * 1024 }]]) {
    await refused(start({ files }), 400, 'MEDIA_INVALID');
  }
  assert.deepEqual(jobs(), []);
});

test('preview130: colours come with the clip, and only a known test clip has its own', () => {
  assert.deepEqual(previewFiles([video, image]), [video, image]);
  assert.deepEqual(previewFiles([{ ...known, path: '/etc/passwd' }]), [known]);
  const [[sha256, colors]] = clipColors;
  assert.deepEqual(previewFiles([{ ...video, sha256 }]), [{ ...video, sha256, colors }]);
});

test('preview130: only bytes that were sent, or that the owner staged, can become a job', async () => {
  const folder = join(handoff, 'preview130', keyFor('tenant-a', 'owner'));
  await refused(start(), 400, 'FILE_NOT_STAGED');
  const other = Buffer.concat([png.subarray(0, -1), Buffer.from([1])]);
  await refused(stage(image, other), 400, 'MEDIA_CHECKSUM');
  // A right signature and digest do not make a picture.
  const hollow = Buffer.concat([png.subarray(0, 8), Buffer.alloc(200)]);
  await refused(stage(choice('hollow.png', 'image/png', hollow), hollow), 400, 'MEDIA_INVALID');
  await refused(stage({ ...image, size: png.length + 1 }, png), 400, 'MEDIA_INVALID');
  await refused(stage({ ...image, name: '../../photo-1.png' }, png), 400, 'MEDIA_INVALID');
  await refused(stage({ ...video, sha256: image.sha256, size: image.size }, png), 400, 'MEDIA_INVALID');
  await refused(stage(image, png, { 'content-type': 'text/plain' }), 400, 'MEDIA_INVALID');
  const large = Buffer.concat([mp4, Buffer.alloc(5 * 1024 * 1024)]);
  await refused(stage(choice('large.mp4', 'video/mp4', large), large), 400, 'MEDIA_INVALID');
  assert.ok(readdirSync(folder).every(name => name.endsWith('.part')));
  await refused(start(), 400, 'FILE_NOT_STAGED');

  const path = join(folder, image.sha256 + '.png');
  await stage(image, png);
  assert.equal(lstatSync(path).mode & 0o777, 0o600);
  writeFileSync(path, other);
  await refused(start(), 400, 'FILE_DIFFERENT');
  // An old transfer is not used again, and a link never.
  await stage(image, png);
  utimesSync(path, new Date(Date.now() - 11 * minute), new Date(Date.now() - 11 * minute));
  await refused(start(), 400, 'FILE_NOT_STAGED');
  writeFileSync(join(base, 'private.mp4'), mp4);
  symlinkSync(join(base, 'private.mp4'), join(folder, video.sha256 + '.mp4'));
  await refused(start({ files: [video] }), 400, 'FILE_NOT_STAGED');
  assert.deepEqual(jobs(), []);

  // The owner's own staged copy works without a transfer and stays where it is.
  writeFileSync(join(uploads, 'mine.png'), png);
  const mine = await start({ files: [{ ...image, name: 'mine.png' }] });
  assert.equal(mine.body.status, 'WAITING');
  assert.deepEqual([sha(readFileSync(join(shared, mine.body.id, 'files/mine.png'))), existsSync(join(uploads, 'mine.png'))], [image.sha256, true]);
});

test('preview130: transfers are limited in number and never run side by side', async () => {
  const folder = join(handoff, 'preview130', keyFor('tenant-a', 'owner'));
  const both = await Promise.all([stage(image, png), stage(video, mp4), stage(image, png)]);
  assert.ok(both.some(item => item.status === 201));
  assert.ok(both.every(item => item.status === 201 || item.body.message === 'UPLOAD_RUNNING'));
  for (let index = readdirSync(folder).length; index < 40; index++) writeFileSync(join(folder, index + '.part'), '');
  await refused(stage(video, mp4), 400, 'MEDIA_LIMIT');
});

test('preview130: without the right running bridge there is no job', async () => {
  await stage(image, png);
  for (const change of [{ state: 'STOPPED' }, { state: 'NEW' }, { version: 2 }, { updatedAt: iso(-21 * 1000) }, { updatedAt: iso(minute) }, { updatedAt: null }]) {
    bridge(change);
    await refused(start(), 409, 'BRIDGE_NOT_RUNNING');
  }
  writeFileSync(join(shared, 'bridge.json'), '{');
  await refused(start(), 409, 'BRIDGE_NOT_RUNNING');
  // A mock bridge never answers for a real account, not even when it does not say what it is.
  for (const mock of [true, undefined]) {
    bridge({ mock });
    await refused(start(), 409, 'BRIDGE_MODE');
  }
  assert.deepEqual(jobs(), []);

  // Beside the test composer it is the other way round, and every answer says so.
  process.env.POSTIZ_HARNESS724_TEST_COMPOSER = 'http://127.0.0.1:4725';
  file += '.loopback';
  listed('instagram', 'handle:kurgu.kahve');
  bridge();
  await refused(start(), 409, 'BRIDGE_MODE');
  bridge({ mock: true, state: 'BUSY' });
  const { body } = await start();
  assert.deepEqual([body.status, body.notice], ['WAITING', 'Test run without Chrome.']);
  write(body.id, report(body.id, [attached(image)], { mock: true }));
  assert.deepEqual((await send('/' + body.id)).body, { id: body.id, status: 'VERIFIED', imageVerified: true, notice: 'Test run without Chrome.' });
});

test('preview130: one run at a time, also for simultaneous requests and for another account', async () => {
  await stage(image, png);
  writeFileSync(join(uploads, image.name), png);
  const answers = await Promise.all(Array.from({ length: 6 }, () => start()));
  assert.deepEqual(answers.map(item => item.status).sort(), [201, 409, 409, 409, 409, 409]);
  assert.ok(answers.every(item => item.status === 201 || item.body.message === 'PREPARATION_OPEN'));
  assert.equal(jobs().length, 1);
  channels.push(channel('second', 'instagram', 'kurgu.cicek'));
  listed('instagram', 'handle:kurgu.cicek', 'Two');
  await refused(start({ integrationId: 'second', profile: 'Two', target: 'handle:kurgu.cicek' }), 409, 'PREPARATION_OPEN');
  // Nobody has to read the first result before the next one can start.
  const [id] = jobs();
  write(id, report(id, [fresh(image)], { outcome: 'REFUSED', reason: 'APPROVAL_NOT_GIVEN', cleanup: { tabs: 'CLOSED', lease: 'ENDED' } }));
  assert.equal((await start({ integrationId: 'second', profile: 'Two', target: 'handle:kurgu.cicek' })).status, 201);
  assert.deepEqual((await send('/' + id)).body, { id, status: 'REFUSED', reason: 'APPROVAL_NOT_GIVEN', imageVerified: false });
});

test('preview130: a job nobody takes and a bridge that goes silent both end, and the bridge is asked to stop', async () => {
  const at = async (id, offset) => {
    const store = previews(file, shared, false, () => Date.now() + offset);
    try { return await store.status('tenant-a', 'owner', id); } finally { store.close(); }
  };
  const first = await begin();
  bridge({ state: 'STOPPED' });
  assert.deepEqual((await send('/' + first.id)).body, { id: first.id, status: 'WAITING', notice: 'Start the preview bridge on this Mac.' });
  assert.equal((await at(first.id, 10 * minute)).status, 'WAITING');
  assert.deepEqual(JSON.parse(JSON.stringify(await at(first.id, 11 * minute))), { id: first.id, status: 'REFUSED', reason: 'REQUEST_EXPIRED' });
  assert.equal(readFileSync(join(shared, first.id, 'cancel'), 'utf8'), '');

  bridge();
  const { id } = await begin();
  write(id, report(id, [attached(image)], { state: 'SHOWING', outcome: null }));
  assert.match((await at(id, 30 * 1000)).notice, /does not answer/);
  const lost = await at(id, 3 * minute);
  assert.deepEqual([lost.status, lost.reason, existsSync(join(shared, id, 'cancel'))], ['FAILED', 'BRIDGE_STOPPED', true]);

  // A status that is no status is not waited for.
  const broken = await begin();
  write(broken.id, '{"version":1');
  assert.deepEqual((await send('/' + broken.id)).body, { id: broken.id, status: 'FAILED', reason: 'STATUS_INVALID' });
  assert.equal(existsSync(join(shared, broken.id, 'cancel')), true);
});

test('preview130: VERIFIED needs every proof, and REFUSED means that no file was given', () => {
  const id = randomUUID();
  const read = (sent, files, change = {}) => {
    const { status, reason = null, imageVerified = null, videoVerified = null } = previewResult(report(id, files, change), id, sent, false, Date.now());
    return [status, reason, imageVerified, videoVerified];
  };
  assert.deepEqual(read([image], [attached(image)]), ['VERIFIED', null, true, null]);
  assert.deepEqual(read([known], [attached(known)]), ['VERIFIED', null, null, true]);
  assert.deepEqual(read([image], [attached(image, { discarded: 'TAB_CLOSED' })]), ['VERIFIED', null, true, null]);
  for (const [change, reason] of [[{ attached: 'UNCERTAIN' }, 'PREVIEW_UNVERIFIED'], [{ preview: 'NOT_SEEN' }, 'PREVIEW_UNVERIFIED']]) {
    assert.deepEqual(read([image], [attached(image, change)]), ['FAILED', reason, false, null]);
  }
  assert.deepEqual(read([image], [attached(image, { discarded: 'NO' })]), ['FAILED', 'DISCARD_UNVERIFIED', true, null]);
  // A moving picture is not a proven one, and a clip with unknown colours cannot be proven.
  for (const [item, change, reason] of [[known, { playback: 'MOVING' }, 'PLAYBACK_NOT_PROVEN'], [video, { playback: 'MOVING' }, 'VIDEO_COLORS_UNKNOWN'],
    [known, { playback: 'NOT_PROVEN', playbackReason: 'tab_hidden' }, 'VIDEO_NOT_SHOWN'], [known, { playback: true }, 'PLAYBACK_NOT_PROVEN']]) {
    assert.deepEqual(read([image, item], [attached(image), attached(item, change)]), ['FAILED', reason, true, false]);
  }
  // The bridge itself ends such a run as REVIEW. Only its own general reason gives way to the exact one.
  const unproven = (change, reason) => read([known], [attached(known, { playback: 'NOT_PROVEN', ...change })], { outcome: 'REVIEW', reason });
  assert.deepEqual(unproven({ playbackReason: 'tab_hidden' }, 'PLAYBACK_NOT_PROVEN'), ['FAILED', 'VIDEO_NOT_SHOWN', null, false]);
  assert.deepEqual(unproven({ playbackReason: 'not_advancing' }, 'PLAYBACK_NOT_PROVEN'), ['FAILED', 'PLAYBACK_NOT_PROVEN', null, false]);
  assert.deepEqual(unproven({ playbackReason: 'tab_hidden' }, 'CANCELLED_BY_OWNER'), ['FAILED', 'CANCELLED_BY_OWNER', null, false]);
  for (const [cleanup, reason] of [[{ tabs: 'OPEN', lease: 'ENDED' }, 'TAB_LEFT_OPEN'], [{ tabs: 'NONE', lease: 'ENDED' }, 'TAB_LEFT_OPEN'],
    [{ tabs: 'CLOSED', lease: 'UNVERIFIED' }, 'LEASE_END_UNVERIFIED'], [{ tabs: 'CLOSED', lease: 'NOT_REQUESTED' }, 'LEASE_END_UNVERIFIED']]) {
    assert.deepEqual(read([image], [attached(image)], { cleanup }), ['FAILED', reason, true, null]);
  }
  assert.match(previewResult(report(id, [attached(image)], { cleanup: { tabs: 'CLOSED', lease: 'UNVERIFIED' } }), id, [image], false, Date.now()).notice, /upload-lease revoke/);

  const ended = (outcome, reason, files, cleanup = { tabs: 'CLOSED', lease: 'ENDED' }) => read([image], files, { outcome, reason, cleanup }).slice(0, 2);
  assert.deepEqual(ended('REFUSED', 'IDENTITY_MISMATCH', [fresh(image)], { tabs: 'NONE', lease: 'NOT_REQUESTED' }), ['REFUSED', 'IDENTITY_MISMATCH']);
  assert.deepEqual(ended('CANCELLED', 'CANCELLED_BY_OWNER', [fresh(image)]), ['REFUSED', 'CANCELLED_BY_OWNER']);
  assert.deepEqual(ended('REFUSED', 'LEASE_BUSY', [attached(image)]), ['FAILED', 'LEASE_BUSY']);
  assert.deepEqual(ended('CANCELLED', 'CANCELLED_BY_OWNER', [attached(image)]), ['FAILED', 'CANCELLED_BY_OWNER']);
  assert.deepEqual(ended('REFUSED', 'LEASE_BUSY', [fresh(image)], { tabs: 'UNVERIFIED', lease: 'ENDED' }), ['FAILED', 'LEASE_BUSY']);
  assert.deepEqual(ended('REVIEW', 'UPLOAD_UNCERTAIN', [attached(image, { attached: 'UNCERTAIN' })]), ['FAILED', 'UPLOAD_UNCERTAIN']);
  assert.deepEqual(ended('REVIEW', '<b>text</b>', [fresh(image)]), ['FAILED', 'STATUS_INVALID']);
  assert.deepEqual(ended('PUBLISHED', null, [attached(image)]), ['FAILED', 'STATUS_INVALID']);

  // The bridge names no files for a request it could not use. That is a refusal and never a proof.
  const unread = { files: [], cleanup: { tabs: 'NONE', lease: 'NOT_REQUESTED' } };
  assert.deepEqual(read([image], [], { ...unread, outcome: 'REFUSED', reason: 'REQUEST_EXPIRED' }), ['REFUSED', 'REQUEST_EXPIRED', null, null]);
  assert.deepEqual(read([image], [], { ...unread, state: 'STARTING', outcome: null }), ['WAITING', null, null, null]);
  for (const change of [{}, { outcome: 'REVIEW', reason: 'BRIDGE_STOPPED' }, { state: 'SHOWING' }]) assert.deepEqual(read([image], [], { ...unread, ...change }), ['FAILED', 'STATUS_INVALID', null, null]);

  // Another job, another file, another kind of bridge or an unknown state proves nothing.
  for (const change of [{ version: 2 }, { job: randomUUID() }, { mock: true }, { mock: undefined }, { state: 'SHARING' }, { updatedAt: 'now' }, { cleanup: null }, { files: [] }, { files: null },
    { files: [attached(video)] }, { files: [attached(image), attached(image)] }, { files: [attached(image, { attached: true })] }, { files: [attached({ ...image, name: 'other.png' })] }]) {
    assert.deepEqual(read([image], [attached(image)], change), ['FAILED', 'STATUS_INVALID', null, null], JSON.stringify(change));
  }
  assert.equal(previewResult(null, id, [image], false, Date.now()).reason, 'STATUS_INVALID');
});

test('preview130: with the real mock bridge, every kind of end arrives in the panel', { skip, timeout: 60000 }, async t => {
  process.env.POSTIZ_HARNESS724_TEST_COMPOSER = 'http://127.0.0.1:4725';
  file += '.loopback';
  listed('instagram', 'handle:kurgu.kahve');
  await stage(image, png);
  // Each scenario has a bridge and a folder of its own.
  for (const [scenario, expected] of [
    ['ok', ['VERIFIED', undefined, true, true]], ['wrong-account', ['REFUSED', 'IDENTITY_MISMATCH', false, false]], ['not-approved', ['REFUSED', 'APPROVAL_NOT_GIVEN', false, false]],
    ['upload-unclear', ['FAILED', 'UPLOAD_UNCERTAIN', false, false]], ['not-playing', ['FAILED', 'PLAYBACK_NOT_PROVEN', true, false]], ['never-visible', ['FAILED', 'VIDEO_NOT_SHOWN', true, false]],
    ['permission-stuck', ['FAILED', 'LEASE_END_UNVERIFIED', true, true]],
  ]) {
    process.env.POSTIZ_HARNESS724_PREVIEW130_DIR = shared = join(base, scenario);
    mkdirSync(shared, { mode: 0o700 });
    const child = spawn(process.execPath, [join(tools, 'bridge.mjs'), 'mock', '--dir', shared, '--scenario', scenario, '--pace', '5'], { stdio: 'ignore' });
    t.after(() => child.kill());
    for (let round = 0; !existsSync(join(shared, 'bridge.json')) && round < 200; round++) await new Promise(resolve => setTimeout(resolve, 25));
    let run = await begin([image, known], [png, mp4]);
    const seen = [run.status];
    for (let round = 0; ['WAITING', 'RUNNING'].includes(run.status) && round < 400; round++) {
      await new Promise(resolve => setTimeout(resolve, 25));
      run = (await send('/' + run.id)).body;
      if (seen.at(-1) !== run.status) seen.push(run.status);
      assert.match(run.notice, /^Test run without Chrome\./);
    }
    assert.deepEqual([run.status, run.reason, run.imageVerified, run.videoVerified], expected, scenario + ' ' + seen);
    child.kill();
  }
});
