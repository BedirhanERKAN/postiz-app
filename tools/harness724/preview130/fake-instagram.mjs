// A fictional Harness 1.3.0 session with a fictional Instagram behind it, all in memory.
// It answers in the shapes of the real tools and refuses what a preview-only session may not do.
import { randomUUID } from 'node:crypto';
import { ORIGIN, plainName, RELEASE } from './flow.mjs';

export const SCENARIOS = {
  'ok': 'PNG and MP4 are shown, the exact Reels notice appears once, everything is discarded',
  'no-notice': 'The same without the notice and without a menu step',
  'background-tab': 'The MP4 tab must first be brought to the front',
  'never-visible': 'The owner never brings the MP4 tab to the front',
  'other-notice': 'An unknown window covers the preview',
  'not-playing': 'The clip stands still',
  'wrong-account': 'Another account is signed in',
  'account-switched': 'The account changes after the approval',
  'login': 'Nobody is signed in',
  'profile-missing': 'The Chrome profile is not connected',
  'old-extension': 'The Chrome extension was not reloaded after the update',
  'read-only': 'The site policy makes the profile read-only',
  'not-approved': 'The owner does not approve in time',
  'other-scope': 'The approval names another scope',
  'lease-busy': 'Another session has an open permission, which must survive',
  'dialog-open': 'Another window is open on the home page',
  'file-field': 'The home page already has a file field',
  'upload-refused': 'Harness refuses the file before it reaches the page',
  'upload-unclear': 'No clear answer after the file was sent',
  'no-preview': 'The crop step never appears',
  'discard-missing': 'The question to discard never appears',
  'tab-stuck': 'A tab cannot be closed',
  'permission-stuck': 'The end of the permission cannot be proven',
  'session-dies': 'The Harness session ends while a preview is open',
};

const fail = code => { throw Object.assign(new Error(code), { code }); };
const link = (name, href) => ({ role: 'link', name, tag: 'a', href });
const button = name => ({ role: 'button', name, tag: 'button' });
const window_ = name => ({ role: 'dialog', name, tag: 'div' });
const upload = accept => ({ role: 'textbox', name: '', tag: 'input', type: 'file', uploadTarget: true, accept, multiple: true });

