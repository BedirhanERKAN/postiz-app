const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const {
  ledger, profiles, receive, evidenceMatches, publicRun, origin, root, withLocalHarness,
  image, video, padded, newLedger, job, peer,
} = require('./support.cjs');

const never = () => assert.fail('Harness must not be called');
const lost = () => { throw new Error('response lost'); };

function damaged(source, position) {
  const bytes = Buffer.from(source);
  bytes[position] ^= 0xff;
  return bytes;
}
function renamed(from, to) {
  const bytes = Buffer.from(video.bytes);
  bytes.write(to, bytes.indexOf(from), 'latin1');
  return bytes;
}

async function withStore(operation, file = newLedger()) {
  const store = ledger(file);
  try { return await operation(store, file); } finally { store.close(); }
}

async function worker(file, mode) {
  const child = fork(join(__dirname, 'worker.cjs'), [file, mode], { execArgv: [] });
  await once(child, 'message');
  return child;
}

test('workflow: binds health, background tab and snapshot in order, then verifies evidence', async () => {
  await withStore(async store => {
    const { call, calls } = peer();
    const run = await store.run(job, call);
    assert.equal(run.status, 'VERIFIED_SYNTHETIC');
    assert.equal(run.received, image.bytes.length + video.bytes.length);
    assert.deepEqual(calls, [
      { tool: 'health', args: {} },
      { tool: 'new_tab', args: { profile: job.profile, url: origin + '/compose', active: false } },
      { tool: 'snapshot', args: { profile: job.profile, tabId: 7 } },
    ]);
  });
});

test('workflow: public result hides internal key, account, post and fingerprint', async () => {
  await withStore(async store => {
    const run = await store.run(job, peer().call);
    assert.deepEqual(Object.keys(publicRun(run)).sort(), ['permalink', 'reason', 'received', 'resettable', 'status', 'total']);
    assert.equal(publicRun({ ...run, status: 'REVIEW' }).permalink, undefined);
    assert.equal(publicRun(undefined), null);
  });
});

test('duplicates: separate processes racing on one draft dispatch exactly once', async () => {
  const file = newLedger();
  ledger(file).close();
  const children = await Promise.all(Array.from({ length: 6 }, () => worker(file, 'race')));
  const answers = children.map(child => once(child, 'message'));
  children.forEach(child => child.send('go'));
  const results = (await Promise.all(answers)).map(([message]) => message);
  assert.deepEqual(results.filter(item => item.error), []);
  assert.equal(results.reduce((sum, item) => sum + item.tabs, 0), 1);
  assert.equal(new Set(results.map(item => item.post)).size, 1);
});

test('duplicates: a finished draft is never dispatched again after restart', async () => {
  const file = newLedger();
  const first = await withStore(store => store.run(job, peer().call), file);
  const idle = peer();
  const again = await withStore(store => store.run(job, idle.call), file);
  assert.equal(idle.calls.length, 0);
  assert.deepEqual({ ...again }, { ...first });
});

test('duplicates: any changed input conflicts instead of dispatching a second post', async () => {
  await withStore(async store => {
    await store.run(job, peer().call);
    for (const change of [
      { revision: 'later' }, { content: 'edited' }, { profile: 'Synthetic B' }, { integration: 'channel-b' },
      { account: 'harness724-account-b' }, { media: [image] }, { media: [video, image] }, { handoff: true },
    ]) {
      await assert.rejects(store.run({ ...job, ...change }, never), /DRAFT_ALREADY_RESERVED/, Object.keys(change)[0]);
    }
    assert.equal(store.status(job.org, job.draft).status, 'VERIFIED_SYNTHETIC');
  });
});

