// The adapters of the platform teams. A platform without one ends as ADAPTER_REQUIRED.
//   prepare(driver, input)  goes up to the last screen and leaves its one tab open, see final.mjs for the driver
//   input(request)          the same job in the words of that adapter
//   origins                 the only sites it may open
//   autosaves               the site keeps a draft as soon as it has the file
import { prepare as meta } from '../platforms/meta/index.mjs';
import { prepare as pro } from '../platforms/pro/index.mjs';
import { prepare as video } from '../platforms/video/index.mjs';

const kind = ([file]) => file?.type === 'video/mp4' ? 'reel' : 'post';
export const adapters = new Map([
  ['instagram', { origins: ['https://www.instagram.com'], prepare: meta,
    input: ({ profile, account, text, files }) => ({ test: true, platform: 'instagram', kind: kind(files), profile, account, file: files[0] && { name: files[0].name, type: files[0].type }, caption: text }) }],
  // The account is the page number. The page name comes from the Postiz channel and has to agree with the page.
  ['facebook', { origins: ['https://business.facebook.com'], autosaves: true, prepare: meta,
    input: ({ profile, account, label, text, files }) => ({ test: true, platform: 'facebook', kind: 'post', profile, account: label, pageId: account, file: files[0] && { name: files[0].name, type: files[0].type }, caption: text }) }],
  ['linkedin', { origins: ['https://www.linkedin.com'], prepare: pro, input: ({ profile, account, label, text, files }) => ({ platform: 'linkedin', profile, account, accountName: label, text, files }) }],
  ['x', { origins: ['https://x.com'], prepare: pro, input: ({ profile, account, text, files }) => ({ platform: 'x', profile, account, text, files }) }],
  ['youtube', { origins: ['https://studio.youtube.com'], autosaves: true, prepare: video,
    input: ({ profile, account, title, text, kids, files }) => ({ platform: 'youtube', profile, account, title, description: text, files, madeForKids: kids, allowDraft: true }) }],
  ['tiktok', { origins: ['https://www.tiktok.com'], autosaves: true, prepare: video,
    input: ({ profile, account, text, files }) => ({ platform: 'tiktok', profile, account, description: text, files, allowDraft: true }) }],
]);
