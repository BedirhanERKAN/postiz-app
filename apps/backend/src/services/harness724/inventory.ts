import { randomUUID } from 'node:crypto';
import { digest, openDatabase } from './workflow';
import { fold, socialSites } from './discovery';
import type { Found, Reading } from './discovery';
import type { Choice, Prepared } from './composer';

type Scan = {
  profile: string; platform: string; parent: string | null; status: Reading['status'];
  total: number | null; gaps: string; attempted: string; succeeded: string | null;
};
type Target = Found & { key: string; profile: string; platform: string; parent: string; first: string; last: string };
type Alias = { alias: string; name: string; brand: string };
type Decision = { key: string; brand: string; status: 'CONFIRMED' | 'REJECTED' };
type Association = { draft: string; key: string; brand: string; revision: string };
type Preparation = { id: string; key: string; label: string; target: string; profile: string; platform: string; files: string;
  status: Prepared['status'] | 'RUNNING'; reason: string; tab: Prepared['tab']; at: string };
export type DraftChannel = { id: string; revision: string; provider: string; internalId: string; handle: string | null };

// Reads older than a day need a refresh before anyone decides on them.
const staleMs = 24 * 60 * 60 * 1000;
// Preparing a post needs a target from a read this recent.
const freshMs = 15 * 60 * 1000;
// Longer than the slowest preparation.
const prepareMs = 30 * 60 * 1000;
// Longer than the slowest possible read, so only a crashed one is taken over.
const lockMs = 10 * 60 * 1000;

const words = (value: string) => fold(value).replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
const compact = (value: string) => words(value).join('');
// Words that say where or how official an account is, not which brand it belongs to.
const generic = new Set(['resmi', 'official', 'hesabi', 'sayfasi', 'kanali', 'kanal', 'page', 'channel', 'tr', 'turkiye', 'turkey',
  'tv', 'com', 'as', 'ltd', 'sti', 'inc', 've', 'and']);
const core = (value: string) => words(value).filter(word => !generic.has(word)).join('') || compact(value);

function similarity(a: string, b: string) {
  // "Şube 1" and "Şube 2" are close in spelling and still different places.
  if ((a.match(/\d+/g) ?? []).join() !== (b.match(/\d+/g) ?? []).join() || Math.min(a.length, b.length) < 5) return 0;
  const pairs = (value: string) => Array.from({ length: value.length - 1 }, (_, index) => value.slice(index, index + 2));
  const rest = pairs(b);
  const shared = pairs(a).filter(pair => {
    const index = rest.indexOf(pair);
    if (index >= 0) rest.splice(index, 1);
    return index >= 0;
  }).length;
  return 2 * shared / (a.length + b.length - 2);
}

export function match(target: { label: string; handle: string }, name: string) {
  if (compact(target.label) === compact(name)) return { reason: 'NAME', score: 1 };
  if (target.handle && compact(target.handle) === compact(name)) return { reason: 'HANDLE', score: 0.95 };
  if (core(target.label) === core(name)) return { reason: 'VARIANT', score: 0.9 };
  const close = Math.max(similarity(core(target.label), core(name)), similarity(core(target.handle), core(name)));
  return close >= 0.75 ? { reason: 'FUZZY', score: Math.round(close * 85) / 100 } : null;
}

// Whether the Postiz channel is provably the same account. Names never count.
function identity(target: Found & { platform: string }, channel: Pick<DraftChannel, 'internalId' | 'handle'>) {
  const id = /^id:(.+)$/.exec(target.target)?.[1];
  const shape = (value: string) => /^\d+$/.test(value) ? 'number' : /^UC[\w-]{22}$/.test(value) ? 'channel' : '';
  if (id && id === channel.internalId) return 'ID_MATCH';
  if (id && shape(id) && shape(id) === shape(channel.internalId) && socialSites.get(target.platform)?.sameIds) return 'MISMATCH';
  const handle = channel.handle?.replace(/^@/, '').toLowerCase();
  if (handle && target.handle) return handle === target.handle ? 'HANDLE_MATCH' : 'MISMATCH';
  return 'UNPROVEN';
}