test('isolation: tenants sharing a draft id and ambiguous id pairs keep separate runs', async () => {
  await withStore(async store => {
    const scopes = [['tenant-a', 'draft-a'], ['tenant-b', 'draft-a'], ['tenant-ad', 'raft-a'], ['a","b', 'c'], ['a', 'b","c']];
    const runs = [];
    for (const [org, draft] of scopes) runs.push(await store.run({ ...job, org, draft }, peer().call));
    assert.equal(new Set(runs.map(run => run.key)).size, scopes.length);
    assert.equal(store.status('tenant-c', 'draft-a'), undefined);
    assert.equal(store.review('tenant-c', 'draft-a'), undefined);
  });
});

test('isolation: interleaved profiles only ever address their own tab', async () => {
  await withStore(async store => {
    await withLocalHarness(root, async call => {
      const seen = [];
      const spy = async (tool, args) => {
        const result = await call(tool, args);
        if (tool !== 'health') seen.push([args.profile, result.profile, result.tabId, result.browserId]);
        return result;
      };
      const [a, b] = await Promise.all([
        store.run(job, spy),
        store.run({ ...job, draft: 'draft-b', profile: 'Synthetic B', account: 'harness724-account-b' }, spy),
      ]);
      assert.equal(a.status, 'VERIFIED_SYNTHETIC');
      assert.deepEqual([b.status, b.reason, b.received], ['HANDOFF', 'PROVIDER_UPLOAD_UNAVAILABLE', 0]);
      assert.ok(seen.every(([asked, answered]) => asked === answered));
      for (const column of [2, 3]) {
        const values = name => new Set(seen.filter(row => row[0] === name).map(row => row[column]));
        assert.equal(values('Synthetic A').size, 1);
        assert.ok(values('Synthetic A').isDisjointFrom(values('Synthetic B')));
      }
    });
  });
});

test('isolation: a profile signed in to another account transfers nothing', async () => {
  await withStore(async store => {
    const run = await store.run({ ...job, profile: 'Synthetic B' }, peer().call);
    assert.deepEqual([run.status, run.reason, run.received], ['HANDOFF', 'PROFILE_ACCOUNT_OR_TAB_UNVERIFIED', 0]);
  });
});

for (const [tool, changes] of Object.entries({
  health: [{ status: 'offline' }, { profiles: undefined }, { profiles: [] }, { profiles: ['synthetic a'] },
    { profiles: ['Synthetic A', 'Synthetic A'] }, { profiles: ['Synthetic A', ' B'] },
    { profiles: ['Synthetic A', 1] }, { profiles: ['Synthetic A', 'x'.repeat(61)] }],
  new_tab: [{ owned: false }, { owned: 'true' }, { profile: 'Synthetic B' }, { tabId: 0 }, { tabId: '7' },
    { tabId: 1.5 }, { browserId: '' }, { connectionId: undefined }, { url: 'https://example.invalid/' }],
  snapshot: [{ profile: 'Synthetic B' }, { tabId: 8 }, { browserId: 'other' }, { connectionId: 'other' },
    { url: origin + '/compose?x' }, { complete: undefined }, { verifiedAccount: undefined },
    { verifiedAccount: 'HARNESS724-ACCOUNT-A' }, { uploadAllowed: 'true' }, { uploadAllowed: undefined }],
})) {
  test(`isolation: every unproven ${tool} reply stops before transfer`, async () => {
    await withStore(async store => {
      for (const [index, change] of changes.entries()) {
        const fake = peer({ [tool]: change });
        const run = await store.run({ ...job, draft: tool + index }, fake.call);
        assert.equal(run.status, 'HANDOFF', JSON.stringify(change));
        assert.equal(run.received, 0);
        if (tool === 'health') assert.equal(fake.count('new_tab'), 0);
        if (tool === 'new_tab') assert.equal(fake.count('snapshot'), 0);
      }
      if (tool === 'health') {
        for (const change of changes.slice(0, 2)) await assert.rejects(profiles(peer({ health: change }).call));
      }
    });
  });
}

