// The real bundle in jsdom against the demo over HTTP on a free loopback port. No browser, Next, Nest, Harness or website.
//   node --test tools/harness724/lite/lite.test.mjs
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { build, createPage, panelSource, startDemo } from './lite.mjs';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('synthetic')]);
let built, demo;
before(async () => {
  built = await build();
  demo = await startDemo({ port: 0, built });
});
after(() => demo?.close());

// fetch sets Host and Origin itself, so the checks need a plain request.
const call = (method, path, headers = {}, body) => new Promise((done, failed) => {
  const req = request(new URL(path, demo.url), { method, headers }, async res => {
    let text = '';
    for await (const part of res) text += part;
    done({ status: res.statusCode, headers: res.headers, text });
  });
  req.on('error', failed).end(body);
});
const until = async (check, label) => {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise(done => setTimeout(done, 30))) {
    const value = check();
    if (value) return value;
  }
  assert.fail('Waited too long: ' + label);
};

test('the bundle holds the genuine component and one React, without Next or a cookie reader', () => {
  const source = panelSource();
  assert.equal(built.component.path, join(source, 'apps/frontend/src/components/harness724/inventory.component.tsx'));
  assert.ok(built.inputs.some(name => name.endsWith('components/harness724/inventory.component.tsx')));
  assert.equal(built.inputs.filter(name => /\/react\/index\.js$/.test(name)).length, 1);
  assert.deepEqual(built.inputs.filter(name => /custom\.fetch|node_modules\/(?:\.pnpm\/)?next@?/.test(name)), []);
  assert.doesNotMatch(built.script, /document\.cookie|loggedAuth|impersonate|showorg/);
  assert.match(built.style, /\.max-h-48/);
});

