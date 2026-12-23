// The adapters of the platform teams. A platform without one ends as ADAPTER_REQUIRED.
//   prepare(driver, input)  goes up to the last screen and leaves its one tab open, see final.mjs for the driver
//   input(request)          the same job in the words of that adapter
//   origins                 the only sites it may open
//   owns({ url, items }, request)  true: this page belongs to the approved account, false: to another one, null: it does not say
//   autosaves               the site keeps a draft as soon as it has the file
import { plainName } from './flow.mjs';
import { prepare as meta } from '../platforms/meta/index.mjs';
import { ownAccount, prepare as pro } from '../platforms/pro/index.mjs';
import { prepare as video, sites as videoSites } from '../platforms/video/index.mjs';

// Read by the lock itself, beside whatever the adapter has checked.
const named = (found, account) => found === null || found === undefined ? null : found === account;
const ofVideo = platform => ({ items }, { account }) => { const reason = videoSites[platform].identity({ items }, account); return reason === null ? true : reason === 'IDENTITY_MISMATCH' ? false : null; };
const kind = ([file]) => file?.type === 'video/mp4' ? 'reel' : 'post';
export const adapters = new Map([
  ['instagram', { origins: ['https://www.instagram.com'],
    owns: ({ items }, { account }) => { const links = items.filter(item => item.href && ['profil', 'profile'].includes(plainName(item.name))); return links.length ? links.every(item => item.href === `https://www.instagram.com/${account}/`) : null; },
    prepare: meta,
    input: ({ profile, account, text, files }) => ({ test: true, platform: 'instagram', kind: kind(files), profile, account, file: files[0] && { name: files[0].name, type: files[0].type }, caption: text }) }],
  // The account is the page number. The page name comes from the Postiz channel and has to agree with the page.
  ['facebook', { origins: ['https://business.facebook.com'], owns: ({ url }, { account }) => named(url.searchParams.get('asset_id'), account), autosaves: true, prepare: meta,
    input: ({ profile, account, label, text, files }) => ({ test: true, platform: 'facebook', kind: 'post', profile, account: label, pageId: account, file: files[0] && { name: files[0].name, type: files[0].type }, caption: text }) }],
  ['linkedin', { origins: ['https://www.linkedin.com'], owns: ({ url }, { account }) => named(/^\/company\/([^/]+)\/admin\//.exec(url.pathname)?.[1], account), prepare: pro, input: ({ profile, account, label, text, files }) => ({ platform: 'linkedin', profile, account, accountName: label, text, files }) }],
  ['x', { origins: ['https://x.com'], owns: ({ items }, { account }) => ownAccount(items, { origin: 'https://x.com', account }), prepare: pro, input: ({ profile, account, text, files }) => ({ platform: 'x', profile, account, text, files }) }],
  ['youtube', { origins: ['https://studio.youtube.com'], owns: ofVideo('youtube'), autosaves: true, prepare: video,
    input: ({ profile, account, title, text, kids, files }) => ({ platform: 'youtube', profile, account, title, description: text, files, madeForKids: kids, allowDraft: true }) }],
  ['tiktok', { origins: ['https://www.tiktok.com'], owns: ofVideo('tiktok'), autosaves: true, prepare: video,
    input: ({ profile, account, text, files }) => ({ platform: 'tiktok', profile, account, description: text, files, allowDraft: true }) }],
]);