test('ambiguous: a tab call that fails without an answer is handed off and never retried', async () => {
  await withStore(async store => {
    for (const tool of ['new_tab', 'snapshot']) {
      const fake = peer({ [tool]: lost });
      const target = { ...job, draft: tool };
      assert.equal((await store.run(target, fake.call)).status, 'HANDOFF');
      assert.equal(fake.count(tool), 1);
      const idle = peer();
      assert.equal((await store.run(target, idle.call)).status, 'HANDOFF');
      assert.equal(idle.calls.length, 0);
    }
  });
});

test('ambiguous: SIGKILL during transfer leaves REVIEW and restart cannot dispatch or promote', async () => {
  const file = newLedger();
  const child = await worker(file, 'hang');
  child.send('go');
  const db = new DatabaseSync(file);
  try {
    const deadline = Date.now() + 20000;
    let row;
    while (!row?.received) {
      assert.ok(Date.now() < deadline, 'transfer never started');
      await new Promise(resolve => setTimeout(resolve, 5));
      try { row = db.prepare('SELECT * FROM runs').get(); } catch { /* table or lock not ready */ }
    }
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    assert.equal((await exited)[1], 'SIGKILL');
    row = db.prepare('SELECT * FROM runs').get();
    assert.ok(row.received > 0 && row.received < row.total);
  } finally {
    db.close();
  }
  await withStore(async store => {
    assert.equal(store.review(job.org, job.draft).status, 'REVIEW');
    const media = [padded(8 * 1024 * 1024)];
    assert.throws(() => store.reset(job.org, job.draft, 'operator', 'OUTCOME_PENDING'), /RESET_REFUSED/);
    assert.equal((await store.run({ ...job, media }, never)).status, 'REVIEW');
    await assert.rejects(store.run(job, never), /DRAFT_ALREADY_RESERVED/);
  }, file);
});

test('ambiguous: lost response is resolved only by review of matching evidence', async () => {
  await withStore(async (store, file) => {
    const run = await store.run(job, peer().call, lost);
    assert.deepEqual([run.status, run.reason], ['REVIEW', 'OUTCOME_PENDING']);
    assert.equal(store.status(job.org, job.draft).status, 'REVIEW');
    const db = new DatabaseSync(file);
    try {
      const { evidence } = db.prepare('SELECT evidence FROM receipts').get();
      const save = value => db.prepare('UPDATE receipts SET evidence = ?').run(value);
      for (const bad of ['', '{', 'null', '[]', '{}', '"text"', '7',
        ...Object.keys(JSON.parse(evidence)).map(field =>
          JSON.stringify({ ...JSON.parse(evidence), [field]: 'https://example.invalid/' }))]) {
        save(bad);
        assert.equal(store.review(job.org, job.draft).status, 'REVIEW', bad);
      }
      save(evidence);
      assert.equal(store.review(job.org, job.draft).status, 'VERIFIED_SYNTHETIC');
      save('{}');
      assert.equal(store.review(job.org, job.draft).status, 'VERIFIED_SYNTHETIC');
    } finally {
      db.close();
    }
  });
});

test('ambiguous: evidence from another run cannot promote this one or a handoff', async () => {
  await withStore(async (store, file) => {
    const pending = await store.run(job, peer().call, lost);
    const other = await store.run({ ...job, draft: 'other' }, peer().call);
    const handoff = await store.run({ ...job, draft: 'handoff' }, peer({ health: { status: 'offline' } }).call);
    const db = new DatabaseSync(file);
    try {
      const { evidence } = db.prepare('SELECT evidence FROM receipts WHERE key = ?').get(other.key);
      assert.equal(evidenceMatches(pending, JSON.parse(evidence)), false);
      db.prepare('UPDATE receipts SET evidence = ? WHERE key = ?').run(evidence, pending.key);
      db.prepare('INSERT INTO receipts VALUES (?, ?)').run(handoff.key, JSON.stringify({
        account: handoff.account, post: handoff.post, fingerprint: handoff.fingerprint,
        permalink: origin + '/posts/' + handoff.post,
      }));
    } finally {
      db.close();
    }
    assert.equal(store.review(job.org, job.draft).status, 'REVIEW');
    assert.equal(store.review(job.org, 'handoff').status, 'HANDOFF');
  });
});

