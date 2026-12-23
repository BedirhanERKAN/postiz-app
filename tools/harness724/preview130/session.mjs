// Starts the reviewed preview-session.mjs of Browser Assistants 1.3.0 and talks to its private
// control socket. That script holds the one MCP session; this file only knows the tools below.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CODE } from './ipc.mjs';

export const APP = '/Library/Application Support/BrowserAssistants/app';
// scripts/preview-session.mjs as released with 1.3.0. Its socket has no version of its own.
export const SCRIPT_SHA256 = '331dad98812c85edaf01b75817bdf80ef6a75cf32fc90c0087f9d7902cc929f8';
const TOOLS = ['health', 'upload_lease', 'list_tabs', 'new_tab', 'get_state', 'snapshot', 'click', 'upload_file', 'preview_video', 'close_tab'];
const PASS = ['HOME', 'BROWSER_ASSISTANTS_CLIENT', 'BROWSER_ASSISTANTS_UPLOAD_SOCKET'];

const failure = code => Object.assign(new Error(code), { code });
export const childEnv = (extra = {}) => ({ PATH: '/usr/bin:/bin', ...Object.fromEntries(PASS.filter(name => process.env[name]).map(name => [name, process.env[name]])), ...extra });

export function checkScript(script, sha256 = SCRIPT_SHA256) {
  let bytes;
  try { bytes = readFileSync(script); } catch { throw failure('SESSION_SCRIPT_MISSING'); }
  if (sha256 && createHash('sha256').update(bytes).digest('hex') !== sha256) throw failure('HARNESS_VERSION');
  return realpathSync(script);
}

function ask(path, message, ms) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path); let text = '';
    const timer = setTimeout(() => { socket.destroy(); reject(failure('HARNESS_TIMEOUT')); }, ms);
    const lost = () => { clearTimeout(timer); reject(failure('HARNESS_UNAVAILABLE')); };
    socket.on('connect', () => socket.write(JSON.stringify(message) + '\n'));
    socket.on('data', chunk => { text += chunk; if (text.length > 4 * 1024 * 1024) socket.destroy(); });
    socket.on('error', lost);
    socket.on('close', () => { clearTimeout(timer); try { resolve(JSON.parse(text)); } catch { lost(); } });
  });
}

// Also used by the guard, which only knows the folder and the process id.
// `extra` names tools that only the fictional session has.
export function attach(folder, pid, extra = []) {
  const control = join(folder, 'control');
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  return {
    folder, pid,
    async call(tool, args) {
      if (![...TOOLS, ...extra].includes(tool)) throw failure('TOOL_NOT_ALLOWED');
      const answer = await ask(control, { tool, args }, 80_000);
      if (!answer || typeof answer !== 'object') throw failure('HARNESS_ERROR');
      // Harness messages can quote page or profile data, so only the code is kept.
      if (answer.error !== undefined) { const code = answer.error?.code ?? answer.error; throw failure(CODE.test(code) ? code : 'HARNESS_ERROR'); }
      return answer;
    },
    end: () => ask(control, { end: true }, 15_000),
    // The MCP process behind it notices the closed pipe, and Harness the closed connection.
    async kill() {
      if (!alive()) return;
      try { process.kill(pid, 'SIGKILL'); } catch { return; }
      for (let i = 0; i < 40 && alive(); i++) await new Promise(done => setTimeout(done, 25));
    },
  };
}

export const privateFolder = () => mkdtempSync(join(realpathSync(tmpdir()), 'h724p-'));

export async function openSession({ script, node, app, files, folder, env, tools }) {
  // Its own process group: Ctrl+C reaches the bridge alone, which still has to discard and clean up.
  const child = spawn(node, [script, 'serve', folder, files, app], { cwd: dirname(folder), detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: childEnv(env) });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(failure('HARNESS_UNAVAILABLE')); }, 20_000);
    const failed = () => { clearTimeout(timer); reject(failure('HARNESS_UNAVAILABLE')); };
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; if (text.startsWith('ready\n')) { clearTimeout(timer); resolve(); } });
    child.once('error', failed); child.once('exit', failed);
  });
  child.unref(); child.stdout.unref();
  return attach(folder, child.pid, tools);
}

// Asks the gateway a second time over its own command, after the session is gone. Needs no password.
export function leaseStatus([command, ...args], env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'], env: childEnv(env), timeout: 8000 });
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; });
    child.once('error', reject);
    child.once('close', code => { try { if (code) throw failure('HARNESS_UNAVAILABLE'); resolve(JSON.parse(text)); } catch (error) { reject(error); } });
  });
}
