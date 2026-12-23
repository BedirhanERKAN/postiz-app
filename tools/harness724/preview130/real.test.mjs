// The bridge with the real Browser Assistants 1.3.0 session script, stdio client, gateway, owner
// command and page script, all from a private copy of the reviewed checkout. Only Chrome is a
// double (jsdom), and the test user approves instead of root. No installed service, no network.
//   POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test real.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cancelJob, createJob, readStatus } from './ipc.mjs';
import { runJob } from './bridge.mjs';
import { checkScript } from './session.mjs';

const source = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const skip = source && existsSync(join(source, 'scripts/preview-session.mjs')) && existsSync(join(source, 'node_modules')) ? false : 'needs a Browser Assistants 1.3.0 checkout';
const BRIDGE = fileURLToPath(new URL('./bridge.mjs', import.meta.url));
let app, support, parseApproval;
if (!skip) {
  // The checkout belongs to somebody else, and its tests write below their own folder.
  app = realpathSync(mkdtempSync(join(tmpdir(), 'h724rc-')));
  execFileSync('/usr/bin/tar', ['-x', '-C', app], { input: execFileSync('git', ['-C', source, 'archive', 'HEAD', 'package.json', 'server', 'extension', 'scripts', 'tests'], { maxBuffer: 1 << 28 }) });
  symlinkSync(join(source, 'node_modules'), join(app, 'node_modules'));
  const file = join(app, 'tests/lease-support.mjs'), text = readFileSync(file, 'utf8');
  const next = text.replace("extensionVersion: '1.2.1'", "extensionVersion: '1.3.0'")
    .replace("else if (method === 'preview_playback')", "else if (method === 'list_tabs') result = { tabs: [...owners].filter(([, owner]) => owner === clientId).map(([id]) => tab(id)) };\n      else if (method === 'preview_playback')");
  assert.ok(next.includes("'1.3.0'") && next.includes("'list_tabs'"));
  writeFileSync(file, next);
  support = await import(pathToFileURL(file));
  ({ parseApproval } = await import(pathToFileURL(join(app, 'scripts/lease-approval.mjs'))));
}
const time = { settle: 15, polls: 12, approval: 1000, tab: 400, tabPoll: 40, look: 30 };

// Instagram as far as the preview goes. The shipped page script reads it; `pressed` keeps every click.
function instagram({ account }) {
  const pressed = [], { pageFor, openNotice, origin, VIDEO } = support;
  let elements = [];
  const load = url => {
    const page = pageFor(`<!doctype html><nav><a href="/">Ana sayfa</a><a href="/#">Oluştur</a><div id="menu"></div><a href="/${account}/"><span>Profil</span></a></nav>
      ${url.endsWith('/edit/') ? '<input type="file" accept="image/jpeg,image/png">' : '<a href="/p/abc/">Gönderi</a>'}<div id="portal"></div>`, url);
    return { ...page, async call(method, params) { const reply = await page.call(method, params); if (method === 'snapshot') ({ elements } = reply); return reply; } };
  };
  const show = (state, id, html) => { state.page.window.document.getElementById(id).innerHTML = html; };
  const steps = {
    'Oluştur': state => show(state, 'menu', '<a href="/#"><span>Gönderi</span><span>Gönderi</span></a><a href="/#">Reels videosu</a>'),
    'GönderiGönderi': state => { show(state, 'menu', ''); show(state, 'portal', '<button>Kapat</button><div role="dialog" aria-label="Yeni gönderi oluştur"><input type="file" hidden multiple accept="image/jpeg,image/png,video/mp4"></div>'); },
    'Kapat': state => show(state, 'portal', '<div role="dialog" aria-label="Gönderiyi sil?"><button>Sil</button><button>Taslağı kaydet</button><button>İptal</button></div>'),
    'Sil': state => show(state, 'portal', ''),
  };
  const hook = (method, params, when, state) => {
    if (method === 'new_tab' && when === 'before') { state.page = load(params.url); state.tabUrl = params.url; }
    if (method === 'click' && when === 'before' && !params.notice) { const { name } = elements.find(item => item.ref === params.ref); pressed.push(name); steps[name](state); }
    if (method === 'upload_file' && when === 'after') {
      show(state, 'portal', '<button>Kapat</button><div role="dialog" aria-label="Kırp"><button>Geri</button><button>İleri</button><button>Paylaş</button></div>');
      if (params.files[0].name === VIDEO) openNotice(state.page);
    }
  };
  return { pressed, chrome: { hook }, page: load(origin + '/') };
}

