// Shared synthetic fixtures. Loading this file blocks every non-loopback connection.
require('reflect-metadata');
const assert = require('node:assert/strict');
const net = require('node:net');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === 'object' ? first.host : args[1];
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('QA_NETWORK_BLOCKED');
  return connect.apply(this, args);
};

const build = process.env.H724_TEST_BUILD;
const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
assert.ok(build && root, 'Run through qa/run.sh');
const service = join(build, 'apps/backend/src/services/harness724');
const workflow = require(join(service, 'workflow.js'));
const { withLocalHarness } = require(join(service, 'mcp.js'));
const { fixtures } = require(join(service, 'fixtures.js'));

const image = fixtures.get('harness724:pixel.png');
const video = fixtures.get('harness724:clip.mp4');
// A valid MP4 of a chosen size: the clip followed by an unused box.
function padded(size) {
  const free = Buffer.alloc(size - video.bytes.length);
  free.writeUInt32BE(free.length, 0);
  free.write('free', 4);
  return { type: 'video/mp4', bytes: Buffer.concat([video.bytes, free]) };
}
const newLedger = () => join(mkdtempSync(join(tmpdir(), 'postiz724-qa-')), 'runs.sqlite');
const job = {
  org: 'tenant-a', draft: 'draft-a', integration: 'channel-a', revision: '2026-01-01T00:00:00.000Z',
  account: 'harness724-account-a', profile: 'Synthetic A', content: 'Synthetic draft',
  media: [image, video], handoff: false,
};

// Scripted Harness peer: records each call and lets a test alter one reply.
function peer(change = {}) {
  const calls = [];
  const call = async (tool, args) => {
    calls.push({ tool, args });
    const identity = {
      profile: args.profile, tabId: 7, browserId: 'browser', connectionId: 'connection',
      url: workflow.origin + '/compose',
    };
    const reply = {
      health: { status: 'ready', profiles: ['Synthetic A', 'Synthetic B'] },
      new_tab: { ...identity, owned: true },
      snapshot: { ...identity, complete: true, uploadAllowed: true,
        verifiedAccount: args.profile === 'Synthetic A' ? 'harness724-account-a' : 'harness724-account-b' },
    }[tool];
    const altered = change[tool];
    return typeof altered === 'function' ? altered(reply) : { ...reply, ...altered };
  };
  return { call, calls, count: tool => calls.filter(item => item.tool === tool).length };
}

module.exports = { ...workflow, build, root, withLocalHarness, fixtures, image, video, padded, newLedger, job, peer };
