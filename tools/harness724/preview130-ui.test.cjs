// The channel preview of the real panel component in jsdom. The Postiz routes are a scripted fetch, so
// nothing here reaches a server, Harness, a browser or a site. Every file is synthetic.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { test, beforeEach, afterEach } = require('node:test');
const { JSDOM } = require('jsdom');

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://127.0.0.1:4200/harness724', pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'sessionStorage', 'HTMLElement']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : window[name] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement } = require('react');
const { createRoot } = require('react-dom/client');
const { SWRConfig } = require('swr');
const output = process.env.H724_TEST_BUILD;
assert.ok(output);
const { InventoryComponent } = require(join(output, 'apps/frontend/src/components/harness724/inventory.component.js'));

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const png = (note = 'a') => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(note)]);
const mp4 = (note = 'a') => Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom' + note)]);
const file = (name, bytes, type = name.endsWith('.mp4') ? 'video/mp4' : 'image/png') => new File([bytes], name, { type });

const channel = (id, identifier, change = {}) => ({ id, name: 'Channel ' + id, identifier, internalId: 'x-' + id, display: null,
  disabled: false, inBetweenSteps: false, refreshNeeded: false, ...change });
const target = (platform, value, change = {}) => ({ key: platform + value, profile: 'Test', platform, label: 'Örnek ' + value, handle: value, target: 'handle:' + value,
  last: '2026-12-23T08:00:00.000Z', state: 'SEEN', brand: null, suggestions: [], warnings: [], preparable: false, ...change });
const inventory = (change = {}) => ({ platforms: ['facebook', 'youtube', 'linkedin', 'instagram', 'tiktok'], expandable: [], enterable: [], composer: 'open', preparations: [],
  scans: [], brands: [], groups: [], drafts: [], associations: [],
  targets: [target('instagram', 'kurgu.kahve'), target('instagram', 'kurgu.cicek', { profile: 'Other' }), target('instagram', 'kurgu.eski', { state: 'STALE' }),
    target('facebook', 'kurgukahve', { target: 'id:900000000001' }), target('youtube', '@kurgu')], ...change });

// jsdom decodes no video. This one shows a colour for each part of the clip, or cannot be opened.
let clip;
Object.defineProperty(window.HTMLMediaElement.prototype, 'src', { configurable: true, get() { return this.getAttribute('src'); }, set() {
  Object.defineProperty(this, 'duration', { value: 4 });
  setTimeout(() => this.dispatchEvent(new window.Event(clip ? 'loadeddata' : 'error')));
} });
Object.defineProperty(window.HTMLMediaElement.prototype, 'currentTime', { configurable: true, get() { return this.at ?? 0; }, set(at) {
  this.at = at;
  setTimeout(() => this.dispatchEvent(new window.Event('seeked')));
} });
window.HTMLCanvasElement.prototype.getContext = () => {
  let color;
  return { drawImage: video => { color = clip[Math.floor(video.currentTime / 4 * clip.length)]; }, getImageData: () => ({ data: Uint8ClampedArray.from({ length: 64 }, (_, index) => [...color, 255][index % 4]) }) };
};

