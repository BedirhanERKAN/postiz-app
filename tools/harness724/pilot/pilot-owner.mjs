#!/usr/bin/env node
// The owner's half of a pilot on the last screen, for an unchanged Browser Assistants 1.3.0. It uses the owner rule that
// 1.3.0 already has (`localUploads`, docs/LOCAL-UPLOAD.md there) and adds what that rule lacks: an end, a single use and
// a fixed text and account. One file without imports of ours, so that a reviewed root-owned copy is all that runs as root.
//   sudo <node> pilot-owner.mjs approve <pilot-request.json>   shows everything, asks for a code, holds the rule open, takes it back
//   sudo <node> pilot-owner.mjs restore                        takes back what a killed run left behind
//   <node> pilot-owner.mjs status                              needs no right
// It never opens a browser, sends nothing and deletes nothing: used copies are moved into its own folder.
import { createHash } from 'node:crypto';
import { chownSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

export const ROOT = '/Library/Application Support/BrowserAssistants';
export const ORIGINS = { instagram: 'https://www.instagram.com', facebook: 'https://business.facebook.com', linkedin: 'https://www.linkedin.com', x: 'https://x.com', youtube: 'https://studio.youtube.com', tiktok: 'https://www.tiktok.com' };
export const MINUTES = 10, ASK_MS = 3 * 60_000, BEAT_MS = 1000;
const MAX_FILE = 5 * 1024 * 1024, KEYS = 'account,createdAt,file,job,kids,label,minutes,origin,platform,profile,requestId,text,title,version';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Control, direction and invisible characters could show the owner something else than what is approved.
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const sha = value => createHash('sha256').update(value).digest('hex');
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = value => plain(value) ? Object.keys(value).sort().join() : '';
const line = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim() && !HIDDEN.test(value);
const exists = path => { try { lstatSync(path); return true; } catch { return false; } };
export const scopeDigest = scope => sha(JSON.stringify(Object.fromEntries(Object.keys(scope).sort().map(key => [key, key === 'file' && scope.file ? Object.fromEntries(Object.keys(scope.file).sort().map(name => [name, scope.file[name]])) : scope[key]]))));

// The same rule as Browser Assistants has for its policy: nobody else may write here or in any folder above.
export function secureFolder(path, uid) {
  for (let current = path; ; current = dirname(current)) {
    const info = statSync(current);
    if (!info.isDirectory() || ![0, uid].includes(info.uid) || info.mode & 0o022) fail('FOLDER_UNSAFE');
    if (dirname(current) === current) return;
  }
}
function readOwned(path, uid, limit, code) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== uid || info.mode & 0o022 || info.size > limit) fail(code);
    return { bytes: readFileSync(fd), mode: info.mode & 0o777 };
  } catch (error) { return error.code === 'ENOENT' ? null : fail(code); } finally { if (fd !== undefined) closeSync(fd); }
}

export function checkScope(value) {
  if (keys(value) !== KEYS || value.version !== 1 || !UUID.test(value.requestId) || !UUID.test(value.job) || !Object.hasOwn(ORIGINS, value.platform) || value.origin !== ORIGINS[value.platform] ||
    value.minutes !== MINUTES || !line(value.profile, 60) || !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(value.account) || !line(value.label, 100) || ![true, false, null].includes(value.kids) ||
    !Number.isSafeInteger(value.createdAt)) fail('SCOPE_INVALID');
  const text = (item, bytes) => typeof item === 'string' && Buffer.byteLength(item) <= bytes && !HIDDEN.test(item.replace(/\n/g, '').replace(/(?<=\p{Extended_Pictographic}\ufe0f?)\u200d(?=\p{Extended_Pictographic})/gu, ''));
  if (!text(value.text, 12_000) || !text(value.title, 400) || value.title.includes('\n')) fail('SCOPE_INVALID');
  const { file } = value;
  if (file === null ? !value.text.trim() : keys(file) !== 'name,sha256,size,type' || !{ 'image/png': /^p724-[0-9a-f]{8}\.png$/, 'video/mp4': /^p724-[0-9a-f]{8}\.mp4$/ }[file.type]?.test(file.name) ||
    !/^[0-9a-f]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 8 || file.size > MAX_FILE) fail('SCOPE_INVALID');
  return value;
}

