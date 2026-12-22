// The standalone panel as its own process, in offline mode with fictional accounts.
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { test, before, after } = require('node:test');
const { mkdtempSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Script } = require('node:vm');

let panel, origin, key, cookie, home;
before(async () => {
  home = join(mkdtempSync(join(tmpdir(), 'postiz724-panel-')), 'data');
  panel = spawn(process.execPath, [join(__dirname, 'panel.cjs'), 'offline'], {
    env: { ...process.env, POSTIZ_HARNESS724_PANEL_HOME: home, POSTIZ_HARNESS724_PANEL_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  let text = '';
  for await (const chunk of panel.stdout) {
    text += chunk;
    const link = /(http:\/\/127\.0\.0\.1:\d+)\/\?key=([a-f0-9]{64})/.exec(text);
    if (link) {
      [, origin, key] = link;
      break;
    }
  }
  assert.ok(origin, text);
});
after(() => panel.kill());

const get = (path, headers = {}) => fetch(origin + path, { headers, redirect: 'manual' });
const post = (path, body, headers = {}) => fetch(origin + path, { method: 'POST',
  headers: { cookie, origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('panel: only the printed link signs in, on the exact host and origin', async () => {
  for (const path of ['/', '/?key=' + 'a'.repeat(64), '/panel.js', '/harness724', '/harness724/inventory']) assert.equal((await get(path)).status, 401, path);
  const entry = await get('/?key=' + key);
  assert.deepEqual([entry.status, entry.headers.get('location')], [303, '/']);
  assert.match(entry.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  cookie = entry.headers.get('set-cookie').split(';')[0];
  assert.equal((await get('/harness724', { cookie })).status, 200);
  assert.equal((await post('/harness724/inventory/brands', { name: 'Kurgu' }, { origin: 'https://example.invalid' })).status, 403);
  const { port } = new URL(origin);
  const renamed = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/harness724', headers: { host: 'example.invalid:' + port, cookie } }, resolve).on('error', reject);
  });
  renamed.resume();
  assert.equal(renamed.statusCode, 403);
  assert.equal(statSync(home).mode & 0o077, 0);
});

test('panel: it serves a loadable page and refreshes the three pilot lists', async () => {
  assert.match(await (await get('/', { cookie })).text(), /<div id="root">/);
  const script = await (await get('/panel.js', { cookie })).text();
  assert.doesNotThrow(() => new Script(script));
  const options = await (await get('/harness724', { cookie })).json();
  assert.deepEqual([options.mode, options.profiles], ['offline', ['Synthetic A', 'Synthetic B']]);
  // A second refresh updates the same rows.
  for (let round = 0; round < 2; round++) for (const platform of ['facebook', 'youtube', 'linkedin']) {
    assert.equal((await post('/harness724/inventory/refresh', { profile: 'Synthetic A', platform })).status, 201);
  }
  const view = await (await get('/harness724/inventory', { cookie })).json();
  assert.deepEqual(view.scans.map(item => [item.platform, item.status, item.observed, item.total]),
    [['facebook', 'PARTIAL', 9, null], ['linkedin', 'PARTIAL', 4, 20], ['youtube', 'PARTIAL', 22, null]]);
  assert.equal(view.targets.length, 35);
});

test('panel: composer mode serves the fictional site on its own port and still needs a Mac', async () => {
  const child = spawn(process.execPath, [join(__dirname, 'panel.cjs'), 'composer'], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, POSTIZ_HARNESS724_PANEL_HOME: home, POSTIZ_HARNESS724_PANEL_PORT: '0', POSTIZ_HARNESS724_TEST_COMPOSER_PORT: '0' } });
  try {
    let text = '';
    for await (const chunk of child.stdout) if (/Stop with/.test(text += chunk)) break;
    const [, own, secret] = /(http:\S+)\/\?key=(\w+)/.exec(text);
    const [, site] = /active accounts: (\S+)\//.exec(text);
    assert.notEqual(site, own);
    assert.match(await (await fetch(site + '/composer/youtube')).text(), /type="file"/);
    const entry = await fetch(own + '/?key=' + secret, { redirect: 'manual' });
    const response = await fetch(own + '/harness724/inventory', { headers: { cookie: entry.headers.get('set-cookie').split(';')[0] } });
    assert.equal(response.status, process.platform === 'darwin' ? 200 : 403);
  } finally { child.kill(); }
});
