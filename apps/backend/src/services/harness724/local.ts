import { randomUUID } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { mkdir, open, readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { validateMedia } from './media';
import { archived, digest, keyFor, openDatabase, ownedTab, profiles, receive, rehearsalLimits } from './workflow';
import type { Limits, Mcp, Media } from './workflow';

// The only pages this workflow opens, and the media each one takes.
export const sites = new Map([
  ['instagram', { url: 'https://www.instagram.com/', types: ['image/png', 'image/jpeg', 'video/mp4'], files: 10 }],
  ['tiktok', { url: 'https://www.tiktok.com/tiktokstudio/upload', types: ['video/mp4'], files: 1 }],
]);

export function siteAccepts(provider: string, media: { type: string }[]) {
  const site = sites.get(provider);
  return Boolean(site) && media.length > 0 && media.length <= site!.files &&
    media.every(item => site!.types.includes(item.type));
}

export const localLimits: Limits = {
  bytes: 256 * 1024 * 1024,
  types: new Map([
    ...rehearsalLimits.types,
    ['image/jpeg', header => header.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))],
  ]),
};
// Counts every file kept for a draft, including interrupted transfers.
const maxKept = 20;
const extensions: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'video/mp4': 'mp4' };
// Outcomes recorded before the operator was given any file to post.
const beforeHandoff = ['SITE_POLICY_DENIED', 'TAB_UNVERIFIED'];
export const policyCodes = ['DOMAIN_DENIED', 'READ_ONLY', 'PROFILE_DISABLED'];

export type LocalJob = {
  org: string; draft: string; integration: string; revision: string; provider: string;
  account: string; profile: string; content: string; files: string[];
};
type Staged = Media & { path: string };
type LocalRun = {
  key: string; profile: string; fingerprint: string; files: string;
  status: 'REVIEW' | 'HANDOFF'; reason: string;
};

export function privateFolder(directory: string) {
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) throw new Error('HANDOFF_DIRECTORY');
}

export const mediaName = (item: Media) => item.sha256 + '.' + extensions[item.type];

// Writes a transfer to a new private file. It gets its final name only once the digest and content are valid.
export async function saveMedia(folder: string, expected: Media, chunks: AsyncIterable<Buffer>, limits: Limits) {
  const part = join(folder, randomUUID() + '.part');
  const path = join(folder, mediaName(expected));
  const target = await open(part, 'wx', 0o600);
  try {
    async function* saved() {
      for await (const chunk of chunks) {
        await target.writeFile(chunk);
        yield chunk;
      }
    }
    await receive(saved(), expected, () => {}, limits);
    await target.sync();
  } finally {
    await target.close();
  }
  await validateMedia(expected.type, part);
  await rename(part, path);
  return path;
}