// store holds the permission, so a separate process can ask for it like the real owner command.
// store.front() is the number of the tab in front, if a test brings one there.
export function fakeInstagram({ scenario = 'ok', account, profile, store, log = () => {}, die = () => {} }) {
  const is = (...names) => names.includes(scenario);
  const browserId = randomUUID(), connectionId = randomUUID(), tabs = new Map(), used = new Set();
  let next = 0, waits = 0, looks = 0, restricted = false;
  const signedIn = () => is('wrong-account') || (is('account-switched') && restricted) ? 'baska.hesap' : account;
  const scope = () => store.read()?.scope;

  // step: home, menu, choose, crop, notice, ask, foreign
  const elements = tab => {
    const nav = is('login') ? [] : [link('Ana sayfa', ORIGIN + '/'), ...(is('no-notice') ? [] : [link('Oluştur', ORIGIN + '/#')]), link('Profil', `${ORIGIN}/${signedIn()}/`)];
    if (tab.settings) return [...nav, upload('image/jpeg,image/png')];
    const feed = [link('akis.yazari', ORIGIN + '/akis.yazari/'), link('Gönderi', ORIGIN + '/p/abc/')];
    const post = link('GönderiGönderi', ORIGIN + '/#');
    const crop = [button('Kapat'), window_('Kırp'), button('Geri'), button('İleri')];
    return [...nav, ...feed, ...(is('file-field') ? [upload('image/png')] : []), ...({
      home: is('dialog-open') ? [window_('Bildirimleri Aç'), button('Şimdi Değil')] : is('no-notice') ? [post] : [],
      menu: [post, link('Reels videosu', ORIGIN + '/#')],
      choose: [button('Kapat'), window_('Yeni gönderi oluştur'), button('Bilgisayardan seç'), ...(is('no-preview') && tab.file ? [] : [upload('image/jpeg,image/png,video/mp4')])],
      crop, notice: [window_('Video gönderileri artık Reels'), button('Reels hakkında daha fazla bilgi al'), button('Tamam')],
      foreign: [window_('Başka bir pencere'), button('Tamam')],
      ask: [window_('Gönderiyi sil?'), button('Sil'), button('Taslağı kaydet'), button('İptal')],
    })[tab.step]].map((item, i) => ({ ref: 'e' + (i + 1), disabled: false, ...item }));
  };
  const identity = tabId => ({ tabId, profile, browserName: profile, browserId, connectionId });
  const own = args => tabs.get(args.profile === profile ? args.tabId : null) ?? fail('TAB_ACCESS_DENIED');
  const element = (tab, args) => { if (args.snapshotId !== tab.snapshotId) fail('STALE_SNAPSHOT'); return tab.seen.find(item => item.ref === args.ref) ?? fail('STALE_REFERENCE'); };
  const lease = () => { const now = store.read(); return now?.state === 'active' ? now : fail('UPLOAD_DENIED'); };
  const status = () => { const now = store.read(); return now && ['pending', 'active'].includes(now.state) ? { state: now.state, requestId: now.scope.requestId, session: now.scope.session, profile: now.scope.profile, origin: now.scope.origin, account: now.scope.account } : { state: 'none', last: now?.last ?? null }; };
  const revoke = () => { if (!is('permission-stuck')) store.write({ state: 'none', last: { requestId: scope()?.requestId, reason: 'revoked' } }); };

  const tools = {
    health: () => ({ server: 'browser-assistants', version: RELEASE, profiles: is('profile-missing') ? ['Baska'] : [profile],
      browsers: [{ browserName: profile, versionMatchesServer: !is('old-extension'), capabilities: ['upload-lease-v1', 'preview-video-v1'] }],
      profilePolicies: { [profile]: { disabled: false, accessMode: is('read-only') ? 'salt-okuma' : 'etkileşim' } } }),
    async upload_lease({ action, ...args }) {
      if (action === 'request') {
        if (is('lease-busy')) { store.write({ state: 'active', scope: { requestId: 'another-request', session: 'local-claude-1' } }); fail('LEASE_BUSY'); }
        restricted = true;
        store.write({ state: 'pending', scope: { requestId: randomUUID(), session: 'local-onizleme-' + randomUUID().slice(0, 12).replaceAll('-', ''), ...args, minutes: 10 } });
        return { state: 'pending', scope: scope(), approvalMs: 180_000 };
      }
      if (action === 'wait') {
        await new Promise(done => setTimeout(done, args.timeoutMs)); // The real call blocks as well.
        const now = store.read();
        if (now.state === 'pending' && ++waits >= 2) store.write(is('not-approved', 'other-scope') ? { state: 'none', reason: is('other-scope') ? 'approval_rejected' : 'not_approved' } : { ...now, state: 'active' });
        const { state, reason } = store.read();
        return state === 'none' ? { state: 'ended', reason } : { state };
      }
      if (action === 'revoke') revoke();
      return status();
    },
    list_tabs: () => ({ tabs: [...tabs.keys()].map(identity) }),
    new_tab({ url, active }) {
      if (active !== false || ![ORIGIN + '/', ORIGIN + '/accounts/edit/'].includes(url)) fail('PREVIEW_ONLY');
      const tabId = ++next;
      tabs.set(tabId, { settings: url.endsWith('/edit/'), url: is('login') ? ORIGIN + '/accounts/login/' : url, step: 'home' });
      return { ...identity(tabId), owned: true, url };
    },
    get_state(args) { const tab = own(args); return { ...identity(args.tabId), url: tab.url, active: store.front?.() === args.tabId, owned: true }; },
    snapshot(args) {
      const tab = own(args);
      if (is('session-dies') && tab.step === 'crop' && ++looks > 1) die();
      Object.assign(tab, { snapshotId: randomUUID(), seen: elements(tab) });
      return { ...identity(args.tabId), url: tab.url, snapshotId: tab.snapshotId, elements: tab.seen };
    },
    click(args) {
      const tab = own(args), name = plainName(element(tab, args).name), item = element(tab, args);
      const to = !tab.file && name === 'olustur' ? 'menu' : !tab.file && name === 'gonderi' && item.href === ORIGIN + '/#' ? 'choose'
        : tab.file && name === 'kapat' ? is('discard-missing') ? tab.step : 'ask' : tab.file && tab.step === 'ask' && name === 'sil' ? 'home' : fail('PREVIEW_ONLY');
      tab.step = to;
      return { clicked: true };
    },
    upload_file(args) {
      const tab = own(args), item = element(tab, args), [name] = args.files, { files } = lease().scope;
      if (!item.uploadTarget || tab.settings || args.files.length !== 1 || !files[name]) fail('UPLOAD_TARGET_REJECTED');
      if (used.has(name)) fail('LEASE_USED');
      if (signedIn() !== scope().account || is('upload-refused')) fail('ACCOUNT_NOT_VERIFIED');
      used.add(name); tab.file = name;
      const video = name.endsWith('.mp4');
      tab.step = is('no-preview') ? 'choose' : !video || is('no-notice') ? 'crop' : is('other-notice') ? 'foreign' : 'notice';
      if (is('upload-unclear')) fail('ACTION_TIMEOUT');
      return { assigned: true, fileCount: 1, selectionRetained: false, siteUpload: 'unverified' };
    },
    preview_video(args) {
      const tab = own(args);
      if (!tab.file?.endsWith('.mp4')) fail('PREVIEW_ONLY');
      const notice = tab.step === 'notice' ? 'confirmed' : 'absent';
      if (tab.step === 'notice') tab.step = 'crop';
      const watched = tab.watched = (tab.watched ?? 0) + 1;
      const reason = tab.step !== 'crop' ? 'no_video' : store.front?.() !== args.tabId && (is('never-visible') || (is('background-tab') && watched < 3)) ? 'tab_hidden' : is('not-playing') ? 'not_advancing' : args.colors.includes('#ff00ff') ? 'colors_missing' : 'playing';
      const moved = ['playing', 'colors_missing'].includes(reason) ? { frames: 60, advancedMs: 2400, clockMs: 2400 } : reason === 'not_advancing' ? { frames: 0, advancedMs: 0, clockMs: 0 } : {};
      return { ...identity(args.tabId), notice, playing: reason === 'playing', playback: { proved: reason === 'playing', reason, ...moved } };
    },
    close_tab(args) { own(args); if (is('tab-stuck') && !tabs.get(args.tabId).settings) return { closed: false }; tabs.delete(args.tabId); return { closed: true, tabId: args.tabId }; },
  };
  return { status, revoke, call(tool, args) { log({ tool, ...args }); return (Object.hasOwn(tools, tool) ? tools[tool] : () => fail('TOOL_NOT_ALLOWED'))(args); } };
}
