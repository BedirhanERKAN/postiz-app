'use client';

import { FC, useCallback, useEffect, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';

type Target = {
  key: string; profile: string; platform: string; label: string; handle: string; target: string; last: string;
  state: 'SEEN' | 'STALE' | 'NOT_SEEN';
  brand: string | null;
  suggestions: { brand: string; name: string; reason: string; score: number }[];
  warnings: string[];
  preparable: boolean;
};
type Scan = {
  profile: string; platform: string; status: 'COMPLETE' | 'PARTIAL' | 'BLOCKED';
  total: number | null; observed: number; stale: boolean; gaps: string[]; attempted: string; succeeded: string | null;
};
type Preparation = {
  id: string; key: string; label: string; target: string; profile: string; platform: string; files: string[];
  status: 'RUNNING' | 'PREPARED' | 'HANDOFF' | 'REFUSED' | 'REVIEW'; reason: string; tab: 'NONE' | 'OPEN' | 'CLOSED'; at: string;
};
type Inventory = {
  platforms: string[];
  expandable: string[];
  enterable: string[];
  composer: 'test' | 'open' | null;
  preparations: Preparation[];
  scans: Scan[];
  targets: Target[];
  brands: { id: string; name: string; aliases: string[] }[];
  groups: { name: string; platforms: string[]; count: number }[];
  drafts: { id: string; updatedAt: string; name: string; platform: string }[];
  associations: { draft: string; key: string; identity: string; problem: string | null; authorized: false }[];
};
type Channel = {
  id: string; name: string; identifier: string; internalId: string; display: string | null;
  disabled: boolean; inBetweenSteps: boolean; refreshNeeded: boolean;
};
// What a preview needs to know about an account. In cloud mode an entry belongs to one channel of the owner's list.
type PreviewTarget = Pick<Target, 'key' | 'profile' | 'platform' | 'label' | 'handle' | 'target' | 'last' | 'state'> & { channel?: string };
export type CloudChannel = { id: string; name: string; profile: string; account: string; target: string };
type Media = { name: string; type: string; size: number; sha256: string; colors?: string[]; bytes: Blob };
type ChannelRun = {
  id: string; status: 'WAITING' | 'RUNNING' | 'VERIFIED' | 'REFUSED' | 'FAILED';
  reason?: string; imageVerified?: boolean; videoVerified?: boolean; notice?: string;
};
// What this browser tab started, so a reload finds the same run again.
type Started = { id: string; title: string; types: string[] };

const names: Record<string, string> = {
  facebook: 'Facebook Pages', youtube: 'YouTube channels', linkedin: 'LinkedIn Pages', instagram: 'Instagram accounts', tiktok: 'TikTok accounts',
};
const gapMessages: Record<string, string> = {
  LOGIN_REQUIRED: 'Login required. Sign in yourself in this Chrome profile, then refresh.',
  VERIFICATION_REQUIRED: 'The site asks for a verification. Complete it yourself in Chrome, then refresh.',
  MISSING_PERMISSION: 'The signed-in account has no permission to see this list.',
  SITE_POLICY_DENIED: 'The Browser Harness site rules refused this page for the profile.',
  LIST_NOT_FOUND: 'The managed list was not recognised on the page, so nothing was read.',
  LIST_EMPTY: 'No account could be read from the list. It may still have been loading.',
  LIST_COLLAPSED: 'The list is collapsed. Hidden entries were not read because nothing is clicked. The official API behind a Postiz channel connection can list more.',
  SWITCHER_CLOSED: 'Only the signed-in account is visible. Other accounts sit in a closed switcher.',
  TOTAL_NOT_STATED: 'The page does not state a total, so there may be more.',
  ENTRIES_MISSING: 'Fewer entries were read than the page counts.',
  COUNT_MISMATCH: 'More entries were read than the page counts. Check the list in Chrome.',
  PAGE_CUT: 'The page was too long to read in full.',
  EXPAND_UNAVAILABLE: 'The page has no single “Show all (20)” button in the managed section, so nothing was pressed.',
  EXPAND_NOT_PERMITTED: 'Harness does not allow pressing buttons in this profile. The rule stays in force.',
  EXPAND_UNCERTAIN: 'Chrome did not confirm the press. It was not repeated.',
  EXPAND_UNPROVEN: 'The opened list did not match the managed section, so only the visible entries were kept.',
  LOAD_LIMIT: 'Loading stopped at the time or scroll limit.',
  LOAD_NOT_PERMITTED: 'This profile is read-only, so a longer list could not be scrolled.',
  AMBIGUOUS_ENTRIES: 'Entries with the same name could not be told apart and were left out.',
  UNIDENTIFIED_ENTRIES: 'Some entries show no handle or id and were left out.',
  UNPROVEN_ENTRIES: 'Some entries showed no sign that you manage them and were left out.',
  ROLE_UNPROVEN: 'The site lists these pages but does not show your role. Admin rights are not confirmed.',
  PAGE_REDIRECTED: 'The site opened a different page, so nothing was read from it.',
  READ_FAILED: 'The page could not be read to the end.',
  TAB_UNVERIFIED: 'The tab did not match the selected profile. Its contents were discarded.',
  TAB_OUTCOME_UNCERTAIN: 'Chrome did not confirm the tab.',
  TAB_NOT_OWNED: 'The tab no longer belongs to this read, for example because it was pinned or moved. Its contents were discarded and it was left alone. Check Chrome.',
  TAB_NOT_CLOSED: 'The background tab may still be open. Close it in Chrome.',
};
const reasons: Record<string, string> = {
  NAME: 'same name', ALIAS: 'same as an alias', HANDLE: 'same handle', VARIANT: 'same name with extra words', FUZZY: 'similar spelling',
};
const warningMessages: Record<string, string> = {
  DUPLICATE_LABEL: 'Another account here has the same name. Compare the ids.',
  BRAND_COLLISION: 'More than one brand fits equally well.',
};
const states: Record<string, string> = { STALE: 'Out of date', NOT_SEEN: 'Not in the latest read' };
const identities: Record<string, string> = {
  ID_MATCH: 'The Postiz channel has the same account id.',
  HANDLE_MATCH: 'The Postiz channel has the same handle.',
  UNPROVEN: 'Postiz cannot prove that the channel is this account. Compare them yourself.',
};
const problems: Record<string, string> = {
  DRAFT_CHANGED: 'The draft changed after this was saved. Save it again.',
  BRAND_CHANGED: 'The brand of this target changed. Save it again.',
  TARGET_STALE: 'The target is out of date. Refresh its list first.',
  CHANNEL_MISMATCH: 'The Postiz channel is a different account.',
};
const outcomes: Record<string, string> = {
  FILES_ATTACHED: 'The files are attached in the test composer and their previews are shown. Nothing was published.',
  PREVIEW_READY: 'The file is in the composer and its preview is open in Chrome. Nothing was shared. Look at it in the tab, then close the composer and discard the post.',
  COMPOSER_UNKNOWN: 'The composer was not recognised or is not verified, so no file was given to it.',
  COMPOSER_BLOCKED: 'Another dialog covers the page. Close it yourself in Chrome, then prepare again.',
  OTHER_FILE_FIELD: 'The page already has another file field, for example in a chat. Nothing was attached, because the file could end up there.',
  LOGIN_REQUIRED: 'Login required. Sign in yourself in this Chrome profile.',
  PRESS_UNCERTAIN: 'Chrome did not confirm that the composer opened. Nothing was attached and nothing is repeated.',
  TAB_NOT_CLOSED: 'The tab that checked the account could not be closed. Nothing was attached.',
  DRAFT_AUTOSAVE: 'The channel page is open in Chrome. YouTube saves a draft as soon as a file is chosen, so no file was given to it.',
  TARGET_ADDRESS_UNKNOWN: 'This target has no known address of its own.',
  TARGET_PAGE_MISMATCH: 'The site opened a different page than the target. Nothing was attached.',
  IDENTITY_UNKNOWN: 'The page does not say which account is active. Nothing was attached.',
  IDENTITY_MISMATCH: 'A different account is active. Switch it yourself, then prepare again. Nothing was attached.',
  FILE_INPUT_UNKNOWN: 'The page has no single file field that takes these files. Nothing was attached.',
  PROFILE_NOT_LISTED: 'This Chrome profile is no longer connected.',
  UPLOAD_NOT_PERMITTED: 'Harness allows only reading in this profile. Nothing was attached.',
  UPLOAD_UNAVAILABLE: 'Harness offers no upload to this client. It needs version 1.1.0 and an owner grant.',
  UPLOAD_DENIED: 'The owner policy of Harness does not grant these files for this page. Nothing was attached.',
  SITE_POLICY_DENIED: 'The Browser Harness site rules refused this page. The rule stays in force.',
  READ_ONLY: 'Harness allows only reading in this profile. Nothing was attached.',
  PREVIEW_UNVERIFIED: 'The files were given to the page, but it does not show each preview. Check Chrome.',
  UPLOAD_UNCERTAIN: 'Chrome did not confirm the files. They may already be attached. Check Chrome. Nothing is repeated.',
  TAB_OUTCOME_UNCERTAIN: 'Chrome did not confirm the tab. It may be open.',
  TAB_UNVERIFIED: 'The tab could not be verified any more. It was left alone.',
  OUTCOME_UNCERTAIN: 'The outcome is unknown. Check Chrome before doing anything else.',
};
const errors: Record<string, string> = {
  ...problems,
  PROFILE_NOT_LISTED: 'This Chrome profile is no longer connected.',
  REFRESH_RUNNING: 'This list is already being read. Try again shortly.',
  ALIAS_IN_USE: 'One of these names already belongs to another brand.',
  BRAND_INVALID: 'Enter a brand name with letters or digits.',
  TARGET_HAS_BRAND: 'This target already has a brand. Remove that brand first.',
  AMBIGUOUS_TARGET: 'This match is ambiguous, or the brand already has another account here. Compare the id, tick the box and confirm again.',
  TARGET_CHANGED: 'The target changed. Select it again.',
  PREPARATION_OPEN: 'This target already has an open preparation. Review and clear it first.',
  MEDIA_INVALID: 'Choose one to four PNG, JPEG or MP4 files, 5 MB together. Use plain names such as photo-1.png.',
  ONE_FILE: 'Choose exactly one image or video for this preview.',
  HANDLE_INVALID: 'Enter the exact account name, for example example.account.',
  FILE_NOT_STAGED: 'A chosen file is not in the Harness uploads folder. The owner has to place it there first.',
  FILE_DIFFERENT: 'The file in the Harness uploads folder differs from the one you chose.',
  UPLOAD_UNSUPPORTED: 'Files are only given to the test composer.',
  RESET_REFUSED: 'The outcome changed or is still running. Reload the page.',
  TARGET_UNCONFIRMED: 'Confirm a brand for this target first.',
};

// A number is only called complete when the page itself counted the entries.
const countOf = (scan: Scan) => scan.status === 'BLOCKED'
  ? scan.succeeded ? `Could not refresh. ${scan.observed} from the earlier read.` : 'Nothing could be read.'
  : scan.stale ? `${scan.observed} from an out-of-date read`
    : scan.status === 'COMPLETE' ? `All ${scan.total} counted by the page`
    : scan.total === null ? `${scan.observed} read, total unknown` : `${scan.observed} of ${scan.total} read`;

const useInventory = () => {
  const request = useFetch();
  const load = useCallback(async (path: string): Promise<Inventory> => {
    const response = await request(path);
    if (!response.ok) throw new Error('Inventory unavailable');
    return response.json();
  }, [request]);
  return useSWR('/harness724/inventory', load, { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false });
};

const button = 'rounded border px-3 py-1 disabled:opacity-50';
const field = 'rounded border bg-transparent p-2';

const TargetRow: FC<{ target: Target; brands: Inventory['brands']; busy: boolean;
  decide: (key: string, brand: string, decision: 'confirm' | 'reject', checked: boolean) => void }> = ({ target, brands, busy, decide }) => {
  const [chosen, setChosen] = useState('');
  const [checkedBrand, setCheckedBrand] = useState('');
  const confirmed = brands.find(item => item.id === target.brand);
  // A clear suggestion is preselected. It still needs the Confirm button.
  const brand = chosen || (target.warnings.includes('BRAND_COLLISION') ? '' : target.suggestions[0]?.brand ?? '');
  // The tick belongs to one brand and one decision.
  const checked = Boolean(brand) && checkedBrand === brand;
  const settle = (id: string, decision: 'confirm' | 'reject') => {
    decide(target.key, id, decision, decision === 'confirm' && checked);
    setCheckedBrand('');
  };
  return (
    <li className="flex flex-col gap-1 rounded border p-3">
      <span className="break-all">
        <strong>{target.label}</strong>{target.handle && target.handle !== target.label && ' · @' + target.handle} · {target.target}
        {target.state !== 'SEEN' && ' · ' + states[target.state]}
      </span>
      {target.warnings.map(item => <span key={item}>{warningMessages[item]}</span>)}
      {confirmed ? <div className="flex flex-wrap items-center gap-3">
        <span>Confirmed brand: {confirmed.name}</span>
        <button className={button} disabled={busy} onClick={() => settle(confirmed.id, 'reject')}>Remove brand</button>
      </div> : <>
        {target.suggestions.map(item => <span key={item.brand}>
          Suggested: {item.name} ({reasons[item.reason]}){' '}
          <button className={button} disabled={busy} onClick={() => settle(item.brand, 'reject')}>Reject</button>
        </span>)}
        {target.state === 'SEEN' && brands.length > 0 && <div className="flex flex-wrap items-center gap-3">
          <select aria-label={'Brand for ' + target.label} className={field} value={brand} disabled={busy}
            onChange={event => setChosen(event.target.value)}>
            <option value="">Select a brand</option>
            {brands.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <label className="flex gap-2">
            <input type="checkbox" checked={checked} disabled={busy || !brand} onChange={event => setCheckedBrand(event.target.checked ? brand : '')} />
            I compared the id
          </label>
          <button className={button} disabled={busy || !brand || (target.warnings.length > 0 && !checked)}
            onClick={() => settle(brand, 'confirm')}>Confirm</button>
        </div>}
      </>}
    </li>
  );
};

const digestOf = async (bytes: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');
const hashed = async (file: File) => ({ name: file.name, type: file.type, size: file.size, sha256: await digestOf(await file.arrayBuffer()) });

const PreviewSection: FC<{ data: Inventory; busy: boolean; profiles: string[];
  preview: (entry: { platform: string; profile: string; handle: string }, file: File) => Promise<void> }> = ({ data, busy, profiles, preview }) => {
  const [platform, setPlatform] = useState(data.enterable[0]);
  const [profile, setProfile] = useState('');
  const [handle, setHandle] = useState('');
  const [file, setFile] = useState<File>();
  const [checked, setChecked] = useState(false);
  const [round, setRound] = useState(0);
  // The tick covers exactly the values it was given for.
  const change = (update: () => void) => {
    update();
    setChecked(false);
  };
  return <>
    <h3 className="font-semibold">Preview a file before sharing</h3>
    <p>{data.composer === 'test' ? 'Uses the fictional site on this computer.' : 'Uses the real site in your Chrome.'} Checks that the account you enter is the active one,
      opens its composer, adds one file and stops at the preview. It never continues, shares, saves a draft or switches accounts. The site can read the file as soon as it is added.</p>
    {data.enterable.length > 1 && <label className="flex flex-col gap-1">Site
      <select className={field} value={platform} disabled={busy} onChange={event => change(() => setPlatform(event.target.value))}>
        {data.enterable.map(item => <option key={item} value={item}>{names[item]}</option>)}
      </select>
    </label>}
    <label className="flex flex-col gap-1">Chrome profile for the preview
      <select className={field} value={profile} disabled={busy} onChange={event => change(() => setProfile(event.target.value))}>
        <option value="">Select a profile</option>
        {profiles.map(item => <option key={item}>{item}</option>)}
      </select>
    </label>
    <label className="flex flex-col gap-1">Exact {names[platform]} name
      <input className={field} value={handle} maxLength={31} autoComplete="off" placeholder="example.account" disabled={busy}
        onChange={event => change(() => setHandle(event.target.value.trim()))} /></label>
    <label className="flex flex-col gap-1">One image or MP4 for the preview
      <input key={round} type="file" accept="image/png,image/jpeg,video/mp4" disabled={busy} onChange={event => change(() => setFile(event.target.files?.[0]))} /></label>
    <label className="flex gap-2">
      <input type="checkbox" checked={checked} disabled={busy || !profile || !handle || !file} onChange={event => setChecked(event.target.checked)} />
      This is my account and I chose this file for it
    </label>
    <button className={button + ' self-start'} disabled={busy || !checked || !file} onClick={() => {
      setChecked(false);
      setFile(undefined);
      setRound(round + 1);
      void preview({ platform, profile, handle }, file!);
    }}>Open preview, do not share</button>
  </>;
};

// The sites Browser Harness 1.3.0 can preview, with the Postiz channels that stand for an account there.
const previewSites: Record<string, string[]> = { instagram: ['instagram', 'instagram-standalone'] };
const maxBytes = 5 * 1024 * 1024;
const stages: Record<ChannelRun['status'], string> = {
  WAITING: 'Waiting. No file was given to the site yet. If Browser Harness asks for your approval on this Mac, compare the account and the files first.',
  RUNNING: 'Working in Chrome…',
  VERIFIED: 'The preview was seen in Chrome and discarded again. Nothing was shared.',
  REFUSED: 'Refused. No file was given to the site.',
  FAILED: 'The outcome is not proven. Look at Chrome before you do anything else.',
};
const runReasons: Record<string, string> = {
  PREPARATION_OPEN: 'Another preview is still open. Wait until it has ended.',
  MEDIA_INVALID: 'Choose one PNG image, one MP4 video, or one of each, 5 MB together.',
  MEDIA_SIZE: 'A file did not arrive in full. Choose it again.',
  MEDIA_CHECKSUM: 'A file changed on the way. Choose it again.',
  UPLOAD_RUNNING: 'Another file is still being handed over. Try again shortly.',
  CHANNEL_UNKNOWN: 'This Postiz channel is no longer active. Reload the page.',
  CHANNEL_UNPROVEN: 'Postiz cannot prove that the channel is this account, so it cannot be previewed.',
  TEST_COMPOSER: 'This preview uses the real site, so it is off while the test composer is set.',
  BRIDGE_NOT_RUNNING: 'The preview bridge is not running on this Mac. Start it, then try again.',
  BRIDGE_MODE: 'The running preview bridge is a test bridge and this panel is not in test mode, or the other way round. Start the matching one, then try again.',
  MEDIA_LIMIT: 'Too many handed-over files were never used. Remove the old ones from “preview130” in the Harness hand-off folder on this Mac, then try again.',
  REQUEST_EXPIRED: 'The request was not picked up in time. Start the preview bridge, then try again.',
  HARNESS_UNAVAILABLE: 'Browser Harness did not answer.',
  HARNESS_VERSION: 'The preview needs Browser Harness 1.3.0, with its Chrome extension reloaded.',
  APPROVAL_NOT_GIVEN: 'The preview was not approved in time.',
  APPROVAL_SCOPE: 'The permission did not match this account and these files.',
  LEASE_BUSY: 'Another upload permission is still open in Browser Harness.',
  VIDEO_NOT_SHOWN: 'The Instagram tab was not opened in time, so the video could not be checked.',
  VIDEO_COLORS_UNKNOWN: 'It could not be proven that the video plays, because it has no two clearly different colours.',
  ACCOUNT_NOT_VERIFIED: 'The page did not show the approved account.',
  PLAYBACK_NOT_PROVEN: 'The video was added, but it could not be proven that it plays.',
  DISCARD_UNVERIFIED: 'It is not certain that the composer was discarded. Discard it yourself and do not save a draft.',
  TAB_LEFT_OPEN: 'A tab of this preview may still be open. Discard the post there and close the tab.',
  LEASE_END_UNVERIFIED: 'The upload permission may still be open. Run “browser-assistants upload-lease revoke” on this Mac.',
  CLEANUP_UNPROVEN: 'It is not certain that everything was closed again. Check Chrome.',
  BRIDGE_STOPPED: 'The preview bridge stopped before the end. Check Chrome.',
};
// Here the panel is on a server and the bridge on the owner's Mac, joined by tools/harness724/cloud-link.
const cloudReasons: Record<string, string> = {
  BRIDGE_NOT_RUNNING: 'Your Mac is not connected, or its preview bridge is not running. Start the bridge and the link there, then try again.',
  BRIDGE_MODE: 'Your Mac runs a test bridge and this server is not in test mode, or the other way round. Start the matching one, then try again.',
  MEDIA_LIMIT: 'Too many handed-over files were never used. Remove the old ones from “preview130” in the Harness hand-off folder on the server, then try again.',
  REQUEST_EXPIRED: 'Your Mac did not collect the request in time. Check the link there, then try again.',
  TARGET_UNCONFIRMED: 'This channel, profile and account are not on the list of this server.',
  TARGET_NOT_ALLOWED: 'Your Mac does not allow this channel, profile and account.',
  SIGNATURE_INVALID: 'Your Mac could not prove that the request came from this server. Compare the signing key on both sides.',
  OWNER_MISMATCH: 'Your Mac belongs to another Postiz user.',
  REQUEST_REPLAYED: 'Your Mac already had this request. Nothing was repeated.',
  LINK_LOST: 'The connection to your Mac broke or was ended there, so this preview was stopped.',
  JOB_NOT_WRITTEN: 'Your Mac could not save the request.',
  CANCELLED_BY_PANEL: 'This server stopped the preview.',
};
const reasonText = (code: string, cloud?: boolean) => (cloud ? cloudReasons[code] : undefined) ?? runReasons[code];
// Texts of the panel and of the backend name the Mac they run on. A server is not that Mac.
const onMac = (text: string, cloud?: boolean) => cloud ? text.replace(/\bthis Mac\b/g, 'your Mac') : text;
const isOpen = (run?: ChannelRun) => run?.status === 'WAITING' || run?.status === 'RUNNING';
const runId = /^[\w-]{1,100}$/;
const runPath = (id: string) => '/harness724/preview130/' + id;
const startedKey = 'harness724-preview130';

function readRun(value: unknown, id?: string): ChannelRun {
  const run = (value ?? {}) as ChannelRun;
  if (typeof run.id !== 'string' || !runId.test(run.id) || (id && run.id !== id) || !Object.keys(stages).includes(run.status)) throw new Error('Preview status unavailable');
  return run;
}

// Harness proves playback by colours it expects in the middle of the picture. They are read from the
// person's own copy, measured as Harness does. Without two clearly different ones none are named.
async function clipColors(clip: Blob): Promise<string[] | undefined> {
  const video = document.createElement('video');
  const address = URL.createObjectURL(clip);
  const after = (name: string, start: () => void) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(reject, 3000);
    for (const end of [name, 'error']) video.addEventListener(end, () => {
      clearTimeout(timer);
      if (end === name) resolve(); else reject();
    }, { once: true });
    start();
  });
  try {
    video.muted = true;
    video.preload = 'auto';
    await after('loadeddata', () => { video.src = address; });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const pen = canvas.getContext('2d', { willReadFrequently: true })!;
    const seen: number[][] = [];
    // Harness watches for seven seconds, so only the beginning counts.
    for (let step = 0; step < 10; step++) {
      await after('seeked', () => { video.currentTime = Math.min(video.duration, 5) * (step + 0.5) / 10; });
      pen.drawImage(video, 0, 0, 8, 8);
      const { data } = pen.getImageData(2, 2, 4, 4);
      seen.push([0, 1, 2].map(part => Math.round(data.reduce((sum, value, index) => index % 4 === part ? sum + value : sum, 0) / (data.length / 4))));
    }
    const pairs = seen.flatMap((a, index) => seen.slice(index + 1).map(b => ({ pair: [a, b], apart: Math.max(...a.map((value, part) => Math.abs(value - b[part]))) })));
    const best = pairs.reduce((a, b) => b.apart > a.apart ? b : a);
    return best.apart > 80 ? best.pair.map(color => '#' + color.map(value => value.toString(16).padStart(2, '0')).join('')) : undefined;
  } catch {
    return undefined;
  } finally {
    video.removeAttribute('src');
    URL.revokeObjectURL(address);
  }
}

// Reads the bytes once. The thumbnail, the digest and the transfer all use this copy.
// Harness takes plain file names only, so any other name is replaced by a plain one.
async function readMedia(file: File, others: Media[]): Promise<Media> {
  if (others.reduce((sum, item) => sum + item.size, file.size) > maxBytes) throw new Error(file.name + ' was not added. All files together can have 5 MB.');
  const bytes = await file.arrayBuffer().catch(() => { throw new Error(file.name + ' could not be read. Choose it again.'); });
  const head = String.fromCharCode(...new Uint8Array(bytes.slice(0, 8)));
  const [type, extension] = head === '\x89PNG\r\n\x1a\n' ? ['image/png', '.png'] : head.slice(4) === 'ftyp' ? ['video/mp4', '.mp4'] : [];
  if (!type || (file.type && file.type !== type)) throw new Error(file.name + ' is not a PNG image or an MP4 video.');
  if (others.some(item => item.type === type)) throw new Error(file.name + ' was not added. One preview takes one PNG image and one MP4 video.');
  const base = file.name.replace(/\.[^.]*$/, '').replace(/ı/g, 'i').normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[_-]+|-+$/g, '').slice(0, 90) || 'media';
  const copy = new Blob([bytes], { type });
  return { name: base + extension, type, size: bytes.byteLength, sha256: await digestOf(bytes), bytes: copy,
    colors: type === 'video/mp4' ? await clipColors(copy) : undefined };
}

