// The fictional sites of the three teams behind one fictional session, for `bridge.mjs mock`. The adapters are the real
// ones. A pass proves the way through panel, link, bridge, publish lock and adapter, and says nothing about a real site.
import { randomUUID } from 'node:crypto';
import { COMPOSE, VERIFY } from '../pilot/final-screen.mjs';
import { adapters } from './adapters.mjs';
import { fakeDriver as meta } from '../platforms/meta/fake-meta.mjs';
import { fakeDriver as pro } from '../platforms/pro/fake-driver.mjs';
import { fakeDriver as video } from '../platforms/video/fake-driver.mjs';

// One name for all sites, and what each team calls it.
export const FINAL_SCENARIOS = { 'ok': {}, 'wrong-account': { linkedin: 'other-actor' }, 'login': { tiktok: 'logged-out' }, 'upload-unclear': {}, 'tab-stuck': {}, 'session-dies': {},
  // What the ability in ../pilot/README.md has to refuse, and Browser Assistants without it.
  'other-session': {}, 'other-target': {}, 'text-changed': {}, 'permit-expired': {}, 'gateway-130': {}, 'extension-old': {}, 'no-version': {},
  'read-only-support': {}, 'compose-gateway-only': {}, 'compose-other-profile': {}, 'read-purpose': {} };

export const fictionalHealth = (scenario, health = { browsers: [{ browserName: 'Test', versionMatchesServer: true, capabilities: [] }] }, version = scenario === 'gateway-130' ? '1.3.0' : '1.5.0') => ({ ...health, server: 'browser-assistants',
  ...(scenario === 'no-version' ? { version: undefined } : { version }), profiles: [...health.browsers.map(item => item.browserName), ...(scenario === 'compose-other-profile' ? ['Diger'] : [])], gatewayCapabilities: scenario === 'gateway-130' ? [] : scenario === 'read-only-support' ? [VERIFY] : [VERIFY, COMPOSE],
  browsers: health.browsers.map(item => ({ ...item, profile: item.browserName, connected: true, extensionVersion: version, capabilities: [...item.capabilities, ...(scenario === 'extension-old' ? [] : ['read-only-support', 'compose-gateway-only', 'compose-other-profile'].includes(scenario) ? [VERIFY] : [VERIFY, COMPOSE])] }))
    .concat(scenario === 'compose-other-profile' ? [{ browserName: 'Diger', profile: 'Diger', connected: true, extensionVersion: version, versionMatchesServer: true, capabilities: [COMPOSE] }] : []) });

export function fakeSite({ scenario = 'ok', request, store, log = () => {}, die = () => {} }) {
  const { platform, profile, account, label } = request, named = FINAL_SCENARIOS[scenario]?.[platform] ?? scenario;
  const site = {
    instagram: () => meta({ input: adapters.get(platform).input(request), scenario: named }), facebook: () => meta({ input: adapters.get(platform).input(request), scenario: named }),
    linkedin: () => pro({ is: named, profile, account, pageName: label }), x: () => pro({ is: named, profile, account }),
    youtube: () => video({ scenario: named }), tiktok: () => video({ scenario: named }),
  }[platform]();
  const tabs = site.tabs ?? site.site.tabs, pressed = site.pressed ?? site.site.log;
  const is = name => scenario === name;
  let checked = false;
  const status = () => { const now = store?.read(); return now?.scope && ['pending', 'active'].includes(now.state) ? { state: now.state, requestId: now.scope.requestId, scope: now.scope, remainingMs: 500_000 } : { state: 'none', last: null }; };
  // The proposed permit: one session, one target, one text, one time.
  const permit = ({ action, timeoutMs, ...ask }) => {
    if (action === 'request') { store.write({ state: 'pending', scope: { ...ask, requestId: randomUUID(), session: 'local-pilot-0a1b', ...(is('other-target') ? { account: 'baska.hesap' } : {}) } }); return { ...status(), approvalMs: 180_000 }; }
    const now = store?.read();
    if (action === 'wait') { store.write({ ...now, state: 'active' }); return { state: 'active' }; }
    if (is('permit-expired')) return { state: 'none', last: { reason: 'expired' } };
    const seen = status();
    if (action !== 'status' || !seen.scope) return seen;
    return { ...seen, scope: { ...seen.scope, ...(is('other-session') ? { requestId: randomUUID(), session: 'local-baska-9f9f' } : {}), ...(is('read-purpose') ? { purpose: VERIFY } : {}), ...(is('text-changed') ? { textSha256: 'a'.repeat(64) } : {}) } };
  };
  return { tabs, pressed, status, revoke() { store?.write({ state: 'none' }); }, async call(tool, args) {
    log({ tool, tabId: args.tabId, files: args.files, value: args.value });
    if (tool === 'upload_lease') return permit(args);
    if (tool === 'list_tabs') return { tabs: [...tabs.keys()].map(tabId => ({ tabId, profile })) };
    if (scenario === 'session-dies' && tool === 'verify') die();
    // Only the check before the adapter sees the coming release: the teams' adapters still ask for 1.3.0 by name.
    if (tool === 'health' && request.files.length && !checked) { checked = true; return fictionalHealth(scenario, await site.call(tool, args)); }
    const before = pressed.length;
    try { return await site.call(tool, args); } finally { for (const name of pressed.slice(before)) log({ pressed: name }); }
  } };
}