let requests, urls, routes, root, box;
const json = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
beforeEach(() => {
  requests = [];
  clip = [[32, 159, 64], [32, 64, 192]];
  urls = new Map();
  sessionStorage.clear();
  routes = {
    'GET /harness724/inventory': () => json(200, inventory()),
    'GET /integrations/list': () => json(200, { integrations: [channel('ig', 'instagram', { display: '@Kurgu.Kahve' }), channel('ig2', 'instagram-standalone', { display: 'kurgu.kahve' }), channel('fb', 'facebook'), channel('yt', 'youtube'),
      channel('me', 'linkedin'), channel('off', 'instagram', { disabled: true }), channel('half', 'instagram', { inBetweenSteps: true }), channel('old', 'instagram', { refreshNeeded: true })] }),
    'POST /harness724/preview130/media': ({ query }) => json(201, { sha256: query.sha256 }),
    'POST /harness724/preview130': () => json(201, { id: 'run-1', status: 'WAITING' }),
    'GET /harness724/preview130/run-1': () => json(200, { id: 'run-1', status: 'WAITING' }),
  };
  globalThis.fetch = async (address, options = {}) => {
    const url = new URL(address, 'http://127.0.0.1');
    const method = options.method ?? 'GET';
    const body = options.body instanceof Blob ? Buffer.from(await options.body.arrayBuffer()) : options.body && JSON.parse(options.body);
    const entry = { route: method + ' ' + url.pathname, query: Object.fromEntries(url.searchParams), body, type: options.headers['Content-Type'] };
    requests.push(entry);
    assert.ok(routes[entry.route], 'unexpected request ' + entry.route);
    return routes[entry.route](entry);
  };
  URL.createObjectURL = blob => {
    const address = 'blob:' + (urls.size + 1);
    urls.set(address, blob);
    return address;
  };
  URL.revokeObjectURL = address => urls.set(address, null);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  // Whatever a test did, nothing but these routes was ever used.
  const allowed = /^(?:GET \/harness724\/inventory|GET \/integrations\/list|POST \/harness724\/preview130(?:\/media)?|GET \/harness724\/preview130\/run-1)$/;
  assert.deepEqual(requests.map(item => item.route).filter(route => !allowed.test(route)), []);
});

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// The panel locks its fields while it works. A slow computer gets the time it needs, and a wait that never ends is left to the test.
async function settled(check = () => !control('Postiz channel')?.disabled, ms = 4000) {
  for (const end = Date.now() + ms; !check() && Date.now() < end;) await act(async () => pause(10));
}
async function open() {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(createElement(SWRConfig, { value: { provider: () => new Map() } }, createElement(InventoryComponent, { profiles: ['Test', 'Other'] }))));
  await act(async () => pause(20));
  await settled(() => control('Postiz channel')?.options.length > 1, 1000);
}
async function until(check, message) {
  for (let round = 0; round < 80; round++) {
    if (check()) return;
    await act(async () => pause(50));
  }
  assert.fail(message ?? String(check));
}
const shown = text => box.textContent.includes(text);
const label = text => [...box.querySelectorAll('label')].find(item => item.textContent.startsWith(text));
const control = text => label(text)?.querySelector('select, input');
const options = text => [...control(text).options].map(item => item.value).filter(Boolean);
const button = text => [...box.querySelectorAll('button')].find(item => item.textContent === text || item.getAttribute('aria-label') === text);
const tick = () => [...box.querySelectorAll('label')].find(item => item.textContent.includes('I compared the channel')).querySelector('input');
const press = async item => { await act(async () => { item.click(); await pause(10); }); await settled(); };
const choose = (text, value) => act(async () => {
  const item = control(text);
  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(item, value);
  item.dispatchEvent(new window.Event('change', { bubbles: true }));
});
const picker = () => control('One PNG image');
const add = async (...files) => {
  await act(async () => {
    Object.defineProperty(picker(), 'files', { configurable: true, value: files });
    picker().dispatchEvent(new window.Event('change', { bubbles: true }));
    await pause(80);
  });
  await settled();
};
async function ready(...files) {
  await open();
  await choose('Postiz channel', 'ig');
  await choose('Chrome profile for this channel', 'Test');
  await choose('Account in this profile', 'instagramkurgu.kahve');
  await add(...files);
  await press(tick());
}
const start = () => press(button('Show preview only'));
const sent = route => requests.filter(item => item.route === route);
const listed = () => [...box.querySelectorAll('ol > li > span')].map(item => item.textContent.replace(/ · .*/, ''));