const useChannelRun = (id?: string) => {
  const request = useFetch();
  const load = useCallback(async (path: string) => {
    const response = await request(path);
    if (!response.ok) throw new Error('Preview status unavailable');
    return readRun(await response.json(), id);
  }, [request, id]);
  return useSWR(id ? runPath(id) : null, load, { revalidateOnFocus: false, dedupingInterval: 500, errorRetryInterval: 2000,
    refreshInterval: run => isOpen(run) ? 1000 : 0 });
};

const LocalPreview: FC<{ item: Media }> = ({ item }) => {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const address = URL.createObjectURL(item.bytes);
    setUrl(address);
    return () => URL.revokeObjectURL(address);
  }, [item]);
  if (failed) return <span>This browser cannot show the file. Check it before you continue.</span>;
  if (!url) return null;
  return item.type === 'video/mp4'
    ? <video aria-label={'Your file ' + item.name} src={url} controls muted playsInline preload="metadata" className="max-h-48 max-w-full self-start" onError={() => setFailed(true)} />
    : <img alt={'Your file ' + item.name} src={url} className="max-h-48 max-w-full self-start" onError={() => setFailed(true)} />;
};

const ChannelRunStatus: FC<{ started: Started; cloud?: boolean; dismiss: () => void }> = ({ started, cloud, dismiss }) => {
  const { data: run, error } = useChannelRun(started.id);
  const checks = ([['Image', 'image/png', run?.imageVerified], ['Video', 'video/mp4', run?.videoVerified]] as const)
    .filter(([, type, verified]) => started.types.includes(type) || verified !== undefined);
  // The word alone is not enough. Every kind that was sent needs its own proof.
  const proven = checks.length > 0 && checks.every(([, , verified]) => verified === true);
  const reason = run?.reason && /^[A-Z0-9_]{1,60}$/.test(run.reason) ? run.reason : '';
  return <div role="status" className="flex flex-col gap-1 rounded border p-3">
    <span className="break-all">{started.title}</span>
    {run && <span>{run.status === 'VERIFIED' && !proven ? 'Not every preview was confirmed. Look at Chrome before you do anything else.' : onMac(stages[run.status], cloud)}</span>}
    {run && !isOpen(run) && run.status !== 'REFUSED' && checks.map(([label, type, verified]) =>
      <span key={type}>{label} preview: {verified === true ? 'confirmed' : 'not confirmed'}</span>)}
    {reason && <span>{onMac(reasonText(reason, cloud) ?? outcomes[reason] ?? 'Reason: ' + reason, cloud)}</span>}
    {typeof run?.notice === 'string' && run.notice && <span className="break-all">{onMac(run.notice.slice(0, 300), cloud)}</span>}
    {error ? <span>The status could not be read. The preview may still be running. Nothing is repeated.</span> : !run && <span>Reading the status…</span>}
    {(error || (run && !isOpen(run))) && <button className={button + ' self-start'} onClick={dismiss}>Close this result</button>}
  </div>;
};

