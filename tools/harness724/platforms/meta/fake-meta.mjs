// A fictional Instagram and Business Suite in memory. `site` is what the pages show and do; `driver`
// answers like the Browser Assistants tools. contract.test.mjs puts the real page script in between.
import { randomUUID } from 'node:crypto';
import { ORIGIN, plainName } from '../../preview130/flow.mjs';
import { REELS_NOTICE } from './index.mjs';

export const SUITE = 'https://business.facebook.com';
export const fail = code => { throw Object.assign(new Error(code), { code }); };
const link = (name, href) => ({ role: 'link', name, tag: 'a', href });
const button = (name, more) => ({ role: 'button', name, tag: 'button', ...more });
const box = (name, more) => ({ role: 'combobox', name, tag: 'div', ...more });
const heading = name => ({ role: 'heading', name, tag: 'div' });
const window_ = name => ({ role: 'dialog', name, tag: 'div' });
const upload = accept => ({ role: 'textbox', name: '', tag: 'input', type: 'file', uploadTarget: true, sensitive: true, accept, multiple: true });

export function fakeSite({ input, scenario = 'ok', language = 'tr' }) {
  const is = (...names) => names.includes(scenario), tr = language === 'tr', video = input.file?.type === 'video/mp4', instagram = input.platform === 'instagram';
  const tabs = new Map(), log = [];
  const say = (turkish, english) => tr ? turkish : english;
  const suite = (kind, asset = input.pageId) => `${SUITE}/latest/${kind === 'reel' ? 'reels_composer' : 'composer'}/?asset_id=${asset}`;
  const caption = tab => ({ role: 'textbox', name: instagram ? say('Açıklama yaz...', 'Write a caption...') : say('Metin', 'Text'), tag: 'div', editable: true, sensitive: false, typed: tab.typed });
  const next = () => button(say('İleri', 'Next'));

  const instagramItems = tab => {
    const who = is('wrong-account') || (is('account-switched') && tab.step !== 'home') ? 'baska.hesap' : input.account;
    const nav = is('no-identity') ? [link('Ana sayfa', ORIGIN + '/')] : [link('Ana sayfa', ORIGIN + '/'), ...(is('no-menu') ? [] : [link(say('Oluştur', 'Create'), ORIGIN + '/#')]), link(say('Profil', 'Profile'), `${ORIGIN}/${who}/`)];
    const post = link(say('GönderiGönderi', 'PostPost'), ORIGIN + '/#');
    // Posts in the feed have a share button of their own, before the window in the page.
    const feed = [link('akis.yazari', ORIGIN + '/akis.yazari/'), button(say('Paylaş', 'Share')), ...(is('file-field') ? [upload('image/png')] : [])];
    const shell = (title, ...items) => [button(say('Kapat', 'Close')), window_(title), button(say('Geri', 'Back')), ...items];
    return [...nav, ...feed, ...({
      home: is('dialog-open') ? [window_('Bildirimleri Aç')] : is('no-menu') ? [post] : [],
      menu: [post, link('Reels videosu', ORIGIN + '/#')],
      choose: [button(say('Kapat', 'Close')), window_(say('Yeni gönderi oluştur', 'Create new post')), button(say('Bilgisayardan seç', 'Select from computer')), ...(is('no-field') || tab.file ? [] : [upload('image/jpeg,image/png,video/mp4')])],
      notice: [window_(REELS_NOTICE), button('Reels hakkında daha fazla bilgi al'), button('Tamam')],
      foreign: [window_('Başka bir pencere'), button('Tamam')],
      crop: shell(say('Kırp', 'Crop'), next()),
      edit: shell(say('Düzenle', 'Edit'), next()),
      caption: shell(video ? say('Yeni Reels videosu', 'New reel') : say('Yeni gönderi oluştur', 'Create new post'), ...(is('no-caption-field') ? [] : [caption(tab)]),
        button(say('Paylaş', 'Share'), { disabled: is('final-disabled') || (is('final-lost') && tab.wrote && (tab.reads = (tab.reads ?? 0) + 1) > 5) }), ...(is('two-finals') ? [button(say('Paylaş', 'Share'))] : [])),
    })[tab.step]];
  };
  const facebookItems = tab => {
    const name = is('wrong-account') ? 'Baska Sayfa' : input.account;
    if (tab.step === 'home') return is('no-identity') ? [] : [heading(name), box(input.instagram ? `${name}, ${input.instagram}` : `${name}, ${name}`),
      link(say('Gönderi oluştur', 'Create post'), suite('post', is('other-asset') ? '99999999' : undefined)), link(say('Reels videosu oluştur', 'Create reel'), suite('reel', is('other-asset') ? '99999999' : undefined))];
    const chosen = [tab.page && name, tab.linked && (input.instagram ?? name)].filter(Boolean).join(', ');
    const list = tab.list ? [{ role: 'menuitemcheckbox', name: input.account + ' Facebook', tag: 'div', checked: String(tab.page) },
      { role: 'menuitemcheckbox', name: is('unclear-placement') ? input.account + ' Facebook' : 'Instagram ' + (input.instagram ?? name), tag: 'div', checked: String(tab.linked) }] : [];
    const ready = Boolean(tab.file) && !is('final-disabled', 'rejected');
    const media = tab.file && !is('no-media-proof', 'rejected') ? [button(video ? say('Videoyu düzenle', 'Edit video') : say('Fotoğrafı düzenle', 'Edit photo'))] : [];
    const final = is('scheduled') ? button(say('Planla', 'Schedule'), { disabled: !ready }) : button(say('Yayınla', 'Publish'), { disabled: !ready && !is('no-media-proof') });
    const base = [box(chosen || say('Sayfa seç', 'Choose a page')), ...list, ...(is('dialog-open') ? [window_('Yenilikler')] : [])];
    const field = is('no-field') ? [] : [upload('image/png,image/jpeg,video/mp4')];
    if (input.kind === 'post') return [heading(say('Gönderi oluştur', 'Create post')), ...base, ...field, ...media, ...(is('no-caption-field') ? [] : [caption(tab)]), final];
    return tab.step === 'composer' ? [heading(say('Reels ayrıntıları', 'Reel details')), ...base, ...field, ...media, caption(tab), button(say('İleri', 'Next'), { disabled: !ready })]
      : tab.step === 'reel-edit' ? [heading(say('Düzenle', 'Edit')), ...base, ...media, next()] : [heading(say('Paylaş', 'Share')), ...base, ...media, final];
  };
  const steps = instagram ? { crop: is('extra-next') ? 'crop' : 'edit', edit: 'caption' } : { composer: 'reel-edit', 'reel-edit': 'reel-final' };

  return {
    tabs, log, is,
    open(tabId, url) { tabs.set(tabId, { url: is('login') ? (instagram ? ORIGIN + '/accounts/login/' : SUITE + '/login/') : is('checkpoint') ? new URL('/challenge/x/', url).href : url, step: 'home', typed: is('caption-present') ? 'eski metin' : '', page: true, linked: !is('page-only') }); },
    go(tab, url) { if (tab.url.includes('/latest/')) Object.assign(tab, { url, step: 'composer' }); else fail('DOMAIN_DENIED'); },
    items: tab => (instagram ? instagramItems : facebookItems)(tab).map((item, i) => ({ ref: 'e' + (i + 1), disabled: false, ...item })),
    text: tab => [tab.typed, instagram && tab.step === 'caption' ? (is('editor-ignores') ? 0 : tab.typed.length) + '/2.200' : '', is('rejected') && tab.file ? say('Dosya yüklenemedi', "File couldn't be uploaded") : ''].join('\n'),
    press(tab, item) {
      const name = plainName(item.name);
      log.push(name);
      if (is('click-unclear') && tab.file) fail('ACTION_TIMEOUT');
      if (item.role === 'combobox') tab.list = !tab.list;
      else if (item.role === 'menuitemcheckbox') { const key = item.name.startsWith('Instagram') ? 'linked' : 'page'; tab[key] = !tab[key]; }
      else if (['olustur', 'create'].includes(name)) tab.step = 'menu';
      else if (['gonderi', 'post'].includes(name) && !tab.file) tab.step = 'choose';
      else if (name === 'tamam' && tab.step === 'notice') tab.step = 'crop';
      else if (['ileri', 'next'].includes(name)) { if (!is('stuck')) tab.step = steps[tab.step]; }
      else throw new Error('A forbidden control was pressed: ' + name);
    },
    attach(tab, name) {
      if (tab.file) throw new Error('A second file was given');
      tab.file = name;
      if (instagram && !is('rejected', 'no-preview')) tab.step = is('foreign') ? 'foreign' : video && tr && !is('no-notice') ? 'notice' : 'crop';
      if (is('upload-unclear')) fail('ACTION_TIMEOUT');
    },
    type(tab, value) { if (tab.wrote) throw new Error('The caption was written twice'); tab.wrote = true; tab.typed = is('caption-reverted') ? '' : value; },
  };
}

