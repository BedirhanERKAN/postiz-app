#!/usr/bin/env node
// The owner's Mac end of the cloud preview. The owner starts it by hand. It opens one outgoing SSH connection,
// collects one signed job at a time into the private folder of the unchanged preview130 bridge, and reports its states.
// It has no browser access, runs no command it was sent, listens on no port and cannot approve a permission.
//   node link.mjs check --config <file>
//   node link.mjs run --config <file>
import { spawn } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { constants, realpathSync } from 'node:fs';
import { appendFile, lstat, mkdir, open, readdir, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cancelJob, checkDirectory, checkFiles, checkRequest, CODE, firstStatus, JOB, MAX_BYTES, readBridge, readStatus } from '../preview130/ipc.mjs';
import { plainSupport } from '../pilot/final-screen.mjs';
import { DOWN, onLines, PROTOCOL } from './wire.mjs';

const refuse = code => { throw new Error(code); };
const exists = path => lstat(path).then(() => true, () => false);
const keys = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join() === [...names].sort().join();
const text = (value, pattern) => typeof value === 'string' && value.length <= 300 && pattern.test(value);
const PATH = /^\/[^\0\r\n"%$]+$/;

export function checkConfig(value) {
  const { ssh, channels } = value ?? {};
  if (!keys(value, ['version', 'link', 'dir', 'operator', 'key', 'channels', 'ssh']) || value.version !== 1 || !text(value.link, /^[a-z0-9-]{1,40}$/) ||
    !text(value.dir, PATH) || !text(value.operator, /^\S+$/) || !text(value.key, /^[A-Za-z0-9+/=]+$/) ||
    !keys(ssh, ['host', 'port', 'user', 'identity', 'knownHosts']) || !text(ssh.host, /^[A-Za-z0-9][A-Za-z0-9.-]*$/) || !text(ssh.user, /^[a-z_][a-z0-9_-]*$/) ||
    !Number.isInteger(ssh.port) || ssh.port < 1 || ssh.port > 65535 || !text(ssh.identity, PATH) || !text(ssh.knownHosts, PATH) ||
    !Array.isArray(channels) || !channels.length || channels.some(item => !keys(item, ['integration', 'profile', 'account', ...(item?.platform === undefined ? [] : ['platform'])]) || Object.values(item).some(part => !text(part, /^[^\p{Cc}]+$/u)))) refuse('CONFIG_INVALID');
  try { if (publicKey(value.key).asymmetricKeyType !== 'ed25519') refuse('CONFIG_INVALID'); } catch { refuse('CONFIG_INVALID'); }
  return value;
}
const publicKey = key => createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });

// Nothing from the user's ssh settings applies: no agent, no forwarding, no unknown host, no question. The key is an option
// and not "-i", because ssh drops a missing "-i" file and then offers the user's own keys from ~/.ssh.
export const sshArguments = ({ host, port, user, identity, knownHosts }) => ['-F', '/dev/null', '-T', '-a', '-x', ...[
  'BatchMode=yes', 'StrictHostKeyChecking=yes', `UserKnownHostsFile="${knownHosts}"`, 'GlobalKnownHostsFile=/dev/null', 'UpdateHostKeys=no',
  `IdentityFile="${identity}"`, 'IdentitiesOnly=yes', 'IdentityAgent=none', 'PreferredAuthentications=publickey', 'ClearAllForwardings=yes', 'PermitLocalCommand=no', 'ControlPath=none',
  'ConnectTimeout=10', 'ServerAliveInterval=5', 'ServerAliveCountMax=2'].flatMap(option => ['-o', option]),
  '-p', String(port), '-l', user, '--', host, 'postiz-preview130'];
