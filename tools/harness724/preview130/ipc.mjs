// The files the panel backend and the owner's bridge share. See CONTRACT.md.
// createJob, readStatus, readBridge and cancelJob are the reference for the panel side.
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

export const VERSION = 1;
export const MAX_BYTES = 5 * 1024 * 1024;
export const REQUEST_MS = 10 * 60_000;
export const HEARTBEAT_MS = 5000;
export const JOB = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const CODE = /^[A-Z][A-Z0-9_]{2,60}$/;
const ACCOUNT = /^[a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?$/;
const TYPES = { 'image/png': /^[A-Za-z0-9][A-Za-z0-9_-]*\.png$/, 'video/mp4': /^[A-Za-z0-9][A-Za-z0-9_-]*\.mp4$/ };
const FILE_KEYS = ['name', 'type', 'size', 'sha256'];
const REQUEST_KEYS = ['version', 'job', 'createdAt', 'platform', 'profile', 'account', 'files'];
// Version 2 adds the text of one post and goes up to the last screen. See final.mjs.
export const PLATFORMS = ['instagram', 'facebook', 'linkedin', 'x', 'youtube', 'tiktok'];
const TARGET = /^[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9_-])?$/;
const written = (value, bytes) => typeof value === 'string' && Buffer.byteLength(value) <= bytes && !/[\0-\x08\x0b-\x1f\x7f]/.test(value);

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bad = code => new Error(code);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, required, optional = []) => plain(value) && required.every(key => Object.hasOwn(value, key)) &&
  Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const rgb = color => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16));
// The same rule as browser_preview_video in Harness.
const colorsOk = list => Array.isArray(list) && list.length >= 2 && list.length <= 4 && list.every(color => typeof color === 'string' && /^#[0-9a-f]{6}$/.test(color)) &&
  list.every((a, i) => list.slice(i + 1).every(b => rgb(a).some((value, c) => Math.abs(value - rgb(b)[c]) > 80)));

export function checkRequest(value, job, now = Date.now()) {
  const invalid = bad('REQUEST_INVALID'), final = value?.version === 2;
  if (!only(value, final ? [...REQUEST_KEYS, 'text', 'title', 'label', 'kids'] : REQUEST_KEYS) || (!final && value.version !== VERSION) || value.job !== job || !JOB.test(job) ||
    !(final ? PLATFORMS : ['instagram']).includes(value.platform)) throw invalid;
  const { profile, account, files, createdAt } = value;
  if (typeof profile !== 'string' || !profile || profile.length > 60 || profile !== profile.trim() || /[\p{Cc}\p{Cf}]/u.test(profile)) throw invalid;
  if (typeof account !== 'string' || !(final ? TARGET : ACCOUNT).test(account)) throw invalid;
  if (final && (!written(value.text, 12_000) || !written(value.title, 400) || !written(value.label, 400) || ![true, false, null].includes(value.kids) || !(value.text.trim() || files?.length))) throw invalid;
  const created = typeof createdAt === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(createdAt) ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(created) || created > now + 60_000) throw invalid;
  if (!Array.isArray(files) || files.length < (final ? 0 : 1) || files.length > (final ? 1 : 2) || files.some(file => !only(file, FILE_KEYS, ['colors']) ||
    typeof file.name !== 'string' || file.name.length > 100 || !Object.hasOwn(TYPES, file.type) || !TYPES[file.type].test(file.name) ||
    !Number.isSafeInteger(file.size) || file.size < 8 || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256) ||
    (Object.hasOwn(file, 'colors') && (file.type !== 'video/mp4' || !colorsOk(file.colors))))) throw invalid;
  if (new Set(files.map(file => file.type)).size !== files.length || files.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) throw invalid;
  if (now - created > REQUEST_MS) throw bad('REQUEST_EXPIRED');
  return structuredClone(value);
}

// Reads one opened regular file of this user. Links and special files are refused.
async function readOwn(path, limit) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    // No link at all is a status.json that was replaced just after it was opened. It is still complete.
    if (!info.isFile() || info.nlink > 1 || info.uid !== process.getuid() || info.size > limit) throw bad('FILE_UNSAFE');
    return await file.readFile();
  } finally { await file.close(); }
}

async function ownFolder(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077) throw bad('FOLDER_NOT_PRIVATE');
}

export async function checkDirectory(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw bad('FOLDER_NOT_ABSOLUTE');
  await ownFolder(directory);
}

export async function readRequest(directory, job, now) {
  let value;
  try {
    await ownFolder(join(directory, job));
    value = JSON.parse(await readOwn(join(directory, job, 'request.json'), 16 * 1024));
  } catch { throw bad('REQUEST_INVALID'); }
  return checkRequest(value, job, now);
}

// Harness pins the digest again when it reads the file, and the owner approves it.
export async function checkFiles(directory, { job, files }) {
  const folder = join(directory, job, 'files');
  try {
    await ownFolder(folder);
    for (const { name, type, size, sha256 } of files) {
      const bytes = await readOwn(join(folder, name), MAX_BYTES);
      const known = type === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) : bytes.toString('latin1', 4, 8) === 'ftyp';
      if (bytes.length !== size || sha(bytes) !== sha256 || !known) throw bad('FILE_INVALID');
    }
  } catch { throw bad('FILE_INVALID'); }
  return folder;
}

