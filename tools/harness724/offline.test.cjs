require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const output = process.env.H724_TEST_BUILD;
const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
assert.ok(output && root);
const service = join(output, 'apps/backend/src/services/harness724');
const { ledger, profiles, receive, origin } = require(join(service, 'workflow.js'));
const { withLocalHarness } = require(join(service, 'mcp.js'));
const { fixtures } = require(join(service, 'fixtures.js'));
const { Harness724Controller } = require(join(output, 'apps/backend/src/api/routes/harness724.controller.js'));
const { PrismaService } = require(join(output, 'libraries/nestjs-libraries/src/database/prisma/prisma.service.js'));

const newLedger = () => join(mkdtempSync(join(tmpdir(), 'postiz724-ledger-')), 'runs.sqlite');
const image = fixtures.get('harness724:pixel.png');
const video = fixtures.get('harness724:clip.mp4');
const revision = '2026-01-01T00:00:00.000Z';
const job = {
  org: 'tenant-a', draft: 'draft-a', integration: 'channel-a', revision,
  account: 'harness724-account-a', profile: 'Synthetic A', content: 'Synthetic draft',
  media: [image, video],
};

test('real MCP schemas, exact profile switch, concurrent reservation and durable review', async () => {
  const file = newLedger();
  const first = ledger(file);
  const second = ledger(file);
  try {
    await withLocalHarness(root, async call => {
      assert.deepEqual(await profiles(call), ['Synthetic A', 'Synthetic B']);
      await assert.rejects(call('snapshot', { profile: 'Synthetic A', tabId: '1' }), /MCP_REFUSED/);
      const switched = await second.run({
        ...job, draft: 'draft-b', profile: 'Synthetic B', account: 'harness724-account-b',
      }, call);
      assert.equal(switched.reason, 'PROVIDER_UPLOAD_UNAVAILABLE');
      assert.equal(switched.received, 0);

      let reserved;
      const started = new Promise(resolve => { reserved = resolve; });
      const pending = first.run(job, (...args) => { reserved(); return call(...args); },
        () => { throw new Error('simulated response loss'); });
      await started;
      const duplicate = await second.run(job, () => assert.fail('duplicate dispatched'));
      assert.equal(duplicate.status, 'REVIEW');
      assert.equal((await pending).status, 'REVIEW');
      await assert.rejects(second.run({ ...job, revision: 'new' }, call), /DRAFT_ALREADY_RESERVED/);
    });
  } finally {
    first.close();
    second.close();
  }
  const restarted = ledger(file);
  try {
    assert.equal(restarted.review('tenant-b', job.draft), undefined);
    const verified = restarted.review(job.org, job.draft);
    assert.equal(verified.status, 'VERIFIED_SYNTHETIC');
    assert.equal(verified.received, image.bytes.length + video.bytes.length);
    assert.equal((await restarted.run(job, () => assert.fail('duplicate dispatched'))).post, verified.post);
  } finally {
    restarted.close();
  }
});

test('wrong profile, account, tab, connection and origin fail closed', async () => {
  const store = ledger(newLedger());
  try {
    for (const [field, value] of Object.entries({
      profile: 'Synthetic B', verifiedAccount: 'wrong', tabId: 99,
      connectionId: 'stale', url: origin + '/different', complete: false,
    })) {
      await withLocalHarness(root, async call => {
        const run = await store.run({ ...job, draft: field }, async (tool, args) => {
          const result = await call(tool, args);
          return tool === 'snapshot' ? { ...result, [field]: value } : result;
        });
        assert.equal(run.status, 'HANDOFF', field);
        assert.equal(run.received, 0);
      });
    }
    await assert.rejects(profiles(async () => ({ status: 'ready', profiles: ['A', 'A'] })), /PROFILE_UNAVAILABLE/);
    const unavailable = await store.run({ ...job, draft: 'gone' }, async (tool) => {
      assert.equal(tool, 'health');
      return { status: 'ready', profiles: ['Synthetic B'] };
    });
    assert.equal(unavailable.status, 'HANDOFF');
  } finally {
    store.close();
  }
});

test('receiver rejects size, format and checksum failures and counts actual bytes', async () => {
  const meta = { type: image.type, size: image.bytes.length,
    sha256: createHash('sha256').update(image.bytes).digest('hex') };
  async function* chunks() {
    yield image.bytes.subarray(0, 3);
    yield image.bytes.subarray(3);
  }
  const counts = [];
  await receive(chunks(), meta, count => counts.push(count));
  assert.deepEqual(counts, [3, image.bytes.length]);
  await assert.rejects(receive(chunks(), { ...meta, size: meta.size - 1 }, () => {}), /MEDIA_SIZE/);
  await assert.rejects(receive(chunks(), { ...meta, type: 'video/mp4' }, () => {}), /MEDIA_INVALID/);
  await assert.rejects(receive(chunks(), { ...meta, sha256: 'wrong' }, () => {}), /MEDIA_CHECKSUM/);
});