async function setup(t, { signedIn = support.account, files = [support.IMAGE, support.VIDEO] } = {}) {
  const site = instagram({ account: signedIn }), s = await support.stage(t, site);
  const client = join(s.dir, 'client.json'), directory = mkdtempSync(join(tmpdir(), 'h724-ipc-'));
  writeFileSync(client, JSON.stringify({ version: 1, url: s.gateway.url, token: s.set.token, clientId: 'local' }), { mode: 0o600 });
  const env = { BROWSER_ASSISTANTS_CLIENT: client, BROWSER_ASSISTANTS_UPLOAD_SOCKET: s.set.socket };
  const job = await createJob(directory, { profile: support.profile, account: support.account, files: files.map(name => ({ name, data: support.bytes[name],
    type: name.endsWith('.mp4') ? 'video/mp4' : 'image/png', ...(name.endsWith('.mp4') ? { colors: ['#209f40', '#2040c0'] } : {}) })) });
  const options = { directory, script: checkScript(join(app, 'scripts/preview-session.mjs')), app, node: process.execPath, env, time, guard: false,
    lease: [process.execPath, join(app, 'scripts/cli.mjs'), 'upload-lease', 'status'], onApproval: scope => support.approve(s.set, scope) };
  // Exactly what the owner starts. The test user approves the command it prints.
  const command = (...more) => {
    const child = spawn(process.execPath, [BRIDGE, 'run', job, '--dir', directory, '--app', app, '--session-script', join(app, 'scripts/preview-session.mjs'), ...more], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });
    let text = '', approved;
    child.stdout.on('data', chunk => {
      text += chunk;
      const [, line] = /\n {2}sudo browser-assistants upload-lease approve (.+)\n/.exec(text) ?? [];
      if (line && !approved) { approved = parseApproval(execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${line}`], { encoding: 'utf8' }).trim().split('\n')); support.approve(s.set, approved); }
    });
    return { child, exit: new Promise(done => child.once('exit', done)), scope: () => approved };
  };
  const count = tool => s.audit().filter(line => line.tool === tool).length;
  const ended = () => s.audit().map(line => line.tool).filter(tool => tool.startsWith('upload_lease_ended_'));
  return { ...s, site, directory, job, options, command, count, ended, lease: () => s.raw('/lease/status', 'x'), status: () => readStatus(directory, job) };
}

test('the owner command end to end: PNG and MP4 once, notice, discard, permission given back', { skip, timeout: 90_000 }, async t => {
  const s = await setup(t), run = s.command('--look', '0');
  assert.equal(await run.exit, 0);
  const status = await s.status();
  assert.deepEqual([status.outcome, status.reason, status.cleanup], ['PREVIEWED', null, { tabs: 'CLOSED', lease: 'ENDED' }]);
  assert.deepEqual(status.files.map(file => [file.attached, file.preview, file.notice, file.playback, file.discarded]), [['YES', 'SHOWN', null, null, 'CONFIRMED'], ['YES', 'SHOWN', 'confirmed', 'PROVEN', 'CONFIRMED']]);
  assert.deepEqual(run.scope().files, support.pins);
  assert.deepEqual(s.site.pressed, Array(2).fill(['Oluştur', 'GönderiGönderi', 'Kapat', 'Sil']).flat(), 'nothing else is ever pressed');
  assert.deepEqual(['browser_upload_file', 'preview_notice_confirmed', 'upload_lease_requested', 'upload_lease_active'].map(s.count), [2, 1, 1, 1]);
  assert.deepEqual(s.ended(), ['upload_lease_ended_revoked']);
  assert.equal((await s.lease()).state, 'none');
  assert.equal(s.chrome.seen.filter(call => call.method === 'new_tab').length, s.chrome.seen.filter(call => call.method === 'close_tab').length);
});

test('killed bridge: the real permission ends and the tab is closed', { skip, timeout: 60_000 }, async t => {
  const s = await setup(t, { files: [support.IMAGE] }), run = s.command('--look', '100');
  await support.until(async () => (await s.status())?.state === 'SHOWING', 40_000);
  assert.equal((await s.lease()).state, 'active');
  run.child.kill('SIGKILL');
  const status = await support.until(async () => { const now = await s.status(); return now.state === 'DONE' && now; }, 15_000);
  assert.deepEqual([status.outcome, status.reason, status.cleanup, status.files[0].discarded], ['REVIEW', 'BRIDGE_STOPPED', { tabs: 'CLOSED', lease: 'ENDED' }, 'TAB_CLOSED']);
  assert.equal((await s.lease()).state, 'none'); assert.equal(s.ended().length, 1);
});

test('another account, another scope, a cancel and a foreign permission', { skip, timeout: 60_000 }, async t => {
  await Promise.all([
    (async () => {
      const s = await setup(t, { signedIn: 'baska' }), status = await runJob(s.options, s.job);
      assert.deepEqual([status.outcome, status.reason, status.cleanup], ['REFUSED', 'IDENTITY_MISMATCH', { tabs: 'CLOSED', lease: 'NOT_REQUESTED' }]);
      assert.equal(s.count('upload_lease_requested'), 0);
    })(),
    (async () => {
      const s = await setup(t), status = await runJob({ ...s.options, onApproval: scope => support.approve(s.set, scope, { account: 'baska' }) }, s.job);
      assert.deepEqual([status.outcome, status.reason, status.cleanup], ['REFUSED', 'APPROVAL_SCOPE', { tabs: 'CLOSED', lease: 'ENDED' }]);
      assert.deepEqual(s.ended(), ['upload_lease_ended_approval_rejected']);
    })(),
    (async () => {
      let scope; const s = await setup(t), status = await runJob({ ...s.options, onApproval(value) { scope = value; cancelJob(s.directory, s.job); } }, s.job);
      assert.deepEqual([status.outcome, status.reason, status.cleanup], ['CANCELLED', 'CANCELLED_BY_PANEL', { tabs: 'CLOSED', lease: 'ENDED' }]);
      support.approve(s.set, scope); await support.pause(200);
      assert.equal((await s.lease()).state, 'none', 'a late approval opens nothing');
      assert.equal(s.count('browser_upload_file'), 0);
    })(),
    (async () => {
      const s = await setup(t), other = await s.open(); await support.granted(s, other);
      const status = await runJob(s.options, s.job);
      assert.deepEqual([status.outcome, status.reason, status.cleanup], ['REFUSED', 'LEASE_BUSY', { tabs: 'CLOSED', lease: 'NOT_REQUESTED' }]);
      assert.equal((await s.lease()).state, 'active', 'the other session keeps its permission');
    })(),
  ]);
});
