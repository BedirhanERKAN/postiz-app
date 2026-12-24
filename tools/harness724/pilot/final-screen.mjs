// Postiz's side of two abilities of Browser Assistants that are never taken for each other, see README.md. This file only asks
// whether they are there and whether a permit is still the one that was asked for. It opens nothing.
import { createHash } from 'node:crypto';

// Reading and checking the last screen. It says nothing about writing, so it is never the purpose of a permit.
export const VERIFY = 'final-screen-v1';
// Giving a page the approved file and text and going on to that screen. Only a proposal of ours: no Browser Assistants is known to have it.
export const COMPOSE = 'compose-lease-v1';
export const MAX_MS = 10 * 60_000;
const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(value);
const has = (list, ability) => Array.isArray(list) && list.includes(ability);
// Only a string is a version: a list with one in it would read the same to a pattern.
const versionOf = value => typeof value === 'string' && VERSION.test(value) ? value : null;
// 1.3.0 and earlier cannot have it, whatever an answer says.
const later = version => { const [, major, minor] = VERSION.exec(versionOf(version) ?? '') ?? []; return major !== undefined && (Number(major) > 1 || (Number(major) === 1 && Number(minor) > 3)); };

const fold = value => typeof value === 'string' ? value.normalize('NFKC').toLocaleLowerCase('tr') : null;
// The profiles whose extension is there without a doubt. Browser Assistants names a profile twice in an entry and once more in
// `profiles`, and all three have to agree. Two entries that could both be meant count as none.
function extensions({ version, browsers, profiles }, ability) {
  if (!Array.isArray(browsers) || !Array.isArray(profiles)) return [];
  const meant = name => browsers.filter(item => [item?.profile, item?.browserName].some(value => fold(value) === fold(name))).length;
  return browsers.filter(item => text(item?.browserName) && item.profile === item.browserName && item.connected === true && item.versionMatchesServer === true && item.extensionVersion === version &&
    has(item.capabilities, ability) && meant(item.browserName) === 1 && profiles.filter(name => fold(name) === fold(item.browserName)).length === 1 && profiles.includes(item.browserName)).map(item => item.browserName).slice(0, 32);
}

// What Browser Assistants says about itself: each ability on its own, gateway and extension apart. An extension belongs to one Chrome profile.
export function readSupport(health, pilot = false) {
  const version = health?.server === 'browser-assistants' ? versionOf(health.version) : null, able = later(version);
  return { pilot: pilot === true, version, gateway: able && has(health.gatewayCapabilities, VERIFY), extension: able ? extensions(health, VERIFY) : [],
    composeGateway: able && has(health.gatewayCapabilities, COMPOSE), composeExtension: able ? extensions(health, COMPOSE) : [] };
}
// The same facts after a way through files or the link. Anything odd counts as not there.
export function plainSupport(value, profiles) {
  if (!value || typeof value !== 'object') return null;
  const version = versionOf(value.version), able = later(version);
  const names = list => able && Array.isArray(list) ? list.filter((name, _, all) => text(name) && all.filter(other => fold(other) === fold(name)).length === 1 && (!profiles || profiles.includes(name))).slice(0, 32) : [];
  return { pilot: value.pilot === true, version, gateway: able && value.gateway === true, extension: names(value.extension), composeGateway: able && value.composeGateway === true, composeExtension: names(value.composeExtension) };
}
export const supportReason = (support, profile) => !support?.version ? 'HARNESS_VERSION' : !support.gateway ? 'FINAL_GATEWAY_MISSING' : !support.extension.includes(profile) ? 'FINAL_EXTENSION_MISSING'
  : !support.composeGateway ? 'COMPOSE_GATEWAY_MISSING' : !support.composeExtension.includes(profile) ? 'COMPOSE_EXTENSION_MISSING' : null;

export const textDigest = ({ text: body, title }) => createHash('sha256').update(JSON.stringify([body, title])).digest('hex');
const FIELDS = ['profile', 'origin', 'account', 'minutes'];
export const wanted = (request, origin) => ({ purpose: COMPOSE, profile: request.profile, origin, account: request.account, minutes: MAX_MS / 60_000,
  files: Object.fromEntries(request.files.map(file => [file.name, file.sha256])), textSha256: textDigest(request) });

// Null only if this is our own running permit for exactly this post. `held` is null for the first answer, which names it.
export function permitReason(answer, ask, held = null) {
  const { scope } = answer ?? {}, files = scope?.files ?? {};
  if (!['pending', 'active'].includes(answer?.state) || (held && answer.state !== 'active')) return 'APPROVAL_EXPIRED';
  if (!scope || !text(scope.requestId) || !text(scope.session) || (held && (scope.requestId !== held.requestId || scope.session !== held.session))) return 'LEASE_OTHER_SESSION';
  // A permit to read, or for anything else, is none to write, also if that is what was asked for.
  if (ask.purpose !== COMPOSE || scope.purpose !== COMPOSE) return 'LEASE_PURPOSE';
  if (FIELDS.some(name => scope[name] !== ask[name]) || Object.keys(files).length !== Object.keys(ask.files).length || Object.entries(ask.files).some(([name, sha]) => files[name] !== sha)) return 'APPROVAL_SCOPE';
  if (scope.textSha256 !== ask.textSha256) return 'TEXT_CHANGED';
  if (held && !(Number.isFinite(answer.remainingMs) && answer.remainingMs > 0 && answer.remainingMs <= MAX_MS && Number.isFinite(held.end) && performance.now() < held.end)) return 'APPROVAL_EXPIRED';
  return null;
}
