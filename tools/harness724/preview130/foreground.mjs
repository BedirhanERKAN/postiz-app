// Brings one tab that this bridge opened to the front of the owner's own Chrome. Harness 1.3.0 opens every tab in the
// background unless the owner changes a setting for all of them, so macOS does it here, for one exact tab number.
// Whose tab it is, the permission and the account are proven by Harness first; see bring() in flow.mjs.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SCRIPT = fileURLToPath(new URL('./foreground.applescript', import.meta.url));
const ANSWERS = ['FOUND', 'SHOWN', 'NOT_RUNNING', 'NOT_ALLOWED', 'TAB_NOT_FOUND', 'TAB_NOT_UNIQUE', 'TAB_MOVED', 'WINDOW_MODE', 'ADDRESS_DIFFERS', 'FAILED'];

// "look" only finds the tab. The first time, macOS may ask the owner whether Chrome may be controlled, so it waits longer.
// Never throws and never repeats. Everything but FOUND or SHOWN means: not proven.
export function chromeTab(action, tabId, url, { command = '/usr/bin/osascript', ms = action === 'look' ? 120_000 : 15_000 } = {}) {
  if (!['look', 'show'].includes(action) || !Number.isSafeInteger(tabId) || tabId < 1 || !/^https:\/\/www\.instagram\.com\/[a-z/]*$/.test(url)) return Promise.resolve('INVALID');
  return new Promise(resolve => {
    execFile(command, [SCRIPT, action, String(tabId), url], { env: { PATH: '/usr/bin:/bin' }, timeout: ms, killSignal: 'SIGKILL', maxBuffer: 4096 }, (error, stdout) => {
      const answer = String(stdout).trim();
      resolve(error ? error.killed ? 'TIMEOUT' : 'FAILED' : ANSWERS.includes(answer) ? answer : 'UNKNOWN');
    });
  });
}
