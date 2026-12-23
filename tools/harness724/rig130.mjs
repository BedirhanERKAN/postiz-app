// A disposable Mac for preview130, on this computer only: the real Browser Assistants 1.3.0 gateway, stdio client and
// extension in a throwaway headless Chrome, and a local page in place of www.instagram.com. No other name resolves there.
// It never touches the installed service, a personal Chrome profile or a real site, and it uses no Playwright.
//
//   node rig130.mjs <new private folder>      keeps running for the full panel; rig.json names the addresses for show and approve (POST)
//
// Two things a person does on a real Mac are simulated here and nowhere else: approve() writes the approval file that the
// macOS administrator dialog would write, and show() brings a tab to the front.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
if (!root) throw new Error('Set POSTIZ_HARNESS724_SCHEMA_ROOT to a Browser Assistants 1.3.0 checkout');
const load = path => import(pathToFileURL(join(root, path)));

export const origin = 'https://www.instagram.com';
export const colors = ['#209f40', '#2040c0'];

// The values in the approval command that the bridge prints for the owner. The last one counts.
export function scopeOf(text) {
  const line = [...text.matchAll(/upload-lease approve (.+)$/gm)].at(-1)?.[1];
  if (!line) return null;
  const words = line.match(/'(?:[^']|'\\'')*'|\S+/g).map(word => word.replace(/^'(.*)'$/, '$1').replaceAll("'\\''", "'"));
  const scope = { files: {} };
  for (let at = 0; at + 1 < words.length; at += 2) {
    const [name, value] = [words[at].slice(2), words[at + 1]];
    if (name === 'file') { const cut = value.lastIndexOf('='); scope.files[value.slice(0, cut)] = value.slice(cut + 1); }
    else scope[name === 'request' ? 'requestId' : name] = name === 'minutes' ? Number(value) : value;
  }
  return scope;
}

// The windows as they were observed on 23 December 2026: "GönderiGönderi" opens the dialog at once, "Kapat" lies outside it,
// the page has a file field only while that dialog is open, a choice leads to "Kırp", and "Sil" in "Gönderiyi sil?" discards. Pressing anything that would go on is reported to the server.
const sitePage = ({ account, notice }) => `<!doctype html><html lang="tr"><meta charset="utf-8"><title>Yerel deneme sayfası</title>
<style>body{font:15px system-ui}button,a,[role=button]{display:inline-block;padding:8px}[hidden]{display:none}video,img{width:200px;height:300px}#notice{position:fixed;top:40px;left:300px;width:500px;background:#fff}</style>
<nav><a href="/"><span>Ana sayfa</span></a> <a href="/${account}/"><span>Profil</span></a> <a id="new" href="/#"><span>Gönderi</span><span>Gönderi</span></a></nav>
<main><p>Kurgu akış</p><a href="/akis.yazari/">akis.yazari</a></main>
<template id="composer"><div id="flow"><div role="button" id="close" tabindex="0">Kapat</div>
<div id="start" role="dialog" aria-label="Yeni gönderi oluştur"><h1>Yeni gönderi oluştur</h1><button type="button">Bilgisayardan seç</button><input id="file" type="file" hidden multiple accept="image/avif,image/jpeg,image/png,image/heic,image/heif,video/mp4,video/quicktime"></div></div></template>
<template id="cropping"><div role="dialog" aria-label="Kırp"><h1>Kırp</h1><div role="button" id="back" tabindex="0">Geri</div><div role="button" id="next" tabindex="0">İleri</div>
<button type="button" id="share">Paylaş</button><button type="button" id="draft">Taslağı kaydet</button><div id="preview"></div></div></template>
<template id="note">${notice}</template>
<div id="ask" role="dialog" aria-label="Gönderiyi sil? Çıkarsan düzenlemelerin kaydedilmeyecek." hidden><button type="button" id="drop">Sil</button><button type="button" id="stay">İptal</button></div>
<script>const $=id=>document.getElementById(id),part=id=>$(id).content.cloneNode(true),tell=what=>fetch('/did/'+what,{method:'POST'});let given=0;
const drop=()=>{$('flow').remove();$('ask').hidden=true};
$('drop').onclick=()=>{tell('discarded');drop()};$('stay').onclick=()=>{$('ask').hidden=true;$('flow').removeAttribute('aria-hidden')};
$('new').onclick=e=>{e.preventDefault();if($('flow'))return;document.body.append(part('composer'));
$('close').onclick=()=>{if($('start'))return drop();$('ask').hidden=false;$('flow').setAttribute('aria-hidden','true')};
$('file').onchange=()=>{const f=$('file').files[0];tell('given-'+(++given)+'-'+f.name);$('start').replaceWith(part('cropping'));
for(const id of ['next','share','draft'])$(id).onclick=()=>tell(id);
const url=URL.createObjectURL(f);if(!f.type.startsWith('video')){const i=new Image();i.src=url;$('preview').replaceChildren(i);return}
const v=document.createElement('video');v.playsInline=true;v.onloadeddata=()=>{v.onloadeddata=null;v.currentTime=v.duration};v.src=url;$('preview').replaceChildren(v);
if($('note').innerHTML.trim()){$('flow').setAttribute('aria-hidden','true');document.body.append(part('note'));
$('more').onclick=()=>tell('more');$('ok').onclick=()=>{tell('notice-ok');$('notice').remove();$('flow').removeAttribute('aria-hidden')}}}};</script></html>`;

