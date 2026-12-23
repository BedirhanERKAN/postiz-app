import { mkdirSync } from 'node:fs';
import { readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { countLength } from '../../../../../libraries/helpers/src/utils/count.length';
import { choices } from './composer';
import type { Choice } from './composer';
import { mediaName, privateFolder } from './local';
import { measured } from './preview130';
import { digest, openDatabase } from './workflow';

// The targets of the panel, with the Postiz channel types that stand for an account there and what one post may hold.
export type Target = { providers: string[]; text: number; title?: number; audience?: boolean; media: 'optional' | 'required'; types: string[] };
const image = 'image/png', video = 'video/mp4';
export const finalTargets = new Map<string, Target>([
  ['instagram', { providers: ['instagram', 'instagram-standalone'], text: 2200, media: 'required', types: [image, video] }],
  ['facebook', { providers: ['facebook'], text: 2200, media: 'required', types: [image, video] }],
  ['linkedin', { providers: ['linkedin', 'linkedin-page'], text: 2000, media: 'optional', types: [image, video] }],
  ['x', { providers: ['x'], text: 280, media: 'optional', types: [image, video] }],
  ['youtube', { providers: ['youtube'], text: 2000, title: 100, audience: true, media: 'required', types: [video] }],
  ['tiktok', { providers: ['tiktok', 'tiktok-business'], text: 2000, media: 'required', types: [video] }],
]);

export type FinalPost = { integration: string; platform: string; profile: string; target: string; text: string; title: string; kids: boolean | null; files: Choice[] };
type Row = { id: string; due: number; body: string; state: string; reason: string | null; ref: string | null };
type Outcome = { status: string; reason?: string; draft?: string };

// Waiting this long after its time, a job is not started by surprise any more.
export const lateMs = 15 * 60 * 1000;
export const aheadMs = 30 * 24 * 60 * 60 * 1000;
const claimMs = 2 * 60 * 1000;
const followMs = 45 * 60 * 1000;
const maxWaiting = 60;
const maxMedia = 200;
// Nothing was handed over yet when these come, so the job may simply wait on.
const notYet = ['BRIDGE_NOT_RUNNING', 'PREPARATION_OPEN', 'FINAL_SUPPORT_UNKNOWN'];

export function finalPosts(value: unknown): FinalPost[] {
  if (!Array.isArray(value) || !value.length || value.length > finalTargets.size) throw new Error('POST_INVALID');
  const posts = value.map((item): FinalPost => {
    const { integration, platform, profile, target, text, title, kids = null, files } = (item ?? {}) as Record<string, unknown>;
    const rules = typeof platform === 'string' ? finalTargets.get(platform) : undefined;
    const plain = (field: unknown, bytes: number): field is string => typeof field === 'string' && Buffer.byteLength(field) <= bytes && !/[\0-\x08\x0b-\x1f\x7f]/.test(field);
    if (!rules || typeof integration !== 'string' || !integration || typeof profile !== 'string' || !profile || profile.length > 60 || typeof target !== 'string' ||
      !plain(text, 12000) || !plain(title, 400) || !Array.isArray(files) || files.length > 1) throw new Error('POST_INVALID');
    if (countLength(platform as string, text) > rules.text || title.length > (rules.title ?? 0)) throw new Error('TEXT_TOO_LONG');
    // Whether a video is made for children is the owner's declaration, so it has no default.
    if (kids !== null && kids !== true && kids !== false) throw new Error('POST_INVALID');
    if (rules.audience ? kids === null : kids !== null) throw new Error('AUDIENCE_REQUIRED');
    if (rules.title && !title.trim()) throw new Error('TITLE_REQUIRED');
    if (!files.length && (rules.media === 'required' || !text.trim())) throw new Error('MEDIA_REQUIRED');
    const chosen = files.length ? choices(files) : [];
    if (chosen.some(file => !rules.types.includes(file.type))) throw new Error('MEDIA_UNSUPPORTED');
    return { integration, platform: platform as string, profile, target, text: text.trim(), title: title.trim(), kids: kids as boolean | null, files: chosen };
  });
  if (new Set(posts.map(item => item.platform)).size !== posts.length) throw new Error('POST_INVALID');
  return posts;
}

// Previews that wait for their time, in a database and media folder of their own. It never touches Postiz's posts, queue or
// workflows, and test accounts never share a folder with real ones. A job is started at most once.
export function schedule(directory: string, test: boolean) {
  privateFolder(directory);
  const root = join(directory, test ? 'final724.test' : 'final724');
  const media = join(root, 'media');
  mkdirSync(media, { recursive: true, mode: 0o700 });
  privateFolder(root);
  privateFolder(media);
  const db = openDatabase(join(root, 'jobs.sqlite'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS final_jobs (
      id TEXT PRIMARY KEY, org TEXT NOT NULL, operator TEXT NOT NULL, batch TEXT NOT NULL, fingerprint TEXT NOT NULL, due INTEGER NOT NULL,
      body TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, ref TEXT, claimed INTEGER, finished INTEGER, draft TEXT
    );
  `);
  const settle = (id: string, state: string, reason: string | null, now: number, draft: string | null = null) =>
    db.prepare("UPDATE final_jobs SET state = ?, reason = ?, finished = ?, draft = ? WHERE id = ? AND state IN ('CLAIMED', 'CHECKING')").run(state, reason, now, draft, id);
  const busy = () => db.prepare("SELECT * FROM final_jobs WHERE state IN ('CLAIMED', 'CHECKING')").all().length > 0;

  return {
    close: () => db.close(),
    busy,
    // Takes the handed-over files into this folder first, so a job never waits for a file that is not there.
    async add(org: string, operator: string, batch: string, due: number, posts: FinalPost[], staged: string, now = Date.now()) {
      if (due > now + aheadMs || due < now - 60 * 1000) throw new Error('TIME_INVALID');
      const fingerprint = digest(JSON.stringify([due, posts]));
      const id = (post: FinalPost) => digest(JSON.stringify([org, operator, batch, post.platform]));
      const same = () => {
        const earlier = db.prepare('SELECT fingerprint FROM final_jobs WHERE org = ? AND operator = ? AND batch = ?').all(org, operator, batch) as { fingerprint: string }[];
        if (earlier.some(item => item.fingerprint !== fingerprint)) throw new Error('BATCH_DIFFERENT');
        return earlier.length > 0;
      };
      // The same press twice, for example after a lost answer, is one batch.
      if (same()) return;
      const waiting = db.prepare("SELECT id FROM final_jobs WHERE state = 'WAITING'").all().length;
      if (waiting + posts.length > maxWaiting) throw new Error('SCHEDULE_FULL');
      for (const file of posts.flatMap(post => post.files)) {
        const kept = join(media, mediaName(file));
        const known = await readFile(kept).then(bytes => bytes.length === file.size && digest(bytes) === file.sha256, () => false);
        if (known) continue;
        if ((await readdir(media)).length >= maxMedia) throw new Error('MEDIA_LIMIT');
        const bytes = await measured(staged, file);
        // The transfer moves, so that one copy exists. The owner's own staged file is copied.
        await rename(join(staged, mediaName(file)), kept).catch(async () => {
          await writeFile(kept + '.part', bytes, { mode: 0o600 });
          await rename(kept + '.part', kept);
        });
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!same()) for (const post of posts) {
          db.prepare("INSERT INTO final_jobs (id, org, operator, batch, fingerprint, due, body, state) VALUES (?, ?, ?, ?, ?, ?, ?, 'WAITING')")
            .run(id(post), org, operator, batch, fingerprint, due, JSON.stringify(post));
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    bytes: (file: Choice) => readFile(join(media, mediaName(file))),
    // Returns the running preview, if there is one that has to be told.
    cancel(org: string, operator: string, id: string, now = Date.now()) {
      const { changes } = db.prepare("UPDATE final_jobs SET state = 'CANCELLED', finished = ? WHERE id = ? AND org = ? AND operator = ? AND state = 'WAITING'").run(now, id, org, operator);
      if (changes) return null;
      const row = db.prepare("SELECT * FROM final_jobs WHERE id = ? AND org = ? AND operator = ? AND state = 'CHECKING'").get(id, org, operator) as Row | undefined;
      if (!row?.ref) throw new Error('CANCEL_REFUSED');
      return row.ref;
    },
    list(org: string, operator: string) {
      return (db.prepare('SELECT * FROM final_jobs WHERE org = ? AND operator = ? ORDER BY rowid DESC LIMIT 60').all(org, operator) as (Row & { batch: string; draft: string | null })[])
        .map(({ id, batch, due, body, state, reason, ref, draft }) => {
          const { platform, target, profile, text, title, files } = JSON.parse(body) as FinalPost;
          return { id, batch, due, platform, target, profile, text, title, files: files.map(file => file.name), state, reason, ref, draft, publishLocked: true };
        });
    },
    // One step: follow the open job, then start the next one that is due. An unclear start is never repeated.
    async step(start: (post: FinalPost, who: { org: string; operator: string }) => Promise<string>,
      check: (who: { org: string; operator: string }, ref: string) => Promise<Outcome>, now = Date.now()) {
      db.prepare("UPDATE final_jobs SET state = 'REVIEW', reason = 'INTERRUPTED', finished = ? WHERE state = 'CLAIMED' AND claimed < ?").run(now, now - claimMs);
      // Later ones of a batch wait for the earlier ones, so their patience starts when the one before has ended.
      db.prepare(`UPDATE final_jobs SET state = 'EXPIRED', reason = 'TIME_PASSED', finished = ? WHERE state = 'WAITING' AND due < ? AND NOT EXISTS (
        SELECT 1 FROM final_jobs other WHERE other.batch = final_jobs.batch AND (other.state IN ('CLAIMED', 'CHECKING') OR other.finished > ?))`).run(now, now - lateMs, now - lateMs);
      const open = db.prepare("SELECT * FROM final_jobs WHERE state = 'CHECKING'").all()[0] as (Row & { org: string; operator: string; claimed: number }) | undefined;
      if (open) {
        const outcome = await check({ org: open.org, operator: open.operator }, open.ref!).catch((): Outcome => ({ status: 'UNREADABLE' }));
        if (['WAITING', 'RUNNING', 'UNREADABLE'].includes(outcome.status)) {
          if (now - open.claimed > followMs) settle(open.id, 'REVIEW', 'STATUS_UNREADABLE', now);
          return;
        }
        const state = outcome.status === 'VERIFIED' ? 'FINAL_SHOWN' : outcome.reason === 'ADAPTER_REQUIRED' ? 'ADAPTER_REQUIRED' : outcome.status === 'REFUSED' ? 'REFUSED' : 'REVIEW';
        settle(open.id, state, outcome.reason ?? null, now, outcome.draft ?? null);
      }
      const row = db.prepare(`UPDATE final_jobs SET state = 'CLAIMED', claimed = ? WHERE id = (SELECT id FROM final_jobs WHERE state = 'WAITING' AND due <= ? ORDER BY due, rowid LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM final_jobs WHERE state IN ('CLAIMED', 'CHECKING')) RETURNING *`).all(now, now)[0] as (Row & { org: string; operator: string }) | undefined;
      if (!row) return;
      try {
        const ref = await start(JSON.parse(row.body) as FinalPost, { org: row.org, operator: row.operator });
        db.prepare("UPDATE final_jobs SET state = 'CHECKING', ref = ? WHERE id = ? AND state = 'CLAIMED'").run(ref, row.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        const reason = /^[A-Z][A-Z0-9_]{2,60}$/.test(message) ? message : 'START_UNCERTAIN';
        if (notYet.includes(reason)) db.prepare("UPDATE final_jobs SET state = 'WAITING', reason = ?, claimed = NULL WHERE id = ? AND state = 'CLAIMED'").run(reason, row.id);
        else settle(row.id, reason === 'START_UNCERTAIN' ? 'REVIEW' : 'REFUSED', reason, now);
      }
    },
  };
}
