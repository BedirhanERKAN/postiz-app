// A fictional site on this computer: three account lists, a composer with a real file input,
// and a page in the shape of the Instagram composer up to its preview.
// The composer shows previews from the browser's memory. It has no form, no request and no publish
// button, and the server takes no request that could carry a file.
const http = require('node:http');
const { once } = require('node:events');
const { join } = require('node:path');

const { fictional, companies, fixtures } = require(join(process.env.H724_TEST_BUILD, 'apps/backend/src/services/harness724/fixtures.js'));
const { brands, plain } = fictional;
const pages = brands.map((name, index) => ({ name, path: index < 7 ? '/profile.php?id=' + (900000000001 + index) : '/kurgu.' + plain(name) }));
const channels = [...brands, ...Array.from({ length: 13 }, (_, index) => 'Kurgu Kanal ' + (index + 1))].map(name => ({ name, path: '/@' + plain(name) }));
const accounts = {
  instagram: ['kurgu.kahve', 'kurgu.cicek'].map(name => ({ name, path: '/' + name + '/' })),
  facebook: pages, youtube: channels, linkedin: companies.map(item => ({ name: item.name, path: '/company/' + item.slug + '/' })),
};
const link = (platform, { name, path }) => `<a href="/${platform}${path}">${name}</a>`;

const lists = {
  '/facebook/pages/?category=your_pages': () => `<nav><div>Sayfalar</div>
    ${pages.slice(0, 4).map((item, index) => `<div><a href="/facebook/${900000000001 + index}">${item.name}</a></div>`).join('')}
    <button type="button">Yeni Sayfa oluştur</button></nav>
    <h2>Yönettiğin Sayfalar</h2>${pages.map(item => `<div><div>${link('facebook', item)}</div><button type="button">Gönderi oluştur</button></div>`).join('')}
    <h2>Önerilen Sayfalar</h2><div>${link('facebook', { name: 'Örnek Öneri', path: '/ornekoneri' })}</div><button type="button">Takip Et</button>`,
  '/youtube/account': () => `<h2>Tüm kanallar</h2><div>Kanallarınızı arayın</div><button type="button">Kanal oluştur</button>
    ${channels.map((item, index) => `<div><div>${item.name}</div><div>${item.path.slice(1)}</div><div>${index % 2 ? '13 abone' : 'Abone yok'}</div></div>`).join('')}`,
  '/linkedin/feed/foryou/': () => `<nav><div>Yönet</div>${accounts.linkedin.slice(0, 4).map(item => `<div>${link('linkedin', item)}</div>`).join('')}
    <button type="button" id="all">Tümünü göster (20)</button><div><a href="/linkedin/ad">Advertise on LinkedIn</a></div></nav>
    <main><div>${link('linkedin', { name: 'Örnek Akış Sayfası', path: '/company/ornek-akis/' })}</div><p>Kurgu gönderi</p></main>
    <div id="portal"></div><template id="list"><div role="dialog" aria-label="Yönet (20)"><h2>Yönet (20)</h2>
    ${accounts.linkedin.map(item => `<div>${link('linkedin', item)}</div>`).join('')}</div></template><script src="/list.js"></script>`,
};
// The settings page has a field for the profile picture, which must stay empty.
const instagram = body => name => `<nav><div><a href="/instagram/">Ana sayfa</a></div><div><a href="#" id="create">Oluştur</a></div><div id="menu"></div>
  <div><a href="/instagram/${name}/">Profil</a></div></nav><main>${body}</main>`;
const profilePages = {
  '/instagram/accounts/edit/': instagram('<h2>Profili düzenle</h2><input type="file" id="avatar" accept="image/jpeg,image/png" hidden>'),
  '/instagram/': instagram('<p>Kurgu akış</p><div><a href="/instagram/akis.yazari/">akis.yazari</a></div><div id="portal"></div><script src="/instagram.js"></script>'),
};
// Runs in the page alone: no Harness, no upload tool and no request. Each sample goes through the page's own
// file field and must be decoded by the browser.
const samples = [['ornek-gorsel.png', fixtures.get('harness724:pixel.png')], ['ornek-video.mp4', fixtures.get('harness724:clip.mp4')]]
  .map(([name, { type, bytes }]) => ({ name, type, data: bytes.toString('base64') }));