test('every path of the genuine controller passes the client, and the demo answers only such paths', () => {
  const controller = readFileSync(join(panelSource(), 'apps/backend/src/api/routes/harness724.controller.ts'), 'utf8');
  const genuine = [...controller.matchAll(/@(Get|Post)\((?:'([^']*)')?\)/g)].map(([, method, path]) => method.toUpperCase() + ' /harness724' + (path ? '/' + path : ''));
  const client = readFileSync(new URL('./fetch.js', import.meta.url), 'utf8').match(/^const routes = \/(.*)\/;$/m)[1];
  for (const route of genuine) assert.match(route.split(' ')[1].replace(':id', '3f0c-1%20a'), new RegExp(client));
  for (const path of ['//example.com/harness724', 'https://example.com', '/auth/login', '/harness724/../auth', '/integrations', '/harness7240']) assert.doesNotMatch(path, new RegExp(client));
  const routes = [...readFileSync(new URL('./demo.mjs', import.meta.url), 'utf8').matchAll(/^ {4}'((?:GET|POST) \/harness724[^']*)'/gm)].map(([, route]) => route);
  assert.equal(routes.length, 4);
  for (const route of [...routes, 'GET /harness724/preview130/:id']) assert.ok(genuine.includes(route), route);
});

test('the demo is labelled, closed to other sites and refuses everything it does not play', async () => {
  const page = await call('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.text, /<title>DEMO · [\s\S]*DEMO\. Everything here is invented\./);
  assert.equal(page.headers['x-harness724-demo'], 'synthetic');
  assert.match(page.headers['content-security-policy'], /default-src 'none'.*connect-src 'self'/);
  const origin = demo.url.slice(0, -1);
  assert.equal((await call('GET', '/', { Host: 'postiz130.localhost:4735' })).status, 403);
  assert.equal((await call('POST', '/harness724/preview130', {}, '{}')).status, 403);
  assert.equal((await call('POST', '/harness724/preview130', { Origin: 'https://example.com' }, '{}')).status, 403);
  for (const path of ['compose', 'inventory/refresh', 'inventory/brands', 'draft-1/target']) {
    const answer = await call('POST', '/harness724/' + path, { Origin: origin }, '{}');
    assert.deepEqual([answer.status, answer.text], [409, '{"message":"DEMO_ONLY"}']);
  }
  const query = '?' + new URLSearchParams({ name: 'a.png', type: 'image/png', size: png.length, sha256: '0'.repeat(64) });
  const wrong = await call('POST', '/harness724/preview130/media' + query, { Origin: origin }, png);
  assert.deepEqual([wrong.status, wrong.text], [400, '{"message":"MEDIA_CHECKSUM"}']);
  assert.equal((await call('GET', '/harness724/preview130/unknown')).status, 404);
  await assert.rejects(startDemo({ port: Number(new URL(demo.url).port), built }), { code: 'EADDRINUSE' });
});

test('for the Nest host it serves three files, no demo label, and leaves the routes alone', async () => {
  const page = await createPage({ at: '/lite/', built });
  const get = (url, method = 'GET') => {
    const seen = {};
    const res = { writeHead(status, headers) { Object.assign(seen, { status, headers }); return res; }, end(body) { seen.body = body; } };
    return page({ method, url }, res) && seen;
  };
  const { status, headers, body } = get('/lite/');
  assert.equal(status, 200);
  assert.doesNotMatch(body + JSON.stringify(headers), /demo/i);
  assert.equal(get('/lite/panel.js').body, built.script);
  assert.equal(get('/lite/panel.css').body, built.style);
  for (const url of ['/', '/harness724', '/harness724/inventory', '/lite/other']) assert.equal(get(url), false);
  assert.equal(get('/lite/', 'POST'), false);
});

test('a picture goes through the real panel and ends as a refusal, never as a verified preview', async t => {
  const { window } = new JSDOM(await (await fetch(demo.url)).text(), { url: demo.url, runScripts: 'outside-only', pretendToBeVisual: true });
  t.after(() => window.close());
  const paths = [];
  const define = (name, value) => Object.defineProperty(window, name, { configurable: true, value });
  define('crypto', webcrypto);
  define('Blob', Blob);
  window.URL.createObjectURL = () => 'blob:' + demo.url + 'synthetic';
  window.URL.revokeObjectURL = () => {};
  define('fetch', (path, { mode, credentials, redirect, headers, ...options }) => {
    paths.push((options.method ?? 'GET') + ' ' + path.split('?')[0]);
    assert.deepEqual([mode, credentials, redirect, Object.keys(headers).sort()], ['same-origin', 'same-origin', 'error', ['Accept', 'Content-Type']]);
    return fetch(new URL(path, demo.url), { ...options, headers: { ...headers, Origin: demo.url.slice(0, -1) } });
  });
  window.eval(built.script);
  const { document } = window;
  const text = () => document.body.textContent;
  const labelled = (label, tag) => [...document.querySelectorAll('label')].find(item => item.textContent.startsWith(label))?.querySelector(tag);
  const choose = async (label, value) => {
    const box = await until(() => { const found = labelled(label, 'select'); return found && [...found.options].some(item => item.value === value) && found; }, label);
    box.value = value;
    box.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  await choose('Postiz channel', 'demo-channel-1');
  await choose('Chrome profile for this channel', 'Demo profile');
  await choose('Account in this profile', 'demo-kurgu.kahve');
  const input = labelled('One PNG image, one MP4', 'input');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([png], 'örnek görsel.png', { type: 'image/png' })] });
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
  await until(() => document.querySelector('img[alt="Your file ornek-gorsel.png"]'), 'thumbnail');
  const tick = labelled('I compared the channel', 'input');
  await until(() => !tick.disabled, 'tick');
  tick.click();
  const show = await until(() => [...document.querySelectorAll('button')].find(item => item.textContent === 'Show preview only' && !item.disabled), 'button');
  show.click();
  await until(() => /Waiting\. No file was given to the site yet\./.test(text()), 'waiting');
  await until(() => /Refused\. No file was given to the site\./.test(text()), 'refusal');
  assert.match(text(), /Reason: DEMO_ONLY/);
  assert.match(text(), /Demo with invented data\. No file left this Mac/);
  assert.match(text(), /DEMO\. Everything here is invented\./);
  assert.doesNotMatch(text(), /was seen in Chrome|: confirmed/);
  assert.deepEqual(paths.filter(path => path.startsWith('POST')), ['POST /harness724/preview130/media', 'POST /harness724/preview130']);
});