async function replace(path, value) {
  const next = path + '.' + process.pid + '.tmp';
  await writeFile(next, JSON.stringify(value) + '\n', { mode: 0o600 });
  await rename(next, path);
}

const readJson = async path => { try { return JSON.parse(await readOwn(path, 64 * 1024)); } catch { return null; } };
export const readStatus = (directory, job) => JOB.test(job) ? readJson(join(directory, job, 'status.json')) : null;
export const readBridge = directory => readJson(join(directory, 'bridge.json'));
export const writeBridge = (directory, value) => replace(join(directory, 'bridge.json'), { version: VERSION, ...value, updatedAt: new Date().toISOString() });

export async function createJob(directory, { profile, account, files }) {
  await checkDirectory(directory);
  const job = randomUUID(), folder = join(directory, job);
  const request = { version: VERSION, job, createdAt: new Date().toISOString(), platform: 'instagram', profile, account,
    files: files.map(({ name, type, data, colors }) => ({ name, type, size: data.length, sha256: sha(data), ...(colors ? { colors } : {}) })) };
  checkRequest(request, job); // Before any name becomes a path.
  await mkdir(folder, { mode: 0o700 });
  await mkdir(join(folder, 'files'), { mode: 0o700 });
  for (const { name, data } of files) await writeFile(join(folder, 'files', name), data, { mode: 0o600, flag: 'wx' });
  // The bridge looks for request.json only, so it never sees half a job.
  await writeFile(join(folder, 'request.json.tmp'), JSON.stringify(request), { mode: 0o600, flag: 'wx' });
  await rename(join(folder, 'request.json.tmp'), join(folder, 'request.json'));
  return job;
}

export async function cancelJob(directory, job) {
  if (!JOB.test(job)) throw bad('REQUEST_INVALID');
  await writeFile(join(directory, job, 'cancel'), '', { mode: 0o600 });
}
export const cancelled = (directory, job) => lstat(join(directory, job, 'cancel')).then(() => true, () => false);

export async function waitingJobs(directory) {
  const jobs = [];
  for (const job of (await readdir(directory)).filter(name => JOB.test(name))) {
    const info = await lstat(join(directory, job, 'request.json')).catch(() => null);
    if (info && !await lstat(join(directory, job, 'claim')).catch(() => null)) jobs.push({ job, at: info.mtimeMs });
  }
  return jobs.sort((a, b) => a.at - b.at).map(item => item.job);
}

export const firstStatus = (job, files, mock, final = false) => ({ version: VERSION, job, seq: 1, mock, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  state: 'STARTING', file: null, until: null, outcome: null, reason: null,
  files: files.map(({ name, type }) => ({ name, type, attached: 'NO', preview: 'NOT_SEEN', notice: null, playback: null, playbackReason: null, discarded: 'NO' })),
  ...(final ? { final: { text: 'NO', screen: 'NOT_SEEN', draft: 'NONE' } } : {}),
  cleanup: { tabs: 'NONE', lease: 'NOT_REQUESTED' } });

// The exclusive claim file makes sure that a job never runs twice, also after a crash.
export async function claim(directory, status) {
  try { await writeFile(join(directory, status.job, 'claim'), '', { mode: 0o600, flag: 'wx' }); }
  catch (error) { if (error.code === 'EEXIST') return null; throw error; }
  const writer = statusWriter(directory, status);
  await writer.set({});
  return writer;
}

// Jobs a killed bridge left behind. A running one renews its status every few seconds.
export async function abandonedJobs(directory, ageMs = 60_000) {
  const jobs = [];
  for (const job of (await readdir(directory)).filter(name => JOB.test(name))) {
    const taken = await lstat(join(directory, job, 'claim')).catch(() => null);
    if (!taken) continue;
    const status = await readStatus(directory, job);
    if (status?.state !== 'DONE' && Date.now() - (status ? Date.parse(status.updatedAt) : taken.mtimeMs) > ageMs) jobs.push({ job, status });
  }
  return jobs;
}

// Writes one after another, so an older state can never overtake a newer one.
export function statusWriter(directory, status) {
  const path = join(directory, status.job, 'status.json');
  let last = Promise.resolve(), timer;
  const save = () => {
    status.seq++; status.updatedAt = new Date().toISOString();
    const value = structuredClone(status);
    last = last.catch(() => {}).then(() => replace(path, value));
    return last;
  };
  const beat = () => { timer = setTimeout(() => { save().catch(() => {}); beat(); }, HEARTBEAT_MS); timer.unref(); };
  beat();
  return {
    status,
    set(change) { Object.assign(status, change); return save(); },
    file(index, change) { Object.assign(status.files[index], change); return save(); },
    async finish(change) { clearTimeout(timer); Object.assign(status, change, { state: 'DONE', file: null, until: null }); await save(); return status; },
  };
}