test('tampered independent evidence cannot promote an uncertain run', async () => {
  const file = newLedger();
  const store = ledger(file);
  const db = new DatabaseSync(file);
  try {
    const run = await withLocalHarness(root, call => store.run(job, call, () => { throw Error('lost'); }));
    const original = JSON.parse(db.prepare('SELECT evidence FROM receipts WHERE key = ?').get(run.key).evidence);
    for (const property of ['account', 'permalink', 'post', 'fingerprint']) {
      db.prepare('UPDATE receipts SET evidence = ? WHERE key = ?')
        .run(JSON.stringify({ ...original, [property]: 'invalid' }), run.key);
      assert.equal(store.review(job.org, job.draft).status, 'REVIEW', property);
    }
  } finally {
    db.close();
    store.close();
  }
});

test('the Next route renders offline controls without a browser', () => {
  const page = require(join(output, 'apps/frontend/src/app/(app)/(site)/harness724/page.js')).default;
  const html = renderToStaticMarkup(createElement(page));
  assert.match(html, /Browser Harness 724/);
  assert.match(html, /Live pilot is disabled/);
});

test('Nest HTTP routes enforce tenant, membership, revision and disabled gate', async () => {
  process.env.POSTIZ_HARNESS724_LEDGER = newLedger();
  const draft = { id: job.draft, updatedAt: new Date(revision), integrationId: job.integration,
    content: job.content, image: JSON.stringify([{ path: 'harness724:pixel.png' }]),
    integration: { internalId: job.account, name: 'Fixture', providerIdentifier: 'instagram' } };
  const lookup = ({ where }) => {
    assert.equal(where.state, 'DRAFT');
    assert.equal(where.integration.is.organizationId, where.organizationId);
    assert.equal(where.integration.is.disabled, false);
    assert.equal(where.publishedAt, null);
    return where.organizationId === job.org && (!where.id || where.id === job.draft) ? draft : null;
  };
  class TestModule {}
  Module({
    controllers: [Harness724Controller],
    providers: [{ provide: PrismaService, useValue: {
      userOrganization: { findFirst: async ({ where }) => {
        assert.equal(where.disabled, false);
        assert.deepEqual(where.role.in, ['ADMIN', 'SUPERADMIN']);
        return where.userId === 'admin' ? { id: 'm' } : null;
      } },
      post: {
        findFirst: async query => lookup(query),
        findMany: async query => [lookup(query)].filter(Boolean).map(row => ({
          id: row.id, updatedAt: row.updatedAt,
          integration: { name: row.integration.name, providerIdentifier: row.integration.providerIdentifier },
        })),
      },
    } }],
  })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  // Supply trusted synthetic request context at the same boundary as AuthMiddleware.
  app.use((req, _res, next) => {
    if (req.headers['x-fixture-user']) {
      req.user = { id: req.headers['x-fixture-user'] };
      req.org = { id: req.headers['x-fixture-org'] || job.org };
    }
    next();
  });
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl() + '/harness724';
  const admin = { 'x-fixture-user': 'admin' };
  const post = (body, headers = admin) => fetch(url + '/' + job.draft, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    process.env.POSTIZ_HARNESS724_MODE = 'pilot';
    assert.equal((await fetch(url, { headers: admin })).status, 404);
    process.env.POSTIZ_HARNESS724_MODE = 'offline';
    assert.equal((await fetch(url)).status, 403);
    assert.equal((await fetch(url, { headers: { 'x-fixture-user': 'reader' } })).status, 403);
    assert.equal((await fetch(url, { headers: { ...admin, impersonate: 'someone' } })).status, 403);
    const options = await (await fetch(url, { headers: admin })).json();
    assert.equal(options.pilotEnabled, false);
    assert.equal(options.drafts[0].id, job.draft);
    assert.deepEqual(options.profiles, ['Synthetic A', 'Synthetic B']);
    assert.equal((await post({ profile: 'synthetic a', revision })).status, 400);
    assert.equal((await post({ profile: job.profile, revision: 'stale' })).status, 409);
    assert.equal((await post({ profile: job.profile, revision }, { ...admin, 'x-fixture-org': 'tenant-b' })).status, 404);
    const success = await post({ profile: job.profile, revision });
    assert.equal(success.status, 201);
    assert.equal((await success.json()).run.status, 'VERIFIED_SYNTHETIC');
    assert.equal((await post({ profile: 'Synthetic B', revision })).status, 409);
    const stored = await fetch(url + '/' + job.draft, { headers: admin });
    assert.equal((await stored.json()).run.received, image.bytes.length);
  } finally {
    await app.close();
  }
});