// `home` must be a new private folder whose parents only this user can write; Harness refuses anything else.
export async function rig(home, { account = 'kurgu.kahve', notice = false } = {}) {
  const ended = [];
  const t = { after: step => ended.unshift(step) };
  const close = async () => { for (const step of ended.splice(0)) await Promise.resolve().then(step).catch(() => {}); };
  try {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const base = realpathSync(home);
    for (const folder of ['run', 'approvals', '.config', '.config/browser-assistants']) mkdirSync(join(base, folder), { mode: 0o755 });
    const support = await load('tests/lease-support.mjs');
    const { certificate, chrome, website } = await load('tests/chrome-support.mjs');
    const settings = support.settings(base), tls = certificate(base);
    // The page is made per request, so a test can switch the account or the notice.
    const page = { account, notice: notice ? support.noticeHtml() : '' };
    const site = await website(t, tls, () => sitePage(page));
    const gateway = await support.gatewayProcess(base, settings);
    t.after(() => gateway.kill('SIGKILL'));
    const clientFile = join(base, '.config/browser-assistants/client.json');
    writeFileSync(clientFile, JSON.stringify({ version: 1, url: gateway.url, clientId: 'local', token: settings.token }), { mode: 0o600 });
    const browser = await chrome(t, site.port, tls.spki);
    await browser.connect(gateway.url, settings.bridgeToken);
    const chromeTabs = () => browser.evaluate(`chrome.tabs.query({ url: '${origin}/*' }).then(tabs => tabs.map(({ id, active }) => ({ id, active })))`);
    return {
      home: base, profile: support.profile, url: gateway.url, socket: settings.socket, approvals: settings.approvals, clientFile, close,
      setAccount(value) { page.account = value; },
      setNotice(on) { page.notice = on ? support.noticeHtml() : ''; },
      setPolicy(change) { writeFileSync(settings.policyPath, JSON.stringify({ version: 1, traffic: 'full', ...change }) + '\n'); },
      tabs: chromeTabs,
      show: browser.show,
      // What the page was told or asked for, for example ['given-1-photo.png', 'discarded'].
      did: () => site.requests.filter(line => line.includes('/did/')).map(line => line.split('/did/')[1]),
      approve: (scope, change = {}) => support.approve(settings, scope, change),
      audit: () => readFileSync(join(base, 'mcp-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)),
      gone: () => gateway.kill('SIGKILL'),
    };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mac = await rig(process.argv[2], { notice: true });
  // The person at the full panel has no window of the headless Chrome, so the front tab is chosen here.
  const key = randomBytes(16).toString('hex');
  const control = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
    if (req.method !== 'POST' || searchParams.get('key') !== key) return res.writeHead(403).end();
    try {
      const tabs = await mac.tabs();
      if (pathname === '/show' && tabs.length) await mac.show(tabs.at(-1).id);
      // The command that the bridge printed, as the owner would run it with sudo.
      if (pathname === '/approve') { let text = ''; for await (const chunk of req) text += chunk; mac.approve(scopeOf(text)); }
      res.end(JSON.stringify({ tabs: await mac.tabs(), did: mac.did() }) + '\n');
    } catch { res.writeHead(500).end(); }
  }).listen(0, '127.0.0.1');
  await once(control, 'listening');
  writeFileSync(join(mac.home, 'rig.json'), JSON.stringify({ home: mac.home, profile: mac.profile, socket: mac.socket, approvals: mac.approvals,
    show: `http://127.0.0.1:${control.address().port}/show?key=${key}`, approve: `http://127.0.0.1:${control.address().port}/approve?key=${key}` }) + '\n', { mode: 0o600 });
  process.stdout.write(`ready ${mac.home}/rig.json\n`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => mac.close().then(() => process.exit(0)));
}