// One explicit preview for a Postiz channel. There is no way from here to a draft, a schedule or a post.
type ChannelPreviewProps = { data: { platforms: string[]; targets: PreviewTarget[] }; busy: boolean; profiles: string[];
  act: (label: string, operation: () => Promise<void>) => Promise<void> };
const ChannelPreviewSection: FC<ChannelPreviewProps & { list?: Channel[]; cloud?: boolean; launch?: boolean }> = ({ data, busy, profiles, act, list, cloud, launch }) => {
  const request = useFetch();
  const { mutate } = useSWRConfig();
  const [caption,setCaption]=useState('')
  const [when,setWhen]=useState('')
  const [due,setDue]=useState(0)
  const [ticket,setTicket]=useState('')
  const [channelId, setChannelId] = useState('');
  const [profile, setProfile] = useState('');
  const [key, setKey] = useState('');
  const [media, setMedia] = useState<Media[]>([]);
  const [checkedFor, setCheckedFor] = useState('');
  const [problem, setProblem] = useState('');
  const [started, setStarted] = useState<Started>();
  const { data: run } = useChannelRun(started?.id);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(startedKey) ?? 'null') as Started | null;
      if (saved && runId.test(saved.id) && typeof saved.title === 'string' && Array.isArray(saved.types)) setStarted(saved);
    } catch { /* Nothing usable was saved. */ }
  }, []);

  const platformOf = (item: Channel) => data.platforms.find(platform => previewSites[platform]?.includes(item.identifier));
  const channels = (list ?? []).filter(item => !item.disabled && !item.inBetweenSteps && !item.refreshNeeded && platformOf(item));
  const channel = channels.find(item => item.id === channelId);
  const platform = channel && platformOf(channel);
  const targets = data.targets.filter(item => item.platform === platform && item.profile === profile && item.state === 'SEEN' && (!item.channel || item.channel === channelId));
  const target = targets.find(item => item.key === key);
  const handle = (value?: string | null) => (value ?? '').replace(/^@/, '').toLowerCase();
  const identity = !channel || !target ? '' : target.target === 'id:' + channel.internalId ? 'ID_MATCH'
    : handle(target.handle) && handle(target.handle) === handle(channel.display) ? 'HANDLE_MATCH' : 'UNPROVEN';
  // The tick covers exactly this channel, this read of this target and these files.
  const stamp = channel && target && identity !== 'UNPROVEN' && media.length ? JSON.stringify([channel.id, target.key, target.last, caption,when,media.map(item => [item.name, item.sha256])]) : '';
  const checked = Boolean(stamp) && checkedFor === stamp;
  // Going back to the earlier choice needs a new tick.
  if (checkedFor && !checked) setCheckedFor('');
  // An unreadable status still counts as running until the person closes it.
  const waiting = Boolean(started) && (!run || isOpen(run));

  const attempt = (label: string, operation: () => Promise<void>) => act(label, async () => {
    setProblem('');
    await operation().catch(failure => setProblem(failure instanceof Error ? failure.message : 'The request could not be completed.'));
  });
  const add = (files: File[]) => attempt('Reading the files…', async () => {
    const next = [...media];
    try {
      for (const file of files) next.push(await readMedia(file, next));
    } finally {
      setMedia(next);
    }
  });
  const refusal = async (response: Response, fallback: string) => {
    const { message } = await response.json().catch(() => ({ message: '' }));
    return new Error((typeof message === 'string' && (reasonText(message, cloud) ?? errors[message])) || fallback);
  };
  const show = (integrationId: string, chosen: PreviewTarget) => attempt('Handing the files to Browser Harness…', async () => {
    setCheckedFor('');
    for (const { bytes, name, type, size, sha256 } of media) {
      const response = await request(runPath('media') + '?' + new URLSearchParams({ name, type, size: String(size), sha256 }), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes,
      }).catch(() => { throw new Error('The transfer of ' + name + ' was interrupted. No preview was started.'); });
      // A server without this route compares the digests with the copies the owner staged.
      if (response.status === 404) break;
      if (!response.ok) throw await refusal(response, name + ' was not accepted. No preview was started.');
    }
    const lost = 'The answer was lost or unclear. A preview may have started. Check Chrome before you try again. Nothing is repeated.';
    const response = await request('/harness724/preview130', { method: 'POST', body: JSON.stringify({ integrationId, profile: chosen.profile, target: chosen.target,
      files: media.map(({ name, type, size, sha256, colors }) => ({ name, type, size, sha256, colors })) }) }).catch(() => { throw new Error(lost); });
    if (response.status >= 500) throw new Error(lost);
    if (!response.ok) throw await refusal(response, response.status === 404 ? 'This preview is not available on this server.' : 'The preview was not accepted. No file was given to the site.');
    let answer: ChannelRun;
    try {
      answer = readRun(await response.json());
    } catch {
      throw new Error(lost);
    }
    const entry = { id: answer.id, title: [names[chosen.platform], chosen.label, chosen.target, chosen.profile, media.map(item => item.name).join(', ')].join(' · '),
      types: media.map(item => item.type) };
    await mutate(runPath(answer.id), answer, { revalidate: false });
    sessionStorage.setItem(startedKey, JSON.stringify(entry));
    setStarted(entry);
  });

  const fire=()=>{
    if (!checked || busy || waiting || !channel || !target || (due && ticket!==stamp)) return;
    setDue(0); setWhen(''); void show(channel.id,target)
  }
  useEffect(()=>{
    if(!due)return
    if(!checked||ticket!==stamp){setDue(0);return}
    const timer=setTimeout(()=>{
      if(Date.now()-due>60000){setDue(0);setProblem('Zaman aşımı. Yeniden onaylayın.');return}
      fire()
    },Math.max(0,due-Date.now()))
    return ()=>clearTimeout(timer)
  },[due,checked,ticket,stamp,busy,waiting])
  return <>
    <h3 className="font-semibold">{launch?'Instagram · Yayın kapalı':'Preview a post for a Postiz channel'}</h3>
    <p>Shows one image, one video or both in the composer of the real site in your Chrome, checks the preview and discards it. Only Instagram is supported, and you approve each
      preview on {cloud ? 'your' : 'this'} Mac. It never continues, shares, schedules, saves a draft or switches accounts. The site can read the files as soon as they are added.</p>
    <label className="flex flex-col gap-1">Postiz channel
      <select className={field} value={channel ? channelId : ''} disabled={busy} onChange={event => {
        setChannelId(event.target.value);
        setKey('');
      }}>
        <option value="">{channels.length ? 'Select a channel' : 'No active channel for these sites'}</option>
        {channels.map(item => <option key={item.id} value={item.id}>{names[platformOf(item)!]} · {item.name}{item.display && ' · ' + item.display}</option>)}
      </select>
    </label>
    <label className="flex flex-col gap-1">Chrome profile for this channel
      <select className={field} value={profile} disabled={busy} onChange={event => {
        setProfile(event.target.value);
        setKey('');
      }}>
        <option value="">Select a profile</option>
        {profiles.map(item => <option key={item}>{item}</option>)}
      </select>
    </label>
    {channel && profile && <label className="flex flex-col gap-1">Account in this profile
      <select className={field} value={target ? key : ''} disabled={busy} onChange={event => setKey(event.target.value)}>
        <option value="">{targets.length ? 'Select an account' : cloud ? 'This channel is not listed for this profile' : 'No current account was read. Refresh ' + names[platform!] + ' in this profile first'}</option>
        {targets.map(item => <option key={item.key} value={item.key}>{item.label} · {item.target}</option>)}
      </select>
    </label>}
    {target && <span className="break-all">Selected: <strong>{target.label}</strong> · {target.target} on {names[target.platform]} in profile {target.profile}. {identity === 'UNPROVEN' ? runReasons.CHANNEL_UNPROVEN : identities[identity]}</span>}
    <label className="flex flex-col gap-1">One PNG image, one MP4 video or both for this channel, 5 MB together
      <input type="file" multiple accept="image/png,video/mp4" disabled={busy || media.length > 1} onChange={event => {
        const files = Array.from(event.target.files ?? []);
        // Emptied, so the same file can be chosen again after it was removed.
        event.target.value = '';
        void add(files);
      }} />
    </label>
    {media.length > 0 && <ol className="flex flex-col gap-2">
      {media.map((item, index) => <li key={item.name} className="flex flex-col gap-1 rounded border p-3">
        <LocalPreview item={item} />
        <span className="break-all">{index + 1}. {item.name} · {item.size} bytes</span>
        {item.type === 'video/mp4' && !item.colors && <em>No two clearly different colours were found, so Browser Harness will not be able to prove that this video plays.</em>}
        <button className={button + ' self-start'} aria-label={'Remove ' + item.name} disabled={busy} onClick={() => setMedia(media.filter(other => other !== item))}>Remove</button>
      </li>)}
    </ol>}
    <label className="flex gap-2">
      <input type="checkbox" checked={checked} disabled={busy || !stamp} onChange={event => setCheckedFor(event.target.checked ? stamp : '')} />
      I compared the channel, the account and these files
    </label>
    {launch && <>
      <label>Açıklama ve etiketler<textarea className={field} value={caption} maxLength={2200} disabled={busy||!!due} onChange={e=>setCaption(e.target.value)} /></label>
      <small>{caption.length}/2200 · Metin yalnızca panelde önizlenir. Instagram’a aktarılmaz.</small>
      <pre style={{whiteSpace:'pre-wrap'}}>{caption}</pre>
      <label>Yerel önizleme zamanı<input type="datetime-local" step="1" value={when} disabled={busy||!!due} onChange={e=>setWhen(e.target.value)} /></label>
      <small>Sekmeyi açık tutun. Kapatılırsa zamanlama iptal edilir. Yayın kuyruğuna eklenmez.</small>
      {due ? <div role="status">Bekliyor · {new Date(due).toLocaleString('tr-TR')} <button type="button" onClick={()=>setDue(0)}>İptal</button></div> :
      <div className="flex gap-3">
      <button type="button" className={button} disabled={busy||!checked||waiting} onClick={fire}>Şimdi Paylaş · Yalnızca önizle</button>
      <button type="button" className={button} disabled={busy||!checked||waiting||!when} onClick={()=>{
       const at=new Date(when).getTime()
       if(!Number.isFinite(at)||at<=Date.now()||at>Date.now()+86400000){setProblem('Önümüzdeki 24 saat içinde bir zaman seçin.');return}
       setTicket(stamp);setDue(at)
      }}>Önizlemeyi zamanla</button></div>}
    </>}
    {problem && <p role="alert">{problem}</p>}
    {!launch && <button className={button + ' self-start'} disabled={busy || !checked || waiting} onClick={() => void show(channel!.id, target!)}>Show preview only</button>}
    {started && <ChannelRunStatus started={started} cloud={cloud} dismiss={() => {
      sessionStorage.removeItem(startedKey);
      setStarted(undefined);
    }} />}
  </>;
};