export function readPilotRequest(path, uid) {
  if (!isAbsolute(path ?? '')) fail('REQUEST_INVALID');
  const found = readOwned(path, uid, 8 * 1024 * 1024, 'REQUEST_INVALID') ?? fail('REQUEST_INVALID');
  let value; try { value = JSON.parse(found.bytes.toString('utf8')); } catch { fail('REQUEST_INVALID'); }
  if (keys(value) !== 'data,scope') fail('REQUEST_INVALID');
  const scope = checkScope(value.scope);
  if (!scope.file) return value.data === null ? { scope, bytes: null } : fail('REQUEST_INVALID');
  const bytes = Buffer.from(String(value.data), 'base64');
  const known = scope.file.type === 'image/png' ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' : bytes.toString('latin1', 4, 8) === 'ftyp';
  if (bytes.length !== scope.file.size || sha(bytes) !== scope.file.sha256 || !known) fail('FILE_DIFFERENT');
  return { scope, bytes };
}

// Everything that is written goes to a new name first, so a reader never sees half a file.
function put(path, content, mode) { const next = `${path}.${process.pid}.tmp`; writeFileSync(next, content, { mode, flag: 'wx' }); renameSync(next, path); }
const paths = root => ({ policy: join(root, 'policy.json'), uploads: join(root, 'uploads'), pilot: join(root, 'pilot724'), journal: join(root, 'pilot724', 'active.json') });

function readRules(root, uid) {
  const found = readOwned(paths(root).policy, uid, 256 * 1024, 'POLICY_UNSAFE');
  if (!found) return { text: null, mode: 0o644, document: { version: 1 } };
  const text = found.bytes.toString('utf8');
  let document; try { document = JSON.parse(text); } catch { fail('POLICY_INVALID'); }
  if (!plain(document) || document.version !== 1 || (document.localUploads !== undefined && !Array.isArray(document.localUploads)) || (document.profiles !== undefined && !plain(document.profiles))) fail('POLICY_INVALID');
  return { text, mode: found.mode, document };
}

// Takes the rule back. Rules that somebody changed in the meantime are kept, only the pilot's own entry goes.
function takeBack(root, uid, journal) {
  const { policy, pilot } = paths(root);
  if (!journal.file) return 'UNCHANGED';
  const { text, mode, document } = readRules(root, uid);
  if (text === journal.original) return 'RESTORED';
  if (text !== null && journal.written.includes(sha(text))) {
    if (journal.original === null) renameSync(policy, join(pilot, journal.requestId + '.policy.json')); else put(policy, journal.original, mode);
    return 'RESTORED';
  }
  const kept = (document.localUploads ?? []).filter(grant => !Object.hasOwn(grant?.files ?? {}, journal.file));
  if (kept.length !== (document.localUploads ?? []).length) put(policy, JSON.stringify({ ...document, localUploads: kept }, null, 2) + '\n', mode);
  return 'CHANGED';
}

function finish(root, uid, journal, reason) {
  const { pilot, uploads, journal: active } = paths(root), policy = takeBack(root, uid, journal);
  if (journal.file && exists(join(uploads, journal.file))) renameSync(join(uploads, journal.file), join(pilot, journal.requestId + '-' + journal.file));
  put(join(pilot, journal.requestId + '.ended.json'), JSON.stringify({ version: 1, requestId: journal.requestId, reason, policy }), 0o644);
  renameSync(active, join(pilot, journal.requestId + '.journal.json'));
  return { reason, policy };
}
const readJournal = (root, uid) => { const found = readOwned(paths(root).journal, uid, 512 * 1024, 'JOURNAL_UNSAFE'); return found && JSON.parse(found.bytes.toString('utf8')); };

