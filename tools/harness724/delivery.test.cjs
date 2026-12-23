const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const fs = require('node:fs');
const { plan, providers, queue } = require(join(
  process.env.H724_TEST_BUILD,
  'apps/backend/src/services/harness724/delivery.js'
));
function data(provider, type = 'now') {
  return {
    type,
    date: '2030-01-01T00:00:00Z',
    posts: [
      {
        integration: { id: provider + '1' },
        settings: { __type: provider },
        value: [
          {
            content: 'Merhaba #İstanbul #test #test',
            image: [{ id: 'img' }, { id: 'vid' }],
          },
        ],
      },
    ],
  };
}
function open(t) {
  const root = fs.mkdtempSync(join(require('node:os').tmpdir(), 'delivery-'));
  const q = queue(root);
  t.after(() => {
    q.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { q, root };
}
for (const provider of providers)
  for (const type of ['now', 'schedule'])
    test(provider + ' ' + type + ' rehearsal', async (t) => {
      const { q } = open(t);
      const batch = plan('tenant', 'owner', data(provider, type), 1000);
      q.add(batch);
      q.add(plan('tenant', 'owner', data(provider, type), 1001));
      assert.equal(q.list('tenant', 'owner').length, 1);
      assert.equal(q.list('other', 'owner').length, 0);
      const due = type === 'now' ? 1000 : Date.parse('2030-01-01T00:00:00Z');
      let calls = 0;
      const start = async (job) => {
        calls++;
        assert.equal(job.provider, provider);
        assert.equal(job.channel, provider + '1');
        assert.deepEqual(job.tags, ['#İstanbul', '#test']);
        assert.deepEqual(job.media, ['img', 'vid']);
        return 'preview-id';
      };
      const check = async (job, id) => {
        assert.equal(id, 'preview-id');
        return 'VERIFIED';
      };
      await q.step(start, check, due - 1);
      assert.equal(calls, 0);
      await q.step(start, check, due);
      await q.step(start, check, due + 1);
      await q.step(start, check, due + 2);
      assert.equal(calls, 1);
      assert.equal(q.list('tenant', 'owner')[0].state, 'MEDIA_CONFIRMED');
    });
test('two connections and uncertain upload never retry', async (t) => {
  const { q, root } = open(t);
  const other = queue(root);
  try {
    q.add(plan('o', 'u', data('instagram')));
    let n = 0;
    const start = async () => {
      n++;
      throw Error('uncertain');
    };
    await Promise.all([q.step(start), other.step(start)]);
    await q.step(start);
    assert.equal(n, 1);
    assert.equal(q.list('o', 'u')[0].state, 'REVIEW');
  } finally {
    other.close();
  }
});
test('unknown providers, dates and empty batches fail closed', () => {
  for (const body of [
    data('unknown'),
    { ...data('x', 'schedule'), date: 'invalid' },
    { ...data('x'), posts: [] },
  ])
    assert.throws(() => plan('o', 'u', body));
});
test('unsupported adapter has no API fallback', async (t) => {
  const { q } = open(t);
  q.add(plan('o', 'u', data('youtube')));
  await q.step(async () => {
    throw Error('ADAPTER_REQUIRED');
  });
  assert.equal(q.list('o', 'u')[0].state, 'ADAPTER_REQUIRED');
});
test('actual scheduler picks owned local image, rechecks target and observes preview status', async (t) => {
  require('reflect-metadata');
  const out = join(process.env.H724_TEST_BUILD, 'apps/backend/src');
  const { Harness724Controller } = require(join(
    out,
    'api/routes/harness724.controller.js'
  ));
  const { fixtures } = require(join(out, 'services/harness724/fixtures.js'));
  const { q, root } = open(t);
  const org = 'tenant',
    user = 'owner';
  const controller = new Harness724Controller({
    media: {
      findFirst: async ({ where }) => {
        assert.equal(where.organizationId, org);
        assert.equal(where.id, 'img');
        return { path: join(root, 'test.png') };
      },
    },
  });
  fs.writeFileSync(
    join(root, 'test.png'),
    fixtures.get('harness724:pixel.png').bytes
  );
  const prev = { ...process.env };
  t.after(() => {
    process.env = prev;
  });
  process.env.UPLOAD_DIRECTORY = root;
  process.env.POSTIZ_HARNESS724_HANDOFF = root;
  const scope = {
    org,
    user,
    directory: root,
    link: {
      channels: [
        { integration: 'instagram1', profile: 'Test', account: 'test' },
      ],
    },
  };
  controller.checkedScope = async (o, u) => {
    assert.equal(o, org);
    assert.equal(u, user);
    return scope;
  };
  controller.previewScope = () => ({
    staged: join(root, 'staged'),
    open: () => ({ status: () => ({ status: 'VERIFIED' }), close() {} }),
  });
  let called = 0;
  controller.runPreview = async (_, payload) => {
    called++;
    assert.equal(payload.target, 'handle:test');
    assert.equal(payload.files.length, 1);
    assert.equal(payload.files[0].type, 'image/png');
    assert.equal(payload.profile, 'Test');
    assert.ok(!('publish' in payload));
    return { id: 'signed-preview-placeholder' };
  };
  const body = data('instagram');
  body.posts[0].value[0].image.pop();
  q.add(plan(org, user, body));
  await controller.tick724();
  assert.equal(called, 1);
  await controller.tick724();
  assert.equal(q.list(org, user)[0].state, 'MEDIA_CONFIRMED');
  q.add(plan(org, user, data('youtube')));
  await controller.tick724();
  assert.equal(q.list(org, user)[0].state, 'ADAPTER_REQUIRED');
  assert.equal(called, 1);
});
