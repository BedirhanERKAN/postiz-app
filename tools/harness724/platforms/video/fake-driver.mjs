// A fictional Browser Assistants session with a fictional YouTube Studio and TikTok Studio behind it, all in memory.
// It answers in the shapes of the real 1.3.0 tools. `log` keeps every call, `pressed` every control that was clicked.
import { randomUUID } from 'node:crypto';

export const CHANNEL = 'UC' + 'a'.repeat(22), OTHER = 'UC' + 'b'.repeat(22), HANDLE = 'test.hesabi', PROFILE = 'Test';
const STUDIO = 'https://studio.youtube.com', TIKTOK = 'https://www.tiktok.com';
const fail = code => { throw Object.assign(new Error(code), { code }); };
const button = (name, more) => ({ role: 'button', name, tag: 'button', ...more });
const link = (name, href) => ({ role: 'link', name, tag: 'a', href });
const radio = name => ({ role: 'radio', name, tag: 'tp-yt-paper-radio-button', checked: 'false' });
const upload = accept => ({ role: 'textbox', name: '', tag: 'input', type: 'file', uploadTarget: true, accept, multiple: false, hidden: true, sensitive: true });
const editor = (name, role = 'textbox') => ({ role, name, tag: 'div', editable: true, sensitive: false });
const TEXT = {
  tr: { title: 'Videonuzu açıklayan bir başlık ekleyin (kanaldan bahsetmek için @ yazın)', description: 'İzleyicilere videonuzdan bahsedin (kanaldan bahsetmek için @ yazın)', yes: 'Evet, çocuklara özel', no: 'Hayır, çocuklara özel değil',
    next: 'İleri', back: 'Geri', visible: ['Özel', 'Liste dışı', 'Herkese açık'], save: 'Kaydet', schedule: 'Planla', post: 'Yayınla', draft: 'Taslağı kaydet', discard: 'Sil', profile: 'Profil' },
  en: { title: 'Add a title that describes your video (type @ to mention a channel)', description: 'Tell viewers about your video (type @ to mention a channel)', yes: 'Yes, it’s made for kids', no: 'No, it’s not made for kids',
    next: 'Next', back: 'Back', visible: ['Private', 'Unlisted', 'Public'], save: 'Publish', schedule: 'Schedule', post: 'Post', draft: 'Save draft', discard: 'Discard', profile: 'Profile' },
};

