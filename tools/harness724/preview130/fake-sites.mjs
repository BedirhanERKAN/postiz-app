// The fictional sites of the three teams behind one fictional session, for `bridge.mjs mock`. The adapters are the real
// ones. A pass proves the way through panel, link, bridge, publish lock and adapter, and says nothing about a real site.
import { randomUUID } from 'node:crypto';
import { adapters } from './adapters.mjs';
import { fakeDriver as meta } from '../platforms/meta/fake-meta.mjs';
import { fakeDriver as pro } from '../platforms/pro/fake-driver.mjs';
import { fakeDriver as video } from '../platforms/video/fake-driver.mjs';

// One name for all sites, and what each team calls it.
export const FINAL_SCENARIOS = { 'ok': {}, 'wrong-account': { linkedin: 'other-actor' }, 'login': { tiktok: 'logged-out' }, 'upload-unclear': {}, 'tab-stuck': {}, 'session-dies': {} };

export function fakeSite({ scenario = 'ok', request, log = () => {}, die = () => {} }) {
  const { platform, profile, account, label } = request, named = FINAL_SCENARIOS[scenario]?.[platform] ?? scenario;
  const site = {
    instagram: () => meta({ input: adapters.get(platform).input(request), scenario: named }), facebook: () => meta({ input: adapters.get(platform).input(request), scenario: named }),
    linkedin: () => pro({ is: named, profile, account, pageName: label }), x: () => pro({ is: named, profile, account }),
    youtube: () => video({ scenario: named }), tiktok: () => video({ scenario: named }),
  }[platform]();
  const tabs = site.tabs ?? site.site.tabs, pressed = site.pressed ?? site.site.log;
  const status = () => ({ state: 'none', last: null });
  return { tabs, pressed, status, revoke() {}, async call(tool, args) {
    log({ tool, tabId: args.tabId, files: args.files, value: args.value });
    if (tool === 'upload_lease') return status();
    if (tool === 'list_tabs') return { tabs: [...tabs.keys()].map(tabId => ({ tabId, profile })) };
    if (scenario === 'session-dies' && tool === 'verify') die();
    const before = pressed.length;
    try { return await site.call(tool, args); } finally { for (const name of pressed.slice(before)) log({ pressed: name }); }
  } };
}
