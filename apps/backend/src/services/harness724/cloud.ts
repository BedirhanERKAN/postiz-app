import { createPrivateKey, sign } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

// The cloud side of tools/harness724/cloud-link. It signs one preview request for the owner's Mac.
// It opens no connection, knows no Harness tool and cannot approve anything.
// Without a platform an entry allows the Instagram preview alone, as before.
export type CloudChannel = { integration: string; profile: string; account: string; platform?: string };
export type CloudLink = { link: string; key: string; channels: CloudChannel[] };
export const sealedMs = 2 * 60 * 1000;

function ownFile(path: string) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(file);
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) || info.size > 16 * 1024) throw new Error('CLOUD_LINK_INVALID');
    return readFileSync(file, 'utf8');
  } finally {
    closeSync(file);
  }
}

// The owner writes this file on the server. Without it, or with any doubt about it, there is no cloud preview.
export function cloudLink(path: string | undefined): CloudLink {
  if (!path || !isAbsolute(path)) throw new Error('CLOUD_LINK_INVALID');
  const { version, link, key, channels } = JSON.parse(ownFile(path)) as CloudLink & { version: unknown };
  const text = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 200;
  if (version !== 1 || !text(link) || !text(key) || !isAbsolute(key) || !Array.isArray(channels) || !channels.length ||
    channels.some(item => !text(item?.integration) || !text(item.profile) || (item.platform !== undefined && !/^[a-z]{1,20}$/.test(item.platform)) ||
      !(item.platform ? /^[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9_-])?$/ : /^[a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?$/).test(item.account))) {
    throw new Error('CLOUD_LINK_INVALID');
  }
  return { link, key, channels };
}

// The account must be the channel's own name in Postiz, the requested target and the owner's list, all three exactly.
export function cloudAccount({ channels }: CloudLink, integration: string, profile: string, target: string, handle: string | null) {
  const account = (handle ?? '').replace(/^@/, '').toLowerCase();
  if (!account || target !== 'handle:' + account) throw new Error('CHANNEL_MISMATCH');
  if (!channels.some(item => item.integration === integration && item.profile === profile && item.account === account)) throw new Error('TARGET_UNCONFIRMED');
  return account;
}

// What the panel may offer: listed channels that are active and still carry the listed name. Any other one is left out.
export function cloudChannels(link: CloudLink, rows: { id: string; name: string; profile: string | null }[]) {
  return link.channels.flatMap(({ integration, profile, account }) => {
    const row = rows.find(item => item.id === integration);
    try {
      if (row) return [{ id: row.id, name: row.name, profile, account: cloudAccount(link, row.id, profile, 'handle:' + account, row.profile), target: 'handle:' + account }];
    } catch { /* The names do not agree. */ }
    return [];
  });
}

// The same for the last screen of one platform. A channel is its handle or, where Postiz stores no handle, its own id.
export function cloudTarget({ channels }: CloudLink, platform: string, row: { id: string; profile: string | null; internalId: string }) {
  const handle = (row.profile ?? '').replace(/^@/, '').toLowerCase();
  const item = channels.find(entry => entry.integration === row.id && (entry.platform ?? 'instagram') === platform);
  const kind = item && item.account === handle ? 'handle:' : item && item.account === row.internalId ? 'id:' : undefined;
  return item && kind ? { profile: item.profile, account: item.account, target: kind + item.account } : undefined;
}

export function seal({ link, key }: CloudLink, who: { org: string; operator: string; integration: string }, request: { createdAt: string }) {
  const payload = JSON.stringify({ purpose: 'postiz-preview130-cloud', version: 1, link, ...who,
    expiresAt: new Date(Date.parse(request.createdAt) + sealedMs).toISOString(), request });
  return JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), createPrivateKey(ownFile(key))).toString('base64') });
}
