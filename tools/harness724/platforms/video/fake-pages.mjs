// The two fictional upload pages as documents in jsdom, read and changed by the real page script of Browser Assistants.
export const CHANNEL = 'UC' + 'a'.repeat(22), HANDLE = 'test.hesabi';

// `pressed` gets the name of everything that was clicked.
const studio = () => `<nav><a href="/channel/${CHANNEL}">Kontrol paneli</a><a href="https://www.youtube.com/channel/${CHANNEL}">Kanalınız</a></nav>
  <div role="dialog" id="box" aria-label="Video yükle"><button>Dosya seç</button><input type="file" name="Filedata" hidden></div>`;
const steps = [
  `<div id="t" contenteditable="true" role="textbox" aria-label="Videonuzu açıklayan bir başlık ekleyin (kanaldan bahsetmek için @ yazın)">clip-1</div>
   <div id="d" contenteditable="true" role="textbox" aria-label="İzleyicilere videonuzdan bahsedin (kanaldan bahsetmek için @ yazın)"></div>
   <input type="file" accept="image/jpeg,image/png" id="cover" hidden>
   <div role="radio" aria-checked="false">Evet, çocuklara özel</div><div role="radio" aria-checked="false">Hayır, çocuklara özel değil</div><button id="next">İleri</button>`,
  '<button>Altyazı ekle</button><button>Geri</button><button id="next">İleri</button>',
  '<a href="https://support.google.com/youtube">Daha fazla bilgi</a><button>Geri</button><button id="next">İleri</button>',
  '<div role="radio" aria-checked="false">Özel</div><div role="radio" aria-checked="false">Liste dışı</div><div role="radio" aria-checked="false">Herkese açık</div><button>Geri</button><button>Planla</button><button>Kaydet</button>',
];
const tiktok = '<nav><a href="/tiktokstudio/content">Gönderiler</a></nav><div id="box"><button>Video seç</button><input type="file" accept="video/*" hidden></div>';
const caption = '<div contenteditable="true" role="combobox">clip-1</div><input type="text" placeholder="Konum ara"><button>Yayınla</button><button>Taslağı kaydet</button><button>Sil</button>';

export function openPage({ JSDOM, script, url, pressed }) {
  const page = url.includes('studio.youtube.com') ? studio() : url.endsWith('/upload') ? tiktok : '<nav><a href="/@' + HANDLE + '"><span>Profil</span></a></nav>';
  const { window } = new JSDOM(`<!doctype html><body>${page}</body>`, { url, runScripts: 'outside-only' }), { document } = window;
  let front = null;
  window.DataTransfer = class { files = []; items = { add: file => this.files.push(file) }; };
  Object.defineProperty(window.HTMLInputElement.prototype, 'files', { configurable: true, get() { return this.assigned ?? []; }, set(files) { this.assigned = files; } });
  Object.defineProperty(window.HTMLElement.prototype, 'isContentEditable', { get() { return this.getAttribute('contenteditable') === 'true'; } });
  window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20 });
  window.HTMLElement.prototype.scrollIntoView = function () { front = this; };
  document.elementFromPoint = () => front;
  window.eval(script);
  const box = document.getElementById('box');
  let step = 0;
  const show = () => { box.innerHTML = steps[step]; };
  box?.addEventListener('change', event => {
    if (event.target.type !== 'file' || event.target.id === 'cover') return;
    if (url.includes('youtube')) { window.history.replaceState(null, '', '?d=ud&udvid=x'); show(); } else box.innerHTML = caption;
  });
  document.addEventListener('click', event => {
    const control = event.target; pressed.push(control.textContent);
    if (control.id === 'next') { step++; show(); }
    if (control.getAttribute('role') === 'radio') control.setAttribute('aria-checked', 'true');
  });
  return { document, page: window.__browserAssistantsFrameV1.call, front: () => front, fields: new Map() };
}
