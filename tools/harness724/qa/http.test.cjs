const assert = require('node:assert/strict');
const { test, before, after, beforeEach } = require('node:test');
const { join, dirname } = require('node:path');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { build, root, newLedger, job, image, video, ledger, peer } = require('./support.cjs');
const { Harness724Controller } = require(join(build, 'apps/backend/src/api/routes/harness724.controller.js'));
const { PrismaService } = require(join(build, 'libraries/nestjs-libraries/src/database/prisma/prisma.service.js'));

const png = 'harness724:pixel.png';
const mp4 = 'harness724:clip.mp4';
let app, url, draft, file;

before(async () => {
  class QaModule {}
  Module({
    controllers: [Harness724Controller],
    providers: [{ provide: PrismaService, useValue: {
      userOrganization: { findFirst: async () => ({ id: 'membership' }) },
      post: { findFirst: async ({ where }) =>
        where.organizationId === job.org && where.id === job.draft && draft.state === where.state ? draft : null },
    } }],
  })(QaModule);
  app = await NestFactory.create(QaModule, { logger: false });
  app.use((req, _res, next) => {
    req.user = { id: 'admin' };
    req.org = { id: req.headers['x-org'] || job.org };
    if (req.headers['x-impersonate-cookie']) req.cookies = { impersonate: 'someone' };
    next();
  });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl() + '/harness724/' + job.draft;
});
after(() => app.close());

beforeEach(() => {
  file = newLedger();
  process.env.POSTIZ_HARNESS724_MODE = 'offline';
  process.env.POSTIZ_HARNESS724_LEDGER = file;
  process.env.POSTIZ_HARNESS724_SCHEMA_ROOT = root;
  setDraft('instagram', [png]);
});

function setDraft(providerIdentifier, media, content = job.content) {
  draft = { id: job.draft, state: 'DRAFT', updatedAt: new Date(job.revision), integrationId: job.integration, content,
    image: typeof media === 'string' ? media : JSON.stringify(media.map(path => ({ path }))),
    integration: { internalId: job.account, providerIdentifier } };
}

