// Brings one video to the last screen before publishing, on a YouTube channel or a TikTok account,
// over an open Browser Assistants session. See CONTRACT.md.
// The only control this file can press is YouTube's Next, which the last screen does not have.
// It never publishes, saves, schedules, chooses who can watch, answers a dialog or switches an account.
// Every file is given to the page at most once, and an unclear answer is never repeated.
import { randomUUID } from 'node:crypto';
import { codeOf, plainName, RELEASE, stop } from '../../preview130/flow.mjs';

const TOOLS = ['health', 'new_tab', 'snapshot', 'upload_file', 'fill', 'set_checked', 'click', 'verify', 'close_tab'];
const MAX_ELEMENTS = 500, MAX_BYTES = 5 * 1024 * 1024;
const MAX_TEXT = 2000; // The longest value browser_verify can compare, so every text can be proven.
const SETTLE_MS = 750, POLLS = 20, PROCESS_POLLS = 160, MAX_STEPS = 6;
const NAMES = { 'video/mp4': /^[A-Za-z0-9][A-Za-z0-9_-]*\.mp4$/, 'image/png': /^[A-Za-z0-9][A-Za-z0-9_-]*\.png$/, 'image/jpeg': /^[A-Za-z0-9][A-Za-z0-9_-]*\.jpe?g$/ };
const NEXT = ['next', 'ileri', 'sonraki'];
// Answers Harness gives before the page can have received a file. Anything else is uncertain.
const REFUSALS = ['DOMAIN_DENIED', 'READ_ONLY', 'PROFILE_DISABLED', 'PREVIEW_ONLY', 'UPLOAD_UNAVAILABLE', 'UPLOAD_DENIED', 'UPLOAD_FILE_INVALID',
  'UPLOAD_TARGET_REJECTED', 'UPLOAD_ACCEPT_MISMATCH', 'UPLOAD_EXPIRED', 'STALE_SNAPSHOT', 'STALE_REFERENCE', 'INVALID_ARGUMENTS', 'BROWSER_BUSY'];

const pause = ms => new Promise(done => setTimeout(done, ms));
const plain = item => plainName(item.name).replaceAll('’', "'");
const usable = item => Boolean(item.ref) && !item.disabled;
const buttons = (items, names) => items.filter(item => item.role === 'button' && item.href === undefined && names.includes(plain(item)));
const radios = (items, rule) => items.filter(item => item.role === 'radio' && rule.test(plain(item)));
const editors = items => items.filter(item => item.editable === true && item.sensitive !== true && usable(item));
const dialogs = items => items.filter(item => ['dialog', 'alertdialog'].includes(item.role));
const address = value => URL.canParse(value) ? new URL(value) : null;
const verdict = (found, account) => !found.length ? 'IDENTITY_UNKNOWN' : found.every(name => name === account) ? null : 'IDENTITY_MISMATCH';

const VISIBILITY = [/^(?:private|ozel)\b/, /^(?:unlisted|liste disi)\b/, /^(?:public|herkese acik)\b/];
const channelIn = (item, origin) => { const url = address(item.href); return url?.origin === origin ? /^\/channel\/(UC[\w-]{22})(?:\/|$)/.exec(url.pathname)?.[1] : undefined; };
const handleIn = item => { const url = address(item.href); return url?.origin === 'https://www.tiktok.com' ? /^\/@([a-z0-9._]{2,24})\/?$/.exec(url.pathname.toLowerCase())?.[1] : undefined; };

