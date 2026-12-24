import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkStaged, choices, maxBytes } from './composer';
import type { Choice } from './composer';
import { clipColors } from './fixtures';
import { mediaName, privateFolder, saveMedia } from './local';
import { validateMedia } from './media';
import { digest, openDatabase, rehearsalLimits } from './workflow';

export type PreviewResult = {
  status: 'WAITING' | 'RUNNING' | 'VERIFIED' | 'REFUSED' | 'FAILED';
  reason?: string; imageVerified?: boolean; videoVerified?: boolean; notice?: string; finalShown?: boolean; draft?: string;
};
// Reading the last screen, and the separate ability to write up to it. The first never stands for the second.
export type FinalSupport = { version: string | null; gateway: boolean | null; extension: boolean | null; composeGateway: boolean | null; composeExtension: boolean | null; reason: string | null };
// Colours that the owner's own page saw in the chosen clip. Harness has to see each of them in the playing preview.
type PreviewFile = Choice & { colors?: string[] };
export type PreviewJob = { org: string; operator: string; integration: string; platform: string; profile: string; account: string; files: PreviewFile[];
  // With a post the bridge goes up to the last screen before publishing, see tools/harness724/preview130/final.mjs.
  post?: { text: string; title: string; label: string; kids: boolean | null } };
type Run = { id: string; files: string; at: string; open: number | null; result: string };
type Status = {
  version: unknown; job: unknown; mock: unknown; updatedAt: unknown; state: string; until: unknown; outcome: unknown; reason: unknown;
  files: { name: string; type: string; attached: string; preview: string; playback: unknown; playbackReason: unknown; discarded: string }[];
  final?: { text: string; screen: string; draft: string };
  cleanup: { tabs: string; lease: string };
};

// One PNG, one MP4, or one of each, as the bridge takes them.
const limits = { ...rehearsalLimits, bytes: maxBytes };
const stagedMs = 10 * 60 * 1000;
// Transfers that never became a preview, interrupted ones included. Nothing here removes a file.
const maxKept = 40;
// The bridge refuses an older request by itself. The margin keeps both sides from deciding at once.
const requestMs = 10 * 60 * 1000 + 15 * 1000;
// The bridge renews its files every five seconds.
const quietMs = 20 * 1000;
const lostMs = 2 * 60 * 1000;
// The bridge asks Browser Assistants every five minutes what it can do.
const supportMs = 11 * 60 * 1000;
const waiting = ['STARTING', 'CHECKING_ACCOUNT', 'AWAITING_APPROVAL'];
const working = ['OPENING', 'ATTACHING', 'WRITING', 'AWAITING_TAB', 'SHOWING', 'DISCARDING', 'CLEANING'];

// The rule of browser_preview_video: two to four colours, each pair clearly different.
function distinct(colors: unknown) {
  if (!Array.isArray(colors) || colors.length < 2 || colors.length > 4 || colors.some(color => typeof color !== 'string' || !/^#[0-9a-f]{6}$/.test(color))) return false;
  const channels = colors.map(color => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16)));
  return channels.every((a, index) => channels.slice(index + 1).every(b => a.some((value, channel) => Math.abs(value - b[channel]) > 80)));
}

export function previewFiles(value: unknown): PreviewFile[] {
  if (!Array.isArray(value) || value.some(file => !limits.types.has(file?.type) ||
    (file.colors !== undefined && (file.type !== 'video/mp4' || !distinct(file.colors)))) ||
    new Set(value.map(file => file.type)).size !== value.length) throw new Error('MEDIA_INVALID');
  return choices(value).map((file, index) => {
    const colors: string[] | undefined = value[index].colors ?? clipColors.get(file.sha256);
    return colors ? { ...file, colors } : file;
  });
}

