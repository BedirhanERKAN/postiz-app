import { createHash, randomUUID } from 'node:crypto';
import { validateMedia } from './media';

export const origin = 'https://harness724.invalid';
export type Asset = { type: string; bytes: Buffer };
export type Job = {
  org: string; draft: string; integration: string; revision: string;
  account: string; profile: string; content: string; media: Asset[]; handoff?: boolean;
};
export type Tool = 'health' | 'new_tab' | 'snapshot' | 'get_state' | 'list_tabs' | 'scroll' | 'close_tab' | 'click' | 'upload_file';
export type Mcp = (tool: Tool, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
type Evidence = { account: string; permalink: string; post: string; fingerprint: string };
type Run = {
  key: string; post: string; account: string; fingerprint: string;
  status: 'REVIEW' | 'HANDOFF' | 'VERIFIED_SYNTHETIC';
  reason: string; received: number; total: number;
};
type Statement = {
  run(...args: (string | number)[]): { changes: number | bigint };
  get(...args: string[]): unknown;
  all(...args: (string | number)[]): unknown[];
};
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };

export type Media = { type: string; size: number; sha256: string };
export type Limits = { bytes: number; types: Map<string, (header: Buffer) => boolean> };

export const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export const keyFor = (org: string, draft: string) => digest(JSON.stringify([org, draft]));
const png = Buffer.from('89504e470d0a1a0a', 'hex');
export const rehearsalLimits: Limits = {
  bytes: 20 * 1024 * 1024,
  types: new Map([
    ['image/png', header => header.subarray(0, 8).equals(png)],
    ['video/mp4', header => header.length >= 16 && header.toString('ascii', 4, 8) === 'ftyp'],
  ]),
};
const maxBytes = rehearsalLimits.bytes;
const chunkBytes = 64 * 1024;
// Every progress write is a durable commit, so record it once per MiB and at the end.
const progressBytes = 1024 * 1024;

function validateAsset({ bytes, type }: Asset, limits = rehearsalLimits) {
  if (!limits.types.get(type)?.(bytes) || bytes.length > limits.bytes) throw new Error('MEDIA_INVALID');
}

// The local receiver independently measures the stream and retains no media.
export async function receive(
  chunks: AsyncIterable<Buffer>,
  expected: Media,
  progress: (bytes: number) => void,
  limits = rehearsalLimits
): Promise<Media> {
  if (!Number.isSafeInteger(expected.size) || expected.size < 8 || expected.size > limits.bytes ||
    !limits.types.has(expected.type)) throw new Error('MEDIA_INVALID');
  const hash = createHash('sha256');
  let size = 0;
  let header = Buffer.alloc(0);
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > expected.size) throw new Error('MEDIA_SIZE');
    if (header.length < 16) header = Buffer.concat([header, chunk.subarray(0, 16 - header.length)]);
    hash.update(chunk);
    progress(size);
  }
  validateAsset({ type: expected.type, bytes: header }, limits);
  const sha256 = hash.digest('hex');
  if (size !== expected.size || sha256 !== expected.sha256) throw new Error('MEDIA_CHECKSUM');
  return { type: expected.type, size, sha256 };
}

export async function profiles(call: Mcp): Promise<string[]> {
  const health = await call('health', {});
  const names: unknown = health.profiles;
  if (health.status !== 'ready' || !Array.isArray(names) ||
    names.some(name => typeof name !== 'string' || name.trim() !== name || !name || name.length > 60) ||
    new Set(names).size !== names.length) throw new Error('PROFILE_UNAVAILABLE');
  return names;
}

export function ownedTab(tab: Record<string, unknown>, profile: string) {
  const { tabId, browserId, connectionId } = tab;
  if (tab.owned !== true || tab.profile !== profile || typeof tabId !== 'number' ||
    !Number.isSafeInteger(tabId) || tabId < 1 || typeof browserId !== 'string' || !browserId ||
    typeof connectionId !== 'string' || !connectionId) throw new Error('TAB_BINDING');
  return { tabId, browserId, connectionId };
}

async function bind(job: Job, call: Mcp) {
  if (!(await profiles(call)).includes(job.profile)) throw new Error('PROFILE_UNAVAILABLE');
  const url = origin + '/compose';
  const tab = await call('new_tab', { profile: job.profile, url, active: false });
  const { tabId, browserId, connectionId } = ownedTab(tab, job.profile);
  if (tab.url !== url) throw new Error('TAB_BINDING');
  const page = await call('snapshot', { profile: job.profile, tabId });
  if (page.profile !== job.profile || page.tabId !== tabId || page.browserId !== browserId ||
    page.connectionId !== connectionId || page.url !== url || page.complete !== true ||
    page.verifiedAccount !== job.account) throw new Error('ACCOUNT_OR_TAB_BINDING');
  return page.uploadAllowed === true ? page.verifiedAccount as string : null;
}

export function evidenceMatches(run: Run, evidence: Evidence) {
  return Boolean(evidence) && evidence.account === run.account && evidence.post === run.post &&
    evidence.fingerprint === run.fingerprint && evidence.permalink === origin + '/posts/' + run.post;
}

export function openDatabase(file: string) {
  const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => Database };
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