test('one press hands over the shown bytes and follows the run to its proof', async () => {
  const steps = [{ status: 'WAITING', notice: 'Approve <b>this</b> on the Mac' }, { status: 'RUNNING' }, { status: 'VERIFIED', reason: 'PREVIEW_READY', imageVerified: true, videoVerified: true }];
  routes['GET /harness724/preview130/run-1'] = () => json(200, { id: 'run-1', ...(steps.length > 1 ? steps.shift() : steps[0]) });
  await ready(file('photo-1.png', png()), file('clip-1.mp4', mp4()));
  const files = [['photo-1.png', 'image/png', png()], ['clip-1.mp4', 'video/mp4', mp4()]];
  // The thumbnails are the very bytes that are sent.
  const views = [...box.querySelectorAll('ol img, ol video')];
  assert.deepEqual(views.map(item => [item.tagName, item.hasAttribute('controls')]), [['IMG', false], ['VIDEO', true]]);
  for (const [index, view] of views.entries()) assert.deepEqual(Buffer.from(await urls.get(view.src).arrayBuffer()), files[index][2]);
  assert.ok(shown('The Postiz channel has the same handle.'));
  assert.equal(requests.some(item => item.route.startsWith('POST')), false);

  await start();
  assert.deepEqual(sent('POST /harness724/preview130/media').map(item => [item.query, item.type, item.body]), files.map(([name, type, bytes]) =>
    [{ name, type, size: String(bytes.length), sha256: sha(bytes) }, 'application/octet-stream', bytes]));
  assert.deepEqual(sent('POST /harness724/preview130').map(item => item.body), [{ integrationId: 'ig', profile: 'Test', target: 'handle:kurgu.kahve',
    files: files.map(([name, type, bytes]) => ({ name, type, size: bytes.length, sha256: sha(bytes), ...(type === 'video/mp4' ? { colors: ['#209f40', '#2040c0'] } : {}) })) }]);
  assert.ok(shown('No file was given to the site yet'));
  await until(() => shown('Approve <b>this</b> on the Mac'));
  assert.equal(box.querySelector('[role=status] b'), null);
  // A second press is impossible while the first run is open, even after a new tick.
  await press(tick());
  assert.deepEqual([tick().checked, button('Show preview only').disabled], [true, true]);
  await until(() => shown('Working in Chrome'));
  await until(() => shown('The preview was seen in Chrome and discarded again. Nothing was shared.'));
  assert.ok(shown('Image preview: confirmed') && shown('Video preview: confirmed'));
  const polls = sent('GET /harness724/preview130/run-1').length;
  await act(async () => pause(1600));
  assert.equal(sent('GET /harness724/preview130/run-1').length, polls);
  assert.equal(sent('POST /harness724/preview130').length, 1);
});

test('only real PNG and MP4 bytes within the limits are taken, under plain unique names', async () => {
  await open();
  for (const [bad, message] of [
    [file('a.jpg', Buffer.from('ffd8ffe000104a46', 'hex'), 'image/jpeg'), 'is not a PNG image'], [file('a.png', mp4()), 'is not a PNG image'], [file('a.mp4', png()), 'is not a PNG image'],
    [file('a.png', Buffer.alloc(0)), 'is not a PNG image'], [file('a.png', Buffer.concat([png(), Buffer.alloc(5 * 1024 * 1024)])), '5 MB together'],
    [Object.assign(file('gone.png', png()), { arrayBuffer: () => Promise.reject(new Error('gone')) }), 'could not be read'],
  ]) {
    await add(bad);
    assert.ok(shown(message), bad.name + ' ' + message);
    assert.deepEqual(listed(), []);
  }
  await add(file('../../Işık Görüntüsü 1.PNG', png(), ''), file('second.png', png('b')));
  assert.deepEqual([listed(), picker().disabled], [['1. Isik-Goruntusu-1.png'], false]);
  assert.ok(shown('second.png was not added. One preview takes one PNG image and one MP4 video.'));
  await add(file('big.mp4', Buffer.concat([mp4(), Buffer.alloc(5 * 1024 * 1024 + 1 - mp4().length - png().length)])));
  assert.ok(shown('big.mp4 was not added. All files together can have 5 MB.'));
  await add(file('şşş.mp4', mp4()));
  assert.deepEqual([listed(), picker().disabled], [['1. Isik-Goruntusu-1.png', '2. sss.mp4'], true]);
  const { src } = box.querySelector('ol img');
  await press(button('Remove Isik-Goruntusu-1.png'));
  assert.deepEqual([listed(), urls.get(src), picker().disabled], [['1. sss.mp4'], null, false]);
  await add(file('-_.png', png()));
  assert.deepEqual(listed(), ['1. sss.mp4', '2. media.png']);
});

test('colours come from the clip itself, and an unclear clip names none', async () => {
  for (const [colors, expected] of [[[[0, 0, 0], [81, 0, 0]], ['#000000', '#510000']], [[[0, 0, 0], [80, 80, 80]], undefined], [[[9, 9, 9], [100, 9, 9], [9, 9, 255]], ['#090909', '#0909ff']],
    [[[50, 50, 50]], undefined], [null, undefined]]) {
    requests = [];
    clip = colors;
    await ready(file('clip.mp4', mp4()));
    assert.equal(shown('No two clearly different colours were found'), !expected);
    await start();
    assert.deepEqual(sent('POST /harness724/preview130')[0].body.files[0].colors, expected);
    // The copy used for sampling is released again.
    assert.equal([...urls.values()].filter(Boolean).length, 1);
    await act(async () => root.unmount());
    sessionStorage.clear();
  }
});