const overSsh = ssh => spawn('/usr/bin/ssh', sshArguments(ssh), { stdio: ['pipe', 'pipe', 'inherit'], env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin' } });

// The signature covers owner, channel, profile, account, every file digest and the end of its short life.
export function checkSealed(config, job, sealed, now = Date.now()) {
  if (typeof job !== 'string' || !JOB.test(job) || typeof sealed !== 'string' || sealed.length > 32 * 1024) refuse('REQUEST_INVALID');
  let payload;
  try {
    const envelope = JSON.parse(sealed);
    if (!keys(envelope, ['payload', 'signature']) || !verify(null, Buffer.from(envelope.payload), publicKey(config.key), Buffer.from(envelope.signature, 'base64'))) refuse('SIGNATURE_INVALID');
    payload = JSON.parse(envelope.payload);
  } catch { refuse('SIGNATURE_INVALID'); }
  if (!keys(payload, ['purpose', 'version', 'link', 'org', 'operator', 'integration', 'expiresAt', 'request']) || payload.purpose !== 'postiz-preview130-cloud' ||
    payload.version !== 1 || payload.link !== config.link) refuse('REQUEST_INVALID');
  const request = checkRequest(payload.request, job, now), end = Date.parse(payload.expiresAt);
  if (!(end - Date.parse(request.createdAt) <= 2 * 60_000)) refuse('REQUEST_INVALID');
  if (now > end) refuse('REQUEST_EXPIRED');
  if (payload.operator !== config.operator) refuse('OWNER_MISMATCH');
  if (!config.channels.some(item => item.integration === payload.integration && item.profile === request.profile && item.account === request.account && (item.platform ?? 'instagram') === request.platform)) refuse('TARGET_NOT_ALLOWED');
  return request;
}

// Only these fields leave the Mac, each one a known word, a code, a number or a time.
export function outgoing(status) {
  const code = value => typeof value === 'string' && CODE.test(value) ? value : null;
  const word = value => typeof value === 'string' && /^[A-Za-z_]{1,40}$/.test(value) ? value : null;
  const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
  return { version: 1, job: status.job, seq: status.seq, mock: status.mock === true, createdAt: time(status.createdAt), updatedAt: time(status.updatedAt),
    state: word(status.state), file: Number.isInteger(status.file) ? status.file : null, until: time(status.until), outcome: word(status.outcome), reason: code(status.reason),
    files: status.files.map(file => ({ name: file.name, type: file.type, attached: word(file.attached), preview: word(file.preview), notice: word(file.notice),
      playback: word(file.playback), playbackReason: word(file.playbackReason), discarded: word(file.discarded) })),
    ...(status.final ? { final: { text: word(status.final.text), screen: word(status.final.screen), draft: word(status.final.draft) } } : {}),
    cleanup: { tabs: word(status.cleanup?.tabs), lease: word(status.cleanup?.lease) } };
}

export function connect(child, ms = 20_000) {
  let waiting = null, over = false;
  const end = () => { over = true; child.stdin.destroy(); child.kill(); waiting?.reject(new Error('LINK_LOST')); waiting = null; };
  onLines(child.stdout, DOWN, value => { if (!waiting) return end(); const { resolve } = waiting; waiting = null; resolve(value); }, end);
  child.on('error', end); child.on('close', end); child.stdin.on('error', end); child.stdout.on('end', end);
  return { end, async call(ask, fields = {}) {
    if (over || waiting) refuse('LINK_LOST');
    const timer = setTimeout(end, ms);
    try {
      const value = await new Promise((resolve, reject) => { waiting = { resolve, reject }; child.stdin.write(JSON.stringify({ ask, ...fields }) + '\n'); });
      if (value.error !== undefined) refuse(typeof value.error === 'string' && CODE.test(value.error) ? value.error : 'CLOUD_FAILED');
      return value;
    } finally { clearTimeout(timer); }
  } };
}

export async function runLink({ config, dial = () => overSsh(config.ssh), signal, say = () => {}, pace = 1000, retry = 5000 }) {
  const directory = config.dir;
  await checkDirectory(directory);
  const wait = ms => new Promise(done => { const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); done(); }; const timer = setTimeout(end, ms); signal.addEventListener('abort', end); });
  // No content, account, address or key. A job that cannot be recorded is not taken.
  const note = async (event, job, reason = null) => { say([job, event, reason].filter(Boolean).join(' ')); await appendFile(join(directory, 'cloud-link.jsonl'), JSON.stringify({ at: new Date().toISOString(), event, job, reason }) + '\n', { mode: 0o600 }); };
  const mark = (job, name) => writeFile(join(directory, job, name), '', { mode: 0o600, flag: 'wx' });
  async function bridge() {
    const value = await readBridge(directory), fresh = Math.abs(Date.now() - Date.parse(value?.updatedAt)) <= 20_000;
    const final = fresh ? plainSupport(value.final, config.channels.map(item => item.profile)) : null, ageMs = Date.now() - Date.parse(value?.final?.at);
    return { state: fresh && ['READY', 'BUSY'].includes(value.state) ? value.state : 'STOPPED', mock: value?.mock === true, ...(final && ageMs >= 0 ? { final: { ...final, ageMs } } : {}) };
  }
  const refusal = async (job, reason) => ({ ...firstStatus(job, [], (await bridge()).mock), state: 'DONE', outcome: 'REFUSED', reason });

  async function take(call, job, sealed) {
    const request = checkSealed(config, job, sealed), folder = join(directory, job);
    await note('TAKEN', job);
    // The folder stays, so the same job can never run a second time.
    try { await mkdir(folder, { mode: 0o700 }); } catch { refuse('REQUEST_REPLAYED'); }
    await mark(job, 'cloud');
    await mkdir(join(folder, 'files'), { mode: 0o700 });
    for (const { name, size, sha256 } of request.files) {
      const { data } = await call('file', { job, name });
      const bytes = typeof data === 'string' && data.length <= MAX_BYTES * 1.4 ? Buffer.from(data, 'base64') : Buffer.alloc(0);
      if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== sha256) refuse('FILE_INVALID');
      await writeFile(join(folder, 'files', name), bytes, { mode: 0o600, flag: 'wx' });
    }
    await checkFiles(directory, request);
    if (signal.aborted) refuse('LINK_LOST');
    await writeFile(join(folder, 'request.json.tmp'), JSON.stringify(request), { mode: 0o600, flag: 'wx' });
    await rename(join(folder, 'request.json.tmp'), join(folder, 'request.json'));
  }

  // Reports a job until its final state has arrived. Whatever breaks the connection also stops the preview:
  // the bridge then discards it, closes its tabs and ends the permission by itself.
  async function follow(call, job) {
    try {
      for (;;) {
        if (signal.aborted) refuse('LINK_LOST');
        const own = await readStatus(directory, job);
        const status = own ? outgoing(own) : await exists(join(directory, job, 'request.json')) ? null : await refusal(job, 'LINK_LOST');
        // The bridge only sees a "cancel" file. Whether the panel or the broken connection wrote it is known here.
        if (status?.reason === 'CANCELLED_BY_PANEL' && await exists(join(directory, job, 'lost'))) status.reason = 'LINK_LOST';
        const { cancel } = await call('status', { job, status, bridge: await bridge() });
        if (status?.state === 'DONE') { await mark(job, 'reported'); await note('REPORTED', job, status.reason ?? status.outcome); return; }
        if (cancel === true && !await exists(join(directory, job, 'cancel'))) { await cancelJob(directory, job); await note('CANCELLED', job); }
        await wait(pace);
      }
    } catch (error) { await stop(job); throw error; }
  }
  async function stop(job) {
    if (await exists(join(directory, job, 'cancel')) || (await readStatus(directory, job))?.state === 'DONE') return;
    await cancelJob(directory, job); await mark(job, 'lost'); await note('LINK_LOST', job);
  }
  async function unreported() {
    const jobs = [];
    for (const job of (await readdir(directory)).filter(name => JOB.test(name))) {
      if (await exists(join(directory, job, 'cloud')) && !await exists(join(directory, job, 'reported'))) jobs.push(job);
    }
    return jobs;
  }

  while (!signal.aborted) {
    // Left over from a lost connection or a killed link: never continued, only stopped and reported.
    for (const job of await unreported()) await stop(job);
    const line = connect(dial()), hang = () => line.end();
    signal.addEventListener('abort', hang);
    try {
      const hello = await line.call('hello');
      if (hello.version !== PROTOCOL || hello.link !== config.link) refuse('LINK_MISMATCH');
      say('Connected. The preview bridge must run in another Terminal window.');
      for (const job of await unreported()) await follow(line.call, job).catch(error => { if (error.message !== 'JOB_UNKNOWN') throw error; return mark(job, 'reported'); });
      while (!signal.aborted) {
        const { job, sealed } = await line.call('next', { bridge: await bridge() });
        if (job) {
          try { await take(line.call, job, sealed); } catch (error) {
            if (error.message === 'LINK_LOST') throw error;
            const reason = CODE.test(error.message) ? error.message : 'JOB_NOT_WRITTEN';
            await note('REFUSED', JOB.test(job) ? job : null, reason);
            if (JOB.test(job)) await line.call('status', { job, status: await refusal(job, reason), bridge: await bridge() });
            if (reason !== 'REQUEST_REPLAYED' && JOB.test(job) && await exists(join(directory, job, 'cloud'))) await mark(job, 'reported');
            continue;
          }
          await follow(line.call, job);
        }
        await wait(pace);
      }
    } catch (error) {
      if (error.message === 'LINK_MISMATCH') throw error;
      if (!signal.aborted) say(`No connection (${CODE.test(error.message) ? error.message : error.code ?? 'LINK_FAILED'}). Trying again.`);
    } finally { signal.removeEventListener('abort', hang); line.end(); }
    if (!signal.aborted) await wait(retry);
  }
}

