// The planned previews: their own store, one start at most, and the publish lock of an installation that only previews.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const output = process.env.H724_TEST_BUILD;
assert.ok(output);
const service = name => require(join(output, 'apps/backend/src/services/harness724', name));
const { schedule, finalPosts, finalTargets, lateMs, aheadMs } = service('schedule.js');
const { fixtures } = service('fixtures.js');
const { cloudTarget } = service('cloud.js');
const png = fixtures.get('harness724:pixel.png').bytes, mp4 = fixtures.get('harness724:clip.mp4').bytes;
const media = (name, type, bytes) => ({ name, type, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
const image = media('photo-1.png', 'image/png', png), video = media('clip-1.mp4', 'video/mp4', mp4);
const post = (platform = 'x', more = {}) => ({ integration: 'c-' + platform, platform, profile: 'Test', target: 'handle:test', text: 'Deneme', title: '', kids: null, files: [], ...more });
const who = ['org', 'owner'];

function store(t, test = true) {
  const root = mkdtempSync(join(tmpdir(), 'h724-plan-')), staged = join(root, 'staged');
  mkdirSync(staged, { mode: 0o700 });
  for (const [bytes, extension] of [[png, 'png'], [mp4, 'mp4']]) writeFileSync(join(staged, createHash('sha256').update(bytes).digest('hex') + '.' + extension), bytes, { mode: 0o600 });
  const plan = schedule(root, test);
  t.after(() => { try { plan.close(); } catch { /* Closed by the test. */ } });
  return { root, staged, plan, state: () => plan.list(...who).map(({ state, reason }) => [state, reason]) };
}
const never = async () => assert.fail('must not start');
const verified = async () => ({ status: 'VERIFIED', draft: 'NONE' });
const now = Date.now(), soon = now + 60_000;

test('a plan outlives the process, starts at its time and only once', async t => {
  const { root, staged, plan } = store(t);
  await plan.add(...who, randomUUID(), soon, finalPosts([post('youtube', { title: 'Başlık', kids: false, files: [video] })]), staged, now);
  plan.close();
  const later = schedule(root, true);
  t.after(() => later.close());
  await later.step(never, never, soon - 1);
  const started = [];
  const start = async (item, from) => { started.push([item.platform, item.title, item.kids, from.org, (await later.bytes(item.files[0])).equals(mp4)]); return 'ref-1'; };
  await later.step(start, never, soon);
  await later.step(start, async (from, ref) => { assert.deepEqual([from, ref], [{ org: 'org', operator: 'owner' }, 'ref-1']); return { status: 'RUNNING' }; }, soon + 1);
  await later.step(start, verified, soon + 2);
  await later.step(start, never, soon + 3);
  assert.deepEqual(started, [['youtube', 'Başlık', false, 'org', true]]);
  assert.deepEqual(later.list(...who).map(item => [item.state, item.publishLocked, item.ref]), [['FINAL_SHOWN', true, 'ref-1']]);
});

test('test accounts and real ones never share a store, and nobody sees another owner', async t => {
  const { root, staged, plan } = store(t, true), real = schedule(root, false);
  t.after(() => real.close());
  await plan.add(...who, randomUUID(), soon, finalPosts([post()]), staged, now);
  assert.deepEqual([plan.list(...who).length, real.list(...who).length, plan.list('org', 'other').length, plan.list('other', 'owner').length], [1, 0, 0, 0]);
  assert.deepEqual(readdirSync(root).filter(name => name.startsWith('final724')).sort(), ['final724', 'final724.test']);
  assert.throws(() => plan.cancel('org', 'other', plan.list(...who)[0].id), /CANCEL_REFUSED/);
});

test('two processes start a job once, and the targets of a batch run one after another', async t => {
  const { root, staged, plan } = store(t), other = schedule(root, true);
  t.after(() => other.close());
  await plan.add(...who, randomUUID(), now, finalPosts([post('x'), post('linkedin')]), staged, now);
  const started = [], start = async item => { started.push(item.platform); return 'ref-' + item.platform; };
  await Promise.all([plan.step(start, never, now), other.step(start, async () => ({ status: 'RUNNING' }), now)]);
  assert.deepEqual([started, plan.busy()], [['x'], true]);
  await other.step(start, verified, now + 1);
  assert.deepEqual(started, ['x', 'linkedin']);
});

test('the same press twice is one batch, a changed one is refused', async t => {
  const { staged, plan } = store(t), batch = randomUUID();
  await plan.add(...who, batch, soon, finalPosts([post()]), staged, now);
  await plan.add(...who, batch, soon, finalPosts([post()]), staged, now);
  assert.equal(plan.list(...who).length, 1);
  await assert.rejects(plan.add(...who, batch, soon, finalPosts([post('x', { text: 'Başka' })]), staged, now), /BATCH_DIFFERENT/);
});

test('without a Mac a job waits, and after its time it is not started by surprise', async t => {
  const { staged, plan, state } = store(t);
  await plan.add(...who, randomUUID(), now, finalPosts([post()]), staged, now);
  for (const reason of ['BRIDGE_NOT_RUNNING', 'PREPARATION_OPEN']) {
    await plan.step(async () => { throw new Error(reason); }, never, now + 1);
    assert.deepEqual(state(), [['WAITING', reason]]);
  }
  await plan.step(never, never, now + lateMs + 1);
  assert.deepEqual(state(), [['EXPIRED', 'TIME_PASSED']]);
});

test('later targets of a long batch do not expire while the earlier ones run', async t => {
  const { staged, plan, state } = store(t);
  await plan.add(...who, randomUUID(), now, finalPosts([post('x'), post('linkedin')]), staged, now);
  await plan.step(async () => 'a', never, now);
  const end = now + lateMs + 60_000;
  await plan.step(never, async () => ({ status: 'RUNNING' }), end);
  await plan.step(async () => 'b', verified, end + 1);
  assert.deepEqual(state().map(([value]) => value).sort(), ['CHECKING', 'FINAL_SHOWN']);
});

test('an interrupted, unclear or unreadable start is a review and never repeated', async t => {
  const { staged, plan, state } = store(t);
  await plan.add(...who, randomUUID(), now, finalPosts([post()]), staged, now);
  void plan.step(() => new Promise(() => {}), never, now); // As if the process ended in the middle.
  await plan.step(never, never, now + 1000);
  assert.deepEqual(state(), [['CLAIMED', null]]);
  await plan.step(never, never, now + 121_000);
  assert.deepEqual(state(), [['REVIEW', 'INTERRUPTED']]);
  await plan.add(...who, randomUUID(), now, finalPosts([post()]), staged, now);
  await plan.step(async () => { throw new Error('socket hang up'); }, never, now + 1);
  assert.deepEqual(state()[0], ['REVIEW', 'START_UNCERTAIN']);
  await plan.add(...who, randomUUID(), now, finalPosts([post()]), staged, now);
  await plan.step(async () => 'ref', never, now + 2);
  await plan.step(never, async () => { throw new Error('gone'); }, now + 3);
  assert.deepEqual(state()[0], ['CHECKING', null]);
  await plan.step(never, async () => { throw new Error('gone'); }, now + 46 * 60_000);
  assert.deepEqual(state()[0], ['REVIEW', 'STATUS_UNREADABLE']);
});

test('every end of a preview has its own state', async t => {
  const { staged, plan, state } = store(t);
  for (const [outcome, expected] of [[{ status: 'REFUSED', reason: 'FINAL_NOT_PERMITTED' }, ['REFUSED', 'FINAL_NOT_PERMITTED']], [{ status: 'REFUSED', reason: 'ADAPTER_REQUIRED' }, ['ADAPTER_REQUIRED', 'ADAPTER_REQUIRED']],
    [{ status: 'FAILED', reason: 'PUBLISH_LOCKED' }, ['REVIEW', 'PUBLISH_LOCKED']]]) {
    await plan.add(...who, randomUUID(), now, finalPosts([post()]), staged, now);
    await plan.step(async () => 'ref', never, now);
    await plan.step(never, async () => outcome, now);
    assert.deepEqual(state()[0], expected);
  }
});

test('a waiting job is cancelled here, a running one through its preview', async t => {
  const { staged, plan, state } = store(t);
  await plan.add(...who, randomUUID(), now, finalPosts([post()]), staged, now);
  const [{ id }] = plan.list(...who);
  await plan.step(async () => 'ref-9', never, now);
  assert.equal(plan.cancel(...who, id), 'ref-9');
  await plan.step(never, async () => ({ status: 'REFUSED', reason: 'CANCELLED_BY_PANEL' }), now);
  assert.throws(() => plan.cancel(...who, id), /CANCEL_REFUSED/);
  await plan.add(...who, randomUUID(), soon, finalPosts([post()]), staged, now);
  assert.equal(plan.cancel(...who, plan.list(...who)[0].id), null);
  await plan.step(never, never, soon);
  assert.deepEqual(state()[0], ['CANCELLED', null]);
});

test('times, sizes and contents outside the rules never reach the store', async t => {
  const { staged, plan } = store(t);
  for (const due of [now - 61_000, now + aheadMs + 1000]) await assert.rejects(plan.add(...who, randomUUID(), due, finalPosts([post()]), staged, now), /TIME_INVALID/);
  for (const [value, reason] of [[[], 'POST_INVALID'], [[post('x'), post('x')], 'POST_INVALID'], [[post('threads')], 'POST_INVALID'], [[post('x', { text: 'a'.repeat(281) })], 'TEXT_TOO_LONG'], [[post('x', { text: '🙂'.repeat(141) })], 'TEXT_TOO_LONG'],
    [[post('x', { text: ' ' })], 'MEDIA_REQUIRED'], [[post('instagram')], 'MEDIA_REQUIRED'], [[post('tiktok', { files: [image] })], 'MEDIA_UNSUPPORTED'], [[post('youtube', { files: [video], kids: false })], 'TITLE_REQUIRED'],
    [[post('youtube', { files: [video], title: 'a' })], 'AUDIENCE_REQUIRED'], [[post('x', { title: 'a' })], 'TEXT_TOO_LONG'], [[post('x', { files: [image, video] })], 'POST_INVALID'], [[post('x', { files: [{ ...image, name: '../a.png' }] })], 'MEDIA_INVALID']]) {
    assert.throws(() => finalPosts(value), new RegExp(reason), JSON.stringify(value).slice(0, 80));
  }
  assert.deepEqual([...finalTargets.keys()], ['instagram', 'facebook', 'linkedin', 'x', 'youtube', 'tiktok']);
  await assert.rejects(plan.add(...who, randomUUID(), soon, finalPosts([post('x', { files: [{ ...image, sha256: 'a'.repeat(64) }] })]), staged, now), /FILE_NOT_STAGED/);
  assert.equal(plan.list(...who).length, 0);
});

test('a channel stands for a target only by its exact handle or id on the owner’s list', () => {
  const link = { channels: [{ integration: 'a', profile: 'Test', account: '4242', platform: 'linkedin' }, { integration: 'b', profile: 'Test', account: 'kurgu' }] };
  const row = (id, profile, internalId) => ({ id, profile, internalId });
  assert.deepEqual(cloudTarget(link, 'linkedin', row('a', null, '4242')), { profile: 'Test', account: '4242', target: 'id:4242' });
  assert.deepEqual(cloudTarget(link, 'instagram', row('b', '@Kurgu', '1')), { profile: 'Test', account: 'kurgu', target: 'handle:kurgu' });
  for (const [platform, value] of [['linkedin', row('a', null, '42')], ['facebook', row('a', null, '4242')], ['x', row('b', 'kurgu', '1')], ['instagram', row('c', 'kurgu', '1')]]) assert.equal(cloudTarget(link, platform, value), undefined);
});

// The methods of the real service, with a repository and a workflow client that record every call.
test('publish lock: no way into the queue while only previews are allowed, and no change without the setting', async () => {
  const ts = require('typescript');
  const path = join(__dirname, '../../libraries/nestjs-libraries/src/database/prisma/posts/posts.service.ts');
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ES2022, true);
  const wanted = ['checkPublishLock', 'startWorkflow', 'createPost', 'changePostStatus', 'changeDate'], bodies = [];
  const visit = node => { if (ts.isMethodDeclaration(node) && wanted.includes(node.name.getText())) bodies.push(node.getText()); ts.forEachChild(node, visit); };
  visit(source);
  assert.equal(bodies.length, wanted.length);
  const { ForbiddenException, BadRequestException } = require('@nestjs/common'), dayjs = require('dayjs');
  const code = ts.transpileModule(`class Service { ${bodies.join('\n')} }\nreturn Service;`, { compilerOptions: { target: 'es2022' } }).outputText;
  const names = { ForbiddenException, BadRequestException, dayjs, uuidv4: randomUUID, TypedSearchAttributes: class {}, postIdSearchParam: 'p', organizationId: 'o' };
  const Service = new Function(...Object.keys(names), code)(...Object.values(names));
  const log = [], service = new Service();
  let state = 'QUEUE';
  service._postRepository = { getPostById: async () => ({ id: 'p', state, integration: { providerIdentifier: 'x' } }), changeState: async (_, value) => { log.push('state ' + value); }, changeDate: async () => { log.push('date'); return {}; } };
  service._temporalService = { client: { getRawClient: () => ({ workflow: { list: () => [], start: async () => log.push('workflow') } }) } };
  const earlier = process.env.PZ724_DELIVERY, date = '2030-01-01T00:00:00Z';
  try {
    process.env.PZ724_DELIVERY = 'preview';
    for (const type of ['now', 'schedule', 'update']) await assert.rejects(service.createPost('org', { type, posts: [] }, 'API'), /PUBLISH_LOCKED/);
    await assert.rejects(service.changePostStatus('org', 'p', 'schedule'), /PUBLISH_LOCKED/);
    await assert.rejects(service.changeDate('org', 'p', date, 'update'), /PUBLISH_LOCKED/);
    state = 'ERROR';
    await assert.rejects(service.changeDate('org', 'p', date, 'schedule'), /PUBLISH_LOCKED/);
    await assert.rejects(service.startWorkflow('main', 'p', 'org', 'QUEUE'), /PUBLISH_LOCKED/);
    assert.deepEqual(log, []);
    state = 'DRAFT';
    await service.createPost('org', { type: 'draft', posts: [] }, 'API');
    await service.changeDate('org', 'p', date, 'update');
    await service.changePostStatus('org', 'p', 'draft');
    assert.deepEqual(log, ['date', 'state DRAFT']);
    delete process.env.PZ724_DELIVERY;
    log.length = 0; state = 'QUEUE';
    await service.changePostStatus('org', 'p', 'schedule');
    await service.changeDate('org', 'p', date, 'schedule');
    assert.deepEqual(log, ['state QUEUE', 'workflow', 'date', 'workflow']);
  } finally {
    if (earlier === undefined) delete process.env.PZ724_DELIVERY; else process.env.PZ724_DELIVERY = earlier;
  }
});

test('the server takes the support of a profile only from a fresh, clear answer, and never opens files on a real Mac', async () => {
  const { previews } = service('preview130.js'), root = mkdtempSync(join(tmpdir(), 'h724-support-')), at = new Date().toISOString();
  const ask = async (final, test = true, more = {}) => {
    writeFileSync(join(root, 'bridge.json'), JSON.stringify({ version: 1, state: 'READY', mock: test, updatedAt: at, final: { pilot: true, version: '1.5.0', gateway: true, extension: ['Test'], composeGateway: true, composeExtension: ['Test'], at, ...final }, ...more }), { mode: 0o600 });
    const runs = previews(join(root, 'runs.sqlite'), root, test);
    try { return (await runs.support('Test')).reason; } finally { runs.close(); }
  };
  assert.equal(await ask({}), null);
  assert.equal(await ask({}, false), 'MEDIA_PILOT_CLOSED');
  for (const [final, reason] of [[{ version: ['1.5.0'] }, 'HARNESS_VERSION'], [{ version: '1.5' }, 'HARNESS_VERSION'], [{ version: '1..5.0' }, 'HARNESS_VERSION'], [{ version: 1.5 }, 'HARNESS_VERSION'], [{ gateway: 'true' }, 'FINAL_GATEWAY_MISSING'],
    [{ extension: ['Test', 'Test'] }, 'FINAL_EXTENSION_MISSING'], [{ extension: 'Test' }, 'FINAL_EXTENSION_MISSING'], [{ extension: [['Test']] }, 'FINAL_EXTENSION_MISSING'], [{ pilot: 'true' }, 'FINAL_NOT_PERMITTED'],
    [{ composeGateway: undefined, composeExtension: undefined }, 'COMPOSE_GATEWAY_MISSING'], [{ composeGateway: 'true' }, 'COMPOSE_GATEWAY_MISSING'], [{ composeExtension: ['Diger'] }, 'COMPOSE_EXTENSION_MISSING'], [{ composeExtension: ['Test', 'Test'] }, 'COMPOSE_EXTENSION_MISSING'],
    [{ at: Date.now() }, 'FINAL_SUPPORT_UNKNOWN'], [{ at: new Date(Date.now() - 12 * 60_000).toISOString() }, 'FINAL_SUPPORT_UNKNOWN']]) assert.equal(await ask(final), reason, JSON.stringify(final));
});
