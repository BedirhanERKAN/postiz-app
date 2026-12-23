import { createHash } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { mkdirSync, lstatSync } from 'node:fs';
type DatabaseSync = {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): {
    get(...args: unknown[]): Record<string, string> | undefined;
    all(...args: unknown[]): Record<string, unknown>[];
    run(...args: unknown[]): unknown;
  };
};

export const providers = new Set(
  'bluesky devto discord dribbble facebook wrapcast gmb hashnode instagram instagram-standalone kick lemmy linkedin linkedin-page listmonk mastodon mastodon-custom medium mewe moltbook nostr pinterest reddit skool slack telegram threads tiktok-business tiktok tumblr twitch vk whop wordpress x youtube'.split(
    ' '
  )
);
export type Item = {
  org: string;
  user: string;
  channel: string;
  provider: string;
  due: number;
  text: string;
  tags: string[];
  media: string[];
  settings: Record<string, unknown>;
};
export function plan(org: string, user: string, body: any, now = Date.now()) {
  if (
    !org ||
    !user ||
    !['now', 'schedule'].includes(body.type) ||
    !Array.isArray(body.posts) ||
    !body.posts.length ||
    body.posts.length > 100 ||
    body.inter ||
    body.repeat
  )
    throw Error('INVALID_BATCH');
  return body.posts.map((p: any) => {
    const provider = p.settings?.__type,
      channel = p.integration?.id;
    const due = body.type === 'now' ? now : Date.parse(p.date || body.date);
    if (
      !Number.isSafeInteger(due) ||
      !providers.has(provider) ||
      typeof channel !== 'string' ||
      !channel ||
      p.value?.length !== 1 ||
      p.automationId
    )
      throw Error('UNSUPPORTED_TARGET');
    const v = p.value[0],
      text = v.content ?? '',
      media = (v.image ?? []).map((m: any) => m.id);
    if (
      typeof text !== 'string' ||
      (!text.trim() && !media.length) ||
      media.some((id: any) => typeof id !== 'string' || !id) ||
      new Set(media).size !== media.length
    )
      throw Error('INVALID_CONTENT');
    const tags = Array.from(new Set(text.match(/#[\p{L}\p{N}_]+/gu) ?? []));
    const job: Item = {
      org,
      user,
      channel,
      provider,
      due,
      text,
      tags,
      media,
      settings: p.settings,
    };
    const id = createHash('sha256')
      .update(
        JSON.stringify({
          ...job,
          settings: undefined,
          due: body.type === 'now' ? 'now' : due,
        })
      )
      .digest('hex');
    return { id, job };
  }) as { id: string; job: Item }[];
}
export function queue(root: string) {
  if (!isAbsolute(root)) throw Error('NO_PRIVATE_STORAGE');
  const dir = join(root, 'delivery724');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.mode & 63 || info.uid !== process.getuid?.())
    throw Error('NOT_PRIVATE');
  const db: DatabaseSync = new (require('node:sqlite').DatabaseSync)(
    join(dir, 'jobs.db')
  );
  db.exec(
    'PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,due INTEGER,body TEXT,state TEXT,ref TEXT)'
  );
  return {
    close: () => db.close(),
    add(batch: ReturnType<typeof plan>) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const insert = db.prepare(
          "INSERT OR IGNORE INTO jobs VALUES(?,?,?,'WAITING',NULL)"
        );
        const result = batch.map(({ id, job }) => {
          insert.run(id, job.due, JSON.stringify(job));
          return {
            postId: id,
            integration: job.channel,
            previewOnly: true,
            state: db.prepare('SELECT state FROM jobs WHERE id=?').get(id)!
              .state,
          };
        });
        db.exec('COMMIT');
        return result;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    async step(
      start: (job: Item) => Promise<string>,
      check: (job: Item, ref: string) => Promise<string>,
      now = Date.now()
    ) {
      const active = db
        .prepare("SELECT * FROM jobs WHERE state='CHECKING' LIMIT 1")
        .get();
      if (active) {
        const state = await check(
          JSON.parse(String(active.body)),
          String(active.ref)
        );
        if (!['WAITING', 'RUNNING'].includes(state))
          db.prepare(
            "UPDATE jobs SET state=? WHERE id=? AND state='CHECKING'"
          ).run(state === 'VERIFIED' ? 'MEDIA_CONFIRMED' : 'REVIEW', active.id);
        return;
      }
      const row = db
        .prepare(
          "UPDATE jobs SET state='CLAIMED' WHERE id=(SELECT id FROM jobs WHERE state='WAITING' AND due<=? ORDER BY due,rowid LIMIT 1) AND NOT EXISTS(SELECT 1 FROM jobs WHERE state IN ('CLAIMED','CHECKING')) RETURNING *"
        )
        .get(now);
      if (!row) return;
      try {
        const ref = await start(JSON.parse(String(row.body)));
        if (!ref) throw Error('EMPTY_REFERENCE');
        db.prepare("UPDATE jobs SET state='CHECKING',ref=? WHERE id=?").run(
          ref,
          row.id
        );
      } catch (e) {
        db.prepare('UPDATE jobs SET state=? WHERE id=?').run(
          e instanceof Error && e.message === 'ADAPTER_REQUIRED'
            ? 'ADAPTER_REQUIRED'
            : 'REVIEW',
          row.id
        );
      }
    },
    list(org: string, user: string) {
      return db
        .prepare(
          "SELECT id,due,state,ref,json_extract(body,'$.provider') provider FROM jobs WHERE json_extract(body,'$.org')=? AND json_extract(body,'$.user')=? ORDER BY rowid DESC LIMIT 100"
        )
        .all(org, user);
    },
  };
}