async function readConfig(path) {
  if (!isAbsolute(path ?? '')) refuse('CONFIG_INVALID');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.uid !== process.getuid() || info.mode & 0o077 || info.size > 16 * 1024) refuse('CONFIG_NOT_PRIVATE');
    const config = checkConfig(JSON.parse(await file.readFile('utf8')));
    for (const name of ['identity', 'knownHosts']) if (!await exists(config.ssh[name])) refuse('SSH_FILE_MISSING');
    return config;
  } finally { await file.close(); }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals: [mode, ...rest] } = parseArgs({ allowPositionals: true, options: { config: { type: 'string' } } });
  try {
    if (!['check', 'run'].includes(mode) || rest.length) throw new Error('Usage: link.mjs check | run --config <file>');
    const config = await readConfig(values.config);
    await checkDirectory(config.dir);
    for (const { profile, account, platform } of config.channels) process.stdout.write(`Allowed: ${platform ? platform + ' ' : ''}@${account} in Chrome profile ${profile}\n`);
    if (mode === 'run') {
      const stop = new AbortController();
      for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => stop.abort());
      await runLink({ config, signal: stop.signal, say: line => process.stdout.write(line + '\n') });
    }
  } catch (error) { process.stderr.write((error.code ?? error.message) + '\n'); process.exitCode = 2; }
}
