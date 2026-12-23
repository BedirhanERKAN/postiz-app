// Invented answers in the shape of the Harness 724 controller. Nothing here opens a connection, a file or a process.
// Only the channel preview is played through, and it always ends as REFUSED: a demo must not claim that Chrome showed something.
import { createHash, randomUUID } from 'node:crypto';

const notice = 'Demo with invented data. No file left this Mac and nothing was opened in Chrome. A real result needs the Nest backend and the preview bridge.';
const limit = 5 * 1024 * 1024;
const kinds = { 'image/png': /^[A-Za-z0-9][\w-]*\.png$/, 'video/mp4': /^[A-Za-z0-9][\w-]*\.mp4$/ };
const profile = 'Demo profile';

function data() {
  const now = new Date().toISOString();
  const channel = (id, name, display) => ({ id, name, identifier: 'instagram', internalId: id + '-account', display, picture: '/no-picture.jpg', type: 'social',
    disabled: false, inBetweenSteps: false, refreshNeeded: false });
  const target = (handle, label) => ({ key: 'demo-' + handle, profile, platform: 'instagram', label, handle, target: 'handle:' + handle, last: now,
    state: 'SEEN', brand: null, suggestions: [], warnings: [], preparable: true });
  return {
    channels: [channel('demo-channel-1', 'Kurgu Kahve (demo)', 'kurgu.kahve'), channel('demo-channel-2', 'Kurgu Kitap (demo)', 'kurgu.kitap')],
    inventory: {
      platforms: ['instagram'], expandable: [], enterable: [], composer: 'open', preparations: [], brands: [], groups: [], drafts: [], associations: [],
      scans: [{ profile, platform: 'instagram', status: 'PARTIAL', total: null, observed: 1, stale: false, gaps: ['SWITCHER_CLOSED'], attempted: now, succeeded: now }],
      targets: [target('kurgu.kahve', 'Kurgu Kahve (demo)')],
    },
  };
}

async function read(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > limit) throw new Error('MEDIA_INVALID');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export function createDemo({ wait = 2500 } = {}) {
  const { channels, inventory } = data();
  const staged = new Set();
  const runs = new Map();
  const status = ({ id, until }) => Date.now() < until ? { id, status: 'WAITING', notice } : { id, status: 'REFUSED', reason: 'DEMO_ONLY', notice };
  const known = file => kinds[file?.type]?.test(file.name) && Number.isSafeInteger(file.size) && file.size >= 8 && /^[a-f0-9]{64}$/.test(file.sha256);
  const routes = {
    'GET /harness724': () => [200, { mode: 'local', drafts: [], pilotEnabled: false, profiles: [profile] }],
    'GET /harness724/inventory': () => [200, inventory],
    'GET /integrations/list': () => [200, { integrations: channels }],
    // The bytes are measured and forgotten. Only the digest is kept.
    'POST /harness724/preview130/media': async (req, query) => {
      const file = { name: query.get('name'), type: query.get('type'), size: Number(query.get('size')), sha256: query.get('sha256') };
      if (!known(file)) return [400, { message: 'MEDIA_INVALID' }];
      const bytes = await read(req);
      if (bytes.length !== file.size) return [400, { message: 'MEDIA_SIZE' }];
      if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) return [400, { message: 'MEDIA_CHECKSUM' }];
      staged.add(file.sha256);
      return [201, { sha256: file.sha256 }];
    },
    'POST /harness724/preview130': async req => {
      const body = JSON.parse(await read(req));
      if (Object.keys(body).sort().join() !== 'files,integrationId,profile,target') return [400, { message: 'PREVIEW_INVALID' }];
      const { files } = body;
      if (!Array.isArray(files) || !files.length || new Set(files.map(file => file?.type)).size !== files.length || !files.every(known) ||
        files.reduce((sum, file) => sum + file.size, 0) > limit) return [400, { message: 'MEDIA_INVALID' }];
      const channel = channels.find(item => item.id === body.integrationId);
      if (!channel) return [404, { message: 'CHANNEL_UNKNOWN' }];
      const target = inventory.targets.find(item => item.target === body.target && item.profile === body.profile);
      if (!target) return [404, { message: 'TARGET_UNKNOWN' }];
      if (target.handle !== channel.display) return [409, { message: 'CHANNEL_UNPROVEN' }];
      if (!files.every(file => staged.has(file.sha256))) return [400, { message: 'FILE_NOT_STAGED' }];
      if ([...runs.values()].some(run => status(run).status === 'WAITING')) return [409, { message: 'PREPARATION_OPEN' }];
      const run = { id: randomUUID(), until: Date.now() + wait };
      staged.clear();
      runs.clear();
      runs.set(run.id, run);
      return [201, status(run)];
    },
  };
  return async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://demo.invalid');
    const run = req.method === 'GET' && pathname.startsWith('/harness724/preview130/') && runs.get(pathname.slice(23));
    let answer;
    try {
      answer = run ? [200, status(run)] : await routes[req.method + ' ' + pathname]?.(req, searchParams);
    } catch {
      answer = [400, { message: 'PREVIEW_INVALID' }];
    }
    answer ??= req.method === 'POST' && pathname.startsWith('/harness724/') ? [409, { message: 'DEMO_ONLY' }] : [404, { message: 'PREVIEW_UNKNOWN' }];
    res.writeHead(answer[0], { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Harness724-Demo': 'synthetic',
      ...(req.complete ? {} : { Connection: 'close' }) }).end(JSON.stringify(answer[1]));
  };
}
