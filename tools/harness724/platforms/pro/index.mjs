// Prepares one post for a LinkedIn company page or an X account up to the last screen before
// publishing, over an open Browser Assistants session. The owner looks at the tab and decides.
// Nothing here can press Post, schedule, press a key or open another site, and no file or
// text is given to the page a second time. The driver is described in README.md.
import { randomUUID } from 'node:crypto';

const CODE = /^[A-Z][A-Z0-9_]{2,60}$/;
const MAX_ELEMENTS = 500, MAX_BYTES = 5 * 1024 * 1024;
const TOOLS = ['health', 'new_tab', 'navigate', 'snapshot', 'verify', 'click', 'fill', 'close_tab'];
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', mp4: 'video/mp4' };
const TIME = { settle: 500, polls: 30, media: 180 };

// Harness looks these up in the live page, open shadow roots included, and refuses a second match.
const DIALOG = ':is([role="dialog"],dialog)';
export const EDITOR = `${DIALOG} [contenteditable="true"][role="textbox"]`;
export const FILE = `${DIALOG} input[type="file"]`;
export const VIDEO = `${DIALOG} video`;
// The editors keep each line in a block of its own: Quill directly, Draft.js one level deeper.
export const lastLine = count => ['', ' [data-contents="true"]'].map(inner => `${EDITOR}${inner} > :nth-child(${count}):last-child`).join(', ');

// Compared as whole names. The final names are only ever looked for, never pressed.
const FINAL = ['post', 'share', 'gonder', 'gonderi', 'gonderi yayinla', 'gonderi paylas', 'yayinla', 'paylas'];
const PROFILE = ['profile', 'profil'];
const CREATE = ['create post', 'gonderi olustur'], START = ['start a post', 'gonderi baslat'];
const ADD_MEDIA = ['add media', 'medya ekle'], NEXT = ['next', 'ileri'];
// What may follow the page's name on the button that says who posts.
const AUDIENCE = /^(?:post to|posting|visible|anyone|public|herkes|herkese|gorunur|acik)(?: |$)/;
const MEDIA = '(?:media|medya\\w*|photo|image|video\\w*|fotograf\\w*|gorsel\\w*|resm\\w*|resim|preview|onizleme\\w*)';
const REMOVE = new RegExp(`^(?:remove|delete) .*\\b${MEDIA}|\\b${MEDIA} .*\\b(?:kaldir|sil)$`);
const MEDIA_CONTROL = new RegExp(`${REMOVE.source}|^edit .*\\b${MEDIA}|\\b${MEDIA} .*\\bduzenle$`);
const LOGIN = /^\/(?:login|uas\/login|authwall|checkpoint|i\/flow\/login|account\/access)(?:\/|$)/;

// Answers Harness gives before the page can have received anything. Anything else is uncertain.
const REFUSALS = ['TOOL_NOT_ALLOWED', 'INVALID_ARGUMENTS', 'DOMAIN_DENIED', 'READ_ONLY', 'PROFILE_DISABLED', 'PREVIEW_ONLY', 'CAPABILITY_UNAVAILABLE', 'BROWSER_BUSY',
  'STALE_SNAPSHOT', 'STALE_REFERENCE', 'HUMAN_INPUT_REQUIRED', 'ELEMENT_NOT_VISIBLE', 'ELEMENT_DISABLED', 'ELEMENT_OFFSCREEN', 'ELEMENT_COVERED', 'ELEMENT_READONLY', 'NOT_TEXT_FIELD',
  'APPROVAL_EXPIRED', 'CANCELLED_BY_PANEL', 'CANCELLED_BY_OWNER', 'PUBLISH_LOCKED', 'ACCOUNT_LOCKED', 'FILE_CHANGED', 'UPLOAD_UNAVAILABLE',
  'UPLOAD_DENIED', 'UPLOAD_FILE_INVALID', 'UPLOAD_TARGET_REJECTED', 'UPLOAD_ACCEPT_MISMATCH', 'UPLOAD_EXPIRED'];

class Stop extends Error {}
const stop = code => { throw new Stop(code); };
const codeOf = error => error instanceof Stop ? error.message : CODE.test(error?.code ?? '') ? error.code : 'HARNESS_ERROR';