const post = (body = { profile: job.profile, revision: job.revision }, headers = {}, path = '') => fetch(url + path, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const result = async response => (await response.json()).run;
function stored() {
  const store = ledger(file);
  try { return store.status(job.org, job.draft); } finally { store.close(); }
}

test('http duplicates: simultaneous and repeated requests share one stored post', async () => {
  const responses = await Promise.all(Array.from({ length: 8 }, () => post()));
  assert.ok(responses.every(response => response.status === 201));
  const first = stored();
  assert.equal(first.status, 'VERIFIED_SYNTHETIC');
  assert.equal(first.received, image.bytes.length);
  for (const run of await Promise.all(responses.map(result))) {
    assert.ok(['REVIEW', 'VERIFIED_SYNTHETIC'].includes(run.status), run.status);
    if (run.permalink) assert.ok(run.permalink.endsWith(first.post));
  }
  assert.equal((await result(await post())).permalink.endsWith(first.post), true);
  assert.equal((await post({ profile: 'Synthetic B', revision: job.revision })).status, 409);
  assert.deepEqual({ ...stored() }, { ...first });
});

test('http duplicates: a draft edited after its run cannot be posted again', async () => {
  await post();
  draft.updatedAt = new Date('2026-02-01T00:00:00.000Z');
  assert.equal((await post()).status, 409);
  assert.equal((await post({ profile: job.profile, revision: draft.updatedAt.toISOString() })).status, 409);
});

test('http isolation: another tenant cannot run, read or review the draft', async () => {
  await post();
  const other = { 'x-org': 'tenant-b' };
  assert.equal((await post(undefined, other)).status, 404);
  assert.equal((await fetch(url, { headers: other })).status, 404);
  assert.equal((await post({}, other, '/review')).status, 404);
  assert.equal((await fetch(url, { headers: { 'x-impersonate-cookie': '1' } })).status, 403);
  draft.state = 'QUEUE';
  assert.equal((await fetch(url)).status, 404);
});

test('http isolation: a profile bound to another account is handed off', async () => {
  const run = await result(await post({ profile: 'Synthetic B', revision: job.revision }));
  assert.deepEqual([run.status, run.reason, run.received], ['HANDOFF', 'PROFILE_ACCOUNT_OR_TAB_UNVERIFIED', 0]);
});

test('http ambiguous: a lost response stays in REVIEW until the review route checks evidence', async () => {
  const store = ledger(file);
  try { await store.run(job, peer().call, () => { throw new Error('response lost'); }); } finally { store.close(); }
  const pending = await result(await fetch(url));
  assert.deepEqual([pending.status, pending.permalink], ['REVIEW', undefined]);
  assert.equal((await result(await post({}, {}, '/review'))).status, 'VERIFIED_SYNTHETIC');
});

test('http workflow: review is idempotent and reports nothing for an unstarted draft', async () => {
  assert.equal(await result(await post({}, {}, '/review')), null);
  const run = await result(await post());
  assert.deepEqual(await result(await post({}, {}, '/review')), run);
  assert.equal('account' in run || 'fingerprint' in run || 'key' in run, false);
});

test('http media: unsupported drafts are handed off with no bytes transferred', async () => {
  for (const [name, args] of Object.entries({
    remote: ['instagram', ['https://example.invalid/a.png']],
    traversal: ['instagram', ['../../etc/passwd']],
    mixed: ['instagram', [png, 'unknown.png']],
    malformed: ['instagram', '{'],
    object: ['instagram', '{}'],
    nullItem: ['instagram', '[null]'],
    eleven: ['instagram', Array(11).fill(png)],
    tiktokImage: ['tiktok', [png]],
    tiktokTwo: ['tiktok', [mp4, mp4]],
    tiktokNone: ['tiktok', []],
    blank: ['instagram', [], '  '],
  })) {
    process.env.POSTIZ_HARNESS724_LEDGER = file = newLedger();
    setDraft(...args);
    const run = await result(await post());
    assert.deepEqual([run.status, run.reason, run.received],
      ['HANDOFF', 'MEDIA_OR_PROVIDER_UNSUPPORTED', 0], name);
  }
});

test('http media: a single TikTok video is measured in full', async () => {
  setDraft('tiktok', [mp4]);
  const run = await result(await post());
  assert.deepEqual([run.status, run.received], ['VERIFIED_SYNTHETIC', video.bytes.length]);
});

test('http workflow: bad input or unavailable Harness never reserves the draft', async () => {
  for (const body of [{}, { profile: 'Synthetic C', revision: job.revision }, { profile: ['Synthetic A'], revision: job.revision },
    { profile: job.profile, revision: 1 }]) assert.equal((await post(body)).status, 400);
  process.env.POSTIZ_HARNESS724_SCHEMA_ROOT = dirname(file);
  assert.equal((await post()).status, 503);
  process.env.POSTIZ_HARNESS724_SCHEMA_ROOT = 'relative';
  assert.equal((await post()).status, 503);
  assert.equal(stored(), undefined);
});

test('http media: Instagram needs media, so a text-only draft is handed off', async () => {
  setDraft('instagram', []);
  const run = await result(await post());
  assert.deepEqual([run.status, run.reason], ['HANDOFF', 'MEDIA_OR_PROVIDER_UNSUPPORTED']);
});

test('http workflow: an unusable ledger path answers 503 on every route', async () => {
  process.env.POSTIZ_HARNESS724_LEDGER = dirname(file);
  assert.equal((await post()).status, 503);
  assert.equal((await fetch(url)).status, 503);
  assert.equal((await post({}, {}, '/review')).status, 503);
  assert.equal((await post({ reviewed: 'x' }, {}, '/reset')).status, 503);
});

test('http reset: only the reviewed handoff of the same tenant is reset', async () => {
  const run = await result(await post({ profile: 'Synthetic B', revision: job.revision }));
  const reset = (body, headers) => post(body, headers, '/reset');
  assert.equal((await reset({})).status, 400);
  assert.equal((await reset({ reviewed: 'OUTCOME_PENDING' })).status, 409);
  assert.equal((await reset({ reviewed: run.reason }, { 'x-org': 'tenant-b' })).status, 404);
  assert.equal((await reset({ reviewed: run.reason }, { 'x-impersonate-cookie': '1' })).status, 403);
  const response = await reset({ reviewed: run.reason });
  assert.equal(response.status, 201);
  assert.equal(await result(response), null);
  const again = await result(await post());
  assert.equal(again.status, 'VERIFIED_SYNTHETIC');
  assert.equal((await reset({ reviewed: again.reason })).status, 409);
});