test('media: bytes changed during transfer stay in REVIEW without a receipt', async () => {
  await withStore(async (store, file) => {
    const bytes = Buffer.from(video.bytes);
    const fake = peer({ snapshot: reply => { bytes[bytes.length - 1] ^= 1; return reply; } });
    const run = await store.run({ ...job, media: [{ ...video, bytes }] }, fake.call);
    assert.equal(run.status, 'REVIEW');
    assert.equal(store.review(job.org, job.draft).status, 'REVIEW');
    const db = new DatabaseSync(file);
    try { assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get().n, 0); } finally { db.close(); }
  });
});

test('media: invalid assets are refused before reserving the draft or calling Harness', async () => {
  await withStore(async store => {
    const large = Buffer.concat([image.bytes, Buffer.alloc(11 * 1024 * 1024)]);
    const huge = Buffer.concat([image.bytes, Buffer.alloc(20 * 1024 * 1024)]);
    for (const [name, media] of Object.entries({
      empty: [{ type: 'image/png', bytes: Buffer.alloc(0) }],
      swapped: [{ type: 'image/png', bytes: video.bytes }],
      jpeg: [{ type: 'image/jpeg', bytes: Buffer.from('ffd8ffe000104a46', 'hex') }],
      shortVideo: [{ type: 'video/mp4', bytes: video.bytes.subarray(0, 15) }],
      single: [{ type: 'image/png', bytes: huge }],
      combined: [{ type: 'image/png', bytes: large }, { type: 'image/png', bytes: large }],
      eleven: Array(11).fill(image),
      lastBad: [image, { type: 'video/mp4', bytes: image.bytes }],
      headerOnlyImage: [{ type: 'image/png', bytes: image.bytes.subarray(0, 16) }],
      cutImage: [{ type: 'image/png', bytes: image.bytes.subarray(0, -20) }],
      damagedImage: [{ type: 'image/png', bytes: damaged(image.bytes, image.bytes.indexOf('IDAT') + 6) }],
      headerOnlyVideo: [{ type: 'video/mp4', bytes: video.bytes.subarray(0, 32) }],
      cutVideo: [{ type: 'video/mp4', bytes: video.bytes.subarray(0, -1) }],
      trailingVideo: [{ type: 'video/mp4', bytes: Buffer.concat([video.bytes, Buffer.from([0])]) }],
      noVideoTrack: [{ type: 'video/mp4', bytes: renamed('vide', 'soun') }],
      noMediaData: [{ type: 'video/mp4', bytes: renamed('mdat', 'free') }],
      noIndex: [{ type: 'video/mp4', bytes: renamed('moov', 'free') }],
      strayChunk: [{ type: 'video/mp4', bytes: damaged(video.bytes, video.bytes.indexOf('stco') + 12) }],
    })) {
      await assert.rejects(store.run({ ...job, media }, never), /MEDIA_INVALID/, name);
      assert.equal(store.status(job.org, job.draft), undefined, name);
    }
    assert.equal((await store.run({ ...job, media: Array(10).fill(image) }, peer().call)).status, 'VERIFIED_SYNTHETIC');
  });
});

