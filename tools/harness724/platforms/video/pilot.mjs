#!/usr/bin/env node
// Prints what a request locks. A real attempt starts only from the shared bridge, with the owner's own approval:
// the fingerprint printed here is no secret, so it proves no approval. `pilot` is the whole way in one function, for the tests.
//   node pilot.mjs show <request.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CODE } from '../../preview130/ipc.mjs';
import { fingerprint, lockScope, openDriver } from './driver.mjs';
import { prepare } from './index.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const none = reason => ({ status: 'REFUSED', reason, tab: 'NONE', video: 'NO', cover: null, text: 'NOT_PROVEN', finalScreen: false });

export async function pilot({ path, approved, signal, shown = () => {}, ...options }) {
  let driver;
  try {
    const request = JSON.parse(readFileSync(path, 'utf8')), scope = lockScope(request);
    if (fingerprint(scope) !== approved) fail('SCOPE_NOT_APPROVED');
    // Written before anything else happens, so a second start finds it whatever became of the first.
    try { writeFileSync(path + '.' + scope.job + '.claim', '', { flag: 'wx', mode: 0o600 }); } catch { fail('ALREADY_DONE'); }
    driver = await openDriver({ ...options, request: scope, signal });
    let result = await prepare(driver, scope);
    if (driver.refused()) result = { ...result, status: result.tab === 'OPEN' || result.video !== 'NO' ? 'REVIEW' : 'REFUSED', reason: driver.refused(), finalScreen: false };
    if (result.status !== 'PREPARED') return result;
    if (!await driver.final().catch(() => false)) return { ...result, status: 'REVIEW', reason: 'FINAL_UNVERIFIED', finalScreen: false };
    shown(result);
    const left = Date.parse(scope.expiresAt) - Date.now();
    await new Promise(done => { const timer = setTimeout(done, Math.max(0, left)); signal?.addEventListener('abort', () => { clearTimeout(timer); done(); }, { once: true }); if (signal?.aborted) { clearTimeout(timer); done(); } });
    let closed = true;
    for (const tabId of driver.tabs()) closed = await driver.call('close_tab', { tabId }).then(reply => reply.closed === true, () => false) && closed;
    return closed ? { ...result, tab: 'CLOSED' } : { ...result, status: 'REVIEW', reason: 'TAB_LEFT_OPEN' };
  } catch (error) { return none(CODE.test(error?.code ?? '') ? error.code : 'REQUEST_INVALID'); }
  finally { await driver?.close(); }
}

function main([mode, path, ...more]) {
  if (mode === 'run') fail('USE_SHARED_BRIDGE');
  if (mode !== 'show' || !path || more.length) throw new Error('Usage: pilot.mjs show <request.json>');
  const scope = lockScope(JSON.parse(readFileSync(path, 'utf8')));
  console.log(JSON.stringify(scope, null, 2) + '\nscope ' + fingerprint(scope));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(CODE.test(error.code ?? '') ? error.code : error.message); process.exitCode = 1; }
}
