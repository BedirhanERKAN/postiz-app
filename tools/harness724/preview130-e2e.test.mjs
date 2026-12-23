// One preview the whole way, offline: panel address -> controller -> shared folder -> bridge.mjs -> Browser Assistants 1.3.0
// -> its extension in a throwaway Chrome -> a local page in place of Instagram. Run through test-e2e.sh.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { rig, colors, scopeOf } from './rig130.mjs';
import { watch } from './preview130/bridge.mjs';

const here = path => fileURLToPath(new URL(path, import.meta.url));
const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
const sha = data => createHash('sha256').update(data).digest('hex');
const pause = ms => new Promise(done => setTimeout(done, ms));
const fixture = name => readFileSync(join(root, 'tests/fixtures', name));
const png = { name: 'kurgu-1.png', type: 'image/png', data: fixture('h724-image.png') };
const clip = { name: 'kurgu-2.mp4', type: 'video/mp4', data: fixture('h724-video.mp4') };
// The same pictures in a file nobody knows: an empty "free" box at the end changes only the digest.
const other = { ...clip, name: 'kurgu-3.mp4', data: Buffer.concat([clip.data, Buffer.from([0, 0, 0, 8]), Buffer.from('free')]) };

async function until(check, what, ms = 60_000) {
  for (const end = Date.now() + ms; ;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('Waited too long for ' + what);
    await pause(100);
  }
}

