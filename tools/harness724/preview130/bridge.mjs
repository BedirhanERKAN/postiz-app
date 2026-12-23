#!/usr/bin/env node
// The owner's side of the panel preview. See CONTRACT.md. Runs as the ordinary Mac user, has no
// rights of its own and never runs sudo: the owner approves each request in Terminal.
//   node bridge.mjs watch --dir <folder> [--session-script <file>] [--app <folder>] [--look <s>] [--foreground] [--pilot]
//   node bridge.mjs run <job> --dir <folder> [same options]
//   node bridge.mjs mock --dir <folder> [--scenario <name>] [--pace <ms>] | --list
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { abandonedJobs, cancelled, checkDirectory, checkFiles, claim, firstStatus, HEARTBEAT_MS, JOB, readRequest, readStatus, statusWriter, waitingJobs, writeBridge } from './ipc.mjs';
import { codeOf, conclude, preview, stop, windDown } from './flow.mjs';
import { adapters } from './adapters.mjs';
import { finalScreen } from './final.mjs';
import { chromeTab } from './foreground.mjs';
import { endPilot, openPilot, SESSION } from '../pilot/pilot.mjs';
import { readSupport, supportReason } from '../pilot/final-screen.mjs';
import { ROOT } from '../pilot/pilot-owner.mjs';
import { APP, attach, checkScript, leaseStatus, openSession, privateFolder } from './session.mjs';

const SELF = fileURLToPath(import.meta.url), FAKE = fileURLToPath(new URL('./fake-session.mjs', import.meta.url));
const SUPPORT_MS = 5 * 60_000;
const TIME = { settle: 750, polls: 20, approval: 2000, tab: 90_000, tabPoll: 2000, look: 20_000 };
const say = text => process.stdout.write(text + '\n');
const quote = value => /^[A-Za-z0-9_./:=@-]+$/.test(value) ? value : "'" + String(value).replaceAll("'", "'\\''") + "'";

// The documented owner command, with every approved value in it.
export const approvalCommand = scope => ['sudo', 'browser-assistants', 'upload-lease', 'approve', '--request', scope.requestId, '--session', scope.session, '--profile', scope.profile,
  '--origin', scope.origin, '--account', scope.account, '--minutes', String(scope.minutes), ...Object.entries(scope.files).flatMap(([name, hash]) => ['--file', name + '=' + hash])].map(quote).join(' ');

// The owner's own Chrome. Only the outcome is printed, never a tab number.
async function show(action, tabId, url) {
  const slow = action === 'look' && setTimeout(say, 3000, 'macOS may be asking whether Google Chrome may be controlled. Please answer that window.');
  const answer = await chromeTab(action, tabId, url);
  clearTimeout(slow);
  say(action === 'look' ? `Own tab found by macOS: ${answer}` : `Video tab brought to the front, once: ${answer}`);
  return answer;
}

// Asks Browser Assistants what it can do, in a session of its own that opens no page. The extension is named for each profile.
async function support(options) {
  if (options.mock) return readSupport((await import('./fake-sites.mjs')).fictionalHealth(options.env?.H724_FAKE_SCENARIO), true);
  let session = null;
  try {
    const folder = privateFolder();
    session = await openSession({ script: SESSION, node: options.node, app: options.app, files: '-', folder, env: options.env });
    return readSupport(await session.call('health', {}), true);
  } catch { return readSupport(null, true); } finally { await session?.kill(); }
}

// What the guard needs if this process disappears. Lives in the private folder, not in the job.
function keepLedger(folder, value) {
  const path = join(folder, 'guard.json');
  writeFileSync(path + '.tmp', JSON.stringify(value), { mode: 0o600 }); renameSync(path + '.tmp', path);
}
const settle = (status, reason, cleanup) => {
  // The cleanup may have closed a tab that could not be closed before.
  const files = status.files.map(file => file.attached !== 'NO' && file.discarded === 'NO' && cleanup.tabs === 'CLOSED' ? { ...file, discarded: 'TAB_CLOSED' } : file);
  return { files, cleanup, ...conclude({ ...status, files }, reason, cleanup) };
};

