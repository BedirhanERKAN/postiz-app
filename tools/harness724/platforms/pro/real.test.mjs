// The adapter against the real Browser Assistants tool schemas and the page script it ships.
// jsdom stands in for Chrome and the two pages are fictional. No gateway, service or network.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test real.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { act, openPage } from './fake-pages.mjs';
import { prepare } from './index.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const skip = source && existsSync(join(source, 'tests/lease-support.mjs')) && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
const load = path => import(pathToFileURL(join(source, path)));
const { validateCall } = skip ? {} : await load('server/tools.mjs'), { pageFor } = skip ? {} : await load('tests/lease-support.mjs');

const text = 'Sentetik deneme\n\nİkinci paragraf 🙂', hashtags = ['sentetik'], profile = 'Deneme';

function realDriver() {
  const tabs = new Map(), pressed = [], uploads = [], identity = { profile, browserId: 'b', connectionId: 'c' };
  const open = (tabId, url) => { tabs.set(tabId, openPage(pageFor, url, pressed)); return { ...identity, tabId, owned: true, url }; };
  let next = 10;
  return {
    tabs, pressed, uploads, time: { settle: 5, polls: 5, media: 8 }, tools: ['health', 'new_tab', 'navigate', 'snapshot', 'verify', 'click', 'fill', 'upload_file', 'close_tab'],
    async call(tool, args) {
      const { params } = validateCall(tool, args), page = tabs.get(params.tabId);
      if (tool === 'health') return { server: 'browser-assistants', profiles: [profile], browsers: [{ browserName: profile, versionMatchesServer: true, capabilities: ['conditions-v1', 'local-upload-v1'] }], profilePolicies: { [profile]: { disabled: false, accessMode: 'etkileşim', traffic: 'off' } } };
      if (tool === 'new_tab') return open(++next, params.url);
      if (tool === 'navigate') return open(params.tabId, params.url);
      if (tool === 'close_tab') { page.window.close(); tabs.delete(params.tabId); return { closed: true, tabId: params.tabId }; }
      if (tool !== 'upload_file') return { ...identity, ...await act(page, tool, params) };
      uploads.push(page.window.__browserAssistantsFrameV1.resolve(params));
      return act(page, tool, { ...params, origin: page.window.location.origin, deadline: Date.now() + 5000,
        files: params.files.map(name => ({ name, type: name.endsWith('.mp4') ? 'video/mp4' : 'image/png', data: Buffer.from('sentetik').toString('base64') })) });
    },
  };
}

for (const [name, type] of [[], ['sentetik.png', 'image/png'], ['sentetik.mp4', 'video/mp4']]) for (const platform of ['x', 'linkedin']) {
  test(`${platform} ${type ?? 'text'} with the real schemas and page script`, { skip }, async t => {
    const driver = realDriver();
    t.after(() => { for (const page of driver.tabs.values()) page.window.close(); });
    const files = name ? [{ name, type, size: 8, sha256: 'a'.repeat(64) }] : [];
    const result = await prepare(driver, { platform, profile, account: platform === 'x' ? 'kurgu_x' : '4242', accountName: 'Kurgu Kahve', text, hashtags, files });
    assert.deepEqual(result, { outcome: 'READY', reason: null, platform, tabId: result.tabId, account: 'VERIFIED', text: 'EXACT', media: name ? 'SHOWN' : 'NONE', finalButton: 'ENABLED_NOT_PRESSED', tabs: 'OPEN' });
    assert.deepEqual([...driver.tabs.keys()], [result.tabId]);
    assert.deepEqual(driver.pressed, platform === 'linkedin' && name ? ['Medya ekle', 'İleri'] : []);
    assert.ok(driver.uploads.every(field => field.closest('[role="dialog"]') || field.getRootNode().host), 'the file goes to the window, not to the page behind it');
    assert.equal(driver.uploads.length, files.length);
  });
}