// `scenario` names one thing that goes wrong. Several can be given.
export function fakeDriver({ language = 'tr', scenario = [], halted } = {}) {
  const is = name => [scenario].flat().includes(name), words = TEXT[language];
  const browserId = randomUUID(), connectionId = randomUUID(), tabs = new Map(), log = [], pressed = [];
  let next = 0, homes = 0;

  const youtube = tab => {
    const channel = is('wrong-account') ? OTHER : CHANNEL;
    const studio = [link('Kontrol paneli', `${STUDIO}/channel/${channel}`), link('İçerik', `${STUDIO}/channel/${channel}/videos`), ...(is('no-access') ? [] : [link('Kanalınız', `https://www.youtube.com/channel/${channel}`)])];
    if (is('no-access')) return studio;
    if (!tab.file) return [...studio, { role: 'dialog', name: 'Video yükle', tag: 'div' }, button('Dosya seç'), ...(is('no-field') ? [] : [upload('')]), ...(is('two-fields') ? [upload('image/*')] : [])];
    if (is('upload-limit')) return [...studio, button('Kapat')];
    const more = is('early-save') ? [button(words.save)] : tab.step < 3 ? [button(words.next, { disabled: is('next-disabled') })] : [button(words.save), button(words.schedule)];
    const page = [
      [editor(words.title), editor(words.description), ...(is('no-cover-field') ? [] : [upload('image/jpeg,image/png')]), radio(words.yes), radio(words.no)],
      [button('Altyazı ekle')], [link('Daha fazla bilgi', 'https://support.google.com/youtube')], words.visible.map(radio),
    ][tab.step];
    return [...studio, ...page, ...(tab.step ? [button(words.back)] : []), ...more, { role: 'progressbar', name: `Yükleniyor ${tab.reads}%`, tag: 'div' }];
  };
  const tiktok = tab => {
    if (tab.home) return is('logged-out') ? [button('Giriş yap')] : [link(words.profile + words.profile, `${TIKTOK}/@${is('wrong-account') || (is('account-switched') && tab.home > 1) ? 'baska' : HANDLE}?lang=tr`), link('Akış yazarı', TIKTOK + '/@yazar')];
    const side = [link('Gönderiler', TIKTOK + '/tiktokstudio/content')];
    if (is('dialog-first')) return [...side, { role: 'dialog', name: 'Yenilikler', tag: 'div' }, upload('video/*')];
    if (!tab.file) return [...side, button('Video seç'), upload('video/*')];
    return [...side, editor(tab.texts.caption ?? 'clip-1', 'combobox'), { role: 'textbox', name: 'Konum ara', tag: 'input', type: 'text', editable: true, sensitive: false },
      button(words.post, { disabled: is('never-ready') || tab.reads < 6 }), button(words.draft), button(words.discard),
      ...(is('dialog-after') ? [{ role: 'dialog', name: 'Otomatik denetim', tag: 'div' }, button('Aç')] : [])];
  };
  const identity = tabId => ({ tabId, profile: PROFILE, browserName: PROFILE, browserId, connectionId });
  const own = args => tabs.get(args.profile === PROFILE ? args.tabId : null) ?? fail('TAB_ACCESS_DENIED');
  const element = (tab, args) => { if (args.snapshotId !== tab.snapshotId) fail('STALE_SNAPSHOT'); return tab.seen.find(item => item.ref === args.ref) ?? fail('STALE_REFERENCE'); };
  const keyOf = item => item.name === words.title ? 'title' : item.name === words.description ? 'description' : 'caption';

  const tools = {
    health: () => is('offline') ? fail('BROWSER_UNAVAILABLE') : ({ server: 'browser-assistants', version: is('old-version') ? '1.2.1' : '1.3.0', profiles: is('no-profile') ? ['Baska'] : [PROFILE],
      browsers: [{ browserName: PROFILE, versionMatchesServer: !is('old-extension'), capabilities: ['conditions-v1', 'local-upload-v1', 'upload-lease-v1'] }],
      profilePolicies: { [PROFILE]: { disabled: false, accessMode: is('read-only') ? 'salt-okuma' : 'etkileşim', traffic: is('traffic') ? 'metadata' : 'off' } } }),
    new_tab({ url, active }) {
      if (active !== false || is('site-denied')) fail('DOMAIN_DENIED');
      const tabId = ++next, home = url === TIKTOK + '/' ? ++homes : 0;
      tabs.set(tabId, { home, url: is('login') ? 'https://accounts.google.com/v3/signin' : url, step: 0, reads: 0, texts: {} });
      return { ...identity(tabId), owned: true, url };
    },
    snapshot(args) {
      const tab = own(args); tab.reads++;
      const elements = (tab.url.startsWith(STUDIO) ? youtube : tiktok)(tab).map((item, i) => ({ ref: 'e' + (i + 1), disabled: false, ...item }));
      if (is('huge-page')) elements.push(...Array(500 - elements.length).fill(link('Video', STUDIO + '/video/x')));
      Object.assign(tab, { snapshotId: randomUUID(), seen: elements });
      return { ...identity(args.tabId), ...(is('reconnected') ? { connectionId: 'other' } : {}), url: tab.url, snapshotId: tab.snapshotId, elements };
    },
    upload_file(args) {
      const tab = own(args), item = element(tab, args), video = args.files[0].endsWith('.mp4');
      if (!item.uploadTarget || args.files.length !== 1 || !/^[0-9a-f-]{36}$/.test(args.operationId)) fail('UPLOAD_TARGET_REJECTED');
      if (is('no-grant')) fail('UPLOAD_DENIED');
      if (video) { if (tab.file) fail('UPLOAD_TARGET_REJECTED'); tab.file = args.files[0]; tab.url += tab.url.startsWith(STUDIO) ? '&udvid=x' : ''; tab.reads = 0; } else tab.cover = args.files[0];
      if (is('upload-unclear')) fail('ACTION_TIMEOUT');
      return { ...identity(args.tabId), assigned: true, fileCount: 1, selectionRetained: false, siteUpload: 'unverified' };
    },
    fill(args) {
      const tab = own(args), item = element(tab, args);
      if (!item.editable) fail('NOT_TEXT_FIELD');
      if (is('fill-refused')) fail('FILL_NOT_CONFIRMED');
      tab.texts[keyOf(item)] = args.value;
      return { filled: true, valueLength: args.value.length };
    },
    verify(args) {
      const tab = own(args);
      if (is('text-changed') || (is('text-changed-late') && tab.reads > 6)) return { matched: false };
      return { matched: args.conditions.every(({ locator, value }) => tab.texts[locator.selector ? 'caption' : keyOf(locator)] === value) };
    },
    set_checked(args) { const tab = own(args); tab.kids = element(tab, args).name; return { checked: true, changed: true }; },
    click(args) {
      const tab = own(args), item = element(tab, args);
      pressed.push(item.name);
      if (item.name !== words.next || item.disabled) fail('FORBIDDEN_CONTROL');
      if (is('click-unclear')) fail('ACTION_TIMEOUT');
      if (!is('step-stuck')) tab.step++;
      return { clicked: true };
    },
    close_tab(args) { own(args); if (is('tab-stuck')) return { closed: false }; tabs.delete(args.tabId); return { closed: true, tabId: args.tabId }; },
  };
  return { log, pressed, tabs, wait: async () => {}, halted: () => halted?.(log) ?? null,
    async call(tool, args) { log.push({ tool, ...args }); return (Object.hasOwn(tools, tool) ? tools[tool] : () => fail('TOOL_NOT_ALLOWED'))(args); } };
}