// Everything is keyed by organization, profile, platform, parent and target. Only
// names, public handles and ids are kept, never page text. A confirmed brand is
// a label an operator chose. It does not give anything permission to publish.
export function inventory(file: string, now = () => Date.now()) {
  const db = openDatabase(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_locks (
      org TEXT NOT NULL, profile TEXT NOT NULL, platform TEXT NOT NULL, token TEXT NOT NULL, started INTEGER NOT NULL,
      PRIMARY KEY (org, profile, platform)
    );
    CREATE TABLE IF NOT EXISTS inventory_scans (
      org TEXT NOT NULL, profile TEXT NOT NULL, platform TEXT NOT NULL, parent TEXT, status TEXT NOT NULL,
      total INTEGER, gaps TEXT NOT NULL, attempted TEXT NOT NULL, succeeded TEXT,
      PRIMARY KEY (org, profile, platform)
    );
    CREATE TABLE IF NOT EXISTS inventory_targets (
      key TEXT PRIMARY KEY, org TEXT NOT NULL, profile TEXT NOT NULL, platform TEXT NOT NULL, parent TEXT NOT NULL,
      target TEXT NOT NULL, label TEXT NOT NULL, handle TEXT NOT NULL, first TEXT NOT NULL, last TEXT NOT NULL,
      UNIQUE (org, profile, platform, parent, target)
    );
    CREATE TABLE IF NOT EXISTS inventory_brands (id TEXT PRIMARY KEY, org TEXT NOT NULL, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS inventory_aliases (
      org TEXT NOT NULL, alias TEXT NOT NULL, name TEXT NOT NULL, brand TEXT NOT NULL, PRIMARY KEY (org, alias)
    );
    CREATE TABLE IF NOT EXISTS inventory_decisions (
      org TEXT NOT NULL, key TEXT NOT NULL, brand TEXT NOT NULL, status TEXT NOT NULL,
      operator TEXT NOT NULL, decided TEXT NOT NULL, PRIMARY KEY (org, key, brand)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inventory_one_brand ON inventory_decisions (org, key) WHERE status = 'CONFIRMED';
    CREATE TABLE IF NOT EXISTS inventory_drafts (
      org TEXT NOT NULL, draft TEXT NOT NULL, key TEXT NOT NULL, brand TEXT NOT NULL, revision TEXT NOT NULL,
      operator TEXT NOT NULL, decided TEXT NOT NULL, PRIMARY KEY (org, draft)
    );
    CREATE TABLE IF NOT EXISTS inventory_preparations (
      id TEXT PRIMARY KEY, org TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, target TEXT NOT NULL,
      profile TEXT NOT NULL, platform TEXT NOT NULL, files TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL,
      tab TEXT NOT NULL, operator TEXT NOT NULL, at TEXT NOT NULL, cleared TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inventory_one_preparation ON inventory_preparations (org, platform, target)
      WHERE cleared IS NULL AND status IN ('RUNNING', 'REVIEW', 'PREPARED');
  `);
  const time = () => new Date(now()).toISOString();
  function atomic<T>(operation: () => T) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function read(org: string) {
    const scans = db.prepare('SELECT * FROM inventory_scans WHERE org = ? ORDER BY profile, platform').all(org) as Scan[];
    const targets = db.prepare('SELECT * FROM inventory_targets WHERE org = ? ORDER BY profile, platform, label, target').all(org) as Target[];
    const brands = db.prepare('SELECT id, name FROM inventory_brands WHERE org = ? ORDER BY name').all(org) as { id: string; name: string }[];
    const aliases = db.prepare('SELECT alias, name, brand FROM inventory_aliases WHERE org = ? ORDER BY name').all(org) as Alias[];
    const decisions = db.prepare('SELECT key, brand, status FROM inventory_decisions WHERE org = ?').all(org) as Decision[];
    const confirmed = new Map(decisions.filter(item => item.status === 'CONFIRMED').map(item => [item.key, item.brand]));
    const rejected = new Set(decisions.filter(item => item.status === 'REJECTED').map(item => item.key + item.brand));

    const rows = targets.map(target => {
      const scan = scans.find(item => item.profile === target.profile && item.platform === target.platform);
      const seen = scan && scan.parent === target.parent && scan.succeeded === target.last;
      const state = !seen ? 'NOT_SEEN' : scan.status === 'BLOCKED' || now() - Date.parse(target.last) > staleMs ? 'STALE' : 'SEEN';
      const suggestions = brands.flatMap(brand => {
        if (rejected.has(target.key + brand.id)) return [];
        const best = aliases.filter(item => item.brand === brand.id).flatMap(item => {
          const result = match(target, item.name);
          return result ? [{ ...result, reason: result.reason === 'NAME' && item.name !== brand.name ? 'ALIAS' : result.reason }] : [];
        }).sort((a, b) => b.score - a.score)[0];
        return best ? [{ brand: brand.id, name: brand.name, ...best }] : [];
      }).sort((a, b) => b.score - a.score).slice(0, 3);
      const warnings: string[] = [];
      if (targets.some(item => item.platform === target.platform && item.target !== target.target &&
        compact(item.label) === compact(target.label))) warnings.push('DUPLICATE_LABEL');
      // Two brands within a small margin fit equally well, for example one by name and one by handle.
      if (suggestions.length > 1 && suggestions[0].score - suggestions[1].score < 0.06) warnings.push('BRAND_COLLISION');
      const { key, profile, platform, label, handle, last } = target;
      return { key, profile, platform, label, handle, target: target.target, last, state,
        brand: confirmed.get(key) ?? null, suggestions, warnings };
    });
    return { scans, brands, aliases, rows };
  }

  function known(org: string, key: string) {
    const { rows } = read(org);
    const target = rows.find(item => item.key === key);
    if (!target) throw new Error('TARGET_UNKNOWN');
    return { target, rows };
  }
  function decide(org: string, key: string, brand: string, status: Decision['status'], operator: string) {
    if (!db.prepare('SELECT id FROM inventory_brands WHERE org = ? AND id = ?').get(org, brand)) throw new Error('BRAND_UNKNOWN');
    db.prepare(`
      INSERT INTO inventory_decisions VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (org, key, brand) DO UPDATE SET status = excluded.status, operator = excluded.operator, decided = excluded.decided
    `).run(org, key, brand, status, operator, time());
  }

  return {
    close: () => db.close(),
    // One read at a time for each organization, profile and platform.
    begin(org: string, profile: string, platform: string) {
      const token = randomUUID();
      const { changes } = db.prepare(`
        INSERT INTO inventory_locks VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (org, profile, platform) DO UPDATE SET token = excluded.token, started = excluded.started
          WHERE inventory_locks.started < ?
      `).run(org, profile, platform, token, now(), now() - lockMs);
      if (!changes) throw new Error('REFRESH_RUNNING');
      return token;
    },
    release(token: string) {
      db.prepare("UPDATE inventory_locks SET token = '', started = 0 WHERE token = ?").run(token);
    },
    save: (org: string, profile: string, platform: string, token: string, reading: Reading) => atomic(() => {
      // A read that was taken over must not replace the newer one.
      if (!db.prepare('SELECT token FROM inventory_locks WHERE token = ?').get(token)) throw new Error('REFRESH_RUNNING');
      const at = time();
      const gaps = JSON.stringify(reading.gaps);
      if (reading.status === 'BLOCKED' || !reading.parent) {
        // Nothing was read, so earlier targets stay and are shown as stale.
        db.prepare(`
          INSERT INTO inventory_scans (org, profile, platform, status, gaps, attempted) VALUES (?, ?, ?, 'BLOCKED', ?, ?)
          ON CONFLICT (org, profile, platform) DO UPDATE SET status = 'BLOCKED', gaps = excluded.gaps, attempted = excluded.attempted
        `).run(org, profile, platform, gaps, at);
        return;
      }
      db.prepare(`
        INSERT INTO inventory_scans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (org, profile, platform) DO UPDATE SET parent = excluded.parent, status = excluded.status, total = excluded.total,
          gaps = excluded.gaps, attempted = excluded.attempted, succeeded = excluded.succeeded
      `).run(org, profile, platform, reading.parent, reading.status, reading.total as number, gaps, at, at);
      const insert = db.prepare(`
        INSERT INTO inventory_targets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (key) DO UPDATE SET label = excluded.label, handle = excluded.handle, last = excluded.last
      `);
      for (const { target, label, handle } of reading.targets) {
        insert.run(digest(JSON.stringify([org, profile, platform, reading.parent, target])),
          org, profile, platform, reading.parent, target, label, handle, at, at);
      }
    }),
    addBrand: (org: string, name: string, aliases: string[]) => atomic(() => {
      const names = [name, ...aliases].map(item => item.replace(/\s+/g, ' ').trim());
      if (names.length > 20 || names.some(item => item.length > 100 || !compact(item))) throw new Error('BRAND_INVALID');
      const owner = (value: string) => (db.prepare('SELECT brand FROM inventory_aliases WHERE org = ? AND alias = ?')
        .get(org, compact(value)) as { brand: string } | undefined)?.brand;
      // An existing name gets the new aliases. A name can never point at two brands.
      const id = owner(names[0]) ?? randomUUID();
      if (names.some(item => (owner(item) ?? id) !== id)) throw new Error('ALIAS_IN_USE');
      db.prepare('INSERT OR IGNORE INTO inventory_brands VALUES (?, ?, ?)').run(id, org, names[0]);
      for (const item of names) db.prepare('INSERT OR IGNORE INTO inventory_aliases VALUES (?, ?, ?, ?)').run(org, compact(item), item, id);
    }),
    confirm: (org: string, key: string, brand: string, operator: string, checked: boolean) => atomic(() => {
      const { target, rows } = known(org, key);
      if (target.state !== 'SEEN') throw new Error('TARGET_STALE');
      if (target.brand && target.brand !== brand) throw new Error('TARGET_HAS_BRAND');
      // A second account of the brand on the same platform is worth another look too.
      const taken = rows.some(item => item.brand === brand && item.platform === target.platform && item.target !== target.target);
      if ((target.warnings.length || taken) && !checked) throw new Error('AMBIGUOUS_TARGET');
      decide(org, key, brand, 'CONFIRMED', operator);
    }),
    reject: (org: string, key: string, brand: string, operator: string) => atomic(() => {
      known(org, key);
      decide(org, key, brand, 'REJECTED', operator);
    }),
    // Records where a draft is meant to go. Publishing still needs its own checks.
    associate: (org: string, draft: DraftChannel, key: string, operator: string) => atomic(() => {
      const { target } = known(org, key);
      if (!socialSites.get(target.platform)?.providers.includes(draft.provider)) throw new Error('PLATFORM_MISMATCH');
      if (!target.brand) throw new Error('TARGET_UNCONFIRMED');
      if (target.state !== 'SEEN') throw new Error('TARGET_STALE');
      if (identity(target, draft) === 'MISMATCH') throw new Error('CHANNEL_MISMATCH');
      db.prepare(`
        INSERT INTO inventory_drafts VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (org, draft) DO UPDATE SET key = excluded.key, brand = excluded.brand, revision = excluded.revision,
          operator = excluded.operator, decided = excluded.decided
      `).run(org, draft.id, key, target.brand, draft.revision, operator, time());
    }),
    // The account of a Postiz channel for a preview: read recently in this profile, and provably the same one.
    channelTarget(org: string, profile: string, id: string, channel: Pick<DraftChannel, 'provider' | 'internalId' | 'handle'>) {
      const rows = read(org).rows.filter(row => row.profile === profile && row.target === id);
      if (!rows.length) throw new Error('TARGET_UNKNOWN');
      const own = rows.filter(row => socialSites.get(row.platform)?.providers.includes(channel.provider));
      if (!own.length) throw new Error('PLATFORM_MISMATCH');
      const target = own.find(row => row.state === 'SEEN' && now() - Date.parse(row.last) <= freshMs);
      if (!target) throw new Error('TARGET_STALE');
      const proof = identity(target, channel);
      if (proof === 'MISMATCH') throw new Error('CHANNEL_MISMATCH');
      if (proof === 'UNPROVEN') throw new Error('CHANNEL_UNPROVEN');
      return target;
    },
    // The person names the exact id they compared. A preparation is stored before the browser is
    // used, and one whose outcome is open blocks the same account in every profile until the person has reviewed it.
    reserve: (org: string, key: string, id: string, files: Choice[], operator: string) => atomic(() => {
      const { target } = known(org, key);
      if (!socialSites.get(target.platform)?.home) throw new Error('PLATFORM_MISMATCH');
      if (target.target !== id) throw new Error('TARGET_CHANGED');
      if (target.state !== 'SEEN' || now() - Date.parse(target.last) > freshMs) throw new Error('TARGET_STALE');
      if (db.prepare("SELECT id FROM inventory_preparations WHERE org = ? AND platform = ? AND target = ? AND cleared IS NULL AND status IN ('RUNNING', 'REVIEW', 'PREPARED')")
        .get(org, target.platform, target.target)) throw new Error('PREPARATION_OPEN');
      const run = randomUUID();
      db.prepare(`
        INSERT INTO inventory_preparations (id, org, key, label, target, profile, platform, files, status, reason, tab, operator, at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RUNNING', 'OUTCOME_UNCERTAIN', 'OPEN', ?, ?)
      `).run(run, org, key, target.label, target.target, target.profile, target.platform, JSON.stringify(files.map(file => file.name)), operator, time());
      return { run, target };
    }),
    // An account the owner typed. Its proof is the signed-in account that the site shows during the run.
    reserveEntered: (org: string, profile: string, platform: string, handle: string, files: Choice[], operator: string) => atomic(() => {
      const target = { platform, profile, target: 'handle:' + handle, handle, label: handle };
      if (db.prepare("SELECT id FROM inventory_preparations WHERE org = ? AND platform = ? AND target = ? AND cleared IS NULL AND status IN ('RUNNING', 'REVIEW', 'PREPARED')")
        .get(org, platform, target.target)) throw new Error('PREPARATION_OPEN');
      const run = randomUUID();
      db.prepare(`
        INSERT INTO inventory_preparations (id, org, key, label, target, profile, platform, files, status, reason, tab, operator, at)
        VALUES (?, ?, '', ?, ?, ?, ?, ?, 'RUNNING', 'OUTCOME_UNCERTAIN', 'OPEN', ?, ?)
      `).run(run, org, handle, target.target, profile, platform, JSON.stringify(files.map(file => file.name)), operator, time());
      return { run, target };
    }),
    settle(run: string, { status, reason, tab }: Prepared) {
      db.prepare("UPDATE inventory_preparations SET status = ?, reason = ?, tab = ? WHERE id = ? AND status = 'RUNNING'").run(status, reason, tab, run);
    },
    // The row stays as a record. A running one can only be put aside after the longest possible run.
    clear(org: string, run: string, reviewed: string, operator: string) {
      if (!db.prepare(`
        UPDATE inventory_preparations SET cleared = ? WHERE org = ? AND id = ? AND reason = ? AND cleared IS NULL
          AND (status != 'RUNNING' OR at < ?)
      `).run(time() + ' ' + operator, org, run, reviewed, new Date(now() - prepareMs).toISOString()).changes) throw new Error('RESET_REFUSED');
    },
    view(org: string, drafts: DraftChannel[]) {
      const { scans, brands, aliases, rows } = read(org);
      const loose = new Map<string, typeof rows>();
      for (const row of rows) {
        if (row.state !== 'SEEN' || row.brand || row.suggestions.length) continue;
        loose.set(core(row.label), [...loose.get(core(row.label)) ?? [], row]);
      }
      const saved = db.prepare('SELECT draft, key, brand, revision FROM inventory_drafts WHERE org = ?').all(org) as Association[];
      return {
        scans: scans.map(({ profile, platform, status, total, gaps, attempted, succeeded }) => ({
          profile, platform, status, total, attempted, succeeded, gaps: JSON.parse(gaps) as string[],
          stale: rows.some(row => row.profile === profile && row.platform === platform && row.state === 'STALE'),
          observed: rows.filter(row => row.profile === profile && row.platform === platform && row.state !== 'NOT_SEEN').length,
        })),
        targets: rows.map(row => ({ ...row, preparable: row.state === 'SEEN' && now() - Date.parse(row.last) <= freshMs &&
          Boolean(socialSites.get(row.platform)?.home?.(row.target)) })),
        preparations: (db.prepare(`
          SELECT id, key, label, target, profile, platform, files, status, reason, tab, at FROM inventory_preparations
          WHERE org = ? AND cleared IS NULL ORDER BY at DESC
        `).all(org) as Preparation[])
          // An open one always stays visible, because it blocks its account until it is cleared.
          .filter((row, index) => index < 20 || ['RUNNING', 'REVIEW', 'PREPARED'].includes(row.status)).map(row => ({ ...row, files: JSON.parse(row.files) as string[] })),
        brands: brands.map(brand => ({ ...brand,
          aliases: aliases.filter(item => item.brand === brand.id && item.name !== brand.name).map(item => item.name) })),
        // Names that agree on two or more platforms and have no brand yet.
        groups: [...loose.values()].filter(group => new Set(group.map(row => row.platform)).size > 1).map(group => ({
          // A display name reads better than a handle, and the shortest one has the fewest extra words.
          name: group.map(row => row.label).sort((a, b) => Number(a === a.toLowerCase()) - Number(b === b.toLowerCase()) || a.length - b.length)[0],
          platforms: [...new Set(group.map(row => row.platform))].sort(), count: group.length,
        })),
        associations: drafts.flatMap(draft => {
          const item = saved.find(row => row.draft === draft.id);
          const target = item && rows.find(row => row.key === item.key);
          if (!item || !target) return [];
          const proof = identity(target, draft);
          return [{ draft: draft.id, key: item.key, identity: proof, authorized: false as const,
            problem: item.revision !== draft.revision ? 'DRAFT_CHANGED' : target.brand !== item.brand ? 'BRAND_CHANGED'
              : target.state !== 'SEEN' ? 'TARGET_STALE' : proof === 'MISMATCH' ? 'CHANNEL_MISMATCH' : null }];
        }),
      };
    },
  };
}