// A Mac, a panel and a shared folder of its own for each group, so that the groups can run side by side.
function world(name, cases) {
  describe(name, { concurrency: 1 }, () => {
    let mac, panel, shared, target, told = 0;
    const processes = new Set();

    function start(command, args, env) {
      const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
      processes.add(child);
      const seen = { child, text: '', gone: new Promise(done => child.once('close', code => { processes.delete(child); done(code); })) };
      child.stdout.on('data', chunk => { seen.text += chunk; });
      child.stderr.on('data', chunk => { seen.text += chunk; });
      return seen;
    }
    // What the owner runs in a Terminal window.
    function command(t, look = 1) {
      told = mac.did().length;
      const run = start(process.execPath, [here('./preview130/bridge.mjs'), 'watch', '--dir', shared, '--app', root,
        '--session-script', join(root, 'scripts/preview-session.mjs'), '--look', String(look)], environment());
      const stop = signal => { run.child.kill(signal); return run.gone; };
      t.after(() => stop('SIGTERM'));
      return { get text() { return run.text; }, stop };
    }
    // The same program inside the test, with shorter waits for the cases in which nobody comes.
    function quick(t, foreground) {
      told = mac.did().length;
      const stop = new AbortController(), scopes = [];
      const lease = [process.execPath, join(root, 'scripts/cli.mjs'), 'upload-lease', 'status'];
      const done = watch({ directory: shared, script: join(root, 'scripts/preview-session.mjs'), app: root, node: process.execPath, lease, env: environment(),
        time: { settle: 300, polls: 20, approval: 1000, tab: 5000, tabPoll: 500, look: 300 }, foreground, onApproval: scope => scopes.push(scope) }, stop.signal);
      const end = () => { stop.abort(); return done; };
      t.after(end);
      return { scopes, stop: end };
    }
    const environment = () => ({ PATH: process.env.PATH, TMPDIR: tmpdir(), HOME: mac.home, BROWSER_ASSISTANTS_CLIENT: mac.clientFile, BROWSER_ASSISTANTS_UPLOAD_SOCKET: mac.socket });
    const ready = () => until(() => { try { const value = JSON.parse(readFileSync(join(shared, 'bridge.json'))); return value.state === 'READY' && Date.now() - Date.parse(value.updatedAt) < 6000; } catch { return false; } }, 'the bridge');

    async function openPanel(folder) {
      const run = start('node', [here('./panel.cjs'), 'local'], { ...process.env, HOME: mac.home, POSTIZ_HARNESS724_UPLOAD_SOCKET: mac.socket,
        POSTIZ_HARNESS724_PANEL_HOME: folder, POSTIZ_HARNESS724_PANEL_PORT: '0', POSTIZ_HARNESS724_PANEL_INSTAGRAM: 'kurgu.kahve', POSTIZ_HARNESS724_PREVIEW130_DIR: shared });
      const link = await until(() => /http:\/\/127\.0\.0\.1:\d+\/\?key=[a-f0-9]{64}/.exec(run.text)?.[0], 'the panel');
      const { origin } = new URL(link), cookie = (await fetch(link, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
      return async (method, path, body) => {
        const raw = Buffer.isBuffer(body);
        const answer = await fetch(origin + path, { method, headers: { cookie, origin, ...(body ? { 'content-type': raw ? 'application/octet-stream' : 'application/json' } : {}) },
          body: raw || !body ? body : JSON.stringify(body) });
        const text = await answer.text();
        let value; try { value = JSON.parse(text); } catch { value = text; }
        return { status: answer.status, value };
      };
    }

    // The steps of the page: every file by itself, then one request.
    async function ask(files) {
      const list = files.map(({ name, type, data, colors: known }) => ({ name, type, size: data.length, sha256: sha(data), ...(known ? { colors: known } : {}) }));
      for (const [index, { name, type, size, sha256 }] of list.entries()) {
        const sent = await panel('POST', '/harness724/preview130/media?' + new URLSearchParams({ name, type, size, sha256 }), files[index].data);
        assert.equal(sent.status, 201, JSON.stringify(sent.value));
      }
      return panel('POST', '/harness724/preview130', { integrationId: 'panel-channel-instagram', profile: mac.profile, target, files: list });
    }
    // Follows one run like the page does. `each` plays the owner.
    async function follow(answer, each = () => {}) {
      assert.equal(answer.status, 201, JSON.stringify(answer.value));
      assert.equal(answer.value.status, 'WAITING');
      const notices = new Set();
      return until(async () => {
        const { value } = await panel('GET', '/harness724/preview130/' + answer.value.id);
        if (value.notice) notices.add(value.notice);
        if (['VERIFIED', 'REFUSED', 'FAILED'].includes(value.status)) return { ...value, notices: [...notices] };
        await each(value);
        await pause(200);
      }, 'the result', 200_000); // Longer than the three minutes for an approval, so that a run ends with its own reason.
    }
    const front = async () => { const tab = (await mac.tabs()).at(-1); if (tab && !tab.active) await mac.show(tab.id); };
    const permission = async () => JSON.parse((await promisify(execFile)(process.execPath, [join(root, 'scripts/cli.mjs'), 'upload-lease', 'status'], { env: environment() })).stdout);
    // Every case ends the same way: no tab, no permission, and nothing pressed that would go on.
    async function clean(expected) {
      assert.deepEqual(mac.did().slice(told), expected);
      assert.deepEqual(await mac.tabs(), []);
      assert.equal((await permission()).state, 'none');
    }

    before(async () => {
      const base = mkdtempSync(join(realpathSync(tmpdir()), 'e'));
      mac = await rig(join(base, 'm'), { notice: true });
      shared = join(base, 'jobs'); mkdirSync(shared, { mode: 0o700 });
      mkdirSync(join(base, 'p'), { mode: 0o700 });
      panel = await openPanel(join(base, 'p'));
    });
    after(async () => {
      for (const child of processes) child.kill('SIGTERM');
      await mac?.close();
    });

    test('the panel reads the account and refuses a preview while no bridge runs', async () => {
      const read = await panel('POST', '/harness724/inventory/refresh', { profile: mac.profile, platform: 'instagram' });
      assert.equal(read.status, 201, JSON.stringify(read.value));
      target = JSON.stringify(read.value).match(/handle:kurgu\.kahve/)?.[0];
      assert.equal(target, 'handle:kurgu.kahve');
      // The page without Next comes from the same server.
      assert.match((await panel('GET', '/lite/')).value, /<div id="root">/);
      assert.match((await panel('GET', '/lite/panel.js')).value, /Preview a post for a Postiz channel/);
      const answer = await ask([png]);
      assert.equal(answer.status, 409);
      assert.equal(answer.value.message, 'BRIDGE_NOT_RUNNING');
      await clean([]);
    });

    cases({ command, quick, ready, ask, follow, front, permission, clean, mac: () => mac, did: () => mac.did().slice(told) });

    test('nothing that would go on was ever pressed, and no job is left open', async () => {
      assert.deepEqual(mac.did().filter(what => ['next', 'share', 'draft', 'more'].includes(what)), []);
      for (const job of readdirSync(shared).filter(name => /^[0-9a-f-]{36}$/.test(name))) {
        assert.equal(JSON.parse(readFileSync(join(shared, job, 'status.json'))).state, 'DONE');
      }
      assert.deepEqual([...new Set(mac.audit().map(line => line.tool).filter(tool => /fill|press|select|reload|verify|task/.test(tool ?? '')))], []);
    });
  });
}

describe('preview130, the whole way', { concurrency: 2 }, () => {
  world('the owner and the account', ({ command, quick, ready, ask, follow, front, permission, clean, mac, did: done }) => {
    test('a picture and a clip are shown, proven and discarded after one approval by the owner', async t => {
      const run = command(t); await ready();
      let approved = 0;
      const result = await follow(await ask([png, clip]), async ({ notice }) => {
        const scope = scopeOf(run.text);
        if (scope && !approved++) {
          assert.equal(scope.account, 'kurgu.kahve'); assert.equal(scope.minutes, 10);
          assert.deepEqual(scope.files, { [png.name]: sha(png.data), [clip.name]: sha(clip.data) });
          mac().approve(scope);
        }
        if (/Open the new tab/.test(notice ?? '')) await front();
      });
      assert.deepEqual([result.status, result.imageVerified, result.videoVerified, result.reason], ['VERIFIED', true, true, undefined], JSON.stringify(result) + run.text);
      assert.ok(result.notices.some(text => /approve on this Mac/.test(text)) && result.notices.some(text => /Open the new tab/.test(text)), result.notices.join('\n'));
      assert.equal(await run.stop('SIGINT'), 0);
      await clean(['given-1-' + png.name, 'discarded', 'given-1-' + clip.name, 'notice-ok', 'discarded']);
    });

    test('another account in Chrome ends before the owner is asked', async t => {
      const run = quick(t); await ready();
      mac().setAccount('baska.hesap');
      try {
        const result = await follow(await ask([png]));
        assert.deepEqual([result.status, result.reason], ['REFUSED', 'IDENTITY_MISMATCH']);
        assert.deepEqual(run.scopes, []);
      } finally { mac().setAccount('kurgu.kahve'); await run.stop(); }
      await clean([]);
    });

    test('an approval for other values gives nothing to the page', async t => {
      const run = quick(t); await ready();
      const result = await follow(await ask([png]), () => { const scope = run.scopes.shift(); if (scope) mac().approve(scope, { account: 'baska.hesap' }); });
      assert.deepEqual([result.status, result.reason], ['REFUSED', 'APPROVAL_SCOPE']);
      await run.stop(); await clean([]);
    });

    test('Ctrl+C before the approval withdraws the request', async t => {
      const run = command(t); await ready();
      let ended;
      const result = await follow(await ask([png]), () => { if (!ended && scopeOf(run.text)) ended = run.stop('SIGINT'); });
      assert.deepEqual([result.status, result.reason], ['REFUSED', 'CANCELLED_BY_OWNER']);
      await ended; await clean([]);
    });

    test('a killed bridge leaves neither a tab nor a permission, and is not called a success', async t => {
      const run = command(t); await ready();
      let approved = 0, killed;
      const result = await follow(await ask([clip]), ({ notice }) => {
        const scope = scopeOf(run.text); if (scope && !approved++) mac().approve(scope);
        if (!killed && /Open the new tab/.test(notice ?? '')) killed = run.stop('SIGKILL');
      });
      assert.ok(killed); assert.deepEqual([result.status, result.reason], ['FAILED', 'BRIDGE_STOPPED']);
      await until(async () => !(await mac().tabs()).length, 'the closed tab');
      const did = done();
      assert.equal(did[0], 'given-1-' + clip.name); assert.ok(did.every(what => ['given-1-' + clip.name, 'notice-ok', 'discarded'].includes(what)), did.join());
      assert.equal((await permission()).state, 'none');
    });
  });

  world('the proof of a clip', ({ quick, ready, ask, follow, front, clean, mac }) => {
    for (const [name, file, shown, expected] of [
      ['a clip in a tab that nobody opens is never called proven', clip, false, { videoVerified: false, reason: 'VIDEO_NOT_SHOWN' }],
      ['a clip without known colours is shown but not proven', other, true, { videoVerified: false, reason: 'VIDEO_COLORS_UNKNOWN' }],
      ['colours that the clip does not have are not proven', { ...other, colors: ['#ff0000', '#ffffff'] }, true, { videoVerified: false, reason: 'PLAYBACK_NOT_PROVEN' }],
      ['the colours measured in the panel prove a new clip', { ...other, colors }, true, { videoVerified: true }],
    ]) test(name, async t => {
      const run = quick(t); await ready();
      const result = await follow(await ask([file]), async ({ notice }) => {
        const scope = run.scopes.shift(); if (scope) mac().approve(scope);
        if (shown && /Open the new tab/.test(notice ?? '')) await front();
      });
      assert.deepEqual([result.status, result.videoVerified, result.reason], [expected.reason ? 'FAILED' : 'VERIFIED', expected.videoVerified, expected.reason], JSON.stringify(result));
      await run.stop(); await clean(['given-1-' + file.name, 'notice-ok', 'discarded']);
    });

    // As with --foreground, but the throwaway Chrome is not the one macOS would control. The numbers are Chrome's own.
    test('the bridge shows its own video tab once, and nobody has to open it', async t => {
      const asked = [], run = quick(t, async (action, tabId, url) => {
        const tabs = (await mac().tabs()).filter(tab => tab.id === tabId);
        asked.push([action, tabs.length, tabs[0]?.active, url]);
        if (action === 'show') await mac().show(tabId);
        return action === 'look' ? 'FOUND' : 'SHOWN';
      });
      await ready();
      const result = await follow(await ask([clip]), () => { const scope = run.scopes.shift(); if (scope) mac().approve(scope); });
      assert.deepEqual([result.status, result.videoVerified, result.reason], ['VERIFIED', true, undefined], JSON.stringify(result));
      assert.deepEqual(asked, [['look', 1, false, 'https://www.instagram.com/accounts/edit/'], ['show', 1, false, 'https://www.instagram.com/']]);
      assert.ok(!result.notices.some(text => /Open the new tab/.test(text)), result.notices.join('\n'));
      await run.stop(); await clean(['given-1-' + clip.name, 'notice-ok', 'discarded']);
    });
  });
});
