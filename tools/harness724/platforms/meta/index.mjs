// Instagram and Facebook up to the last screen before publishing, over an open Browser Assistants
// session. See README.md for the driver. Nothing here can press Share, Publish, Schedule or Save:
// every press goes through PRESS, and those names are not in it. A file is given at most once.
import { randomUUID } from 'node:crypto';
import { codeOf, ORIGIN, plainName, stop } from '../../preview130/flow.mjs';

export const SUITE = 'https://business.facebook.com';
const VERSIONS = ['1.3.0', '1.4.0'], MAX_ELEMENTS = 500, MAX_CHARS = 40000;
export const MAX_NEXT = 4;
export const TIME = { settle: 750, polls: 20, mediaPolls: 80 };
const HANDLE = /^[a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?$/, FILE = /^[A-Za-z0-9][A-Za-z0-9_-]*\.(png|mp4)$/;
const TYPES = { png: 'image/png', mp4: 'video/mp4' };
const FIELDS = ['test', 'platform', 'kind', 'profile', 'account', 'pageId', 'instagram', 'file', 'caption'];

// The only names that may ever be pressed, and when. 'post' is Instagram's menu entry, so it ends with the upload.
export const PRESS = {
  create: { names: ['yeni gonderi', 'new post', 'olustur', 'create'], roles: ['button', 'link'], before: true },
  menu: { names: ['gonderi', 'post'], roles: ['button', 'link'], before: true },
  picker: { names: null, roles: ['combobox'], before: true },
  placement: { names: null, roles: ['checkbox', 'menuitemcheckbox', 'option'], before: true },
  next: { names: ['ileri', 'next'], roles: ['button'], before: false },
  notice: { names: ['tamam'], roles: ['button'], before: false },
};
const FINAL = { instagram: ['paylas', 'share'], facebook: ['yayinla', 'publish', 'paylas', 'share'] };
const LATER = ['planla', 'schedule', 'gonderiyi planla', 'schedule post', 'reels videosunu planla', 'schedule reel'];
const CAPTION = {
  instagram: /^(?:aciklama yaz|aciklama ekle|write a caption|add a caption)/,
  facebook: /^(?:metin|text|gonderi metni|post text|aciklama|caption|description|reels videonu acikla|describe your reel|write into the dialogue box to include text)/,
};
const COMPOSER = /^(?:create new post|yeni gonderi olustur)/, CROP = /^(?:crop|kirp)/, EDIT = /^(?:edit|duzenle)/;
const ENTRY = { post: /^(?:gonderi olustur|create post)$/, reel: /^(?:reels videosu olustur|reel olustur|create reel)$/ };
const PATH = { post: /^\/latest\/composer\/?$/, reel: /^\/latest\/reels_composer\/?$/ };
const MEDIA_TOOLS = /^(?:(?:fotografi?|gorseli?|videoyu?|medyayi?) (?:duzenle|kaldir)|(?:edit|remove) (?:photo|image|video|media))$/;
const REJECTED = /yuklenemedi|desteklenmiyor|dosya secilemedi|couldn.t be uploaded|could not be uploaded|couldn.t select file|not supported|something went wrong|bir sorun olustu/;
// The one-time Reels notice with its exact text, as in server/lease.mjs of Browser Assistants 1.3.0.
export const REELS_NOTICE = 'Video gönderileri artık Reels videoları olarak paylaşılıyor Hesabın herkese açık olduğu için herkes videonu keşfedebilir ve orijinal ses içeriğini bir Reels videosu oluşturmak için kullanabilir. Herkes Reels videonla remiks oluşturabilir ve Reels videonu remiksinin parçası olarak indirebilir. Remikslemeyi uygulamada ayarlarından veya her bir Reels videosundan kapatabilirsin. Reels hakkında daha fazla bilgi al Tamam';

// Answers given before anything reaches the page. After any other failure the outcome is unknown.
const NOT_APPLIED = ['PREVIEW_ONLY', 'READ_ONLY', 'PROFILE_DISABLED', 'STALE_SNAPSHOT', 'STALE_REFERENCE', 'ELEMENT_COVERED', 'ELEMENT_NOT_VISIBLE', 'ELEMENT_DISABLED',
  'ELEMENT_OFFSCREEN', 'HUMAN_INPUT_REQUIRED', 'SENSITIVE_FIELD', 'FIELD_NOT_VERIFIED', 'INVALID_ARGUMENTS', 'BROWSER_BUSY',
  // From the locks of pilot.mjs and of the panel's driver, which refuse before they send anything.
  'PILOT_LOCKED', 'APPROVAL_EXPIRED', 'PUBLISH_LOCKED', 'CANCELLED_BY_PANEL', 'CANCELLED_BY_OWNER'];
const NOT_GIVEN = [...NOT_APPLIED, 'DOMAIN_DENIED', 'UPLOAD_DENIED', 'UPLOAD_FILE_INVALID', 'UPLOAD_TARGET_REJECTED', 'UPLOAD_ACCEPT_MISMATCH', 'UPLOAD_EXPIRED', 'LEASE_DENIED', 'LEASE_USED', 'ACCOUNT_NOT_VERIFIED', 'FILE_MISMATCH'];
const STALE = ['STALE_SNAPSHOT', 'STALE_REFERENCE'];

// What the owner reads. No page text, account, address or file name is ever part of it.
export const DIAGNOSIS = {
  INPUT_INVALID: 'İstek eksik, tanınmayan alan içeriyor veya bu platforma uymuyor. İsteği düzelt.',
  HARNESS_UNAVAILABLE: 'Browser Assistants yanıt vermiyor. Hizmeti ve Chrome eklentisini denetle.',
  HARNESS_VERSION: 'Hizmet ve eklenti sürümü uyuşmuyor veya yükleme desteği yok. Eklentiyi elle yenile.',
  HARNESS_ERROR: 'Browser Assistants beklenmeyen bir yanıt verdi. Sekmeye bakmadan yeniden deneme.',
  PROFILE_NOT_LISTED: 'Chrome profili bağlı değil. Doğru profili aç.',
  PROFILE_READ_ONLY: 'Site kuralları bu profilde işlem yapmaya izin vermiyor.',
  READ_ONLY: 'Site kuralları bu profilde işlem yapmaya izin vermiyor.',
  DOMAIN_DENIED: 'Site kuralları bu adrese izin vermiyor.',
  PREVIEW_ONLY: 'Oturumun izni yalnız önizleme kapsıyor. İleri ve metin yazma kapalı, son ekrana gidilemez. İzni bu adaptör genişletmez.',
  UPLOAD_DENIED: 'Bu profil, site ve dosya için sahip izni yok.',
  UPLOAD_FILE_INVALID: 'Dosya okunamadı, değişti veya 5 MiB sınırını aştı.',
  UPLOAD_ACCEPT_MISMATCH: 'Sayfanın dosya alanı bu türü kabul etmiyor.',
  LOGIN_REQUIRED: 'Oturum açık değil. Chrome içinde elle giriş yap.',
  CHECKPOINT: 'Site güvenlik doğrulaması istiyor. Yalnız sahibi tamamlayabilir.',
  IDENTITY_UNKNOWN: 'Açık hesap okunamadı. Hesap doğrulanmadan devam edilmez.',
  IDENTITY_MISMATCH: 'Başka bir hesap veya sayfa açık. Doğru profili seç, adaptör hesap değiştirmez.',
  TAB_UNVERIFIED: 'Sekmenin bu oturuma ait olduğu doğrulanamadı.',
  TARGET_PAGE_MISMATCH: 'Beklenen sayfa açılmadı.',
  COMPOSER_BLOCKED: 'Sayfada başka bir pencere açık. Pencereyi elle kapat.',
  COMPOSER_UNKNOWN: 'Gönderi oluşturma girişi bulunamadı veya birden fazla. Ekran düzeni değişmiş olabilir.',
  OTHER_FILE_FIELD: 'Sayfada başka bir dosya alanı var. Dosya yanlış yere gidebilirdi.',
  FILE_INPUT_UNKNOWN: 'Gönderinin dosya alanı kesin olarak bulunamadı. Dosya verilmedi.',
  PLACEMENT_UNKNOWN: 'Gönderinin gideceği sayfa kesin olarak okunamadı. Dosya verilmedi.',
  UPLOAD_UNCERTAIN: 'Dosyanın sayfaya ulaşıp ulaşmadığı bilinmiyor. Yeniden gönderme, önce sekmeye bak.',
  MEDIA_REJECTED: 'Site dosyayı kabul etmedi. Biçimi, süreyi ve en boy oranını denetle.',
  MEDIA_UNVERIFIED: 'Son ekran açık ama dosyanın orada olduğu kanıtlanamadı. Sekmeye bak.',
  PREVIEW_UNVERIFIED: 'Dosya verildi ama düzenleme adımı görünmedi. Sekmeye bak.',
  UNEXPECTED_DIALOG: 'Tanınmayan bir pencere açıldı. Adaptör ona dokunmadı, sekmeye bak.',
  CLICK_UNCERTAIN: 'Bir düğmenin sonucu bilinmiyor. Yeniden basılmadı, sekmeye bak.',
  STEP_STUCK: 'Bir sonraki adım açılmadı. Yeniden basılmadı, sekmeye bak.',
  CAPTION_FIELD_UNKNOWN: 'Açıklama alanı kesin olarak bulunamadı. Metin yazılmadı.',
  CAPTION_NOT_EMPTY: 'Açıklama alanı boş değildi veya okunamadı. Var olan metnin üzerine yazılmadı.',
  CAPTION_UNPROVEN: 'Açıklama yazıldı ama sayfada aynen kaldığı kanıtlanamadı. Sekmeye bak.',
  FINAL_DISABLED: 'Son ekran açık ama düğmesi etkin olmadı. Yükleme sürüyor olabilir.',
  FINAL_AMBIGUOUS: 'Son ekranda birden fazla yayın düğmesi var. Hiçbirine basılmadı.',
  SCHEDULE_ACTIVE: 'Son düğme yayın yerine zamanlama yapıyor. Zamanlamaya dokunulmadı.',
  FINAL_LOST: 'Son ekran göründü ama yerinde kalmadı. Sekmeye bak.',
  PILOT_INVALID: 'Pilot kapsamı eksik, hatalı veya 10 dakikadan uzun.',
  PILOT_NOT_APPROVED: 'Bu kapsamın tam özeti onaylanmadı. Hiçbir şey açılmadı.',
  APPROVAL_EXPIRED: 'Pilot süresi doldu. Yeni kapsam ve onay gerekiyor.',
  USE_SHARED_BRIDGE: 'Canlı pilot buradan başlatılamaz. Ortak köprüyü ve sahibin oradaki onayını kullan.',
  PILOT_LOCKED: 'İstek onaylanan kapsamın dışındaydı ve gönderilmedi.',
  UPLOAD_NOT_PERMITTED: 'Browser Assistants bu oturuma dosya yükleme vermiyor. Sahibin dosya izni yok veya profilde trafik kaydı açık.',
  LEASE_USED: 'Bu kapsam bir kez kullanıldı. Yeni kapsam ve onay gerekiyor.',
  FILE_MISMATCH: 'Hazırlanan dosya onaylanan özetle aynı değil veya okunamadı. Dosya verilmedi.',
  PUBLISH_LOCKED: 'Yayın kilidi bir işlemi reddetti.',
  PRESS_FORBIDDEN: 'Adaptör izinli olmayan bir düğmeye basmayı reddetti.',
  CANCELLED_BY_PANEL: 'İş panelden durduruldu.', CANCELLED_BY_OWNER: 'İş sahibi tarafından durduruldu.',
};

export const squash = value => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const named = (items, names) => items.filter(item => names.includes(plainName(item.name)));
const pressable = item => ['button', 'link'].includes(item.role) && !item.disabled && item.ref;
const dialogs = items => items.filter(item => ['dialog', 'alertdialog'].includes(item.role));
const parts = item => String(item.name ?? '').split(',').map(squash).filter(Boolean);
const only = (items, reason) => items.length === 1 ? items[0] : stop(reason);
const accepts = (item, type) => String(item.accept ?? '').toLowerCase().split(',').map(rule => rule.trim()).some(rule => rule === type || rule === type.split('/')[0] + '/*');

function check(input) {
  const { platform, kind, profile, account, pageId, instagram, file, caption } = input ?? {};
  const line = (value, max) => typeof value === 'string' && value === squash(value) && value.length > 0 && value.length <= max;
  const type = TYPES[FILE.exec(file?.name ?? '')?.[1]], video = type === 'video/mp4';
  const ok = input?.test === true && Object.keys(input).every(name => FIELDS.includes(name)) && ['instagram', 'facebook'].includes(platform)
    && ['post', 'reel'].includes(kind) && (kind === 'reel' ? video : platform === 'facebook' || !video) // Instagram makes a Reel of every video.
    && line(profile, 60) && type && type === file.type && file.name.length <= 100
    && typeof caption === 'string' && caption === caption.trim() && caption.length <= 2200 && !/[^\P{Cc}\n]/u.test(caption)
    && (platform === 'instagram' ? HANDLE.test(account ?? '') && pageId === undefined && instagram === undefined
      : line(account, 100) && !account.includes(',') && /^\d{5,25}$/.test(pageId ?? '') && (instagram === undefined || HANDLE.test(instagram)));
  if (!ok) stop('INPUT_INVALID');
}

export async function prepare(driver, input) {
  const result = { platform: input?.platform ?? null, kind: input?.kind ?? null, outcome: null, reason: null, diagnosis: null, step: 'INPUT', account: 'NOT_VERIFIED',
    attached: 'NO', media: 'NOT_SEEN', caption: 'NOT_FILLED', counter: 'NOT_SEEN', final: 'NOT_SEEN', tab: { tabId: null, state: 'NONE' }, presses: [] };
  const time = { ...TIME, ...driver?.time };
  let main = null;
  try {
    check(input);
    main = await run(driver, input, result, time, tab => { main = tab; });
    result.outcome = 'READY';
  } catch (error) {
    result.reason = codeOf(error);
    result.outcome = result.attached !== 'NO' ? 'REVIEW' : result.reason.startsWith('CANCELLED_') ? 'CANCELLED' : 'REFUSED';
  }
  // Without a file there is nothing to look at. With one the tab stays as it is for the owner.
  if (main && result.attached === 'NO') {
    const reply = await driver.call('close_tab', { profile: input.profile, tabId: main.tabId }).catch(() => null);
    result.tab.state = reply?.closed === true ? 'CLOSED' : 'UNVERIFIED';
  }
  if (result.reason) result.diagnosis = DIAGNOSIS[result.reason] ?? 'Browser Assistants işlemi reddetti: ' + result.reason;
  return result;
}

async function run(driver, input, result, time, opened) {
  const { platform, kind, profile, account, pageId, instagram, file, caption } = input;
  const call = (tool, args) => driver.call(tool, args);
  const halt = async () => { const code = await driver.halted?.(); if (code) stop(code); };
  const pause = async () => { await halt(); await new Promise(done => setTimeout(done, time.settle)); await halt(); };
  const at = async step => { result.step = step; await driver.report?.(step); };

  async function enter(url) {
    await halt();
    result.tab.state = 'UNVERIFIED'; // A tab may exist even if no answer comes.
    const tab = await call('new_tab', { profile, url, active: false }).catch(error => { if (NOT_GIVEN.includes(error.code)) result.tab.state = 'NONE'; throw error; });
    if (!Number.isSafeInteger(tab?.tabId) || tab.owned !== true || tab.profile !== profile) stop('TAB_UNVERIFIED');
    opened(tab);
    result.tab = { tabId: tab.tabId, state: 'OPEN' };
    return tab;
  }
  async function look(tab) {
    const page = await call('snapshot', { profile, tabId: tab.tabId, maxChars: MAX_CHARS, maxElements: MAX_ELEMENTS });
    if (page.profile !== profile || page.browserId !== tab.browserId || page.connectionId !== tab.connectionId || !URL.canParse(page.url)) stop('TAB_UNVERIFIED');
    const url = new URL(page.url), items = Array.isArray(page.elements) ? page.elements : [];
    if (/^\/(?:accounts\/)?login|^\/business\/loginpage/.test(url.pathname)) stop('LOGIN_REQUIRED');
    if (/^\/(?:challenge|checkpoint)/.test(url.pathname)) stop('CHECKPOINT');
    return { url, items, text: String(page.text ?? ''), snapshotId: page.snapshotId, cut: items.length >= MAX_ELEMENTS };
  }
  // Looks until `ready` gives something. An answer it cannot use yet is not an error.
  async function until(tab, ready, polls = time.polls) {
    let seen;
    for (let poll = 0; poll < polls; poll++) {
      if (poll) await pause();
      seen = await look(tab);
      const value = ready(seen);
      if (value) return { seen, value };
    }
    return { seen, value: null };
  }
  // The one place that presses. A reference that is already out of date was not pressed, so only that is looked up again.
  async function press(tab, purpose, pick, seen) {
    const rule = PRESS[purpose];
    for (let attempt = 0; ; attempt++) {
      const item = pick(seen);
      if (!item?.ref || item.disabled || !rule.roles.includes(item.role) || (rule.names && !rule.names.includes(plainName(item.name))) || rule.before !== (result.attached === 'NO')) stop('PRESS_FORBIDDEN');
      await halt();
      try { await call('click', { profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: item.ref }); result.presses.push(purpose); return; }
      catch (error) {
        if (!NOT_APPLIED.includes(error.code)) stop('CLICK_UNCERTAIN');
        if (!STALE.includes(error.code) || attempt === 2) throw error;
      }
      await pause();
      seen = await look(tab);
    }
  }
  // A session that asked for an upload lease may not go on, fill or scroll. Better to learn it here than with a file in the page.
  const mayGoOn = tab => call('scroll', { profile, tabId: tab.tabId, deltaX: 0, deltaY: 0 });

  // ---- Instagram ------------------------------------------------------------
  const own = `${ORIGIN}/${account}/`;
  const identity = ({ items }) => { const links = named(items, ['profil', 'profile']).filter(item => item.href); return !links.length ? 'IDENTITY_UNKNOWN' : links.every(link => link.href === own) ? null : 'IDENTITY_MISMATCH'; };
  const atHome = ({ url }) => url.origin === ORIGIN && (url.pathname === '/' || /^\/create\/[a-z]+\/?$/.test(url.pathname));
  const root = item => item.href === undefined || new URL(item.href).origin === ORIGIN && new URL(item.href).pathname === '/';

  const instagramSite = {
    async open() {
      await at('ACCOUNT');
      const tab = await enter(ORIGIN + '/');
      const { seen } = await until(tab, page => atHome(page) && identity(page) !== 'IDENTITY_UNKNOWN');
      if (!atHome(seen)) stop('TARGET_PAGE_MISMATCH');
      if (identity(seen)) stop(identity(seen));
      result.account = 'VERIFIED';
      if (dialogs(seen.items).length) stop('COMPOSER_BLOCKED');
      if (seen.items.some(item => item.uploadTarget)) stop('OTHER_FILE_FIELD');
      return tab;
    },
    async compose(tab) {
      const entry = (page, purpose) => named(page.items, PRESS[purpose].names).filter(item => pressable(item) && root(item));
      const field = page => {
        const open = dialogs(page.items), inputs = page.items.filter(item => item.uploadTarget);
        return atHome(page) && !page.cut && open.length === 1 && COMPOSER.test(plainName(open[0].name)) && inputs.length === 1 && !inputs[0].disabled
          && page.items.indexOf(inputs[0]) > page.items.indexOf(open[0]) && accepts(inputs[0], file.type) && accepts(inputs[0], 'video/mp4') ? inputs[0] : null;
      };
      let seen = await look(tab);
      if (identity(seen)) stop(identity(seen));
      for (const purpose of ['create', 'menu']) {
        if (purpose === 'create' && !entry(seen, purpose).length) continue; // Some layouts show the second entry at once.
        await press(tab, purpose, page => only(entry(page, purpose), 'COMPOSER_UNKNOWN'), seen);
        await pause();
        const next = await until(tab, page => field(page) ? 'field' : purpose === 'create' && !dialogs(page.items).length && entry(page, 'menu').length ? 'menu' : null);
        seen = next.seen;
        if (next.value === 'field') break;
      }
      // The window can still be loading, so its field has to be the only one a second time.
      await pause();
      seen = await look(tab);
      if (identity(seen) === 'IDENTITY_MISMATCH') stop('IDENTITY_MISMATCH');
      return { seen, target: field(seen) ?? stop('FILE_INPUT_UNKNOWN') };
    },
    read(page) {
      if (!atHome(page)) stop('TARGET_PAGE_MISMATCH');
      if (identity(page) === 'IDENTITY_MISMATCH') stop('IDENTITY_MISMATCH');
      const open = dialogs(page.items);
      if (page.cut || open.length !== 1) return { strange: open.length > 1 };
      const name = plainName(open[0].name), inside = page.items.slice(page.items.indexOf(open[0]) + 1);
      if (kind === 'reel' && squash(open[0].name) === REELS_NOTICE) return { key: 'notice', notice: named(inside, ['tamam']).filter(pressable) };
      const step = { inside, field: captions(inside), final: buttons(inside, FINAL.instagram), next: named(inside, PRESS.next.names).filter(pressable) };
      if (step.field.length || step.final.length) return { ...step, key: 'caption' };
      if (CROP.test(name)) return { ...step, key: 'crop' };
      if (EDIT.test(name)) return { ...step, key: 'edit' };
      return { strange: !COMPOSER.test(name) };
    },
    accepted: step => ['crop', 'edit', 'notice'].includes(step.key),
  };

  // ---- Facebook page through Meta Business Suite ------------------------------
  const suite = path => ({ url }) => url.origin === SUITE && path.test(url.pathname);
  const atPage = page => suite(PATH[kind])(page) && page.url.searchParams.get('asset_id') === pageId;
  const pickers = page => page.items.filter(item => item.role === 'combobox' && !item.disabled && item.ref && parts(item).includes(account));

  const facebookSite = {
    async open() {
      await at('ACCOUNT');
      const tab = await enter(`${SUITE}/latest/home?asset_id=${pageId}`);
      const home = suite(/^\/latest\/home\/?$/), heading = page => page.items.some(item => item.role === 'heading' && squash(item.name) === account);
      const { seen, value } = await until(tab, page => home(page) && heading(page) && pickers(page).length);
      if (!home(seen)) stop('TARGET_PAGE_MISMATCH');
      const asset = seen.url.searchParams.get('asset_id');
      if (asset && asset !== pageId) stop('IDENTITY_MISMATCH');
      if (!value) stop(seen.items.some(item => item.role === 'combobox') ? 'IDENTITY_MISMATCH' : 'IDENTITY_UNKNOWN');
      if (!parts(only(pickers(seen), 'IDENTITY_UNKNOWN')).every(name => [account, instagram].includes(name))) stop('IDENTITY_MISMATCH');
      if (dialogs(seen.items).length) stop('COMPOSER_BLOCKED');
      // The page number in the composer's own address binds it to this page, whatever the names say.
      const link = only(seen.items.filter(item => item.role === 'link' && !item.disabled && item.href && ENTRY[kind].test(plainName(item.name))), 'COMPOSER_UNKNOWN');
      const target = new URL(link.href);
      if (target.origin !== SUITE || !PATH[kind].test(target.pathname) || target.username || target.password || target.hash) stop('COMPOSER_UNKNOWN');
      if (target.searchParams.get('asset_id') !== pageId) stop('IDENTITY_MISMATCH');
      await halt();
      await call('navigate', { profile, tabId: tab.tabId, url: target.href });
      return tab;
    },
    async compose(tab) {
      const { seen, value } = await until(tab, page => atPage(page) && pickers(page).length);
      if (!atPage(seen)) stop('TARGET_PAGE_MISMATCH');
      if (dialogs(seen.items).length) stop('COMPOSER_BLOCKED');
      if (!value) stop('PLACEMENT_UNKNOWN');
      await place(tab, seen);
      result.account = 'VERIFIED';
      const inputs = page => page.items.filter(item => item.uploadTarget && !item.disabled && accepts(item, file.type));
      await until(tab, page => inputs(page).length);
      await pause();
      const last = await look(tab);
      if (!atPage(last) || !placed(last)) stop('IDENTITY_MISMATCH');
      if (last.cut) stop('FILE_INPUT_UNKNOWN');
      return { seen: last, target: only(inputs(last), 'FILE_INPUT_UNKNOWN') };
    },
    read(page) {
      if (!atPage(page)) stop('TARGET_PAGE_MISMATCH');
      if (pickers(page).length && !placed(page)) stop('PLACEMENT_UNKNOWN');
      if (page.cut || dialogs(page.items).length) return { strange: dialogs(page.items).length > 0 };
      const { items } = page, step = { inside: items, field: captions(items), final: buttons(items, FINAL.facebook), next: named(items, PRESS.next.names).filter(pressable) };
      if (named(items, LATER).some(item => item.role === 'button' && !item.disabled) && !step.final.length && !step.next.length) stop('SCHEDULE_ACTIVE');
      return { ...step, key: JSON.stringify([items.filter(item => item.role === 'heading').map(item => plainName(item.name)), step.field.length, step.final.length]) };
    },
    // Read before any text is written: only the file can have switched the button on or brought these tools.
    accepted: (step, before) => step.final?.some(item => !item.disabled) && before.final?.length && before.final.every(item => item.disabled)
      || tools(step) > tools(before),
  };
  const tools = step => (step.inside ?? []).filter(item => MEDIA_TOOLS.test(plainName(item.name))).length;
  const placed = page => { const found = pickers(page); return found.length === 1 && parts(found[0]).length === 1; };

  // The post may go to this page alone. A page and an Instagram account can share one name, so unclear choices stop.
  async function place(tab, seen) {
    if (placed(seen)) return;
    const picker = page => only(pickers(page), 'PLACEMENT_UNKNOWN');
    const choices = page => page.items.filter(item => PRESS.placement.roles.includes(item.role) && !item.disabled);
    const on = item => item.checked === true || item.checked === 'true', known = item => on(item) || item.checked === false || item.checked === 'false';
    const mine = item => [account, account + ' Facebook', 'Facebook ' + account].includes(squash(item.name));
    await press(tab, 'picker', picker, seen);
    await pause();
    const { seen: list } = await until(tab, page => choices(page).length);
    const found = choices(list), page = only(found.filter(mine), 'PLACEMENT_UNKNOWN');
    if (!found.every(known)) stop('PLACEMENT_UNKNOWN');
    for (const wrong of found.filter(item => on(item) !== (item === page))) {
      const same = view => only(choices(view).filter(item => item.name === wrong.name && item.role === wrong.role && on(item) === on(wrong)), 'PLACEMENT_UNKNOWN');
      await press(tab, 'placement', same, await look(tab));
      await pause();
    }
    const after = await look(tab);
    if (choices(after).length) { await press(tab, 'picker', picker, after); await pause(); }
    if (!(await until(tab, view => placed(view) && !choices(view).length)).value) stop('PLACEMENT_UNKNOWN');
  }

  // ---- Both --------------------------------------------------------------------
  function captions(items) { return items.filter(item => item.role === 'textbox' && item.editable === true && item.sensitive !== true && CAPTION[platform].test(plainName(item.name))); }
  function buttons(items, names) { return named(items, names).filter(item => item.role === 'button'); }
  const site = platform === 'instagram' ? instagramSite : facebookSite;

  // Harness compares short lines exactly. An editor breaks longer texts into paragraphs, so there only the words count.
  async function holds(tab, field, value, seen) {
    if (value.includes('\n') || value.length > 2000) return squash(seen.text).includes(squash(value)) || seen.items.some(item => item.name === field.name && squash(item.value) === squash(value));
    return (await call('verify', { profile, tabId: tab.tabId, conditions: [{ type: 'element', locator: { role: field.role, name: field.name }, state: 'value', value }], timeoutMs: 0 })).matched === true;
  }
  // Written once. The page has to keep exactly this text, seen twice.
  async function write(tab, page, field) {
    if (!await holds(tab, field, '', page)) stop('CAPTION_NOT_EMPTY');
    if (squash(page.text).includes(squash(caption))) stop('CAPTION_NOT_EMPTY'); // Seeing it later would prove nothing.
    await halt();
    try { await call('fill', { profile, tabId: tab.tabId, snapshotId: page.snapshotId, ref: field.ref, value: caption }); }
    catch (error) {
      if (NOT_APPLIED.includes(error.code)) throw error;
      result.caption = 'UNCERTAIN'; // For example FILL_NOT_CONFIRMED. What the page shows decides.
    }
    result.caption = 'UNCERTAIN';
    for (let poll = 0, kept = 0; poll < time.polls; poll++) {
      await pause();
      const seen = await look(tab);
      kept = await holds(tab, field, caption, seen) ? kept + 1 : 0;
      // Instagram's own counter shows what its editor took, not only what the page displays.
      const count = platform === 'instagram' ? /(\d[\d.,]*)\s*\/\s*2[.,]?200/.exec(seen.text)?.[1].replace(/\D/g, '') : undefined;
      if (count !== undefined) result.counter = [caption.length, [...caption].length].includes(Number(count)) ? 'MATCHES' : 'DIFFERS';
      if (kept >= 2 && result.counter !== 'DIFFERS') { result.caption = 'PROVEN'; return; }
    }
    stop('CAPTION_UNPROVEN');
  }

  const health = await call('health', {}).catch(error => { if (NOT_APPLIED.includes(error.code)) throw error; stop('HARNESS_UNAVAILABLE'); });
  if (health?.server !== 'browser-assistants' || !VERSIONS.includes(health.version)) stop('HARNESS_VERSION');
  if (!Array.isArray(health.profiles) || health.profiles.filter(name => name === profile).length !== 1) stop('PROFILE_NOT_LISTED');
  const browser = health.browsers?.find(item => item.browserName === profile), rules = health.profilePolicies?.[profile];
  if (browser?.versionMatchesServer !== true || !['local-upload-v1', 'conditions-v1'].every(name => browser.capabilities?.includes(name))) stop('HARNESS_VERSION');
  if (rules?.disabled !== false || rules.accessMode !== 'etkileşim') stop('PROFILE_READ_ONLY');

  const tab = await site.open();
  await mayGoOn(tab);
  await at('COMPOSER');
  const { seen, target } = await site.compose(tab);
  const before = platform === 'facebook' ? site.read(seen) : {};
  await halt();
  await at('UPLOAD');
  result.attached = 'UNCERTAIN'; // Recorded first: a broken connection must not look like "nothing was given".
  let reply;
  try { reply = await call('upload_file', { profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: target.ref, files: [file.name], operationId: randomUUID() }); }
  catch (error) {
    if (!NOT_GIVEN.includes(error.code)) stop('UPLOAD_UNCERTAIN');
    result.attached = 'NO';
    throw error;
  }
  if (reply?.assigned !== true || reply.fileCount !== 1) stop('UPLOAD_UNCERTAIN');
  result.attached = 'YES';

  await at('EDITING');
  const failed = page => REJECTED.test(plainName(page.text)) && !REJECTED.test(plainName(seen.text));
  const media = await until(tab, page => failed(page) ? 'rejected' : site.accepted(site.read(page), before) && 'accepted', time.mediaPolls);
  if (media.value === 'rejected') stop('MEDIA_REJECTED');
  if (media.value) result.media = 'ACCEPTED';
  else if (platform === 'instagram') stop(site.read(media.seen).strange ? 'UNEXPECTED_DIALOG' : 'PREVIEW_UNVERIFIED');

  const pressed = new Set();
  let written = !caption;
  if (written) result.caption = 'NONE';
  for (let steps = 0; ;) {
    // A step whose button was pressed is over. It is never pressed again.
    const { seen: page, value: step } = await until(tab, view => {
      const now = site.read(view);
      if (!now.key || pressed.has(now.key)) return null;
      if (now.notice) return now.notice.length === 1 && now;
      if (!written && now.field.length) return now;
      return (written && now.final.some(item => !item.disabled)) || (!now.final.length && now.next.length) ? now : null;
    }, time.mediaPolls);
    if (!step) {
      const now = site.read(page);
      stop(failed(page) ? 'MEDIA_REJECTED' : now.strange ? 'UNEXPECTED_DIALOG' : now.final?.length && !written ? 'CAPTION_FIELD_UNKNOWN' : now.final?.length ? 'FINAL_DISABLED' : 'STEP_STUCK');
    }
    if (step.notice) { pressed.add(step.key); await press(tab, 'notice', view => only(site.read(view).notice ?? [], 'UNEXPECTED_DIALOG'), page); continue; }
    if (!written && step.field.length) {
      await at('CAPTION');
      await write(tab, page, only(step.field, 'CAPTION_FIELD_UNKNOWN'));
      written = true;
      continue;
    }
    if (step.final.length) {
      only(step.final, 'FINAL_AMBIGUOUS');
      break;
    }
    if (++steps > MAX_NEXT) stop('STEP_STUCK');
    pressed.add(step.key);
    await press(tab, 'next', view => { const now = site.read(view); return now.key === step.key ? only(now.next, 'STEP_STUCK') : stop('STEP_STUCK'); }, page);
    await pause();
  }
  await at('FINAL');
  // It has to stay: the same screen, one enabled button and, where it is still shown, the same text.
  await pause();
  const stays = await look(tab), end = site.read(stays), [field] = end.field ?? [];
  if (end.final?.length !== 1 || end.final[0].disabled || pressed.has(end.key)) stop('FINAL_LOST');
  if (caption && field && !await holds(tab, field, caption, stays)) stop('CAPTION_UNPROVEN');
  result.final = 'SEEN';
  if (result.media !== 'ACCEPTED') stop('MEDIA_UNVERIFIED');
  return tab;
}