// Also read by driver.mjs, which proves account and page by itself before it lets anything through.
export const sites = {
  youtube: {
    account: /^UC[A-Za-z0-9_-]{22}$/,
    upload: account => `https://studio.youtube.com/channel/${account}/videos/upload?d=ud`,
    here: (url, account) => url.origin === 'https://studio.youtube.com' && url.pathname.startsWith(`/channel/${account}/`),
    // Studio's own links name the channel it works for. The link to the public page is there only for a channel that opened.
    identity({ items }, account) {
      const studio = items.map(item => channelIn(item, 'https://studio.youtube.com')).filter(Boolean);
      const result = verdict(studio, account);
      return result || items.some(item => channelIn(item, 'https://www.youtube.com') === account) ? result : 'IDENTITY_UNKNOWN';
    },
    texts: ({ title, description }) => [
      { rule: /^(?:add a title|title|videonuzu aciklayan bir baslik|baslik)/, value: title },
      { rule: /^(?:tell viewers about|description|izleyicilere videonuzdan|aciklama)/, value: description },
    ],
    find: (items, { rule }) => editors(items).filter(item => item.role === 'textbox' && rule.test(plain(item))),
    locator: item => ({ role: item.role, name: item.name }),
    audience: kids => kids ? /^(?:yes, it's made for kids|evet, cocuklara ozel)/ : /^(?:no, it's not made for kids|hayir, cocuklara ozel degil)/,
    cover: true,
    last: items => VISIBILITY.every(rule => radios(items, rule).length === 1) && !buttons(items, NEXT).length &&
      buttons(items, ['save', 'publish', 'kaydet', 'yayinla']).length > 0,
  },
  tiktok: {
    account: /^[a-z0-9._]{2,24}$/,
    // The editor does not have to name its account. The home page has the same sign-in and the site's own profile link.
    home: 'https://www.tiktok.com/',
    upload: () => 'https://www.tiktok.com/tiktokstudio/upload',
    here: url => url.origin === 'https://www.tiktok.com' && url.pathname.startsWith('/tiktokstudio/upload'),
    identity: ({ items }, account) => verdict(items.filter(item => item.role === 'link' && ['profil', 'profile'].includes(plain(item))).map(handleIn), account),
    // One caption for everything: the title is its first line.
    texts: ({ title, description }) => [{ value: [title, description].filter(Boolean).join('\n') }],
    // The caption is named after its own text, so it has to be the page's only rich text field.
    find: items => editors(items).filter(item => !['input', 'textarea'].includes(item.tag)),
    locator: () => ({ selector: '[contenteditable="true"]' }),
    alone: true, // No dialog belongs to this page. One that opens is left to the owner.
    last(items) { const found = buttons(items, ['post', 'publish', 'yayinla', 'paylas']); return found.length === 1 && usable(found[0]); },
  },
};

// Checks everything that needs no browser. Returns what the steps use and nothing else of the input.
export function check(input) {
  const { platform, profile, account, title = '', description = '', files, madeForKids, allowDraft } = input ?? {};
  if (!Object.hasOwn(sites, platform ?? '')) stop('PLATFORM_UNSUPPORTED');
  const site = sites[platform];
  if (typeof profile !== 'string' || !profile || profile.length > 60 || profile !== profile.trim()) stop('PROFILE_INVALID');
  if (typeof account !== 'string' || !site.account.test(account)) stop('ACCOUNT_INVALID');
  if (!Array.isArray(files) || files.some(file => !NAMES[file?.type]?.test(file.name) || file.name.length > 100 ||
    !Number.isSafeInteger(file.size) || file.size < 8 || file.size > MAX_BYTES)) stop('MEDIA_INVALID');
  const videos = files.filter(file => file.type === 'video/mp4'), covers = files.filter(file => file.type !== 'video/mp4');
  if (!videos.length && covers.length) stop('IMAGE_UNSUPPORTED');
  if (videos.length !== 1 || covers.length > 1) stop('MEDIA_INVALID');
  if (covers.length && !site.cover) stop('COVER_UNSUPPORTED');
  if (covers[0]?.size > 2_000_000) stop('MEDIA_INVALID');
  if ([title, description].some(text => typeof text !== 'string' || text !== text.trim() || /[^\P{Cc}\n]/u.test(text)) || title.includes('\n')) stop('TEXT_INVALID');
  if (platform === 'youtube' && (!title || title.length > 100 || /[<>]/.test(title + description))) stop('TEXT_INVALID');
  const texts = site.texts({ title, description });
  if (texts.some(text => text.value.length > MAX_TEXT) || !texts[0].value) stop('TEXT_INVALID');
  // A declaration about the content. It is the owner's answer, never a default.
  if (site.audience && typeof madeForKids !== 'boolean') stop('AUDIENCE_REQUIRED');
  // Both sites can keep the file as a draft from the moment it is chosen.
  if (allowDraft !== true) stop('DRAFT_AUTOSAVE');
  return { site, profile, account, texts, video: videos[0], cover: covers[0], audience: site.audience?.(madeForKids) };
}