const ListedChannelPreview: FC<ChannelPreviewProps> = props => {
  const { data: list } = useIntegrationList();
  return <ChannelPreviewSection {...props} list={list as Channel[] | undefined} />;
};

// The panel of a server. It knows only the channels that the owner listed there, and loads no other list.
export const CloudPreviewComponent: FC<{ channels: CloudChannel[]; test: boolean; launch?: boolean }> = ({ channels, test,launch }) => {
  const [step, setStep] = useState('');
  const act = async (label: string, operation: () => Promise<void>) => {
    setStep(label);
    await operation().finally(() => setStep(''));
  };
  const list = channels.filter((item, index) => channels.findIndex(other => other.id === item.id) === index).map(({ id, name, account }): Channel =>
    ({ id, name, identifier: 'instagram', internalId: '', display: account, disabled: false, inBetweenSteps: false, refreshNeeded: false }));
  const targets = channels.map(({ id, profile, account, target }): PreviewTarget =>
    ({ key: JSON.stringify([id, profile, target]), channel: id, profile, platform: 'instagram', label: '@' + account, handle: account, target, last: '', state: 'SEEN' }));
  return <section className="flex flex-col gap-4">
    {test && <p>Test mode. Only a test bridge without Chrome is accepted, and every account is fictional.</p>}
    {!channels.length && <p role="alert">No channel can be previewed. The list on this server, the active Instagram channel and its name must agree.</p>}
    <div role="status">{step}</div>
    <ChannelPreviewSection data={{ platforms: ['instagram'], targets }} list={list} profiles={[...new Set(channels.map(item => item.profile))]} busy={Boolean(step)} act={act} cloud launch={launch} />
  </section>;
};