// One transfer at a time for each person, so the limit cannot be passed by many at once.
const receiving = new Set<string>();
export async function stagePreview(folder: string, expected: Choice, chunks: AsyncIterable<Buffer>) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  privateFolder(folder);
  if (receiving.has(folder)) throw new Error('UPLOAD_RUNNING');
  receiving.add(folder);
  try {
    if ((await readdir(folder)).length >= maxKept) throw new Error('MEDIA_LIMIT');
    await saveMedia(folder, expected, chunks, limits);
  } finally {
    receiving.delete(folder);
  }
}

const openOwn = (path: string) => open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

// Measures a file again and returns those bytes. Without a recent transfer it must be the owner's own staged copy.
export async function measured(folder: string, file: Choice) {
  const source = await openOwn(join(folder, mediaName(file))).catch(() => undefined);
  let bytes: Buffer | undefined;
  try {
    const info = await source?.stat();
    if (info && Date.now() - info.mtimeMs <= stagedMs) {
      if (!info.isFile() || info.size !== file.size) throw new Error('FILE_DIFFERENT');
      bytes = await source!.readFile();
      if (digest(bytes) !== file.sha256) throw new Error('FILE_DIFFERENT');
    }
  } finally {
    await source?.close();
  }
  bytes ??= (await checkStaged([file]))[0];
  await validateMedia(file.type, bytes);
  return bytes;
}