test('the tick covers one channel, profile, account and file list', async () => {
  await ready(file('a.png', png('a')), file('b.mp4', mp4('b')));
  for (const [name, change] of [['file', () => press(button('Remove b.mp4'))], ['new file', () => add(file('b.mp4', mp4('c')))],
    ['profile', () => choose('Chrome profile for this channel', 'Other')], ['channel', () => choose('Postiz channel', 'ig2')]]) {
    assert.deepEqual([tick().checked, button('Show preview only').disabled], [true, false], name);
    await change();
    assert.deepEqual([tick().checked, button('Show preview only').disabled], [false, true], name);
    if (['profile', 'channel'].includes(name)) {
      assert.equal(control('Account in this profile').value, '');
      await choose('Postiz channel', 'ig');
      await choose('Chrome profile for this channel', 'Test');
      await choose('Account in this profile', 'instagramkurgu.kahve');
      assert.equal(tick().checked, false, name + ' and back');
    }
    await press(tick());
  }
  assert.equal(requests.some(item => item.route.startsWith('POST')), false);
});

test('channels and accounts are limited to active Instagram ones in the chosen profile', async () => {
  await open();
  assert.deepEqual(options('Postiz channel'), ['ig', 'ig2']);
  await choose('Postiz channel', 'ig');
  await choose('Chrome profile for this channel', 'Test');
  assert.deepEqual(options('Account in this profile'), ['instagramkurgu.kahve']);
  await choose('Chrome profile for this channel', 'Other');
  assert.deepEqual(options('Account in this profile'), ['instagramkurgu.cicek']);
  await choose('Account in this profile', 'instagramkurgu.cicek');
  assert.ok(shown('Postiz cannot prove that the channel is this account'));
  await add(file('a.png', png()));
  assert.equal(tick().disabled, true);
  await act(async () => root.unmount());
  routes['GET /harness724/inventory'] = () => json(200, inventory({ targets: [] }));
  await open();
  await choose('Postiz channel', 'ig2');
  await choose('Chrome profile for this channel', 'Test');
  assert.ok(shown('Refresh Instagram accounts in this profile first'));
});

test('without channels nothing can be chosen, and offline mode has no channel preview', async () => {
  for (const reply of [() => json(404, { message: 'Not Found' }), () => json(200, { integrations: [] })]) {
    routes['GET /integrations/list'] = reply;
    await open();
    assert.ok(shown('No active channel for these sites'));
    assert.equal(tick().disabled, true);
    await act(async () => root.unmount());
  }
  routes['GET /harness724/inventory'] = () => json(200, inventory({ composer: null }));
  await open();
  assert.equal(shown('Preview a post for a Postiz channel'), false);
});

test('a refused or interrupted transfer starts no preview; a server without staging gets the digests alone', async () => {
  const media = 'POST /harness724/preview130/media';
  for (const [reply, message] of [[() => json(400, { message: 'MEDIA_INVALID' }), 'Choose one PNG image, one MP4 video, or one of each'], [() => json(500, 'x'), 'a.png was not accepted'], [() => { throw new TypeError('x'); }, 'was interrupted'],
    [() => json(400, { message: 'MEDIA_LIMIT' }), 'Too many handed-over files']]) {
    routes[media] = reply;
    await ready(file('a.png', png()), file('b.mp4', mp4()));
    await start();
    assert.ok(shown(message), message);
    assert.deepEqual([sent('POST /harness724/preview130').length, tick().checked], [0, false]);
    await act(async () => root.unmount());
  }
  assert.equal(sent(media).length, 4);
  routes[media] = () => json(404, { message: 'Not Found' });
  routes['POST /harness724/preview130'] = () => json(400, { message: 'FILE_NOT_STAGED' });
  await ready(file('a.png', png()), file('b.mp4', mp4()));
  await start();
  assert.deepEqual([sent(media).length, sent('POST /harness724/preview130').length], [5, 1]);
  assert.ok(shown('A chosen file is not in the Harness uploads folder'));
});