const ComposerSection: FC<{ data: Inventory; busy: boolean;
  prepare: (target: Target, files: File[]) => Promise<void>; clear: (item: Preparation) => void }> = ({ data, busy, prepare, clear }) => {
  const [key, setKey] = useState('');
  // The tick and the files belong to one read of one target.
  const [checkedFor, setCheckedFor] = useState('');
  const [picked, setPicked] = useState<{ stamp: string; files: File[] }>({ stamp: '', files: [] });
  const target = data.targets.find(item => item.key === key && item.preparable);
  const stamp = target ? target.key + target.last : '';
  const checked = Boolean(stamp) && checkedFor === stamp;
  const files = picked.stamp === stamp ? picked.files : [];
  const test = data.composer === 'test';
  const select = (value: string) => {
    setKey(value);
    setCheckedFor('');
    setPicked({ stamp: '', files: [] });
  };
  return <>
    <h3 className="font-semibold">Prepare a post for a target</h3>
    <p>{test
      ? 'Attaches your files in the test composer on this computer. All accounts there are fictional.'
      : 'Opens the page of the target you choose in its Chrome profile. No file is given to these sites.'} It never publishes, schedules, saves a draft or switches accounts.</p>
    <label className="flex flex-col gap-1">Target
      <select className={field} value={target ? key : ''} disabled={busy} onChange={event => select(event.target.value)}>
        <option value="">{data.targets.some(item => item.preparable) ? 'Select a target' : 'No target was read in the last 15 minutes'}</option>
        {data.targets.filter(item => item.preparable).map(item => <option key={item.key} value={item.key}>
          {names[item.platform]} · {item.label} · {item.target} · {item.profile}</option>)}
      </select>
    </label>
    {target && <div className="flex flex-col gap-2">
      <span className="break-all">Selected: <strong>{target.label}</strong> · {target.target} on {names[target.platform]} in profile {target.profile}</span>
      {test && <label className="flex flex-col gap-1">Images or videos for this target
        <input key={stamp} type="file" multiple accept="image/png,image/jpeg,video/mp4" disabled={busy} onChange={event => setPicked({ stamp, files: Array.from(event.target.files ?? []) })} />
      </label>}
      <label className="flex gap-2">
        <input type="checkbox" checked={checked} disabled={busy} onChange={event => setCheckedFor(event.target.checked ? stamp : '')} />
        I compared this id and chose this target
      </label>
      <button className={button + ' self-start'} disabled={busy || !checked || (test && !files.length)}
        onClick={() => {
          select('');
          void prepare(target, test ? files : []);
        }}>{test ? 'Attach in the test composer' : 'Open target page'}</button>
    </div>}
    <ul className="flex flex-col gap-2">
      {data.preparations.map(item => <li key={item.id} className="flex flex-col gap-1 rounded border p-3">
        <span className="break-all">{item.at} · {names[item.platform]} · <strong>{item.label}</strong> · {item.target} · {item.profile}
          {item.files.length > 0 && ' · ' + item.files.join(', ')}</span>
        <span>{item.status === 'RUNNING' ? 'Running, or interrupted.' : ''} {outcomes[item.reason] ?? 'Harness refused the files: ' + item.reason}</span>
        {item.tab === 'OPEN' && <span>The tab may still be open in Chrome.</span>}
        <button className={button + ' self-start'} disabled={busy} onClick={() => clear(item)}>I reviewed this, clear it</button>
      </li>)}
    </ul>
  </>;
};

