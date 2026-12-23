// A fictional Browser Assistants session with a fictional X and LinkedIn behind it, all in memory.
// It answers in the shapes of the real tools. Pressing a publish button is recorded, never refused:
// the tests prove that it does not happen.
import { randomUUID } from 'node:crypto';
import { EDITOR, FILE, lastLine, plainName, VIDEO } from './index.mjs';

export const TOOLS = ['health', 'list_tabs', 'new_tab', 'navigate', 'get_state', 'snapshot', 'verify', 'click', 'fill', 'press', 'screenshot', 'upload_file', 'close_tab'];
const fail = code => { throw Object.assign(new Error(code), { code }); };
const button = (name, more) => ({ role: 'button', name, tag: 'button', type: 'button', ...more });
const link = (name, href) => ({ role: 'link', name, tag: 'a', href });
const PAGE = '4242', ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime';

// `is` names what goes wrong. See the tests for each one.
export function fakeDriver({ is = 'ok', profile = 'Deneme', account = 'kurgu_x', pageName = 'Kurgu Kahve', turkish = true, time } = {}) {
  const calls = [], pressed = [], tabs = new Map(), browserId = randomUUID(), connectionId = randomUUID();
  let next = 40, homes = 0;
  const t = (tr, en) => turkish ? tr : en;
  const own = args => tabs.get(args.profile === profile ? args.tabId : null) ?? fail('TAB_ACCESS_DENIED');
  const identity = tabId => ({ tabId, profile, browserName: profile, browserId, connectionId });
  const field = more => ({ role: 'textbox', name: '', tag: 'input', type: 'file', uploadTarget: true, accept: ACCEPT, multiple: true, hidden: true, ...more });
  const editor = name => ({ role: 'textbox', name, tag: 'div', editable: true });

  function load(tab, url) {
    const { origin, pathname, searchParams } = new URL(url);
    Object.assign(tab, { url, step: null, text: '', files: [], checks: 0 });
    if (is === 'login') tab.url = origin + (origin.includes('x.com') ? '/i/flow/login' : '/login');
    else if (origin === 'https://x.com') {
      tab.site = 'x';
      if (pathname === '/home') { homes++; tab.step = 'home'; }
      if (['/intent/post', '/compose/post'].includes(pathname)) Object.assign(tab, { step: 'compose', url: origin + '/compose/post', text: is === 'text-changed' ? 'başka metin' : searchParams.get('text') ?? '' });
    } else if (origin === 'https://www.linkedin.com') {
      tab.site = 'linkedin';
      if (is === 'not-admin') tab.url = `${origin}/company/kurgu-kahve/`;
      else tab.step = pathname.endsWith('/dashboard/') ? 'dashboard' : is === 'start-button' ? 'posts' : 'compose';
      if (is === 'old-draft') tab.text = 'eski taslak';
    }
  }
  function elements(tab) {
    const complete = tab.text || tab.files.length, video = tab.files.some(name => name.endsWith('.mp4'));
    if (tab.site === 'x') {
      const name = is === 'wrong-account' || (is === 'account-switched' && homes > 1) ? 'baska_hesap' : account;
      const page = [link('X', 'https://x.com/home'), ...(is === 'no-identity' ? [] : [link('Profil', 'https://x.com/' + name)]), editor('Gönderi metni'), field(), button('Gönder', { disabled: true })];
      if (tab.step !== 'compose') return page;
      return [...page, ...(is === 'two-windows' ? [{ role: 'dialog', name: 'Bildirimler', tag: 'div' }] : []),
        { role: 'dialog', name: '', tag: 'div' }, button('Kapat'), editor('Gönderi metni'),
        ...(is === 'media-hidden' ? [] : tab.files.map(() => button(t('Medyayı kaldır', 'Remove media')))),
        field(is === 'one-file' ? { multiple: false } : is === 'outside-field' ? { outside: true } : {}), ...(is === 'two-fields' ? [field()] : []), button('Gönderiyi planla'), button('Taslaklar'),
        button(t('Gönderi yayınla', 'Post'), { disabled: !complete || is === 'button-off', video })];
    }
    const page = [button('Ben'), ...(tab.step === 'dashboard' && is !== 'start-button' ? [link(t('Gönderi oluştur', 'Create post'), `https://www.linkedin.com/company/${is === 'other-page' ? '999' : PAGE}/admin/page-posts/published/?share=true`)] : []),
      ...(is === 'start-button' ? [button('Gönderi başlat')] : [])];
    const actor = button(`${is === 'other-actor' ? 'Ada Kurgu' : is === 'similar-page' ? pageName + ' Ankara' : is === 'member-of-page' ? 'Ada Kurgu ' + pageName : pageName} ${t('Herkese açık olarak yayınla', 'Post to Anyone')}`), window_ = { role: 'dialog', name: '', tag: 'div' };
    if (tab.step === 'compose') return [...page, window_, button('Kapat'), actor, editor('İçerik oluşturmak için metin düzenleyici'),
      ...(is !== 'media-hidden' && tab.files.length ? [button(t('Medyayı düzenle', 'Edit media')), button(t('Medyayı kaldır', 'Remove media'))] : []),
      button(t('Medya ekle', 'Add media')), button('Gönderiyi zamanla'), button(t('Yayınla', 'Post'), { disabled: !complete || is === 'button-off' })];
    if (tab.step === 'media') return [...page, window_, button('Kapat'), ...(tab.files.length ? [] : [field()]), button(is === 'no-next' ? 'Yayınla' : t('İleri', 'Next'), { disabled: !tab.files.length })];
    return page;
  }

  const seen = (tab, args) => {
    if (args.snapshotId !== tab.snapshotId) fail('STALE_SNAPSHOT');
    const item = tab.seen.find(item => item.ref === args.ref) ?? fail('STALE_REFERENCE');
    return item.disabled ? fail('ELEMENT_DISABLED') : item;
  };
  const lines = tab => tab.text.split('\n');
  function condition(tab, { locator: { selector }, state, value }) {
    const composing = tab.step === 'compose', from = tab.seen.findIndex(item => item.role === 'dialog'), fields = from < 0 ? [] : tab.seen.slice(from).filter(item => item.uploadTarget && !item.outside);
    const answer = (count, matched) => count > 1 ? fail('AMBIGUOUS_LOCATOR') : { type: 'element', state, matched, count };
    if (selector === EDITOR) return answer(composing ? 1 : 0, composing && value === lines(tab).join(''));
    if (selector === lastLine(lines(tab).length)) return answer(1, value === lines(tab).at(-1));
    if (selector === FILE) return answer(fields.length, state === 'hidden');
    if (selector === VIDEO) return answer(1, tab.files.some(name => name.endsWith('.mp4')) && ++tab.checks > 1);
    return answer(0, state === 'hidden');
  }

  const tools = {
    health: () => ({ server: 'browser-assistants', version: '1.3.0', profiles: [profile],
      browsers: [{ browserName: profile, versionMatchesServer: is !== 'old-extension', capabilities: ['conditions-v1', 'local-upload-v1'] }],
      profilePolicies: { [profile]: { disabled: false, accessMode: is === 'read-only' ? 'salt-okuma' : 'etkileşim', traffic: is === 'traffic-on' ? 'full' : 'off' } } }),
    new_tab({ url }) {
      if (is === 'domain-denied') fail('DOMAIN_DENIED');
      const tabId = ++next, tab = {}; tabs.set(tabId, tab); load(tab, url);
      if (is === 'tab-lost') fail('ACTION_TIMEOUT');
      return { ...identity(tabId), owned: true, url: tab.url };
    },
    navigate(args) { const tab = own(args); load(tab, args.url); return { ...identity(args.tabId), owned: true, url: tab.url }; },
    snapshot(args) {
      const tab = own(args);
      Object.assign(tab, { snapshotId: randomUUID(), seen: elements(tab).map((item, i) => ({ ref: 'e' + (i + 1), disabled: false, ...item })) });
      return { ...identity(args.tabId), url: tab.url, snapshotId: tab.snapshotId, elements: tab.seen };
    },
    verify(args) { const tab = own(args), observations = args.conditions.map(item => condition(tab, item)); return { ...identity(args.tabId), url: tab.url, matched: observations.every(item => item.matched), observations }; },
    click(args) {
      const tab = own(args), item = seen(tab, args); pressed.push(item.name);
      const name = plainName(item.name);
      if (name === 'medya ekle' || name === 'add media') tab.step = 'media';
      if (name === 'ileri' || name === 'next' || name === 'gonderi baslat') tab.step = 'compose';
      return { clicked: true };
    },
    fill(args) {
      const tab = own(args), item = seen(tab, args);
      if (!item.editable) fail('NOT_TEXT_FIELD');
      if (is === 'preview-session') fail('PREVIEW_ONLY');
      tab.text = args.value;
      if (is === 'fill-unclear') fail('FILL_NOT_CONFIRMED');
      return { filled: true, valueLength: args.value.length };
    },
    upload_file(args) {
      const tab = own(args), item = seen(tab, args);
      if (is === 'upload-denied') fail('UPLOAD_DENIED');
      if (!item.uploadTarget) fail('UPLOAD_TARGET_REJECTED');
      tab.files = args.files;
      if (is === 'upload-unclear') fail('ACTION_TIMEOUT');
      return { assigned: true, fileCount: args.files.length, selectionRetained: false, siteUpload: 'unverified' };
    },
    close_tab(args) { own(args); if (is === 'tab-stuck') return { closed: false }; tabs.delete(args.tabId); return { closed: true, tabId: args.tabId }; },
  };
  return {
    calls, pressed, tabs, time: { settle: 1, polls: 4, media: 6, ...time },
    tools: is === 'no-grant' ? TOOLS.filter(name => name !== 'upload_file') : TOOLS,
    async call(tool, args) { calls.push({ tool, ...args }); return (Object.hasOwn(tools, tool) ? tools[tool] : () => fail('TOOL_NOT_ALLOWED'))(args); },
  };
}
