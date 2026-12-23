// Fictional X and LinkedIn pages for jsdom, read and changed by the page script that Browser Assistants ships.
const accept = 'image/jpeg,image/png,video/mp4', X = 'https://x.com', LINKEDIN = 'https://www.linkedin.com', ADMIN = LINKEDIN + '/company/4242/admin/';
const blocks = value => value.split('\n').map(line => `<p>${line || '<br>'}</p>`).join('');

// Draft.js keeps its lines one level below the editor. The page behind the window has an editor and a field of its own.
const x = url => {
  const compose = url.startsWith(X + '/intent/post');
  return `<!doctype html><nav><a href="/home">X</a><a href="/kurgu_x" aria-label="Profil"></a></nav>
    <div role="textbox" contenteditable="true" aria-label="Gönderi metni"></div><input type="file" hidden multiple accept="${accept}"><button disabled>Gönderi yayınla</button>
    ${compose ? `<div role="dialog" aria-modal="true"><button aria-label="Kapat"></button><div role="textbox" contenteditable="true" aria-label="Gönderi metni"><div data-contents="true">${blocks(new URL(url).searchParams.get('text'))}</div></div>
      <div id="media"></div><input type="file" hidden multiple accept="${accept}"><button id="final">Gönderi yayınla</button></div>` : ''}`;
};
const linkedin = url => `<!doctype html><nav><button>Ben</button></nav>${url === ADMIN + 'dashboard/' ? '<a href="/company/4242/admin/page-posts/published/?share=true">Gönderi oluştur</a>' : '<div id="outlet"></div>'}`;
// LinkedIn shows its windows inside an open shadow root. Quill puts each line in a paragraph after the input.
function openComposer({ window }, pressed) {
  const root = window.document.getElementById('outlet')?.attachShadow({ mode: 'open' }); if (!root) return;
  let lines = '<p><br></p>', media = false;
  const on = (id, action) => { const item = root.getElementById(id); item.onclick = () => { pressed.push(item.textContent); action?.(); }; };
  const compose = () => {
    root.innerHTML = `<div role="dialog"><button>Kapat</button><button><span>Kurgu Kahve</span> <span>Herkes</span></button><div id="editor" class="ql-editor" role="textbox" contenteditable="true" aria-label="Metin düzenleyici">${lines}</div>
      ${media ? '<button aria-label="Medyayı kaldır"></button>' : ''}<button id="add">Medya ekle</button><button id="final" disabled>Yayınla</button></div>`;
    on('add', () => { root.innerHTML = `<div role="dialog"><input type="file" hidden multiple accept="${accept}"><button id="next" disabled>İleri</button></div>`; on('next', compose);
      root.querySelector('input').onchange = () => { media = true; root.getElementById('next').disabled = false; }; });
    on('final');
    if (media) root.getElementById('final').disabled = false;
    root.getElementById('editor').addEventListener('input', event => { const editor = event.currentTarget, value = editor.textContent; window.setTimeout(() => { editor.innerHTML = lines = blocks(value); root.getElementById('final').disabled = false; }, 0); });
  };
  compose();
}

// `pageFor` is the helper of Harness's own tests. Returns the page and what jsdom and the sites add to it.
export function openPage(pageFor, url, pressed) {
  const page = pageFor(url.startsWith(X) ? x(url) : linkedin(url), url), { window } = page;
  // What jsdom lacks of a real page.
  Object.defineProperty(window.HTMLElement.prototype, 'isContentEditable', { configurable: true, get() { return Boolean(this.closest('[contenteditable="true"]')); } });
  if (url.startsWith(X)) {
    const [, field] = window.document.querySelectorAll('input[type=file]');
    if (field) field.onchange = () => { window.document.getElementById('media').innerHTML = field.files.map(file => `<button aria-label="Medyayı kaldır"></button>${file.type === 'video/mp4' ? '<video></video>' : ''}`).join(''); };
    window.document.addEventListener('click', event => pressed.push(event.target.textContent));
  } else openComposer(page, pressed);
  return page;
}
// One command as Chrome's side of Harness carries it out.
export async function act(page, method, params) {
  if (method === 'verify') return page.call('observeConditions', params);
  if (method === 'snapshot') return page.call('snapshot', params);
  const element = page.window.__browserAssistantsFrameV1.resolve(params);
  page.window.document.elementFromPoint = () => element;
  if (method !== 'click') return page.call(method, params);
  await page.call('prepare', params);
  element.click();
  return { clicked: true };
}