export const InventoryComponent: FC<{ profiles: string[] }> = ({ profiles }) => {
  const request = useFetch();
  const { data, error: loadError, mutate } = useInventory();
  const [step, setStep] = useState('');
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [aliases, setAliases] = useState('');
  const [draftId, setDraftId] = useState('');
  const [key, setKey] = useState('');
  const [expand, setExpand] = useState('');
  const busy = Boolean(step);

  async function send(path: string, body: object) {
    const response = await request('/harness724/' + path, { method: 'POST', body: JSON.stringify(body) });
    if (!response.ok) {
      const { message } = await response.json().catch(() => ({ message: '' }));
      throw new Error(errors[message] ?? 'The request could not be completed. Reload the page to check the inventory.');
    }
    await mutate(await response.json(), { revalidate: false });
  }
  async function act(label: string, operation: () => Promise<void>) {
    setStep(label);
    setError('');
    try {
      await operation();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The request could not be completed.');
    } finally {
      setStep('');
    }
  }
  const refresh = (lists: { profile: string; platform: string; expand?: boolean }[]) => act('Reading…', async () => {
    const failed: string[] = [];
    // One list at a time keeps a single background tab open.
    for (const [index, list] of lists.entries()) {
      setStep(`Reading ${names[list.platform]} in ${list.profile} (${index + 1} of ${lists.length})…`);
      await send('inventory/refresh', list).catch(failure => failed.push(`${list.profile}, ${names[list.platform]}: ${failure.message}`));
    }
    if (failed.length) throw new Error(failed.join(' '));
  });
  const prepare = (target: Target, files: File[]) => act('Preparing the target in Chrome…', async () => send('compose',
    { key: target.key, target: target.target, checked: true, files: await Promise.all(files.map(hashed)) }));
  const preview = (entry: { platform: string; profile: string; handle: string }, file: File) => act('Opening the preview in Chrome…', async () => send('compose/preview',
    { ...entry, checked: true, files: [await hashed(file)] }));
  const clear = (item: Preparation) => {
    void act('Saving the review…', () => send('compose/clear', { id: item.id, reviewed: item.reason }));
  };
  const addBrand = (value: string, other: string[]) => act('Saving the brand…', async () => {
    await send('inventory/brands', { name: value, aliases: other });
    setName('');
    setAliases('');
  });
  const decide = (target: string, brand: string, decision: 'confirm' | 'reject', checked: boolean) => {
    void act('Saving the decision…', () => send('inventory/decide', { key: target, brand, decision, checked }));
  };

  if (loadError) return <p role="alert">The account inventory is unavailable.</p>;
  if (!data) return <p>Loading the account inventory…</p>;
  // Saved lists stay visible while their Chrome profile is disconnected.
  const shown = [...new Set([...profiles, ...data.scans.map(scan => scan.profile)])];
  const brandName = (id: string | null) => data.brands.find(item => item.id === id)?.name;
  const draft = data.drafts.find(item => item.id === draftId);
  const association = data.associations.find(item => item.draft === draftId);
  const associated = association && data.targets.find(item => item.key === association.key);
  const choices = data.targets.filter(item => draft && item.platform === draft.platform && item.brand && item.state === 'SEEN');

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">Managed accounts</h2>
      <p>Reads the account lists each Chrome profile can see. It never switches accounts or publishes, and presses nothing unless you ask for the full list below. A confirmed brand gives no permission to post.</p>
      {error && <p role="alert">{error}</p>}
      <div role="status">{step}</div>
      <button className={button + ' self-start'} disabled={busy || !profiles.length}
        onClick={() => void refresh(profiles.flatMap(profile => data.platforms.map(platform => ({ profile, platform }))))}>Refresh all profiles</button>

      <h3 className="font-semibold">Brands</h3>
      {data.brands.length > 0 && <ul className="flex flex-col gap-1">
        {data.brands.map(brand => {
          const own = data.targets.filter(item => item.brand === brand.id);
          return <li key={brand.id}><strong>{brand.name}</strong>
            {brand.aliases.length > 0 && ` (also ${brand.aliases.join(', ')})`}: {own.length
              ? own.map(item => `${names[item.platform]} ${item.label} in ${item.profile}`).join(' · ') : 'no confirmed account'}</li>;
        })}
      </ul>}
      {data.groups.map(group => <div key={group.name} className="flex flex-wrap items-center gap-3">
        <span>{group.count} accounts look like “{group.name}” on {group.platforms.map(item => names[item]).join(', ')}.</span>
        <button className={button} disabled={busy} onClick={() => void addBrand(group.name, [])}>Create brand to review</button>
      </div>)}
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        void addBrand(name, aliases.split(',').map(item => item.trim()).filter(Boolean));
      }}>
        <label className="flex flex-col gap-1">Brand name
          <input className={field} value={name} maxLength={100} disabled={busy} onChange={event => setName(event.target.value)} /></label>
        <label className="flex flex-col gap-1">Other names, separated by commas
          <input className={field} value={aliases} disabled={busy} onChange={event => setAliases(event.target.value)} /></label>
        <button className={button} disabled={busy || !name.trim()}>Save brand</button>
      </form>

      {shown.map(profile => <div key={profile} className="flex flex-col gap-3">
        <h3 className="font-semibold">Profile {profile}</h3>
        {data.platforms.map(platform => {
          const scan = data.scans.find(item => item.profile === profile && item.platform === platform);
          const targets = data.targets.filter(item => item.profile === profile && item.platform === platform);
          return <details key={platform} open={targets.length > 0} className="flex flex-col gap-2">
            <summary>{names[platform]}: {scan ? countOf(scan) : 'Not read yet'}</summary>
            <div className="flex flex-col gap-2 p-2">
              {scan && <span>Last attempt {scan.attempted}{scan.succeeded && scan.succeeded !== scan.attempted && ` · last successful read ${scan.succeeded}`}</span>}
              {scan?.gaps.map(gap => <span key={gap}>{gapMessages[gap] ?? gap}</span>)}
              {data.expandable.includes(platform) && <label className="flex gap-2">
                <input type="checkbox" checked={expand === profile} disabled={busy} onChange={event => setExpand(event.target.checked ? profile : '')} />
                For the next refresh, press “Show all (20)” once to read the full list
              </label>}
              <button className={button + ' self-start'} disabled={busy || !profiles.includes(profile)}
                onClick={() => void refresh([{ profile, platform, ...(data.expandable.includes(platform) && expand === profile ? { expand: true } : {}) }])
                  .then(() => setExpand(''))}>Refresh {names[platform]}</button>
              <ul className="flex flex-col gap-2">
                {targets.map(target => <TargetRow key={target.key} target={target} brands={data.brands} busy={busy} decide={decide} />)}
              </ul>
            </div>
          </details>;
        })}
      </div>)}

      {data.enterable.length > 0 && <PreviewSection data={data} busy={busy} profiles={profiles} preview={preview} />}
      {data.composer && <ListedChannelPreview data={data} busy={busy} profiles={profiles} act={act} />}
      {data.composer && <ComposerSection data={data} busy={busy} prepare={prepare} clear={clear} />}

      <h3 className="font-semibold">Intended target of a draft</h3>
      <p>Saves where a draft is meant to go. It opens no page and sends nothing.</p>
      <label className="flex flex-col gap-1">Draft for a managed account
        <select className={field} value={draftId} disabled={busy} onChange={event => {
          setDraftId(event.target.value);
          setKey('');
        }}>
          <option value="">{data.drafts.length ? 'Select a draft' : 'No eligible drafts'}</option>
          {data.drafts.map(item => <option key={item.id} value={item.id}>{item.name} · {names[item.platform]} · {item.updatedAt} · {item.id}</option>)}
        </select>
      </label>
      {draft && <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Confirmed target" className={field} value={key} disabled={busy} onChange={event => setKey(event.target.value)}>
          <option value="">{choices.length ? 'Select a confirmed target' : 'No confirmed target on this platform'}</option>
          {choices.map(item => <option key={item.key} value={item.key}>{brandName(item.brand)} · {item.label} · {item.target} · {item.profile}</option>)}
        </select>
        <button className={button} disabled={busy || !key} onClick={() => void act('Saving the target…',
          () => send(encodeURIComponent(draft.id) + '/target', { key, revision: draft.updatedAt }))}>Save target</button>
      </div>}
      {association && associated && <span>
        Saved target: {associated.label} · {associated.target} in {associated.profile}. {association.problem
          ? problems[association.problem] : identities[association.identity]} Not authorized to publish.
      </span>}
    </section>
  );
};
