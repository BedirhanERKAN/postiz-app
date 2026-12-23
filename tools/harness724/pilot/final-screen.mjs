// Postiz's side of the ability described in README.md, "The smallest official ability that would do". No released Browser
// Assistants has it. This file only asks whether it is there and whether a permit is still the one that was asked for. It opens nothing.
import { createHash } from 'node:crypto';

export const CAPABILITY = 'final-screen-v1';
export const MAX_MS = 10 * 60_000;
const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(value);
const has = list => Array.isArray(list) && list.includes(CAPABILITY);
// 1.3.0 and earlier cannot have it, whatever an answer says.
const later = version => { const [, major, minor] = VERSION.exec(version ?? '') ?? []; return major !== undefined && (Number(major) > 1 || (Number(major) === 1 && Number(minor) > 3)); };

// What Browser Assistants says about itself, gateway and extension apart. Each extension belongs to one Chrome profile.
export function readSupport(health, pilot = false) {
  const version = health?.server === 'browser-assistants' && VERSION.test(health.version ?? '') ? health.version : null, able = later(version);
  return { pilot: pilot === true, version, gateway: able && has(health.gatewayCapabilities),
    extension: able && Array.isArray(health.browsers) ? health.browsers.filter(item => item?.connected !== false && item?.versionMatchesServer === true && has(item.capabilities) && text(item.browserName)).map(item => item.browserName).slice(0, 32) : [] };
}
// The same facts after a way through files or the link. Anything odd counts as not there.
export function plainSupport(value, profiles) {
  if (!value || typeof value !== 'object') return null;
  const version = VERSION.test(value.version ?? '') ? value.version : null, able = later(version);
  return { pilot: value.pilot === true, version, gateway: able && value.gateway === true, extension: able && Array.isArray(value.extension) ? value.extension.filter(name => text(name) && (!profiles || profiles.includes(name))).slice(0, 32) : [] };
}
export const supportReason = (support, profile) => !support?.version ? 'HARNESS_VERSION' : !support.gateway ? 'FINAL_GATEWAY_MISSING' : !support.extension.includes(profile) ? 'FINAL_EXTENSION_MISSING' : null;

export const textDigest = ({ text: body, title }) => createHash('sha256').update(JSON.stringify([body, title])).digest('hex');
const FIELDS = ['purpose', 'profile', 'origin', 'account', 'minutes'];
export const wanted = (request, origin) => ({ purpose: CAPABILITY, profile: request.profile, origin, account: request.account, minutes: MAX_MS / 60_000,
  files: Object.fromEntries(request.files.map(file => [file.name, file.sha256])), textSha256: textDigest(request) });

// Null only if this is our own running permit for exactly this post. `held` is null for the first answer, which names it.
export function permitReason(answer, ask, held = null) {
  const { scope } = answer ?? {}, files = scope?.files ?? {};
  if (!['pending', 'active'].includes(answer?.state) || (held && answer.state !== 'active')) return 'APPROVAL_EXPIRED';
  if (!scope || !text(scope.requestId) || !text(scope.session) || (held && (scope.requestId !== held.requestId || scope.session !== held.session))) return 'LEASE_OTHER_SESSION';
  if (FIELDS.some(name => scope[name] !== ask[name]) || Object.keys(files).length !== Object.keys(ask.files).length || Object.entries(ask.files).some(([name, sha]) => files[name] !== sha)) return 'APPROVAL_SCOPE';
  if (scope.textSha256 !== ask.textSha256) return 'TEXT_CHANGED';
  if (held && !(answer.remainingMs > 0 && answer.remainingMs <= MAX_MS && performance.now() < held.end)) return 'APPROVAL_EXPIRED';
  return null;
}