export function plainName(value) {
  return String(value ?? '').normalize('NFKD').toLowerCase().replaceAll('ı', 'i').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();
}
const named = (items, names) => items.filter(item => names.includes(plainName(item.name)));
const buttons = items => items.filter(item => item.role === 'button' && item.ref);
const ready = items => items.filter(item => !item.disabled);
export const mayPress = item => item.role === 'button' && !item.disabled && !FINAL.includes(plainName(item.name)) && [START, ADD_MEDIA, NEXT].flat().includes(plainName(item.name));
export const isDialog = item => ['dialog', 'alertdialog'].includes(item.role) || item.tag === 'dialog';

// X counts most scripts as one, emoji and the rest as two and every link as 23. X itself has the
// last word: its button stays off when a text is too long.
const light = point => point <= 4351 || (point >= 8192 && point <= 8205) || (point >= 8208 && point <= 8223) || (point >= 8242 && point <= 8247);
function weight(text) {
  let sum = 0;
  const rest = text.normalize('NFC').replace(/https?:\/\/\S+/g, () => { sum += 23; return ''; });
  for (const { segment } of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(rest)) {
    if (/^\p{RGI_Emoji}$/v.test(segment)) sum += 2;
    else for (const char of segment) sum += light(char.codePointAt(0)) ? 1 : 2;
  }
  return sum;
}

const SITES = {
  linkedin: { origin: 'https://www.linkedin.com', account: /^\d{1,20}$/ }, // The number of the company page.
  x: { origin: 'https://x.com', account: /^[A-Za-z0-9_]{1,15}$/ },
};
const intent = body => `${SITES.x.origin}/intent/post?text=${encodeURIComponent(body)}`;
const admin = account => `${SITES.linkedin.origin}/company/${account}/admin/`;
// Every address a job may open. The driver holds the adapter to them.
export const addresses = ({ platform, account, body }) => platform === 'x'
  ? { home: SITES.x.origin + '/home', compose: body ? intent(body) : SITES.x.origin + '/compose/post', next: [] }
  : { home: admin(account) + 'dashboard/', compose: null, next: ['', '?share=true'].map(query => admin(account) + 'page-posts/published/' + query) };
// Every profile link of the page names this account. Null while there is none.
export function ownAccount(items, { origin, account }) {
  const links = named(items, PROFILE).filter(item => item.href);
  return links.length ? links.every(link => link.href.toLowerCase() === `${origin}/${account}`.toLowerCase()) : null;
}