export function restore({ root, uid }) {
  secureFolder(root, uid);
  const journal = readJournal(root, uid);
  return journal ? finish(root, uid, journal, 'RESTORED_BY_OWNER') : null;
}

// Holds the permission as long as this process runs, and at most ten minutes. `confirm(code)` is the owner's answer.
// `media` has no switch on the command line: a rule of 1.3.0 is open to every local session and outlives a killed process,
// so a post with a file is refused here until the gateway itself can bind an upload. Only the tests set it. See README.md.
export async function approve({ root, uid, userUid, path, confirm, say, signal, settleMs = 3000, windowMs = MINUTES * 60_000, beatMs = BEAT_MS, media = false }) {
  secureFolder(root, uid);
  const { policy, uploads, pilot, journal: active } = paths(root);
  if (exists(active)) fail('PILOT_ACTIVE');
  const { scope, bytes } = readPilotRequest(path, userUid), folder = dirname(path), digest = scopeDigest(scope);
  if (scope.file && media !== true) fail('MEDIA_PILOT_CLOSED');
  const marked = name => exists(join(folder, name));
  const open = () => { const age = Date.now() - scope.createdAt; if (!(age > -60_000 && age <= ASK_MS)) fail('REQUEST_EXPIRED'); if (marked('done')) fail('REQUEST_CLOSED'); if (exists(join(pilot, scope.requestId + '.json')) || exists(join(pilot, scope.requestId + '.ended.json'))) fail('REQUEST_USED'); };
  open();
  say(`Pilot, son paylaşım ekranına kadar. Yayınlama yetkisi içermez.
  Platform    ${scope.platform}  (${scope.origin})
  Profil      ${scope.profile}
  Hesap       ${scope.account}  (${scope.label})
  Dosya       ${scope.file ? `${scope.file.name}  ${scope.file.type}  ${scope.file.size} bayt\n              SHA-256 ${scope.file.sha256}` : 'yok'}
  Başlık      ${scope.title || '-'}
  Çocuklara özel  ${scope.kids === null ? '-' : scope.kids ? 'evet' : 'hayır'}
  Süre        en çok ${scope.minutes} dakika, dosya bir kez
  Metin:
${scope.text.split('\n').map(item => '    | ' + item).join('\n')}
`);
  if (!await confirm(digest.slice(0, 8))) fail('NOT_CONFIRMED');
  open();
  if (signal?.aborted) fail('NOT_CONFIRMED');

  mkdirSync(pilot, { recursive: true, mode: 0o755 }); secureFolder(pilot, uid);
  const rules = scope.file ? readRules(root, uid) : null;
  const document = (grants, more) => JSON.stringify({ ...rules.document, profiles: { ...rules.document.profiles, [scope.profile]: { ...rules.document.profiles?.[scope.profile], traffic: 'off' } }, localUploads: [...rules.document.localUploads ?? [], ...grants], ...more }, null, 2) + '\n';
  const granted = rules && document([{ profile: scope.profile, origin: scope.origin, files: { [scope.file.name]: scope.file.sha256 } }]), spent = rules && document([]);
  if (rules) {
    if ((rules.document.localUploads ?? []).length >= 32) fail('POLICY_FULL');
    mkdirSync(uploads, { recursive: true, mode: 0o755 }); secureFolder(uploads, uid);
    if (exists(join(uploads, scope.file.name))) fail('FILE_EXISTS');
  }
  // Written first: whatever is cut off after this line can be taken back by `restore`.
  const journal = { version: 1, requestId: scope.requestId, file: scope.file?.name ?? null, original: rules?.text ?? null, written: rules ? [sha(granted), sha(spent)] : [], expiresAt: Date.now() + windowMs };
  writeFileSync(active, JSON.stringify(journal), { mode: 0o600, flag: 'wx' });
  let reason = 'FAILED';
  try {
    if (rules) {
      writeFileSync(join(uploads, scope.file.name), bytes, { mode: 0o400, flag: 'wx' });
      if (userUid !== uid) chownSync(join(uploads, scope.file.name), userUid, -1); // Its folder and the digest in the rule keep it from being exchanged.
      put(policy, granted, rules.mode);
      await new Promise(done => setTimeout(done, settleMs)); // The service rereads its rules every 1.5 s.
    }
    const start = performance.now(), from = Date.now(), end = from + windowMs;
    // The bridge stops as soon as this no longer moves, so a killed owner process ends the job and not only the ten minutes.
    const beat = () => put(join(pilot, scope.requestId + '.alive.json'), JSON.stringify({ version: 1, requestId: scope.requestId, at: Date.now() }), 0o644);
    let beaten = Date.now();
    beat();
    writeFileSync(join(pilot, scope.requestId + '.json'), JSON.stringify({ version: 1, requestId: scope.requestId, scopeSha256: digest, approvedAt: from, expiresAt: end }), { mode: 0o644, flag: 'wx' });
    say('Pilot açık. Erken bitirmek için Ctrl+C.');
    for (let used = !rules; ;) {
      // Both clocks count, so neither a clock set back nor a sleeping Mac makes it longer.
      if (Date.now() >= end || Date.now() < from - 2000 || performance.now() - start >= windowMs) { reason = 'EXPIRED'; break; }
      if (signal?.aborted) { reason = 'REVOKED'; break; }
      if (marked('done')) { reason = 'DONE'; break; }
      if (Date.now() - beaten >= beatMs) { beaten = Date.now(); beat(); }
      if (!used && marked('used')) { used = true; if (readRules(root, uid).text === granted) put(policy, spent, rules.mode); say('Dosya kullanıldı, yükleme kuralı kapatıldı.'); }
      await new Promise(done => setTimeout(done, 100));
    }
  } finally { reason = finish(root, uid, journal, reason); }
  say(`Pilot kapandı (${reason.reason}). Kurallar: ${{ RESTORED: 'eski haline döndü', UNCHANGED: 'hiç değişmedi', CHANGED: 'bu sırada başkası değiştirdi. Pilot kaydı çıkarıldı, profilin traffic ayarını denetleyin' }[reason.policy]}.`);
  return reason;
}

