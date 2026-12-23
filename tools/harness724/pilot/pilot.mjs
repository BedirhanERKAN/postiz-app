// The bridge's half of a pilot: writes down exactly what is asked for, waits for the owner's root-owned answer and watches
// that it still holds. It cannot approve anything and changes no rule. See README.md.
import { randomBytes, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stop } from '../preview130/flow.mjs';
import { ASK_MS, BEAT_MS, checkScope, MINUTES, ORIGINS, scopeDigest, secureFolder } from './pilot-owner.mjs';

export const SESSION = fileURLToPath(new URL('./pilot-session.mjs', import.meta.url));
const exists = path => { try { lstatSync(path); return true; } catch { return false; } };
const mark = (folder, name) => { try { writeFileSync(join(folder, name), '', { mode: 0o600, flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; } };

// Only a file that belongs to the owner's side, in folders nobody else can write to, counts as an answer.
function answer(root, name, uid) {
  const folder = join(root, 'pilot724');
  let fd;
  try {
    secureFolder(folder, uid);
    fd = openSync(join(folder, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== uid || info.mode & 0o022 || info.size > 4096) return { unsafe: true };
    return JSON.parse(readFileSync(fd, 'utf8'));
  } catch (error) { return error.code === 'ENOENT' ? null : { unsafe: true }; } finally { if (fd !== undefined) closeSync(fd); }
}

// Missing for this long, the owner's process counts as gone.
const STALE_MS = 5 * BEAT_MS;

export function openPilot({ root, approverUid = 0, pollMs = 250, askMs = ASK_MS, staleMs = STALE_MS }, request, bytes, folder) {
  const own = join(folder, 'pilot'), [file] = request.files;
  mkdirSync(own, { mode: 0o700 });
  // The site sees a neutral name, and no staged file of the owner can have the same one.
  const name = file && `p724-${randomBytes(4).toString('hex')}.${file.name.split('.').pop()}`;
  const scope = { version: 1, requestId: randomUUID(), job: request.job, createdAt: Date.now(), minutes: MINUTES, platform: request.platform, origin: ORIGINS[request.platform], profile: request.profile,
    account: request.account, label: request.label, kids: request.kids, text: request.text, title: request.title, file: file ? { name, type: file.type, size: file.size, sha256: file.sha256 } : null };
  checkScope(scope); // The owner's side checks the same again and would refuse it.
  const path = join(own, 'request.json'), digest = scopeDigest(scope);
  writeFileSync(path, JSON.stringify({ scope, data: file ? bytes.toString('base64') : null }), { mode: 0o600, flag: 'wx' });
  let until = 0, asked = false, left = 0, since = 0;
  // An unreadable, foreign or old sign is no sign.
  const alive = () => { const beat = answer(root, scope.requestId + '.alive.json', approverUid); return beat?.requestId === scope.requestId && Math.abs(Date.now() - beat.at) <= staleMs; };
  const ended = () => answer(root, scope.requestId + '.ended.json', approverUid);
  return {
    folder: own, path, code: digest.slice(0, 8), askMs, requestId: scope.requestId,
    request: { ...request, files: file ? [{ ...file, name }] : [] },
    async wait(halted) {
      for (const end = Date.now() + askMs; ; await new Promise(done => setTimeout(done, pollMs))) {
        const code = await halted(); if (code) stop(code);
        const found = answer(root, scope.requestId + '.json', approverUid);
        if (found) {
          asked = true;
          const { version, requestId, scopeSha256, approvedAt, expiresAt } = found;
          if (found.unsafe || version !== 1 || requestId !== scope.requestId || scopeSha256 !== digest || !(expiresAt > Date.now()) || !(expiresAt - approvedAt <= MINUTES * 60_000) || !(expiresAt <= Date.now() + MINUTES * 60_000)) stop('APPROVAL_SCOPE');
          [until, left, since] = [expiresAt, expiresAt - Date.now(), performance.now()];
          return until;
        }
        if (Date.now() > end) stop('APPROVAL_NOT_GIVEN');
      }
    },
    // Asked before every single call.
    halted: () => !until || Date.now() >= until || performance.now() - since >= left ? 'APPROVAL_EXPIRED' : ended() ? 'APPROVAL_REVOKED' : alive() ? null : 'APPROVAL_OWNER_GONE',
    used: () => mark(own, 'used'),
    end: () => endPilot({ root, approverUid }, own, scope.requestId, asked),
  };
}

// Gives the permission back and waits until the owner's side says so. Also used by the guard of a killed bridge.
export async function endPilot({ root, approverUid }, folder, requestId, asked = true) {
  mark(folder, 'done');
  for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 100))) {
    const found = answer(root, requestId + '.ended.json', approverUid);
    if (found) return !found.unsafe && found.requestId === requestId && ['RESTORED', 'UNCHANGED'].includes(found.policy) ? 'ENDED' : 'UNVERIFIED';
    // Nobody approved: the owner's side reads `done` before it opens anything.
    if (!asked && !exists(join(root, 'pilot724', 'active.json')) && !exists(join(root, 'pilot724', requestId + '.json'))) return 'NOT_REQUESTED';
  }
  return 'UNVERIFIED';
}