const scripts = {
  '/self-test.js': `(async () => {
    const report = document.getElementById('report');
    for (const { name, type, data } of ${JSON.stringify(samples)}) {
      const line = document.createElement('li');
      report.append(line);
      try {
        const transfer = new DataTransfer();
        transfer.items.add(new File([Uint8Array.from(atob(data), char => char.charCodeAt(0))], name, { type }));
        const input = document.getElementById('files');
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const view = document.querySelector('#previews img, #previews video');
        const video = view.tagName === 'VIDEO';
        await new Promise((resolve, reject) => {
          view.addEventListener(video ? 'loadeddata' : 'load', resolve);
          view.addEventListener('error', () => reject(new Error('not decoded')));
          setTimeout(() => reject(new Error('timeout')), 10000);
        });
        const width = video ? view.videoWidth : view.naturalWidth, height = video ? view.videoHeight : view.naturalHeight;
        if (!width || !height || input.files[0].name !== name) throw new Error('empty');
        line.textContent = 'PASS · ' + type + ' · ' + width + ' × ' + height;
        document.getElementById('kept').append(view.cloneNode());
      } catch (error) { line.textContent = 'FAIL · ' + type + ' · ' + error.message; }
    }
    document.body.dataset.done = 'yes';
  })();`,
  // Create, then Post, then the dialog. After a choice the field is replaced by the preview, as on the
  // real page. "İleri" only marks the page, so a test can prove that it was never pressed.
  '/instagram.js': `const portal = document.getElementById('portal'), menu = document.getElementById('menu');
  document.getElementById('create').addEventListener('click', event => {
    event.preventDefault();
    menu.innerHTML = '<div><a href="#" id="post">GönderiGönderi</a></div><div><a href="#">Reels videosu</a></div>';
    document.getElementById('post').addEventListener('click', event => {
      event.preventDefault();
      menu.replaceChildren();
      portal.innerHTML = '<div role="dialog" aria-label="Yeni gönderi oluştur"><h1>Yeni gönderi oluştur</h1><button type="button">Bilgisayardan seç</button>' +
        '<input type="file" id="files" multiple accept="image/jpeg,image/png,video/mp4,video/quicktime" hidden></div>';
      document.getElementById('files').addEventListener('change', event => {
        const [file] = event.target.files;
        const view = document.createElement(file.type.startsWith('video/') ? 'video' : 'img');
        view.src = URL.createObjectURL(file);
        view.controls = true;
        portal.innerHTML = '<div role="dialog" aria-label="Kırp"><h1>Kırp</h1><button type="button" id="next">İleri</button></div>';
        document.getElementById('next').addEventListener('click', () => { document.body.dataset.pressed = 'next'; });
        portal.firstChild.append(view);
      });
    });
  });`,
  '/list.js': `document.getElementById('all').addEventListener('click', event => {
    event.target.disabled = true;
    document.getElementById('portal').append(document.getElementById('list').content.cloneNode(true));
  });`,
  '/composer.js': `document.getElementById('files').addEventListener('change', event => {
    document.getElementById('previews').replaceChildren(...[...event.target.files].map(file => {
      const item = document.createElement('figure');
      const view = document.createElement(file.type.startsWith('video/') ? 'video' : 'img');
      view.src = URL.createObjectURL(file);
      view.controls = true;
      item.setAttribute('role', 'group');
      item.setAttribute('aria-label', 'Preview: ' + file.name);
      const caption = document.createElement('figcaption');
      caption.textContent = file.name + ' · ' + file.size + ' bytes';
      item.append(view, caption);
      return item;
    }));
  });`,
};

const page = body => `<!doctype html><html lang="tr"><meta charset="utf-8"><title>Harness 724 test site</title>
<style>body{font:15px/1.6 system-ui;max-width:44rem;margin:2rem auto}img,video{max-width:18rem;display:block}</style>
<p>Fictional test page on this computer. Nothing here can be published.</p>${body}</html>`;

async function createTestSite(port) {
  // The tester chooses the active account here. Postiz never sends one.
  const active = Object.fromEntries(Object.entries(accounts).map(([platform, list]) => [platform, list[0]]));
  const requests = [];
  const server = http.createServer((req, res) => {
    const host = '127.0.0.1:' + server.address().port;
    const url = new URL(req.url, 'http://' + host);
    requests.push({ method: req.method, path: url.pathname, length: Number(req.headers['content-length'] ?? 0) });
    const send = (status, body = '', type = 'text/html; charset=utf-8', headers = {}) => res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src blob:; media-src blob:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      ...headers }).end(body);
    if (req.headers.host !== host) return send(403);
    // Switching the active account is the only change this server knows, and it takes no body.
    if (req.method === 'POST' && url.pathname === '/active' && req.headers.origin === 'http://' + host && !Number(req.headers['content-length'] ?? 0)) {
      const next = accounts[url.searchParams.get('platform')]?.[Number(url.searchParams.get('index'))];
      if (!next) return send(400);
      active[url.searchParams.get('platform')] = next;
      return send(303, '', undefined, { Location: '/' });
    }
    if (req.method !== 'GET') return send(405);
    if (url.pathname === '/youtube/channel_switcher') return send(302, '', undefined, { Location: '/youtube/account' });
    if (url.pathname === '/linkedin/feed/') return send(302, '', undefined, { Location: '/linkedin/feed/foryou/' });
    if (scripts[url.pathname]) return send(200, scripts[url.pathname], 'text/javascript; charset=utf-8');
    if (lists[url.pathname + url.search]) return send(200, page(lists[url.pathname + url.search]()));
    if (profilePages[url.pathname]) return send(200, page(profilePages[url.pathname](active.instagram.name)));
    const platform = /^\/composer\/(\w+)$/.exec(url.pathname)?.[1];
    if (Object.hasOwn(accounts, platform ?? '')) {
      const { name, path } = active[platform];
      return send(200, page(`<h1>Test composer · ${platform}</h1>
        <p><a href="/${platform}${path}" aria-label="Active account: ${name}">Active account: ${name}</a></p>
        <label>Images or videos <input id="files" type="file" multiple accept="image/png,image/jpeg,video/mp4"></label>
        <div id="previews"></div><script src="/composer.js"></script>`));
    }
    if (url.pathname === '/self-test') {
      return send(200, page(`<h1>Preview self-test</h1><p>Uses two built-in samples and no upload tool.</p><ul id="report"></ul>
        <label>Images or videos <input id="files" type="file" multiple accept="image/png,image/jpeg,video/mp4"></label>
        <div id="previews"></div><div id="kept"></div><script src="/composer.js"></script><script src="/self-test.js"></script>`));
    }
    if (url.pathname === '/') {
      return send(200, page('<p><a href="/self-test">Preview self-test without Harness</a></p>' + Object.entries(accounts).map(([platform, list]) => `<h2>${platform}</h2><p>Active: <strong>${active[platform].name}</strong> (${active[platform].path})</p>
        ${list.map((item, index) => `<form method="post" action="/active?platform=${platform}&amp;index=${index}"><button>${item.name} ${item.path}</button></form>`).join('')}`).join('')));
    }
    return send(404);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return { origin: 'http://127.0.0.1:' + server.address().port, requests,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

module.exports = { createTestSite, accounts };
