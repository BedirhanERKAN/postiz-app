// The panel page in cloud mode, from a press to the proof: the real page in jsdom, the real server of "panel.sh cloud" as
// its own process, the command it prints for authorized_keys in place of ssh, the real link and the preview130 test bridge.
// No SSH, Chrome, social site or real account. Every file is synthetic.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test, before, after, beforeEach, afterEach } = require('node:test');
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
const Page = require(join(output, 'apps/frontend/src/app/(app)/(site)/harness724/page.js')).default;
const { fixtures } = require(join(output, 'apps/backend/src/services/harness724/fixtures.js'));
const png = fixtures.get('harness724:pixel.png').bytes;
const mp4 = fixtures.get('harness724:clip.mp4').bytes;

// jsdom decodes no video. This one shows the two colours of the test clip.
Object.defineProperty(window.HTMLMediaElement.prototype, 'src', { configurable: true, get() { return this.getAttribute('src'); }, set() {
  Object.defineProperty(this, 'duration', { value: 4 });
  setTimeout(() => this.dispatchEvent(new window.Event('loadeddata')));
} });
Object.defineProperty(window.HTMLMediaElement.prototype, 'currentTime', { configurable: true, get() { return this.at ?? 0; }, set(at) {
  this.at = at;
  setTimeout(() => this.dispatchEvent(new window.Event('seeked')));
} });
window.HTMLCanvasElement.prototype.getContext = () => {
  let color;
  return { drawImage: video => { color = video.currentTime < 2 ? [32, 159, 64] : [32, 64, 192]; }, getImageData: () => ({ data: Uint8ClampedArray.from({ length: 64 }, (_, index) => [...color, 255][index % 4]) }) };
};
URL.createObjectURL = () => 'blob:synthetic';
URL.revokeObjectURL = () => {};

const native = globalThis.fetch;
const pause = ms => new Promise(done => setTimeout(done, ms));
let link, server, home, origin, cookie, printed, requests, scripted, root, box, mac, stops;