// Stages owner-selected bytes for the native file picker and keeps local runs
// apart from the synthetic ledger. Nothing here can record a verified post.
export function handoffs(file: string, directory: string) {
  privateFolder(directory);
  const db = openDatabase(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_runs (
      key TEXT PRIMARY KEY, profile TEXT NOT NULL, fingerprint TEXT NOT NULL,
      files TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_files (
      key TEXT NOT NULL, sha256 TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
      path TEXT NOT NULL, PRIMARY KEY (key, sha256)
    );
  `);
  const get = (key: string) => db.prepare('SELECT * FROM local_runs WHERE key = ?').get(key) as LocalRun | undefined;
  const set = (key: string, reason: string) => {
    db.prepare("UPDATE local_runs SET status = 'HANDOFF', reason = ? WHERE key = ?").run(reason, key);
    return get(key)!;
  };

  return {
    close: () => db.close(),
    status: (org: string, draft: string) => get(keyFor(org, draft)),
    async stage(org: string, draft: string, expected: Media, chunks: AsyncIterable<Buffer>) {
      const key = keyFor(org, draft);
      if (get(key)) throw new Error('DRAFT_ALREADY_RESERVED');
      if (!localLimits.types.has(expected.type) || !/^[a-f0-9]{64}$/.test(expected.sha256)) throw new Error('MEDIA_INVALID');
      const folder = join(directory, key);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      if ((await readdir(folder)).length >= maxKept) throw new Error('MEDIA_LIMIT');
      const path = await saveMedia(folder, expected, chunks, localLimits);
      db.prepare('INSERT OR IGNORE INTO local_files VALUES (?, ?, ?, ?, ?)')
        .run(key, expected.sha256, expected.type, expected.size, path);
    },
    // An uncertain tab, or files already handed over for posting, can never be reset.
    reset(org: string, draft: string, operator: string, reviewed: string) {
      const key = keyFor(org, draft);
      if (!beforeHandoff.includes(reviewed) ||
        !db.prepare("UPDATE local_runs SET key = ? WHERE key = ? AND status = 'HANDOFF' AND reason = ?")
          .run(archived(key, operator), key, reviewed).changes) throw new Error('RESET_REFUSED');
    },
    async run(job: LocalJob, call: Mcp) {
      const key = keyFor(job.org, job.draft);
      const fingerprint = digest(JSON.stringify([
        job.integration, job.revision, job.provider, job.account, job.profile, job.content, job.files,
      ]));
      const reserved = () => {
        const previous = get(key);
        if (previous && previous.fingerprint !== fingerprint) throw new Error('DRAFT_ALREADY_RESERVED');
        return previous;
      };
      const previous = reserved();
      if (previous) return previous;

      const staged = db.prepare('SELECT type, size, sha256, path FROM local_files WHERE key = ?').all(key) as Staged[];
      const files = staged.filter(item => job.files.includes(item.sha256))
        .sort((a, b) => job.files.indexOf(a.sha256) - job.files.indexOf(b.sha256));
      if (files.length !== job.files.length || !siteAccepts(job.provider, files)) throw new Error('MEDIA_INVALID');
      // Measure the bytes on disk again: this is what the operator will pick.
      for (const item of files) {
        const source = await open(item.path, constants.O_RDONLY | constants.O_NOFOLLOW)
          .catch(() => { throw new Error('MEDIA_INVALID'); });
        try {
          await receive(source.createReadStream({ autoClose: false }), item, () => {}, localLimits);
        } finally {
          await source.close();
        }
      }
      if (!(await profiles(call)).includes(job.profile)) throw new Error('PROFILE_UNAVAILABLE');

      // Reserve before the first browser action. An unknown outcome is never replayed.
      const inserted = db.prepare("INSERT OR IGNORE INTO local_runs VALUES (?, ?, ?, ?, 'REVIEW', 'TAB_OUTCOME_UNCERTAIN')")
        .run(key, job.profile, fingerprint, JSON.stringify(files));
      if (!inserted.changes) return reserved()!;

      const { url } = sites.get(job.provider)!;
      try {
        const opened = await call('new_tab', { profile: job.profile, url, active: false });
        const tab = ownedTab(opened, job.profile);
        // get_state returns the address and ownership without reading the page.
        const state = await call('get_state', { profile: job.profile, tabId: tab.tabId });
        const current = ownedTab(state, job.profile);
        const { origin } = new URL(url);
        if (current.tabId !== tab.tabId || current.browserId !== tab.browserId || current.connectionId !== tab.connectionId ||
          [opened.url, state.url].some(value => new URL(String(value)).origin !== origin)) return set(key, 'TAB_UNVERIFIED');
        // Harness leaves file inputs to the person at the Mac.
        return set(key, 'NATIVE_FILE_REQUIRED');
      } catch (error) {
        return policyCodes.includes((error as { code?: string }).code ?? '') ? set(key, 'SITE_POLICY_DENIED') : get(key)!;
      }
    },
  };
}

// Harness reports no account, upload or publication proof, and Postiz has no
// independent source for them here, so none of these can be anything else.
export function publicHandoff(run?: LocalRun) {
  if (!run) return null;
  const { status, reason, profile } = run;
  return { status, reason, profile, resettable: beforeHandoff.includes(reason),
    files: reason === 'NATIVE_FILE_REQUIRED' ? JSON.parse(run.files) as Staged[] : [],
    verification: { account: 'UNVERIFIED', media: 'UNVERIFIED', permalink: 'UNVERIFIED' } as const };
}
