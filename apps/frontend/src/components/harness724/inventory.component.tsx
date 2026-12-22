'use client';

import { FC, useCallback, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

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

const hashed = async (file: File) => ({ name: file.name, type: file.type, size: file.size,
  sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, '0')).join('') });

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