before(async () => {
  link = await import('./link.mjs');
  home = join(mkdtempSync(join(tmpdir(), 'postiz724-cloud-panel-')), 'data');
  const env = { ...process.env, POSTIZ_HARNESS724_PANEL_HOME: home, POSTIZ_HARNESS724_PANEL_PORT: '0' };
  delete env.POSTIZ_HARNESS724_SCHEMA_ROOT;
  server = spawn(process.execPath, [join(__dirname, '../panel.cjs'), 'cloud'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  printed = '';
  for await (const chunk of server.stdout) if (/Stop with/.test(printed += chunk)) break;
  const [, address, key] = /(http:\/\/127\.0\.0\.1:\d+)\/\?key=([a-f0-9]{64})/.exec(printed);
  origin = address;
  cookie = (await native(origin + '/?key=' + key, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
});
after(() => server.kill());

beforeEach(() => {
  requests = [];
  scripted = undefined;
  stops = [];
  sessionStorage.clear();
  mac = join(mkdtempSync(join(tmpdir(), 'postiz724-cloud-mac-')), 'previews');
  mkdirSync(mac, { mode: 0o700 });
  globalThis.fetch = async (path, options = {}) => {
    const route = (options.method ?? 'GET') + ' ' + new URL(path, origin).pathname;
    requests.push(route);
    if (scripted) return scripted(route);
    return native(new URL(path, origin), { ...options, headers: { ...options.headers, 'Content-Type': options.headers?.['Content-Type'] ?? 'application/json', cookie, origin } });
  };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  for (const stop of stops.reverse()) await stop();
  // The account inventory and Postiz's own channel list are never loaded.
  assert.deepEqual([...new Set(requests)].filter(route => !/^(?:GET \/harness724(?:\/delivery724|\/final724)?|POST \/harness724\/(?:preview130(?:\/media)?|final724(?:\/cancel)?)|GET \/harness724\/final724\/ready|GET \/harness724\/preview130\/[0-9a-f-]{36})$/.test(route)), []);
});

const config = () => {
  const value = JSON.parse(/^\{.*\}$/m.exec(printed)[0]);
  return link.checkConfig({ ...value, dir: mac, ssh: { host: 'cloud.invalid', port: 22, user: 'preview', identity: '/none/id', knownHosts: '/none/known_hosts' } });
};
async function connect(scenario = 'ok', pace = '40') {
  const bridge = spawn(process.execPath, [join(__dirname, '../preview130/bridge.mjs'), 'mock', '--dir', mac, '--scenario', scenario, '--pace', pace], { stdio: 'ignore' });
  stops.push(() => new Promise(done => { if (bridge.exitCode !== null) return done(); bridge.once('close', done); bridge.kill('SIGTERM'); }));
  dial();
  // First this bridge, then a report that is newer than it. An earlier test may have left its own.
  let since = 0;
  for (const folder of [mac, join(home, 'cloud-preview130')]) {
    const ready = () => { const path = join(folder, 'bridge.json'), value = existsSync(path) && JSON.parse(readFileSync(path)); return value.state === 'READY' && Date.parse(value.updatedAt) > since; };
    for (const end = Date.now() + 10_000; !ready(); await pause(50)) assert.ok(Date.now() < end, 'the Mac connects');
    since = Date.now();
  }
}
function dial() {
  const [command, ...parts] = /^restrict,command="([^"]+)"$/m.exec(printed)[1].split(' ');
  const stop = new AbortController();
  const done = link.runLink({ config: config(), signal: stop.signal, pace: 60, retry: 100, dial: () => spawn(process.env.H724_CLOUD_NODE ?? command, parts, { stdio: ['pipe', 'pipe', 'inherit'] }) });
  stops.push(async () => { stop.abort(); await done; });
}

async function until(check, message, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (check()) return;
    await act(async () => pause(50));
  }
  assert.fail(message + '\n' + box.textContent);
}
const shown = text => box.textContent.includes(text);
const control = text => [...box.querySelectorAll('label')].find(item => item.textContent.startsWith(text))?.querySelector('select, input');
const options = text => [...control(text).options].map(item => item.value).filter(Boolean);
const button = text => [...box.querySelectorAll('button')].find(item => item.textContent === text);
const tick = () => [...box.querySelectorAll('label')].find(item => item.textContent.includes('I compared the channel')).querySelector('input');
const choose = (text, value) => act(async () => {
  const item = control(text);
  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(item, value);
  item.dispatchEvent(new window.Event('change', { bubbles: true }));
});
async function open(ready = () => control('Postiz channel'), Component = Page) {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(createElement(SWRConfig, { value: { provider: () => new Map() } }, createElement(Component))));
  await until(ready, 'the page loads');
}
async function press(files) {
  await open();
  await choose('Postiz channel', 'panel-channel-instagram');
  await choose('Chrome profile for this channel', 'Test');
  await choose('Account in this profile', options('Account in this profile')[0]);
  await act(async () => {
    Object.defineProperty(control('One PNG image'), 'files', { configurable: true, value: files });
    control('One PNG image').dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  await until(() => !tick().disabled, 'the files are read');
  await act(async () => tick().click());
  await act(async () => button('Show preview only').click());
}
const image = () => new File([png], 'photo-1.png', { type: 'image/png' });
const jobs = () => readdirSync(join(home, 'cloud-preview130')).filter(name => name.length === 36);

test('cloud panel: without a connected Mac nothing is handed over', async () => {
  await press([image()]);
  await until(() => shown('Your Mac is not connected, or its preview bridge is not running.'), 'the refusal');
  assert.deepEqual([jobs(), tick().checked, shown('this Mac')], [[], false, false]);
});

test('cloud panel: one press shows a picture and a clip through API, link and test bridge', async () => {
  await connect();
  await press([image(), new File([mp4], 'clip-1.mp4', { type: 'video/mp4' })]);
  await until(() => shown('The preview was seen in Chrome and discarded again. Nothing was shared.'), 'the proof');
  assert.ok(shown('Image preview: confirmed') && shown('Video preview: confirmed') && shown('Test run without Chrome.') && shown('Test mode.'));
  assert.equal(shown('this Mac'), false);
  const [job] = jobs();
  const status = JSON.parse(readFileSync(join(mac, job, 'status.json')));
  assert.deepEqual([status.outcome, status.mock, status.files.map(file => file.discarded), status.cleanup], ['PREVIEWED', true, ['CONFIRMED', 'CONFIRMED'], { tabs: 'CLOSED', lease: 'ENDED' }]);
  assert.equal(requests.filter(route => route === 'POST /harness724/preview130').length, 1);
});

test('cloud panel: a link that ends is reported to the server at once', async () => {
  await connect();
  await stops.at(-1)();
  const path = join(home, 'cloud-preview130/bridge.json');
  for (const end = Date.now() + 3000; JSON.parse(readFileSync(path)).state !== 'STOPPED'; await pause(50)) assert.ok(Date.now() < end, 'STOPPED');
});

test('cloud panel: a link that ends during a preview is named as the reason, never as a success', async () => {
  const before = jobs();
  await connect('ok', '300');
  await press([image()]);
  await until(() => shown('Working in Chrome'), 'the open preview');
  const job = jobs().find(name => !before.includes(name));
  const own = () => JSON.parse(readFileSync(join(mac, job, 'status.json')));
  await until(() => own().state === 'SHOWING', 'the shown picture');
  await stops.at(-1)();
  await until(() => own().state === 'DONE', 'the cleanup');
  assert.deepEqual([own().outcome, own().cleanup], ['CANCELLED', { tabs: 'CLOSED', lease: 'ENDED' }]);
  dial();
  await until(() => shown('The connection to your Mac broke or was ended there, so this preview was stopped.'), 'the reason');
  assert.deepEqual([shown('The outcome is not proven.'), shown('Nothing was shared.')], [true, false]);
});

test('cloud panel: another signed-in account is refused and named as the reason', async () => {
  const { SCENARIOS } = await import('../preview130/fake-instagram.mjs');
  await connect(Object.keys(SCENARIOS).find(item => /account|identity/.test(item)));
  await press([image()]);
  await until(() => shown('Refused. No file was given to the site.'), 'the refusal');
  assert.ok(shown('A different account is active.'));
});

test('cloud panel: only listed choices are offered, and a closed or odd server offers none', async () => {
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  const entry = (id, profile, account) => ({ id, name: 'Channel ' + id, profile, account, target: 'handle:' + account });
  scripted = () => reply(200, { mode: 'cloud', drafts: [], profiles: [], test: false, channels: [entry('a', 'Test', 'kurgu.kahve'), entry('b', 'Other', 'kurgu.cicek')] });
  await open();
  assert.deepEqual([options('Postiz channel'), options('Chrome profile for this channel'), shown('Test mode.'), shown('Refresh all profiles'), shown('Draft')], [['a', 'b'], ['Test', 'Other'], false, false, false]);
  await choose('Postiz channel', 'a');
  await choose('Chrome profile for this channel', 'Other');
  assert.deepEqual([options('Account in this profile'), shown('This channel is not listed for this profile'), tick().disabled], [[], true, true]);
  await act(async () => root.unmount());

  scripted = () => reply(200, { mode: 'cloud', drafts: [], profiles: [] });
  await open();
  assert.deepEqual([options('Postiz channel'), shown('No channel can be previewed.'), tick().disabled], [[], true, true]);
  await act(async () => root.unmount());

  for (const status of [403, 503]) {
    scripted = () => reply(status, {});
    await open(() => shown('unavailable'));
    assert.equal(control('Postiz channel'), undefined);
    await act(async () => root.unmount());
  }
});

test('cloud panel: what the server prints is free of secrets and pairs with a real ssh command line', async () => {
  const secret = readFileSync(join(home, 'cloud-signing.pem'), 'utf8').split('\n')[1];
  assert.equal(printed.includes(secret), false);
  assert.deepEqual(['cloud-signing.pem', 'cloud.json', 'cloud-preview130'].map(name => statSync(join(home, name)).mode & 0o777), [0o600, 0o600, 0o700]);
  assert.deepEqual(config().channels.slice(0, 1), [{ integration: 'panel-channel-instagram', profile: 'Test', account: 'kurgu.kahve' }]);
  if (!existsSync('/usr/bin/ssh')) return;
  // -G only prints what ssh would use. It opens no connection.
  const { spawnSync } = require('node:child_process');
  const { status, stdout, stderr } = spawnSync('/usr/bin/ssh', ['-G', ...link.sshArguments({ ...config().ssh, knownHosts: '/none/known hosts' })], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  // Exactly one key, also when its file is missing. The user's own keys are never offered.
  assert.deepEqual(stdout.split('\n').filter(line => line.startsWith('identityfile ')), ['identityfile /none/id']);
  for (const line of ['hostname cloud.invalid', 'user preview', 'batchmode yes', 'stricthostkeychecking true', 'forwardagent no', 'clearallforwardings yes', 'identitiesonly yes', 'identityagent none', 'userknownhostsfile /none/known hosts', 'updatehostkeys false', 'permitlocalcommand no']) {
    assert.ok(stdout.split('\n').includes(line), line + '\n' + stdout);
  }
});

// ---- /launches: six targets, the last screen before publishing ----
const Launches = () => require(join(output, 'apps/frontend/src/components/harness724/launch-preview.js')).default;
const platforms = ['Instagram', 'Facebook', 'LinkedIn', 'X', 'YouTube', 'TikTok'];
const set = (item, value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(item), 'value').set.call(item, value);
  for (const name of ['input', 'change']) item.dispatchEvent(new window.Event(name, { bubbles: true }));
});
const confirm = () => [...box.querySelectorAll('label')].find(item => item.textContent.includes('karşılaştırdım')).querySelector('input');
const target = name => box.querySelector(`fieldset[aria-label="${name}"]`);
const jobRows = () => [...box.querySelectorAll('ul[aria-label="Önizleme işleri"] li')].map(item => item.textContent);
async function fillLaunches(chosen, { files = [image(), new File([mp4], 'clip-1.mp4', { type: 'video/mp4' })], when } = {}) {
  await open(() => target('TikTok'), Launches());
  await set([...box.querySelectorAll('label')].find(item => item.textContent.startsWith('Ortak metin')).querySelector('textarea'), 'Sentetik deneme #test');
  await set(control('Video başlığı'), 'Deneme başlığı');
  await set(control('YouTube için'), 'no');
  await act(async () => {
    Object.defineProperty(control('Bir PNG'), 'files', { configurable: true, value: files });
    control('Bir PNG').dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  await until(() => files.every(file => shown(file.name + ' ·')), 'the files are read');
  for (const name of chosen) await act(async () => target(name).querySelector('input[type=checkbox]').click());
  if (when) await set(control('Önizleme zamanı'), new Date(when - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19));
}
const send = async name => { await until(() => !confirm().disabled, 'everything chosen is possible'); await act(async () => confirm().click()); await act(async () => button(name).click()); };

test('launches: one press shows six targets on their last screen, and nothing is published', async () => {
  await connect();
  await fillLaunches(platforms);
  assert.ok(shown('Yayın kilidi açık') && button('Şimdi son ekranı göster').disabled, 'nothing starts without the tick');
  await send('Şimdi son ekranı göster');
  await until(() => jobRows().filter(row => row.includes('Son ekran görüldü ve kapatıldı. Yayınlanmadı.')).length === 6, 'six last screens', 50_000);
  assert.deepEqual(platforms.filter(name => !jobRows().some(row => row.startsWith(name + ' ·'))), []);
  assert.equal(requests.filter(route => route === 'POST /harness724/final724').length, 1);
  for (const job of jobs().filter(name => existsSync(join(mac, name, 'status.json')))) {
    const status = JSON.parse(readFileSync(join(mac, job, 'status.json')));
    assert.deepEqual([status.outcome, status.final.screen, status.cleanup.tabs], ['PREVIEWED', 'SHOWN', 'CLOSED']);
  }
});

test('launches: a planned preview survives a closed page and starts by itself', async () => {
  await connect();
  await fillLaunches(['X'], { files: [], when: Date.now() + 6000 });
  assert.ok(button('Şimdi son ekranı göster').disabled, 'a chosen time cannot be skipped by accident');
  await send('Önizlemeyi zamanla');
  await until(() => jobRows()[0]?.includes('Zamanını bekliyor'), 'the plan');
  await act(async () => root.unmount());
  await pause(1000);
  await open(() => jobRows().length > 0, Launches());
  await until(() => jobRows()[0].includes('Son ekran görüldü ve kapatıldı.'), 'the last screen', 20_000);
});

test('launches: a plan can be cancelled, and a changed text needs a new tick', async () => {
  await fillLaunches(['LinkedIn'], { files: [], when: Date.now() + 3600_000 });
  await act(async () => confirm().click());
  await set(target('LinkedIn').querySelector('textarea'), 'Başka metin');
  assert.deepEqual([confirm().checked, button('Önizlemeyi zamanla').disabled], [false, true]);
  await send('Önizlemeyi zamanla');
  await until(() => jobRows()[0]?.startsWith('LinkedIn') && jobRows()[0].includes('Zamanını bekliyor'), 'the plan');
  await act(async () => button('İptal et').click());
  await until(() => jobRows()[0].includes('İptal edildi.'), 'the end');
});

test('launches: what a target cannot take is said before anything is sent', async () => {
  await fillLaunches(['Instagram', 'X', 'YouTube'], { files: [] });
  assert.ok(target('Instagram').textContent.includes('Medya gerekli.') && target('YouTube').textContent.includes('Video gerekli.'));
  await set(target('X').querySelector('textarea'), 'a'.repeat(281));
  assert.ok(target('X').textContent.includes('281/280') && target('X').textContent.includes('Metin çok uzun.'));
  assert.deepEqual([confirm().disabled, requests.some(route => route.startsWith('POST'))], [true, false]);
});

const transfers = () => requests.filter(route => route.startsWith('POST'));
test('launches support: without a Mac, a version, the gateway or the extension no file leaves the browser, and the page says why', async () => {
  for (const [scenario, expected] of [[null, ['Gateway doğrulanamadı', 'Eklenti doğrulanamadı', 'Mac bağlı değil']], ['no-version', ['Gateway yok', 'Sürüm: bilinmiyor', 'sürümü okunamadı']],
    ['gateway-130', ['Gateway yok', 'Eklenti yok', 'Sürüm: 1.3.0', 'gateway son ekranı doğrulama desteğini bildirmiyor']], ['extension-old', ['Gateway var', 'Eklenti yok', 'eklenti son ekranı doğrulama desteğini bildirmiyor']],
    ['read-only-support', ['(salt okuma): Gateway var, Eklenti var', '(dosya ve metin): Gateway yok, Eklenti yok', 'yazma yetkisi vermez']],
    ['compose-other-profile', ['(dosya ve metin): Gateway var, Eklenti yok', 'eklenti dosyalı gönderi hazırlama desteğini bildirmiyor']]]) {
    if (scenario) await connect(scenario);
    await fillLaunches(['Instagram', 'X']);
    const note = () => box.querySelector('[aria-label="Dosya desteği"]').textContent;
    await until(() => expected.every(part => note().includes(part)), scenario + ' ' + expected.join());
    assert.ok(target('Instagram').textContent.includes('Dosya gönderilmez.') && target('X').textContent.includes('Dosya gönderilmez.'));
    assert.deepEqual([confirm().disabled, transfers()], [true, []]);
    // The server refuses the same bytes by itself.
    const answer = await native(origin + '/harness724/preview130/media?' + new URLSearchParams({ name: 'photo-1.png', type: 'image/png', size: String(png.length), sha256: 'a'.repeat(64), final: 'Test' }), { method: 'POST', body: png, headers: { 'Content-Type': 'application/octet-stream', cookie, origin } });
    assert.equal(answer.status, 409);
    // Text alone stays possible.
    await set(target('X').querySelector('select[aria-label="X medyası"]'), 'none');
    assert.equal(target('X').textContent.includes('Dosya gönderilmez.'), false);
    await act(async () => root.unmount());
    for (const stop of stops.splice(0).reverse()) await stop();
  }
});