// A run is reset by moving its row to an archive key, so the record survives and
// the draft becomes free again. The caller adds the conditions that make it safe.
export const archived = (key: string, operator: string) => [key, 'reset', new Date().toISOString(), operator].join(':');

export function ledger(file: string) {
  const db = openDatabase(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS runs (
      key TEXT PRIMARY KEY, post TEXT NOT NULL, account TEXT NOT NULL,
      fingerprint TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL,
      received INTEGER NOT NULL, total INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS receipts (key TEXT PRIMARY KEY, evidence TEXT NOT NULL);
  `);
  const get = (key: string) => db.prepare('SELECT * FROM runs WHERE key = ?').get(key) as Run | undefined;
  const set = (key: string, status: Run['status'], reason: string) =>
    db.prepare("UPDATE runs SET status = ?, reason = ? WHERE key = ? AND status = 'REVIEW'").run(status, reason, key);
  function review(org: string, draft: string) {
    const key = keyFor(org, draft);
    const run = get(key);
    if (run?.status !== 'REVIEW') return run;
    const receipt = db.prepare('SELECT evidence FROM receipts WHERE key = ?').get(key) as { evidence: string } | undefined;
    if (receipt) {
      let evidence: Evidence;
      try {
        evidence = JSON.parse(receipt.evidence);
      } catch {
        return run;
      }
      if (evidenceMatches(run, evidence)) set(key, 'VERIFIED_SYNTHETIC', 'EVIDENCE_MATCHED');
    }
    return get(key);
  }

  return {
    close: () => db.close(),
    status: (org: string, draft: string) => get(keyFor(org, draft)),
    review,
    // Only a handoff recorded before any byte moved. REVIEW and verified runs never qualify.
    reset(org: string, draft: string, operator: string, reviewed: string) {
      const key = keyFor(org, draft);
      const { changes } = db.prepare(`
        UPDATE runs SET key = ? WHERE key = ? AND status = 'HANDOFF' AND reason = ? AND received = 0
          AND NOT EXISTS (SELECT 1 FROM receipts WHERE receipts.key = runs.key)
      `).run(archived(key, operator), key, reviewed);
      if (!changes) throw new Error('RESET_REFUSED');
    },
    async run(job: Job, call: Mcp, afterReceipt = () => {}) {
      const key = keyFor(job.org, job.draft);
      const media = job.media.map(asset => {
        validateAsset(asset);
        return { type: asset.type, size: asset.bytes.length, sha256: digest(asset.bytes) };
      });
      const total = media.reduce((sum, item) => sum + item.size, 0);
      if (total > maxBytes || media.length > 10) throw new Error('MEDIA_INVALID');
      for (const asset of job.media) await validateMedia(asset.type, asset.bytes);
      const fingerprintFor = (account: string, attachments: typeof media) => digest(JSON.stringify([
        job.integration, job.revision, account, job.profile, job.content, attachments, job.handoff,
      ]));
      const fingerprint = fingerprintFor(job.account, media);
      const post = randomUUID();
      const inserted = db.prepare(`
        INSERT OR IGNORE INTO runs VALUES (?, ?, ?, ?, 'REVIEW', 'OUTCOME_PENDING', 0, ?)
      `).run(key, post, job.account, fingerprint, total);
      if (!inserted.changes) {
        const previous = get(key)!;
        if (previous.fingerprint !== fingerprint) throw new Error('DRAFT_ALREADY_RESERVED');
        return previous;
      }

      let observedAccount: string | null;
      try {
        observedAccount = await bind(job, call);
        if (!observedAccount || job.handoff) {
          set(key, 'HANDOFF', job.handoff ? 'MEDIA_OR_PROVIDER_UNSUPPORTED' : 'PROVIDER_UPLOAD_UNAVAILABLE');
          return get(key)!;
        }
      } catch {
        set(key, 'HANDOFF', 'PROFILE_ACCOUNT_OR_TAB_UNVERIFIED');
        return get(key)!;
      }

      try {
        let received = 0;
        const checkedMedia: typeof media = [];
        for (const [index, item] of media.entries()) {
          const bytes = job.media[index].bytes;
          async function* chunks() {
            for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
              yield bytes.subarray(offset, offset + chunkBytes);
              await new Promise(resolve => setImmediate(resolve));
            }
          }
          let saved = 0;
          const checked = await receive(chunks(), item, count => {
            if (count < item.size && count - saved < progressBytes) return;
            saved = count;
            db.prepare('UPDATE runs SET received = ? WHERE key = ?').run(received + count, key);
          });
          checkedMedia.push(checked);
          received += checked.size;
        }
        const evidence: Evidence = {
          account: observedAccount,
          permalink: origin + '/posts/' + post,
          post,
          fingerprint: fingerprintFor(observedAccount, checkedMedia),
        };
        db.prepare('INSERT INTO receipts VALUES (?, ?)').run(key, JSON.stringify(evidence));
        afterReceipt();
        return review(job.org, job.draft)!;
      } catch {
        return get(key)!;
      }
    },
  };
}

export function publicRun(run?: Run) {
  if (!run) return null;
  const { status, reason, received, total } = run;
  return { status, reason, received, total, resettable: status === 'HANDOFF' && received === 0,
    permalink: status === 'VERIFIED_SYNTHETIC' ? origin + '/posts/' + run.post : undefined };
}