// undefined: there is no such file. null: there is one that cannot be used.
async function readShared(path: string) {
  let source: Awaited<ReturnType<typeof open>>;
  try {
    source = await openOwn(path);
  } catch (error) {
    return (error as { code?: string }).code === 'ENOENT' ? undefined : null;
  }
  try {
    const info = await source.stat();
    if (!info.isFile() || info.uid !== process.getuid?.() || info.size > 64 * 1024) return null;
    const value: unknown = JSON.parse(await source.readFile('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  } finally {
    await source.close();
  }
}

// A time from the future is as unusable as an old one.
const age = (value: unknown, now: number) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Math.abs(now - Date.parse(value)) : Infinity;

// Reads what the bridge reports as the panel's five states. VERIFIED needs every proof. Whatever is
// missing, unknown or contradictory ends as FAILED, and REFUSED only stands if no file was given to a page.
export function previewResult(value: Record<string, unknown> | null, id: string, sent: PreviewFile[], test: boolean, now: number, last = false): PreviewResult {
  const status = value as unknown as Status | null;
  const { files, cleanup } = status ?? {} as Status;
  // The bridge names no files while it reads a request, or when it refused to use one. Anywhere else an empty list proves nothing.
  const unread = status?.state === 'STARTING' || (status?.state === 'DONE' && status.outcome === 'REFUSED');
  const known = status?.version === 1 && status.job === id && status.mock === test && age(status.updatedAt, now) < Infinity &&
    [...waiting, ...working, 'DONE'].includes(status.state) && typeof cleanup?.tabs === 'string' && typeof cleanup.lease === 'string' &&
    Array.isArray(files) && (files.length === sent.length || (unread && !files.length)) && files.every((file, index) => file?.name === sent[index].name &&
      file.type === sent[index].type && ['NO', 'YES', 'UNCERTAIN'].includes(file.attached)) &&
    (!last || ['NO', 'YES', 'UNCERTAIN'].includes(String(status.final?.text)));
  if (!known) return { status: 'FAILED', reason: 'STATUS_INVALID' };

  const untouched = files.every(file => file.attached === 'NO') && (!last || status.final!.text === 'NO');
  if (status.state !== 'DONE') {
    const quiet = age(status.updatedAt, now);
    if (quiet > lostMs) return { status: 'FAILED', reason: 'BRIDGE_STOPPED' };
    // The time that is left, not a clock time: Postiz runs in UTC and the owner does not.
    const seconds = Math.ceil(Math.max(0, Date.parse(String(status.until)) - now) / 1000);
    const left = age(status.until, now) < Infinity ? ` within ${Math.floor(seconds / 60)} min ${seconds % 60} s` : '';
    const notice = quiet > quietMs ? 'The preview bridge does not answer. Check its window on this Mac.'
      : status.state === 'AWAITING_APPROVAL' ? `Compare the account and the files, then approve on this Mac${left}.`
      : status.state === 'AWAITING_TAB' ? `Open the new tab in the Browser Assistants group${left}, so that Chrome loads the video.` : undefined;
    return { status: untouched && waiting.includes(status.state) ? 'WAITING' : 'RUNNING', notice };
  }

  const proof: PreviewResult = { status: 'FAILED' };
  const problems: string[] = [];
  for (const [index, file] of files.entries()) {
    const shown = file.attached === 'YES' && file.preview === 'SHOWN';
    const video = file.type === 'video/mp4';
    if (last) { /* The last screen is the proof. Whether a clip plays is not looked at there. */ }
    else if (video) proof.videoVerified = shown && file.playback === 'PROVEN';
    else proof.imageVerified = shown;
    if (!shown) problems.push('PREVIEW_UNVERIFIED');
    else if (video && !last && !proof.videoVerified) {
      problems.push(file.playbackReason === 'tab_hidden' ? 'VIDEO_NOT_SHOWN' : sent[index].colors ? 'PLAYBACK_NOT_PROVEN' : 'VIDEO_COLORS_UNKNOWN');
    }
    if (!['CONFIRMED', 'TAB_CLOSED'].includes(file.discarded)) problems.push('DISCARD_UNVERIFIED');
  }
  if (last) {
    proof.finalShown = status.final!.screen === 'SHOWN';
    proof.draft = status.final!.draft === 'NONE' ? 'NONE' : 'POSSIBLE';
    if (!proof.finalShown) problems.push('FINAL_UNVERIFIED');
  }
  if (cleanup.tabs !== 'CLOSED') problems.push('TAB_LEFT_OPEN');
  if (cleanup.lease !== 'ENDED' && !(last && cleanup.lease === 'NOT_REQUESTED')) problems.push('LEASE_END_UNVERIFIED');
  // A permission that may still be open matters whatever else happened.
  if (!['NOT_REQUESTED', 'ENDED'].includes(cleanup.lease)) {
    proof.notice = last ? 'The pilot permission may still be open. Run “pilot-owner.mjs restore” on this Mac.' : 'The upload permission may still be open. Run “browser-assistants upload-lease revoke” on this Mac.';
  }
  if (status.outcome === 'PREVIEWED') return problems.length ? { ...proof, reason: problems[0] } : { ...proof, status: 'VERIFIED' };
  const code = typeof status.reason === 'string' && /^[A-Z][A-Z0-9_]{2,60}$/.test(status.reason) ? status.reason : 'STATUS_INVALID';
  // The bridge has one reason for every unproven video. The file says whether the owner just never opened its tab.
  const reason = code === 'PLAYBACK_NOT_PROVEN' && problems.includes('VIDEO_NOT_SHOWN') ? 'VIDEO_NOT_SHOWN' : code;
  const refused = ['REFUSED', 'CANCELLED'].includes(String(status.outcome)) && untouched &&
    ['NONE', 'CLOSED'].includes(cleanup.tabs) && ['NOT_REQUESTED', 'ENDED'].includes(cleanup.lease);
  return { ...proof, status: refused ? 'REFUSED' : 'FAILED', reason };
}

// Hands one preview to the bridge that the owner started, through the folder both share. Nothing here
// opens Chrome, starts a process, holds a permission or can approve one, and nothing is ever repeated.
// With `sealed` the bridge is on another machine: the job also gets a signed copy for tools/harness724/cloud-link.
export function previews(file: string, directory: string, test: boolean, now = () => Date.now(),
  sealed?: (who: { org: string; operator: string; integration: string }, request: { createdAt: string }) => string) {
  privateFolder(directory);
  const db = openDatabase(file);
  // One permission exists on this Mac at a time, so one run can be open. A closed one has no value there.
  db.exec(`
    CREATE TABLE IF NOT EXISTS preview130_runs (
      id TEXT PRIMARY KEY, org TEXT NOT NULL, operator TEXT NOT NULL, integration TEXT NOT NULL, platform TEXT NOT NULL,
      profile TEXT NOT NULL, account TEXT NOT NULL, files TEXT NOT NULL, at TEXT NOT NULL, open INTEGER UNIQUE, result TEXT NOT NULL
    );
  `);
  const get = (id: string) => db.prepare('SELECT * FROM preview130_runs WHERE id = ?').get(id) as Run;
  // Why a file may not go to the last screen of this profile, or null. Gateway and extension have to be proven apart, by a bridge
  // that is there now. On a real Mac it stays closed even then: opening it is a decision of its own.
  async function support(profile: string): Promise<FinalSupport> {
    const value = await readShared(join(directory, 'bridge.json')), { running, mock } = await bridge();
    const final = value?.final as { pilot?: unknown; version?: unknown; gateway?: unknown; extension?: unknown; composeGateway?: unknown; composeExtension?: unknown; at?: unknown } | undefined;
    const known = running && mock === test && Boolean(final) && age(final!.at, now()) <= supportMs;
    const version = known && typeof final!.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(final!.version) ? final!.version : null;
    const gateway = known ? final!.gateway === true : null;
    const once = (list: unknown) => known ? Array.isArray(list) && list.filter(name => name === profile).length === 1 : null;
    const extension = once(final?.extension), composeExtension = once(final?.composeExtension);
    const composeGateway = known ? final!.composeGateway === true : null;
    const reason = !running ? 'BRIDGE_NOT_RUNNING' : mock !== test ? 'BRIDGE_MODE' : !known ? 'FINAL_SUPPORT_UNKNOWN' : final!.pilot !== true ? 'FINAL_NOT_PERMITTED'
      : !version ? 'HARNESS_VERSION' : !gateway ? 'FINAL_GATEWAY_MISSING' : !extension ? 'FINAL_EXTENSION_MISSING'
      : !composeGateway ? 'COMPOSE_GATEWAY_MISSING' : !composeExtension ? 'COMPOSE_EXTENSION_MISSING' : !test ? 'MEDIA_PILOT_CLOSED' : null;
    return { version, gateway, extension, composeGateway, composeExtension, reason };
  }
  const visible = ({ id, result }: Run) => {
    const { status, reason, imageVerified, videoVerified, notice, finalShown, draft } = JSON.parse(result) as PreviewResult;
    return { id, status, reason, imageVerified, videoVerified, finalShown, draft, notice: [test && 'Test run without Chrome.', notice].filter(Boolean).join(' ') || undefined };
  };
  // A final result never changes again.
  const save = (id: string, result: PreviewResult) => {
    db.prepare('UPDATE preview130_runs SET result = ?, open = NULLIF(?, 0) WHERE id = ? AND open = 1')
      .run(JSON.stringify(result), ['WAITING', 'RUNNING'].includes(result.status) ? 1 : 0, id);
    return get(id);
  };
  async function bridge() {
    const value = await readShared(join(directory, 'bridge.json'));
    return { mock: value?.mock, silent: value?.version === 1 && age(value.updatedAt, now()) > quietMs,
      running: value?.version === 1 && ['READY', 'BUSY'].includes(String(value.state)) && age(value.updatedAt, now()) <= quietMs };
  }

  async function refresh(run: Run) {
    if (!run.open) return run;
    const folder = join(directory, run.id);
    const value = await readShared(join(folder, 'status.json'));
    let result: PreviewResult;
    if (value !== undefined) {
      const { files, last } = JSON.parse(run.files) as { files: PreviewFile[]; last: true };
      result = last ? previewResult(value, run.id, files, test, now(), last) : previewResult(value, run.id, JSON.parse(run.files) as PreviewFile[], test, now());
    }
    else if (age(run.at, now()) > requestMs) result = { status: 'REFUSED', reason: 'REQUEST_EXPIRED' };
    else result = { status: 'WAITING', notice: (await bridge()).running ? undefined : 'Start the preview bridge on this Mac.' };
    // On a server only the link renews bridge.json. If that is silent too, the connection is what broke. If not, it was the bridge.
    if (sealed && value?.state !== 'DONE' && result.reason === 'BRIDGE_STOPPED' && (await bridge()).silent) result.reason = 'LINK_LOST';
    // A bridge that is still at work has to stop, because nobody follows this run any more.
    if (!['WAITING', 'RUNNING'].includes(result.status) && value?.state !== 'DONE') {
      await writeFile(join(folder, 'cancel'), '', { mode: 0o600 }).catch(() => {});
    }
    return save(run.id, result);
  }

  return {
    close: () => db.close(),
    support,
    async status(org: string, operator: string, id: string) {
      const run = db.prepare('SELECT * FROM preview130_runs WHERE id = ? AND org = ? AND operator = ?').get(id, org, operator) as Run | undefined;
      if (!run) throw new Error('PREVIEW_UNKNOWN');
      return visible(await refresh(run));
    },
    // Asks the bridge to stop, discard and close. The next status says what came of it.
    async cancel(org: string, operator: string, id: string) {
      const run = db.prepare('SELECT * FROM preview130_runs WHERE id = ? AND org = ? AND operator = ?').get(id, org, operator) as Run | undefined;
      if (!run) throw new Error('PREVIEW_UNKNOWN');
      if (run.open) await writeFile(join(directory, id, 'cancel'), '', { mode: 0o600 });
    },
    async start({ org, operator, integration, platform, profile, account, files, post }: PreviewJob, staged: string) {
      const { running, mock } = await bridge();
      if (!running) throw new Error('BRIDGE_NOT_RUNNING');
      // The test composer's fictional accounts only ever meet a mock bridge, and real ones never do.
      if (mock !== test) throw new Error('BRIDGE_MODE');
      const earlier = db.prepare('SELECT * FROM preview130_runs WHERE open = 1').all()[0] as Run | undefined;
      if (earlier && (await refresh(earlier)).open) throw new Error('PREPARATION_OPEN');
      const media: Buffer[] = [];
      for (const item of files) media.push(await measured(staged, item));

      const id = randomUUID();
      const at = new Date(now()).toISOString();
      const { changes } = db.prepare('INSERT OR IGNORE INTO preview130_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)')
        .run(id, org, operator, integration, platform, profile, account, JSON.stringify(post ? { files, last: true } : files), at, JSON.stringify({ status: 'WAITING' }));
      if (!changes) throw new Error('PREPARATION_OPEN');
      const folder = join(directory, id);
      try {
        await mkdir(folder, { mode: 0o700 });
        await mkdir(join(folder, 'files'), { mode: 0o700 });
        for (const [index, item] of files.entries()) {
          const path = join(folder, 'files', item.name);
          // A transfer moves, so that one copy exists. The owner's own staged file is copied. The bridge measures both again.
          await rename(join(staged, mediaName(item)), path).catch(() => writeFile(path, media[index], { mode: 0o600, flag: 'wx' }));
        }
        const request = join(folder, 'request.json');
        const value = { version: post ? 2 : 1, job: id, createdAt: at, platform, profile, account, files, ...post };
        if (sealed) await writeFile(join(folder, 'sealed.json'), sealed({ org, operator, integration }, value), { mode: 0o600, flag: 'wx' });
        await writeFile(request + '.tmp', JSON.stringify(value), { mode: 0o600, flag: 'wx' });
        // The bridge looks for this name only, so it never sees half a job.
        await rename(request + '.tmp', request);
      } catch {
        return visible(save(id, { status: 'REFUSED', reason: 'REQUEST_NOT_WRITTEN' }));
      }
      return visible(get(id));
    },
  };
}