test('media: receiver refuses truncated, oversized and wrongly declared streams', async () => {
  const meta = { type: image.type, size: image.bytes.length,
    sha256: createHash('sha256').update(image.bytes).digest('hex') };
  async function* stream(...chunks) { yield* chunks; }
  const measure = (expected, ...chunks) => receive(stream(...chunks), { ...meta, ...expected }, () => {});
  assert.deepEqual(await measure({}, ...[...image.bytes].map(byte => Buffer.from([byte]))), meta);
  await assert.rejects(measure({}), /MEDIA_INVALID/);
  await assert.rejects(measure({}, image.bytes.subarray(0, -1)), /MEDIA_CHECKSUM/);
  await assert.rejects(measure({}, image.bytes, Buffer.from([0])), /MEDIA_SIZE/);
  for (const size of [0, 7, -1, NaN, 8.5, 20 * 1024 * 1024 + 1]) {
    await assert.rejects(measure({ size }, image.bytes), /MEDIA_INVALID/, String(size));
  }
  await assert.rejects(measure({ type: 'image/svg+xml' }, image.bytes), /MEDIA_INVALID/);
});

test('media: progress is committed once per MiB, not once per chunk', async () => {
  await withStore(async (store, file) => {
    const db = new DatabaseSync(file);
    try {
      db.exec(`CREATE TABLE writes (received INTEGER);
        CREATE TRIGGER log AFTER UPDATE OF received ON runs BEGIN INSERT INTO writes VALUES (NEW.received); END;`);
      const size = 2.5 * 1024 * 1024;
      assert.equal((await store.run({ ...job, media: [padded(size), image] }, peer().call)).received, size + image.bytes.length);
      assert.deepEqual(db.prepare('SELECT received FROM writes').all().map(row => row.received),
        [1024 * 1024, 2 * 1024 * 1024, size, size + image.bytes.length]);
    } finally { db.close(); }
  });
});

test('reset: a reviewed handoff before transfer is archived and the draft can run again', async () => {
  await withStore(async (store, file) => {
    const reason = 'PROFILE_ACCOUNT_OR_TAB_UNVERIFIED';
    const first = await store.run(job, peer({ health: { status: 'offline' } }).call);
    assert.equal(publicRun(first).resettable, true);
    for (const args of [[job.org, job.draft, 'operator', 'OTHER'], ['tenant-b', job.draft, 'operator', reason]]) {
      assert.throws(() => store.reset(...args), /RESET_REFUSED/);
    }
    store.reset(job.org, job.draft, 'operator', reason);
    assert.equal(store.status(job.org, job.draft), undefined);
    assert.throws(() => store.reset(job.org, job.draft, 'operator', reason), /RESET_REFUSED/);
    const second = await store.run({ ...job, content: 'edited' }, peer().call);
    assert.equal(second.status, 'VERIFIED_SYNTHETIC');
    const db = new DatabaseSync(file);
    try {
      const old = db.prepare('SELECT * FROM runs WHERE post = ?').get(first.post);
      assert.match(old.key, new RegExp('^' + first.key + ':reset:.+:operator$'));
      assert.deepEqual([old.status, old.reason], ['HANDOFF', reason]);
    } finally { db.close(); }
  });
});

test('reset: uncertain, verified or partly transferred runs are always refused', async () => {
  await withStore(async (store, file) => {
    const refuse = draft => {
      const { reason } = store.status(job.org, draft);
      assert.throws(() => store.reset(job.org, draft, 'operator', reason), /RESET_REFUSED/, draft);
      assert.ok(store.status(job.org, draft));
    };
    await store.run({ ...job, draft: 'uncertain' }, peer().call, lost);
    refuse('uncertain');
    await store.run({ ...job, draft: 'verified' }, peer().call);
    refuse('verified');
    const running = await store.run({ ...job, draft: 'running' },
      peer({ snapshot: reply => { refuse('running'); return reply; } }).call);
    assert.equal(running.status, 'VERIFIED_SYNTHETIC');
    const db = new DatabaseSync(file);
    try {
      for (const [draft, change] of [['bytes', 'UPDATE runs SET received = 1 WHERE key = ?'],
        ['receipt', "INSERT INTO receipts VALUES (?, '{}')"]]) {
        const { key } = await store.run({ ...job, draft }, peer({ health: { status: 'offline' } }).call);
        db.prepare(change).run(key);
        refuse(draft);
      }
    } finally { db.close(); }
  });
});