export async function runJob(options, job, signal) {
  const { directory, script, app, node, lease, env = {}, time = TIME, mock = false, guard = true } = options;
  let request, reason = null;
  try { request = await readRequest(directory, job); } catch (error) { reason = error.message; }
  const report = await claim(directory, firstStatus(job, request?.files ?? [], mock, request?.version === 2));
  if (!report) return null; // Another bridge has it.
  if (reason) return report.finish({ outcome: 'REFUSED', reason });

  const ledger = { opening: false, tabs: [], lease: { requested: false, requestId: null }, save() {} };
  let session = null, watcher = null, folder, pilot = null, approved = false;
  const halted = async () => signal?.aborted ? 'CANCELLED_BY_OWNER' : await cancelled(directory, job) ? 'CANCELLED_BY_PANEL' : approved ? pilot.halted() : null;
  const final = request.version === 2, adapter = final ? (options.adapters ?? adapters).get(request.platform) : null;
  try {
    // The preview session of 1.3.0 can neither type nor go on. A real last screen needs the owner's pilot, see ../pilot/README.md.
    if (final && !mock && !options.pilot) stop('FINAL_NOT_PERMITTED');
    // A 1.3.0 upload rule can be bound neither to this session nor to a time, so a file stays out of the pilot. See ../pilot/README.md.
    if (final && !mock && request.files.length && options.pilot.media !== true) stop(supportReason(await support(options), request.profile) ?? 'MEDIA_PILOT_CLOSED');
    if (final && !adapter) stop('ADAPTER_REQUIRED');
    const files = await checkFiles(directory, request);
    folder = privateFolder();
    const childEnv = mock ? { ...env, H724_FAKE_ACCOUNT: request.account, H724_FAKE_PROFILE: request.profile, H724_FAKE_STATE: join(folder, 'fake.json'), ...(final ? { H724_FAKE_REQUEST: JSON.stringify(request) } : {}) } : env;
    options = { ...options, env: childEnv };
    if (final && !mock) {
      // Nothing is started before the owner has approved exactly this account, file and text.
      pilot = openPilot(options.pilot, request, request.files.length ? readFileSync(join(files, request.files[0].name)) : null, folder);
      await report.set({ state: 'AWAITING_APPROVAL', until: new Date(Date.now() + pilot.askMs).toISOString() });
      say(`\nJob ${job}\n${request.platform} account ${request.account} in Chrome profile ${request.profile}, last screen only.\nCode ${pilot.code}. Read and approve within ${Math.round(pilot.askMs / 60_000)} minutes in another Terminal window:\n\n  ${['sudo', node, join(options.pilot.root, 'pilot724', 'pilot-owner.mjs'), 'approve', pilot.path].map(quote).join(' ')}\n`);
      options.onApproval?.(pilot);
      await pilot.wait(halted);
      approved = true;
      await report.set({ cleanup: { ...report.status.cleanup, lease: 'OPEN' } });
    }
    session = await openSession({ script: pilot ? SESSION : script, node, app, files, folder, env: childEnv, tools: final ? ['fill', 'navigate', 'scroll', 'set_checked', 'verify', 'wait_for'] : [] });
    const known = done => keepLedger(folder, { done, directory, job, profile: request.profile, pid: session.pid, lease, env: childEnv, ledger, ...(pilot ? { pilot: { root: options.pilot.root, approverUid: options.pilot.approverUid ?? 0, folder: pilot.folder, requestId: pilot.requestId } } : {}) });
    ledger.save = () => known(false);
    known(false);
    if (guard) {
      watcher = spawn(process.execPath, [SELF, 'guard', folder], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
      watcher.on('error', () => {}); watcher.stdin.on('error', () => {}); watcher.unref();
    }
    const { call } = session;
    // One attempt with the file, whatever comes of it: right after it the owner's side closes the upload rule.
    const once = async (tool, args) => { if (tool === 'upload_file' && !request.files.length) stop('UPLOAD_NOT_PERMITTED'); try { return await call(tool, args); } finally { if (tool === 'upload_file') pilot.used(); } };
    await (final ? finalScreen : preview)({ request: pilot?.request ?? request, adapter, call: pilot ? once : call, tools: pilot ? JSON.parse(readFileSync(join(folder, 'tools.json'), 'utf8')).filter(tool => tool !== 'upload_file' || request.files.length) : undefined, report, ledger, halted, time, lease: final && mock && request.files.length > 0, foreground: options.foreground, approval(scope, ms) {
      say(`\nJob ${job}\n${final ? request.platform : 'Instagram'} account ${scope.account} in Chrome profile ${scope.profile}, preview only.`);
      // A real-looking command for a fictional request would only confuse the owner.
      say(mock ? 'Mock: the approval comes by itself.\n' : `Approve within ${Math.round(ms / 60_000)} minutes in another Terminal window, or press Ctrl+C here:\n\n  ${approvalCommand(scope)}\n`);
      options.onApproval?.(scope);
    } });
  } catch (error) { reason = error.message === 'FILE_INVALID' ? 'FILE_INVALID' : codeOf(error); }

  let cleanup = { tabs: 'NONE', lease: 'NOT_REQUESTED' };
  if (session) {
    // A status that cannot be written must never keep the cleanup from running.
    await report.set({ state: 'CLEANING', until: null }).catch(() => {});
    cleanup = await windDown({ session, profile: request.profile, ledger, leaseStatus: () => leaseStatus(lease, options.env) });
  }
  if (pilot) cleanup.lease = await pilot.end().catch(() => 'UNVERIFIED');
  const done = await report.finish(settle(report.status, reason, cleanup)).catch(() => { say(`${job}: status.json could not be written.`); return report.status; });
  if (session) keepLedger(folder, { done: true });
  watcher?.stdin.end();
  return done;
}

// Waits until the bridge is gone, however that happened. Normally there is nothing left to do.
async function guardJob(folder) {
  for (const name of ['SIGHUP', 'SIGINT', 'SIGTERM']) process.on(name, () => {});
  process.stdin.resume();
  await new Promise(done => process.stdin.once('close', done));
  const { done, directory, job, profile, pid, lease, env, ledger, pilot } = JSON.parse(readFileSync(join(folder, 'guard.json'), 'utf8'));
  if (done) return;
  const cleanup = await windDown({ session: attach(folder, pid), profile, ledger, leaseStatus: () => leaseStatus(lease, env) });
  if (pilot) cleanup.lease = await endPilot(pilot, pilot.folder, pilot.requestId).catch(() => 'UNVERIFIED');
  const status = await readStatus(directory, job);
  if (status && status.state !== 'DONE') await statusWriter(directory, status).finish({ ...settle(status, 'BRIDGE_STOPPED', cleanup), outcome: 'REVIEW', reason: 'BRIDGE_STOPPED' });
}

// Jobs whose bridge and guard are both gone, for example after a restart of the Mac.
async function recover({ directory, lease, env, mock }) {
  for (const { job, status } of await abandonedJobs(directory)) {
    const answer = mock ? { state: 'none' } : await leaseStatus(lease, env).catch(() => null);
    const value = status ?? firstStatus(job, [], mock);
    await statusWriter(directory, value).finish({ outcome: 'REVIEW', reason: 'BRIDGE_STOPPED', cleanup: {
      tabs: value.cleanup.tabs === 'NONE' ? 'NONE' : 'UNVERIFIED', lease: value.cleanup.lease === 'NOT_REQUESTED' ? 'NOT_REQUESTED' : !value.final && answer?.state === 'none' ? 'ENDED' : 'UNVERIFIED' } });
    say(`${job}: BRIDGE_STOPPED, look at Chrome.`);
  }
}

const result = status => say(status ? `${status.job}: ${status.outcome}${status.reason ? ' ' + status.reason : ''} (tabs ${status.cleanup.tabs}, permission ${status.cleanup.lease})` : 'This job was already taken.');

export async function watch(options, signal) {
  const { directory, mock = false } = options, broken = new Set();
  let job = null, final = null;
  const present = state => writeBridge(directory, { state, mock, job, ...(final ? { final } : {}) });
  await present('READY');
  // Only told to the panel, so that it can say why before a file leaves the browser. Each job asks again.
  const look = async () => { final = { ...(options.mock || options.pilot ? await support(options) : readSupport(null)), at: new Date().toISOString() }; await present(job ? 'BUSY' : 'READY'); };
  await look().catch(() => {});
  const looking = setInterval(() => { if (!job) look().catch(() => {}); }, SUPPORT_MS);
  const beat = setInterval(() => present(job ? 'BUSY' : 'READY').catch(() => {}), HEARTBEAT_MS);
  try {
    await recover(options);
    while (!signal.aborted) {
      [job = null] = (await waitingJobs(directory)).filter(name => !broken.has(name));
      if (job) {
        await present('BUSY');
        await runJob(options, job, signal).then(result, error => { broken.add(job); say(`${job}: could not be taken (${error.code ?? error.message}).`); });
        job = null; await present('READY');
      } else await new Promise(done => setTimeout(done, 500));
    }
  } finally { clearInterval(beat); clearInterval(looking); job = null; await new Promise(done => setTimeout(done, 50)); await present('STOPPED'); }
}

async function main(argv) {
  const { values, positionals: [mode, job, ...rest] } = parseArgs({ args: argv, allowPositionals: true, options: {
    dir: { type: 'string', default: process.env.POSTIZ_HARNESS724_PREVIEW130_DIR }, app: { type: 'string', default: APP }, 'session-script': { type: 'string' },
    look: { type: 'string' }, scenario: { type: 'string', default: 'ok' }, pace: { type: 'string', default: '300' }, list: { type: 'boolean' }, foreground: { type: 'boolean' }, pilot: { type: 'boolean' } } });
  if (mode === 'guard') return guardJob(job);
  if (mode === 'mock' && values.list) { const { SCENARIOS } = await import('./fake-instagram.mjs'); for (const [name, text] of Object.entries(SCENARIOS)) say(name.padEnd(18) + text); return; }
  if (!['watch', 'run', 'mock'].includes(mode) || rest.length || (mode === 'run') !== Boolean(job) || (job && !JOB.test(job)) || (mode === 'mock' && (values.foreground || values.pilot))) throw new Error('Usage: bridge.mjs watch | run <job> | mock, with --dir <folder>. See CONTRACT.md.');
  await checkDirectory(values.dir).catch(error => { throw new Error(`--dir must be an existing private folder (0700) of this user: ${error.code ?? error.message}`); });
  const seconds = Number(values.look ?? 20), pace = Number(values.pace);
  if (!(seconds >= 0 && seconds <= 120) || !(pace >= 1 && pace <= 5000)) throw new Error('--look is 0 to 120 seconds, --pace 1 to 5000 ms.');

  let options;
  if (mode === 'mock') {
    const { SCENARIOS } = await import('./fake-instagram.mjs'), { FINAL_SCENARIOS } = await import('./fake-sites.mjs');
    if (![SCENARIOS, FINAL_SCENARIOS].some(list => Object.hasOwn(list, values.scenario))) throw new Error('Unknown scenario. See mock --list.');
    options = { directory: values.dir, mock: true, script: FAKE, app: '-', node: process.execPath, lease: [process.execPath, FAKE, 'upload-lease', 'status'], env: { H724_FAKE_SCENARIO: values.scenario },
      time: { settle: pace, polls: 6, approval: pace * 4, tab: pace * 20, tabPoll: pace, look: values.look ? seconds * 1000 : pace * 8 } };
    say(`Mock bridge (${values.scenario}). Nothing here reaches Harness, Chrome or Instagram.`);
  } else {
    const runtime = join(values.app, 'runtime', 'node'), node = existsSync(runtime) ? runtime : process.execPath;
    let script;
    try { script = checkScript(values['session-script'] ?? join(values.app, 'scripts', 'preview-session.mjs')); }
    catch (error) { throw new Error(error.code === 'SESSION_SCRIPT_MISSING' ? 'preview-session.mjs was not found. The installed 1.3.0 app does not contain it: name the reviewed copy with --session-script.' : 'preview-session.mjs is not the reviewed 1.3.0 copy.'); }
    options = { directory: values.dir, script, app: values.app, node, lease: [node, join(values.app, 'scripts', 'cli.mjs'), 'upload-lease', 'status'], time: { ...TIME, look: seconds * 1000 }, foreground: values.foreground ? show : null, pilot: values.pilot ? { root: ROOT } : null };
  }

  process.stdout.on('error', () => {}); // A closed Terminal window must not stop the cleanup.
  const stop = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => { if (!stop.signal.aborted) say('Stopping: discarding the preview and ending the permission. Please wait.'); stop.abort(); });
  if (mode === 'run') {
    const status = await runJob(options, job, stop.signal);
    result(status); process.exitCode = status?.outcome === 'PREVIEWED' ? 0 : 1;
  } else {
    say(`Waiting for previews in ${values.dir}. Stop with Ctrl+C.`);
    await watch(options, stop.signal);
  }
}
if (process.argv[1] && import.meta.main) await main(process.argv.slice(2)).catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 2; });