async function main([mode, path, ...rest]) {
  if (rest.length || !['approve', 'restore', 'status'].includes(mode) || (mode === 'approve') !== Boolean(path)) fail('Usage: pilot-owner.mjs approve <request> | restore | status');
  if (process.platform !== 'darwin') fail('MAC_ONLY');
  if (mode === 'status') { process.stdout.write(exists(paths(ROOT).journal) ? 'Pilot açık veya yarım kalmış. Kapatmak için: restore\n' : 'Açık pilot yok.\n'); return; }
  const userUid = Number(process.env.SUDO_UID);
  if (process.getuid() !== 0) fail('ROOT_NEEDED');
  if (mode === 'restore') { process.stdout.write(JSON.stringify(restore({ root: ROOT, uid: 0 }) ?? 'Açık pilot yok.') + '\n'); return; }
  if (!Number.isSafeInteger(userUid) || userUid < 1 || !process.stdin.isTTY) fail('OWNER_TERMINAL_NEEDED');
  const stop = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => stop.abort());
  await approve({ root: ROOT, uid: 0, userUid, path, signal: stop.signal, say: text => process.stdout.write(text + '\n'), async confirm(code) {
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try { return (await input.question(`Yukarıdakilerin tümü doğruysa ${code} yazın: `, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(ASK_MS)]) })).trim() === code; } catch { return false; } finally { input.close(); }
  } });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2)).catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 2; });