test('an unclear answer is never repeated and never called a success', async () => {
  const path = 'POST /harness724/preview130';
  const lost = 'A preview may have started';
  for (const [reply, message] of [[() => { throw new TypeError('x'); }, lost], [() => json(502, 'x'), lost], [() => json(201, 'x'), lost], [() => json(201, { id: '../x', status: 'RUNNING' }), lost],
    [() => json(201, { id: 'run-1', status: 'DONE' }), lost], [() => json(201, { id: 'run-1', status: 'toString' }), lost], [() => json(404, {}), 'not available on this server'],
    [() => json(409, { message: 'PREPARATION_OPEN' }), 'Another preview is still open'], [() => json(409, { message: 'BRIDGE_MODE' }), 'Start the matching one'], [() => json(403, {}), 'The preview was not accepted']]) {
    requests = [];
    routes[path] = reply;
    await ready(file('a.png', png()));
    await start();
    assert.ok(shown(message), message);
    assert.deepEqual([sent(path).length, sent('GET /harness724/preview130/run-1').length, box.querySelector('[role=status].rounded'), button('Show preview only').disabled], [1, 0, null, true]);
    await act(async () => root.unmount());
  }
});

test('a final status without proof for every sent kind is not shown as confirmed', async () => {
  for (const [answer, yes, no] of [
    [{ status: 'VERIFIED', imageVerified: true }, ['Not every preview was confirmed', 'Image preview: confirmed', 'Video preview: not confirmed'], ['Nothing was shared.']],
    [{ status: 'VERIFIED', imageVerified: 'yes', videoVerified: 1 }, ['Not every preview was confirmed', 'Image preview: not confirmed'], ['preview: confirmed']],
    [{ status: 'FAILED', reason: 'UPLOAD_UNCERTAIN' }, ['The outcome is not proven', 'They may already be attached', 'Video preview: not confirmed'], ['preview: confirmed']],
    [{ status: 'REFUSED', reason: 'SOMETHING_NEW', notice: 'n'.repeat(400) }, ['Refused. No file was given', 'Reason: SOMETHING_NEW', 'n'.repeat(300)], ['n'.repeat(301), 'Video preview']],
    [{ status: 'REFUSED', reason: 'constructor', notice: { html: 'x' } }, ['Refused. No file was given'], ['constructor', 'html']],
  ]) {
    routes['POST /harness724/preview130'] = () => json(201, { id: 'run-1', ...answer });
    routes['GET /harness724/preview130/run-1'] = () => json(200, { id: 'run-1', ...answer });
    await ready(file('a.png', png()), file('b.mp4', mp4()));
    await start();
    const status = box.querySelector('[role=status].rounded').textContent;
    for (const text of yes) assert.ok(status.includes(text), text + ' / ' + status);
    for (const text of no) assert.equal(status.includes(text), false, text);
    await press(button('Close this result'));
    assert.deepEqual([box.querySelector('[role=status].rounded'), sessionStorage.length], [null, 0]);
    await act(async () => root.unmount());
  }
});

test('a reload finds the run again, and an unreadable status is neither an end nor a repeat', async () => {
  await ready(file('a.png', png()));
  await start();
  await act(async () => root.unmount());
  requests = [];
  let broken = true;
  routes['GET /harness724/preview130/run-1'] = () => broken ? json(503, {}) : json(200, { id: 'run-1', status: 'VERIFIED', imageVerified: true });
  await ready(file('a.png', png()));
  assert.ok(shown('Örnek kurgu.kahve · handle:kurgu.kahve · Test · a.png'));
  assert.ok(shown('The status could not be read. The preview may still be running.'));
  assert.deepEqual([tick().checked, button('Show preview only').disabled], [true, true]);
  broken = false;
  await until(() => shown('The preview was seen in Chrome'), 'the status recovers');
  assert.equal(sent('POST /harness724/preview130').length, 0);
  await act(async () => root.unmount());
  for (const saved of ['x', '{}', 'null', '{"id":"../x","title":"t","types":[]}']) {
    sessionStorage.setItem('harness724-preview130', saved);
    await open();
    assert.equal(box.querySelector('[role=status].rounded'), null, saved);
    await act(async () => root.unmount());
  }
});