// Everything about the request that can be refused without a browser.
export function readInput(input) {
  const { platform, profile, account, accountName, text = '', hashtags = [], files = [] } = input ?? {};
  const site = Object.hasOwn(SITES, platform) ? SITES[platform] : stop('PLATFORM_UNSUPPORTED');
  if (typeof profile !== 'string' || !profile || typeof account !== 'string' || !site.account.test(account)) stop('REQUEST_INVALID');
  // LinkedIn shows a name in the composer and not the number, so both are needed.
  if (platform === 'linkedin' && (typeof accountName !== 'string' || !plainName(accountName))) stop('REQUEST_INVALID');

  if (typeof text !== 'string' || !text.isWellFormed() || /[[\p{Cc}--\n]\u2028-\u202e\u2066-\u2069]/v.test(text)) stop('TEXT_INVALID');
  if (!Array.isArray(hashtags) || hashtags.some(tag => typeof tag !== 'string' || !/^#?(?=.*\p{L})[\p{L}\p{M}\p{N}_]{1,100}$/u.test(tag))) stop('HASHTAG_INVALID');
  const known = new Set((text.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? []).map(tag => tag.toLowerCase())), tags = [];
  for (const tag of hashtags.map(value => '#' + value.replace(/^#/, ''))) if (!known.has(tag.toLowerCase())) { known.add(tag.toLowerCase()); tags.push(tag); }
  // Nothing is trimmed: the page gets exactly the text that was approved.
  if (text.trim() && text !== text.trim()) stop('TEXT_INVALID');
  const body = [text.trim(), tags.join(' ')].filter(Boolean).join('\n\n');
  // Harness compares at most 2000 characters, so a longer text could not be proven.
  if (body.length > 2000 || (platform === 'x' && (weight(body) > 280 || intent(body).length > 8000))) stop('TEXT_TOO_LONG');

  if (!Array.isArray(files) || files.length > 4 || new Set(files.map(file => file?.name)).size !== files.length) stop('FILE_INVALID');
  for (const file of files) {
    const extension = /^[A-Za-z0-9][A-Za-z0-9_-]*\.(png|jpg|jpeg|mp4)$/.exec(file?.name ?? '')?.[1];
    if (!extension || file.name.length > 100 || file.type !== TYPES[extension] || !Number.isSafeInteger(file.size) || file.size < 1 || !/^[a-f0-9]{64}$/.test(file.sha256 ?? '')) stop('FILE_INVALID');
  }
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) stop('FILE_INVALID');
  const video = files.some(file => file.type === 'video/mp4');
  if (video && files.length > 1) stop('MEDIA_MIX_UNSUPPORTED');
  if (!body && !files.length) stop('POST_EMPTY');
  return { platform, profile, account, accountName, origin: site.origin, body, files: files.map(({ name, type, size, sha256 }) => ({ name, type, size, sha256 })), video };
}

// Resolves in any case: READY leaves the tab open on the final screen, anything else closes it.
export async function prepare(driver, input) {
  const result = { outcome: 'STOPPED', reason: null, platform: null, tabId: null, account: 'UNVERIFIED', text: 'NONE', media: 'NONE', finalButton: 'NOT_SEEN', tabs: 'NONE' };
  const time = { ...TIME, ...driver?.time }, open = new Set();
  let opening = false, entered = false, job;
  const alive = () => { if (driver.signal?.aborted) stop('CANCELLED'); };
  const pause = async () => { await new Promise(done => setTimeout(done, time.settle)); alive(); };
  const call = (tool, args) => { alive(); return driver.call(tool, args); };

  async function enter(url) {
    alive(); opening = true; // A tab may exist even if no answer comes.
    const tab = await call('new_tab', { profile: job.profile, url, active: false }).catch(error => { if (REFUSALS.includes(error?.code)) opening = false; throw error; });
    if (Number.isSafeInteger(tab?.tabId)) { open.add(tab.tabId); entered = true; opening = false; }
    if (!Number.isSafeInteger(tab?.tabId) || tab.owned !== true || tab.profile !== job.profile) stop('TAB_UNVERIFIED');
    return tab;
  }
  async function leave(tabId) {
    if ((await driver.call('close_tab', { profile: job.profile, tabId })).closed !== true) stop('TAB_LEFT_OPEN');
    open.delete(tabId);
  }
  async function look(tab) {
    const page = await call('snapshot', { profile: job.profile, tabId: tab.tabId, maxChars: 100, maxElements: MAX_ELEMENTS });
    if (page.profile !== job.profile || page.browserId !== tab.browserId || page.connectionId !== tab.connectionId || !URL.canParse(page.url)) stop('TAB_UNVERIFIED');
    const url = new URL(page.url), items = Array.isArray(page.elements) ? page.elements : [];
    if (LOGIN.test(url.pathname)) stop('LOGIN_REQUIRED');
    if (url.origin !== job.origin) stop('TARGET_PAGE_MISMATCH');
    if (items.length >= MAX_ELEMENTS) stop('PAGE_TOO_LARGE'); // A cut list could hide a second window or field.
    const dialogs = items.filter(isDialog);
    if (dialogs.length > 1) stop('COMPOSER_BLOCKED');
    // The list follows the document, so what belongs to the window comes after it.
    const inside = dialogs.length ? items.slice(items.indexOf(dialogs[0]) + 1) : [];
    return { items, url, snapshotId: page.snapshotId, dialog: dialogs[0], inside, editors: inside.filter(item => item.role === 'textbox' && item.editable && !item.type) };
  }
  // Asks for a state until it is there. `check` returns something true, or stops by itself.
  async function until(tab, polls, reason, check) {
    for (let poll = 0; poll < polls; poll++) {
      if (poll) await pause();
      const seen = await look(tab), found = await check(seen);
      if (found) return found === true ? seen : found;
    }
    return reason ? stop(reason) : null;
  }
  const element = (selector, state, value) => ({ type: 'element', locator: { selector }, state, ...(value === undefined ? {} : { value }) });
  async function holds(tab, ...conditions) {
    const reply = await call('verify', { profile: job.profile, tabId: tab.tabId, conditions, timeoutMs: 0 })
      .catch(error => { if (error?.code === 'AMBIGUOUS_LOCATOR') stop('COMPOSER_UNKNOWN'); throw error; });
    return reply.matched === true ? reply : null;
  }
  // The whole text and nothing else. If the editor split the lines, the last one has to be where it belongs.
  async function shows(tab, body) {
    if (await holds(tab, element(EDITOR, 'value', body))) return true;
    const lines = body.split('\n');
    return lines.length > 1 && Boolean(await holds(tab, element(EDITOR, 'value', lines.join('')), element(lastLine(lines.length), 'value', lines.at(-1))));
  }
  const composer = seen => seen.dialog && seen.editors.length === 1;
  // Every press goes through here. A publish button is refused whatever the caller was looking for.
  const press = (tab, seen, item) => !mayPress(item) ? stop('PRESS_REFUSED') : call('click', { profile: job.profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: item.ref });

  // One transfer into the only file field of the window. Never repeated.
  async function attach(tab, seen) {
    const fields = seen.inside.filter(item => item.uploadTarget === true), [field] = fields;
    if (fields.length !== 1 || field.disabled) stop('FILE_INPUT_UNKNOWN');
    const rules = String(field.accept ?? '').toLowerCase().split(',').map(rule => rule.trim()).filter(Boolean);
    const takes = ({ name, type }) => !rules.length || rules.some(rule => rule === type || rule === type.split('/')[0] + '/*' || name.endsWith(rule));
    if (!job.files.every(takes) || (job.files.length > 1 && field.multiple !== true)) stop('FILE_INPUT_UNKNOWN');
    // The list cannot tell where the window ends, the page can.
    const inside = await holds(tab, element(FILE, field.hidden ? 'hidden' : 'visible'));
    if (inside?.observations?.[0]?.count !== 1) stop('FILE_INPUT_UNKNOWN');
    alive();
    result.media = 'UNCERTAIN';
    const reply = await call('upload_file', { profile: job.profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: field.ref, files: job.files.map(file => file.name), operationId: randomUUID() })
      .catch(error => { if (!REFUSALS.includes(error?.code)) stop('UPLOAD_UNCERTAIN'); result.media = 'NONE'; throw error; });
    if (reply.assigned !== true || reply.fileCount !== job.files.length) stop('UPLOAD_UNCERTAIN');
    result.media = 'GIVEN';
  }

  const sites = {
    // X has one signed-in account for each page load. Its own menu names it.
    x: {
      async identify() {
        const tab = await enter(addresses(job).home);
        await until(tab, time.polls, 'IDENTITY_UNKNOWN', ({ items, url }) => {
          if (url.pathname === '/') stop('LOGIN_REQUIRED');
          if (url.pathname !== '/home') stop('TARGET_PAGE_MISMATCH');
          return sites.x.own(items);
        });
        await leave(tab.tabId);
      },
      own(items) {
        const own = ownAccount(items, job);
        if (own === false) stop('IDENTITY_MISMATCH');
        return own === true;
      },
      here: ({ url, items }) => { sites.x.own(items); return ['/intent/post', '/compose/post'].includes(url.pathname); },
      // X's own share address fills the editor, so nothing is typed or pressed on X at all.
      async compose() {
        await sites.x.identify();
        if (job.body) result.text = 'UNCERTAIN';
        const tab = await enter(addresses(job).compose)
          .catch(error => { if (REFUSALS.includes(error?.code)) result.text = 'NONE'; throw error; });
        result.tabId = tab.tabId;
        const seen = await until(tab, time.polls, 'COMPOSER_UNKNOWN', seen => sites.x.here(seen) && composer(seen));
        if (buttons(seen.inside).some(item => REMOVE.test(plainName(item.name)))) stop('COMPOSER_NOT_EMPTY');
        await until(tab, time.polls, 'TEXT_UNVERIFIED', () => shows(tab, job.body));
        if (job.body) result.text = 'EXACT';
        if (job.files.length) await attach(tab, await until(tab, time.polls, 'COMPOSER_UNKNOWN', composer));
        return tab;
      },
      mediaShown: async (tab, seen) => buttons(seen.inside).filter(item => REMOVE.test(plainName(item.name))).length === job.files.length &&
        (!job.video || Boolean(await holds(tab, element(VIDEO, 'visible')))),
      confirm: () => sites.x.identify(), // Once more, from a fresh page.
    },

    // The admin address of a page opens only for its admins and names the page by number.
    linkedin: {
      home: () => `/company/${job.account}/admin/dashboard/`,
      here: ({ url }) => url.pathname.startsWith(`/company/${job.account}/admin/`),
      // The button above the editor names who will post: this page and not the admin's own profile, nor another
      // page whose name only begins the same.
      acting({ inside, editors: [editor] }) {
        const name = plainName(job.accountName);
        return buttons(inside.slice(0, inside.indexOf(editor))).some(item => {
          let rest = plainName(item.name);
          if (rest !== name && !rest.startsWith(name + ' ')) return false;
          while (rest === name || rest.startsWith(name + ' ')) rest = rest.slice(name.length).trim(); // The logo repeats the name.
          return !rest || AUDIENCE.test(rest);
        });
      },
      async compose() {
        const tab = await enter(addresses(job).home);
        result.tabId = tab.tabId;
        const openers = seen => ready(buttons(seen.items)).filter(item => START.includes(plainName(item.name)));
        const link = ({ items }) => {
          const found = new Set(named(ready(items), CREATE).filter(item => item.role === 'link' && item.href).map(item => item.href));
          if (found.size > 1) stop('COMPOSER_UNKNOWN');
          for (const href of found) {
            const next = new URL(href);
            if (!addresses(job).next.includes(next.href)) stop('COMPOSER_UNKNOWN');
            return next.href;
          }
          return null;
        };
        let seen = await until(tab, time.polls, 'IDENTITY_UNKNOWN', seen => {
          if (seen.dialog) stop('COMPOSER_BLOCKED');
          if (seen.url.pathname !== sites.linkedin.home()) stop('IDENTITY_MISMATCH');
          return Boolean(link(seen)) || openers(seen).length > 0;
        });
        const next = link(seen);
        if (next) {
          await call('navigate', { profile: job.profile, tabId: tab.tabId, url: next });
          seen = await until(tab, time.polls, 'COMPOSER_UNKNOWN', seen => sites.linkedin.here(seen) && (composer(seen) || openers(seen).length > 0));
        }
        if (!seen.dialog) {
          const [opener, ...more] = openers(seen);
          if (!opener || more.length) stop('COMPOSER_UNKNOWN');
          await press(tab, seen, opener);
        }
        seen = await until(tab, time.polls, 'COMPOSER_UNKNOWN', seen => sites.linkedin.here(seen) && composer(seen));
        if (!sites.linkedin.acting(seen)) stop('IDENTITY_UNKNOWN');
        // LinkedIn can bring back an older draft. It belongs to the owner and is left alone.
        if (!await shows(tab, '') || buttons(seen.inside).some(item => MEDIA_CONTROL.test(plainName(item.name)))) stop('COMPOSER_NOT_EMPTY');

        if (job.files.length) {
          if (!seen.inside.some(item => item.uploadTarget)) {
            const [add, ...more] = named(ready(buttons(seen.inside)), ADD_MEDIA);
            if (!add || more.length) stop('FILE_INPUT_UNKNOWN');
            await press(tab, seen, add);
            seen = await until(tab, time.polls, 'FILE_INPUT_UNKNOWN', seen => sites.linkedin.here(seen) && seen.inside.some(item => item.uploadTarget));
          }
          await attach(tab, seen);
          // The media step ends with Next, back to the same composer. Pressed only here, and once.
          const step = await until(tab, time.media, 'MEDIA_UNVERIFIED', async seen => (composer(seen) && await sites.linkedin.mediaShown(tab, seen)) || (seen.dialog && !seen.editors.length && named(ready(buttons(seen.inside)), NEXT).length === 1));
          if (!composer(step)) await press(tab, step, named(ready(buttons(step.inside)), NEXT)[0]);
        }
        if (job.body) {
          seen = await until(tab, time.polls, 'COMPOSER_UNKNOWN', seen => sites.linkedin.here(seen) && composer(seen));
          alive();
          result.text = 'UNCERTAIN';
          const reply = await call('fill', { profile: job.profile, tabId: tab.tabId, snapshotId: seen.snapshotId, ref: seen.editors[0].ref, value: job.body })
            .catch(error => { if (!REFUSALS.includes(error?.code)) stop('TEXT_UNCERTAIN'); result.text = 'NONE'; throw error; });
          if (reply.filled !== true || reply.valueLength !== job.body.length) stop('TEXT_UNCERTAIN');
          await until(tab, time.polls, 'TEXT_UNVERIFIED', () => shows(tab, job.body));
          result.text = 'EXACT';
        }
        return tab;
      },
      mediaShown: async (tab, seen) => buttons(seen.inside).some(item => MEDIA_CONTROL.test(plainName(item.name))),
      confirm: async () => {}, // The page number and the name were read in the composer itself.
    },
  };

  // The last screen: the right account, exactly this post, and one publish button that would work.
  async function final(tab, site) {
    let count = 0;
    await until(tab, time.media, null, async seen => {
      const found = named(buttons(seen.inside), FINAL), shown = !job.files.length || await site.mediaShown(tab, seen);
      if (shown && job.files.length) result.media = 'SHOWN';
      const complete = site.here(seen) && composer(seen) && shown && found.length === 1 && !found[0].disabled && (!site.acting || site.acting(seen)) && await shows(tab, job.body);
      count = complete ? count + 1 : 0;
      return count === 2;
    });
    if (count !== 2) stop(job.files.length && result.media !== 'SHOWN' ? 'MEDIA_UNVERIFIED' : 'FINAL_SCREEN_UNVERIFIED');
  }

  try {
    job = readInput(input);
    result.platform = job.platform;
    const tools = [...TOOLS, ...(job.files.length ? ['upload_file'] : [])];
    if (typeof driver?.call !== 'function' || !Array.isArray(driver.tools)) stop('DRIVER_INVALID');
    // Harness lists upload_file only while the owner's own rule allows an upload. Without it nothing is opened.
    if (!TOOLS.every(tool => driver.tools.includes(tool))) stop('HARNESS_TOOLS_MISSING');
    if (!tools.every(tool => driver.tools.includes(tool))) stop('UPLOAD_NOT_PERMITTED');
    const health = await call('health', {}), rules = health.profilePolicies?.[job.profile], browser = health.browsers?.find(item => item.browserName === job.profile);
    if (health.server !== 'browser-assistants') stop('HARNESS_UNAVAILABLE');
    if (!Array.isArray(health.profiles) || health.profiles.filter(name => name === job.profile).length !== 1) stop('PROFILE_NOT_LISTED');
    if (browser?.versionMatchesServer !== true || !['conditions-v1', ...(job.files.length ? ['local-upload-v1'] : [])].every(name => browser.capabilities?.includes(name))) stop('HARNESS_VERSION');
    if (rules?.disabled !== false || rules.accessMode !== 'etkileşim') stop('PROFILE_READ_ONLY');
    if (job.files.length && rules.traffic !== 'off') stop('UPLOAD_NOT_PERMITTED');

    const site = sites[job.platform], tab = await site.compose();
    await final(tab, site);
    await site.confirm();
    await final(tab, site);
    return { ...result, outcome: 'READY', account: 'VERIFIED', finalButton: 'ENABLED_NOT_PRESSED', tabs: 'OPEN' };
  } catch (error) {
    result.reason = codeOf(error);
    // Not stopped by a cancel. A tab whose number never came back cannot be closed from here.
    let left = opening;
    for (const tabId of open) await leave(tabId).catch(() => { left = true; });
    result.tabs = left ? 'UNVERIFIED' : entered ? 'CLOSED' : 'NONE';
    if (!left) result.tabId = null;
    // Something may have reached the page, so a person looks before anything is tried again.
    if (left || result.text !== 'NONE' || result.media !== 'NONE') result.outcome = 'REVIEW';
    return result;
  }
}

// After the owner has looked: closes the tab this result left open. Only the driver's own tabs can be closed.
export async function discard(driver, { profile, tabId }) {
  const reply = await driver.call('close_tab', { profile, tabId });
  return reply.closed === true;
}