// driver.call(tool, args) reaches Harness. driver.wait(ms) and driver.halted() are optional, see CONTRACT.md.
export async function prepare(driver, input) {
  const result = { status: 'REFUSED', reason: null, tab: 'NONE', video: 'NO', cover: null, text: 'NOT_PROVEN', finalScreen: false };
  const done = (status, reason) => ({ ...result, status, reason });
  let job;
  try { job = check(input); } catch (error) { return done('REFUSED', codeOf(error)); }
  const { site, profile, account, texts, video, cover, audience } = job;
  if (cover) result.cover = 'NO';

  const call = (tool, args) => TOOLS.includes(tool) ? driver.call(tool, args) : stop('TOOL_NOT_ALLOWED');
  const settle = () => (driver.wait ?? pause)(SETTLE_MS);
  const go = async () => { if (await driver.halted?.()) stop('CANCELLED'); };

  async function enter(url) {
    await go();
    result.tab = 'OPEN'; // A tab may exist even if no answer comes.
    let tab;
    try { tab = await call('new_tab', { profile, url, active: false }); } catch (error) { stop(REFUSALS.includes(error?.code) ? error.code : 'TAB_OUTCOME_UNCERTAIN'); }
    if (!Number.isSafeInteger(tab.tabId) || tab.owned !== true || tab.profile !== profile || !tab.browserId || !tab.connectionId) stop('TAB_OUTCOME_UNCERTAIN');
    return tab;
  }
  async function leave(tab) {
    const closed = await call('close_tab', { profile, tabId: tab.tabId }).then(reply => reply.closed === true, () => false);
    if (closed) result.tab = 'CLOSED';
    return closed;
  }
  async function look(tab) {
    const page = await call('snapshot', { profile, tabId: tab.tabId, maxChars: 100, maxElements: MAX_ELEMENTS });
    const url = address(page.url);
    if (page.profile !== profile || page.browserId !== tab.browserId || page.connectionId !== tab.connectionId || !url) stop('TAB_UNVERIFIED');
    const items = Array.isArray(page.elements) ? page.elements : [];
    return { items, url, target: { profile, tabId: tab.tabId, snapshotId: page.snapshotId }, cut: items.length >= MAX_ELEMENTS };
  }
  // Reads the page until `ready` answers. A page that is not the expected one, or was cut, proves nothing.
  async function until(tab, ready, reason, polls = POLLS) {
    for (let poll = 0; poll < polls; poll++) {
      await go();
      const seen = await look(tab);
      if (seen.url.hostname === 'accounts.google.com' || /^\/login\b/.test(seen.url.pathname)) stop('LOGIN_REQUIRED');
      if (site.here(seen.url, account)) {
        if (site.alone && dialogs(seen.items).length) stop('UNEXPECTED_DIALOG');
        const found = !seen.cut && ready(seen);
        if (found) return { seen, found };
      }
      await settle();
    }
    const { url, cut } = await look(tab);
    return stop(!site.here(url, account) ? 'TARGET_PAGE_MISMATCH' : cut ? 'PAGE_TOO_LARGE' : reason);
  }
  const one = list => list.length === 1 ? list[0] : null;

  // A fresh load of the home page shows which account this Chrome profile uses right now.
  async function signedIn() {
    const before = result.tab, tab = await enter(site.home);
    let reason;
    try {
      for (let poll = 0; poll < POLLS; poll++) {
        const seen = await look(tab);
        reason = seen.url.pathname.startsWith('/login') ? 'LOGIN_REQUIRED' : seen.url.origin + '/' !== site.home ? 'TARGET_PAGE_MISMATCH' : site.identity(seen, account);
        if (!reason || ['IDENTITY_MISMATCH', 'LOGIN_REQUIRED'].includes(reason)) break;
        await settle();
      }
    } catch (error) { reason = codeOf(error); }
    if (!await leave(tab)) stop('TAB_LEFT_OPEN');
    if (before === 'OPEN') result.tab = before; // The editor is still there.
    if (reason) stop(reason);
  }
  const takes = (item, type) => {
    const rules = String(item.accept ?? '').toLowerCase().split(',').map(rule => rule.trim()).filter(Boolean);
    return !rules.length || rules.some(rule => rule === type || rule === type.split('/')[0] + '/*' || rule === '.' + type.split('/')[1] || (type === 'image/jpeg' && rule === '.jpg'));
  };
  async function attach(field, file, key) {
    await go();
    result[key] = 'UNCERTAIN'; // Recorded first: from here on the page may have the file.
    let reply;
    try { reply = await call('upload_file', { ...field.target, ref: field.ref, files: [file.name], operationId: randomUUID() }); }
    catch (error) {
      if (!REFUSALS.includes(error?.code)) stop('UPLOAD_UNCERTAIN');
      result[key] = 'NO';
      throw error;
    }
    // Sites replace the field after a choice, so selectionRetained says nothing here.
    if (reply.assigned !== true || reply.fileCount !== 1) stop('UPLOAD_UNCERTAIN');
    result[key] = 'YES';
  }

  // Compares the whole text in the live page. The snapshot shortens values and joins their lines.
  const written = [];
  async function proveText(tab) {
    result.text = 'NOT_PROVEN';
    const conditions = written.map(({ locator, value }) => ({ type: 'element', locator, state: 'value', value }));
    const reply = await call('verify', { profile, tabId: tab.tabId, conditions, timeoutMs: 5000 }).catch(() => null);
    if (reply?.matched !== true) stop('TEXT_UNPROVEN');
    result.text = 'PROVEN';
  }

  // YouTube's steps. Progress and times in a name are no new step.
  const signature = ({ items }) => items.filter(item => item.role !== 'progressbar').map(item => item.role + ':' + plain(item).replace(/\d+/g, '')).sort().join('\n');
  async function advance(tab) {
    for (let step = 0; ; step++) {
      const { seen, found } = await until(tab, now => site.last(now.items) ? 'last' : one(buttons(now.items, NEXT).filter(usable)), 'STEP_UNKNOWN');
      if (found === 'last') return;
      if (step === MAX_STEPS) stop('STEP_UNKNOWN');
      const before = signature(seen);
      await go();
      try { if ((await call('click', { ...seen.target, ref: found.ref })).clicked !== true) stop('STEP_UNCERTAIN'); } catch { stop('STEP_UNCERTAIN'); }
      await settle();
      await until(tab, now => signature(now) !== before, 'STEP_UNCERTAIN');
    }
  }

  let tab;
  try {
    const health = await call('health', {}).catch(() => stop('HARNESS_UNAVAILABLE'));
    if (health.server !== 'browser-assistants' || health.version !== RELEASE) stop('HARNESS_VERSION');
    if (!Array.isArray(health.profiles) || health.profiles.filter(name => name === profile).length !== 1) stop('PROFILE_NOT_LISTED');
    const browser = health.browsers?.find(item => item.browserName === profile), rules = health.profilePolicies?.[profile];
    if (browser?.versionMatchesServer !== true || !['local-upload-v1', 'conditions-v1'].every(name => browser.capabilities?.includes(name))) stop('HARNESS_VERSION');
    if (rules?.disabled !== false || rules.accessMode !== 'etkileşim') stop('PROFILE_READ_ONLY');
    // Without this rule of the owner Harness takes no file, so nothing is opened either.
    if (rules.traffic !== 'off') stop('UPLOAD_NOT_PERMITTED');

    if (site.home) await signedIn();
    tab = await enter(site.upload(account));
    const field = ({ items, target }) => {
      const input = one(items.filter(item => item.uploadTarget === true));
      return input && usable(input) && takes(input, video.type) ? { ref: input.ref, target } : null;
    };
    await until(tab, field, 'FILE_INPUT_UNKNOWN');
    // Where the home page is the proof, the editor may be silent, but it may not name somebody else.
    const rightAccount = seen => {
      const reason = site.identity(seen, account);
      if (reason === 'IDENTITY_MISMATCH') stop(reason);
      return !reason || Boolean(site.home);
    };
    await until(tab, rightAccount, 'IDENTITY_UNKNOWN');
    // The page can still have been loading, so its field has to be the only one a second time.
    await settle();
    await attach((await until(tab, field, 'FILE_INPUT_UNKNOWN')).found, video, 'video');

    await until(tab, seen => texts.every(text => one(site.find(seen.items, text))), 'EDITOR_UNKNOWN', PROCESS_POLLS);
    await settle(); // The site writes the file name into the text when the editor opens.
    for (const text of texts) {
      const { seen, found } = await until(tab, now => one(site.find(now.items, text)), 'EDITOR_UNKNOWN');
      await go();
      const reply = await call('fill', { ...seen.target, ref: found.ref, value: text.value });
      if (reply.filled !== true || reply.valueLength !== text.value.length) stop('TEXT_UNPROVEN');
      written.push({ locator: site.locator(found), value: text.value });
    }
    if (cover) {
      const { found } = await until(tab, ({ items, target }) => {
        const input = one(items.filter(item => item.uploadTarget === true && item.accept && takes(item, cover.type) && !takes(item, video.type)));
        return input && usable(input) ? { ref: input.ref, target } : null;
      }, 'COVER_INPUT_UNKNOWN');
      await attach(found, cover, 'cover');
    }
    if (audience) {
      const { seen, found } = await until(tab, now => one(radios(now.items, audience).filter(usable)), 'AUDIENCE_UNKNOWN');
      await go();
      if ((await call('set_checked', { ...seen.target, ref: found.ref, checked: true })).checked !== true) stop('AUDIENCE_UNKNOWN');
    }
    await settle();
    await proveText(tab);

    if (audience) await advance(tab);
    else await until(tab, seen => site.last(seen.items), 'FINAL_NOT_READY', PROCESS_POLLS);
    if (site.home) await signedIn();
    await until(tab, rightAccount, 'IDENTITY_UNKNOWN');
    // The same page still shows the text, and the site may have changed it while it processed the video.
    if (!audience) await proveText(tab);
    await until(tab, seen => site.last(seen.items), 'FINAL_NOT_READY');
    result.finalScreen = true;
    return done('PREPARED', 'FINAL_SCREEN');
  } catch (error) {
    const reason = codeOf(error);
    // The page may have the file. Its tab stays open for the owner, and nothing is pressed to undo it.
    if (result.video !== 'NO') return done('REVIEW', reason);
    if (tab) await leave(tab);
    return done(result.tab === 'OPEN' ? 'REVIEW' : 'REFUSED', reason);
  }
}
