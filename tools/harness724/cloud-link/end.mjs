#!/usr/bin/env node
// The cloud end. sshd starts it as the forced command of the one key the owner's Mac uses, so that key can do
// nothing but these four questions about preview jobs. Node 22 or later. See CONTRACT.md.
//   node end.mjs serve --link <name> --dir <folder>      the forced command
//   node end.mjs keygen --key <new file>                 the signing key of the Postiz backend
import { generateKeyPairSync } from 'node:crypto';
import { lstat, readFile, rename, writeFile } from 'node:fs/promises';
import { realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cancelled, checkDirectory, checkFiles, CODE, JOB, readRequest, readStatus, waitingJobs, writeBridge } from '../preview130/ipc.mjs';
import { plainSupport } from '../pilot/final-screen.mjs';
import { onLines, PROTOCOL, UP } from './wire.mjs';

const refuse = code => { throw new Error(code); };
const exists = path => lstat(path).then(() => true, () => false);

export function cloudEnd({ link, directory }) {
  // Freshness is this server's time, so the two clocks need not agree.
  const seen = ({ state, mock, final } = {}) => {
    const support = Number.isFinite(final?.ageMs) && final.ageMs >= 0 ? plainSupport(final) : null;
    return writeBridge(directory, { state: ['READY', 'BUSY'].includes(state) ? state : 'STOPPED', mock: mock === true, job: null, ...(support ? { final: { ...support, at: new Date(Date.now() - final.ageMs).toISOString() } } : {}) });
  };
  // Only a job this Mac was given, and only until its result is final.
  async function open(job) {
    if (typeof job !== 'string' || !JOB.test(job) || !await exists(join(directory, job, 'sealed.json')) || !await exists(join(directory, job, 'claim'))) refuse('JOB_UNKNOWN');
  }
  const answers = {
    async hello() { return { version: PROTOCOL, link }; },
    async next({ bridge }) {
      await seen(bridge);
      if (bridge?.state !== 'READY') return { job: null };
      for (const job of await waitingJobs(directory)) {
        if (!await exists(join(directory, job, 'sealed.json')) || await cancelled(directory, job)) continue;
        // Given out once. A job that gets lost on the way ends as failed and is never sent again.
        try { await writeFile(join(directory, job, 'claim'), '', { mode: 0o600, flag: 'wx' }); } catch { continue; }
        return { job, sealed: await readFile(join(directory, job, 'sealed.json'), 'utf8') };
      }
      return { job: null };
    },
    async file({ job, name }) {
      await open(job);
      const request = await readRequest(directory, job), file = request.files.find(item => item.name === name) ?? refuse('FILE_INVALID');
      return { data: (await readFile(join(await checkFiles(directory, request), file.name))).toString('base64') };
    },
    async status({ job, status, bridge }) {
      await open(job);
      await seen(bridge);
      const before = await readStatus(directory, job);
      if (status !== null && before?.state !== 'DONE' && !(status?.seq <= before?.seq)) {
        if (status?.version !== 1 || status.job !== job || !Number.isSafeInteger(status.seq) || (status.reason !== null && !CODE.test(status.reason))) refuse('STATUS_INVALID');
        const path = join(directory, job, 'status.json');
        await writeFile(path + '.tmp', JSON.stringify({ ...status, updatedAt: new Date().toISOString() }), { mode: 0o600 });
        await rename(path + '.tmp', path);
      }
      return { cancel: await cancelled(directory, job) };
    },
  };
  return { seen, answer: async message => {
    try { return Object.hasOwn(answers, message.ask) ? await answers[message.ask](message) : refuse('ASK_UNKNOWN'); }
    catch (error) { return { error: CODE.test(error.message) ? error.message : 'CLOUD_FAILED' }; }
  } };
}

async function serve(options) {
  await checkDirectory(options.directory);
  const end = cloudEnd(options);
  let last = Promise.resolve();
  const leave = () => { last = last.then(() => end.seen()).catch(() => {}).finally(() => process.exit(0)); };
  process.stdout.on('error', leave);
  onLines(process.stdin, UP, message => { last = last.then(() => end.answer(message)).then(value => { process.stdout.write(JSON.stringify(value) + '\n'); }); }, leave);
  process.stdin.once('end', leave);
  // The panel learns at once that the Mac is gone, also when sshd ends this process.
  for (const name of ['SIGHUP', 'SIGTERM']) process.once(name, leave);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals: [mode, ...rest] } = parseArgs({ allowPositionals: true, options: { link: { type: 'string' }, dir: { type: 'string' }, key: { type: 'string' } } });
  if (mode === 'serve' && values.link && values.dir && !rest.length) await serve({ link: values.link, directory: values.dir });
  else if (mode === 'keygen' && values.key && isAbsolute(values.key) && !rest.length) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    writeFileSync(values.key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    process.stdout.write('Public key for "key" in the config on the Mac:\n' + publicKey.export({ type: 'spki', format: 'der' }).toString('base64') + '\n');
  } else { process.stderr.write('Usage: end.mjs serve --link <name> --dir <folder> | keygen --key <new file>\n'); process.exitCode = 2; }
}