export function fakeDriver(options) {
  const { input, scenario = 'ok' } = options, site = fakeSite(options), is = site.is, calls = [], reports = [];
  const id = { profile: input.profile, browserId: randomUUID(), connectionId: randomUUID() };
  let last = 0, stale = 0, cancel = null;
  const own = args => (args.profile === input.profile && site.tabs.get(args.tabId)) || fail('TAB_ACCESS_DENIED');
  const element = (tab, args) => {
    if (args.snapshotId !== tab.snapshotId) fail('STALE_SNAPSHOT');
    if (is('stale') && stale++ % 2 === 0) fail('STALE_REFERENCE');
    return tab.seen.find(item => item.ref === args.ref) ?? fail('STALE_REFERENCE');
  };
  const tools = {
    health: () => is('no-harness') ? fail('HARNESS_TIMEOUT') : { server: 'browser-assistants', version: is('old-version') ? '1.2.0' : '1.3.0', profiles: is('profile-missing') ? [] : [input.profile],
      browsers: [{ browserName: input.profile, versionMatchesServer: !is('old-extension'), capabilities: ['local-upload-v1', 'conditions-v1'] }],
      profilePolicies: { [input.profile]: { disabled: false, accessMode: is('read-only') ? 'salt-okuma' : 'etkileşim' } } },
    new_tab({ url }) { if (is('domain-denied')) fail('DOMAIN_DENIED'); if (is('tab-unclear')) fail('ACTION_TIMEOUT'); site.open(++last, url); return { tabId: last, owned: true, ...id }; },
    navigate(args) { site.go(own(args), args.url); return { tabId: args.tabId }; },
    scroll(args) { own(args); if (is('preview-only')) fail('PREVIEW_ONLY'); return { scrolled: true }; },
    snapshot(args) {
      const tab = own(args);
      Object.assign(tab, { snapshotId: randomUUID(), seen: site.items(tab) });
      return { ...id, tabId: args.tabId, url: tab.url, text: site.text(tab), snapshotId: tab.snapshotId, elements: tab.seen.map(({ typed, ...item }) => item) };
    },
    click(args) { const tab = own(args); site.press(tab, element(tab, args)); return { clicked: true }; },
    verify(args) {
      const tab = own(args), [{ locator, value }] = args.conditions, found = site.items(tab).filter(item => item.role === locator.role && item.name === locator.name);
      return { matched: found.length === 1 && found[0].typed === value };
    },
    fill(args) { const tab = own(args); if (!element(tab, args).editable) fail('FIELD_NOT_VERIFIED'); site.type(tab, args.value); if (is('fill-unconfirmed')) fail('FILL_NOT_CONFIRMED'); return { filled: true, valueLength: args.value.length }; },
    upload_file(args) {
      const tab = own(args);
      if (!element(tab, args).uploadTarget) fail('UPLOAD_TARGET_REJECTED');
      if (is('upload-refused')) fail('UPLOAD_DENIED');
      site.attach(tab, args.files[0]);
      return { assigned: true, fileCount: 1, selectionRetained: false, siteUpload: 'unverified' };
    },
    close_tab(args) { own(args); if (is('tab-stuck')) return { closed: false }; site.tabs.delete(args.tabId); return { closed: true, tabId: args.tabId }; },
  };
  return { site, calls, reports, time: { settle: 0, polls: 4, mediaPolls: 5 }, cancelAt(step) { cancel = step; },
    halted: () => cancel && reports.includes(cancel) ? 'CANCELLED_BY_OWNER' : null, report(step) { reports.push(step); },
    async call(tool, args) { calls.push({ tool, args }); return (tools[tool] ?? (() => fail('TOOL_NOT_ALLOWED')))(args); } };
}
