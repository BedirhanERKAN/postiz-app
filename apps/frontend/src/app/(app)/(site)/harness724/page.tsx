'use client';

import { useCallback, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { CloudPreviewComponent, InventoryComponent } from '@gitroom/frontend/components/harness724/inventory.component';
import type { CloudChannel } from '@gitroom/frontend/components/harness724/inventory.component';

type Options = {
  delivery?: boolean;
  mode: 'offline' | 'local' | 'cloud';
  drafts: { id: string; updatedAt: string; integration: { name: string; providerIdentifier: string } }[];
  profiles: string[];
  channels?: CloudChannel[];
  test?: boolean;
};
type Run = {
  status: 'REVIEW' | 'HANDOFF' | 'VERIFIED_SYNTHETIC';
  reason: string;
  received?: number;
  total?: number;
  permalink?: string;
  profile?: string;
  resettable: boolean;
  files?: { path: string; type: string; size: number; sha256: string }[];
  verification?: { account: string; media: string; permalink: string };
};

const messages: Record<string, string> = {
  EVIDENCE_MATCHED: 'Synthetic account, permalink and post evidence verified.',
  OUTCOME_PENDING: 'Outcome uncertain. Review the saved evidence before taking another action.',
  PROFILE_ACCOUNT_OR_TAB_UNVERIFIED: 'The profile, account or tab could not be verified. An operator must check the binding.',
  PROVIDER_UPLOAD_UNAVAILABLE: 'The provider could not authorize upload. An operator must take over.',
  MEDIA_OR_PROVIDER_UNSUPPORTED: 'This draft needs an operator to handle unsupported media or provider requirements.',
  NATIVE_FILE_REQUIRED: 'The page is open in the selected Chrome profile. Browser Harness cannot choose files, so attach the files below in Chrome yourself, then check the account and post by hand.',
  TAB_OUTCOME_UNCERTAIN: 'The browser did not confirm the tab. It may already be open. Check Chrome before doing anything else. This draft will not run again.',
  TAB_UNVERIFIED: 'The tab did not match the selected profile or site. Check Chrome before continuing by hand.',
  SITE_POLICY_DENIED: 'The Browser Harness site rules refused this page for the selected profile. A tab may still have opened, so check Chrome. The rule stays in force.',
};

type Ticket = { id:string; due:number; provider:string; state:string };
const DeliveryStatus = () => {
  const request = useFetch();
  const {data,error} = useSWR<Ticket[]>('/harness724/delivery724',async(path:string)=>{
    const response=await request(path);
    if(!response.ok) throw Error('delivery');
    return response.json();
  }, {refreshInterval:5000,shouldRetryOnError:false});
  const labels:Record<string,string> = {
    WAITING:'Sırasını bekliyor', CLAIMED:'Hazırlanıyor', CHECKING:'Mac onayı veya önizleme sonucu bekleniyor',
    MEDIA_CONFIRMED:'Medya önizlendi. Metin gönderilmedi.', REVIEW:'Elle kontrol gerekli. Otomatik tekrar yok.',
    ADAPTER_REQUIRED:'Tarayıcı desteği veya uygun medya eksik'
  };
  return <section aria-label="Önizleme kuyruğu">
    <h2>Önizleme kuyruğu · Yayın kapalı</h2>
    <p>Metin ve etiketler yalnızca kuyrukta. Hesap ve medya onayı Mac üzerinden yapılır.</p>
    {error ? <p>Durum alınamadı</p> : data?.map(row=><p key={row.id}>
      {new Date(row.due).toLocaleString('tr-TR')} · {row.provider} · {row.id.slice(0,8)} · {labels[row.state] || row.state}
    </p>)}
  </section>;
};
const settings = { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false };

const useHarnessOptions = () => {
  const request = useFetch();
  const load = useCallback(async (path: string): Promise<Options> => {
    const response = await request(path);
    if (!response.ok) throw new Error('Harness 724 unavailable');
    return response.json();
  }, [request]);
  return useSWR('/harness724', load, settings);
};

const useHarnessRun = (path: string | null, busy: boolean) => {
  const request = useFetch();
  const load = useCallback(async (url: string): Promise<Run | null> => {
    const response = await request(url);
    if (!response.ok) throw new Error('Draft status unavailable');
    return (await response.json()).run;
  }, [request]);
  return useSWR(path, load, { ...settings,
    // An uncertain outcome can still settle after the response was lost.
    refreshInterval: run => busy ? 500 : run?.status === 'REVIEW' ? 5000 : 0 });
};

class TransferError extends Error {}

export default function Harness724Page() {
  const request = useFetch();
  const [draftId, setDraftId] = useState('');
  const [profile, setProfile] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [checked, setChecked] = useState(false);
  const [step, setStep] = useState('');
  const [actionError, setActionError] = useState('');
  const busy = Boolean(step);
  const path = '/harness724/' + encodeURIComponent(draftId);
  const { data: options, error: optionsError } = useHarnessOptions();
  const { data: run, error: runError, isLoading: loadingRun, mutate } = useHarnessRun(draftId ? path : null, busy);
  const draft = options?.drafts.find(item => item.id === draftId);
  const local = options?.mode === 'local';
  const cloud = options?.mode === 'cloud';
  const error = actionError || (optionsError && 'Harness 724 is unavailable for this workspace.') ||
    (runError && !busy && 'Draft status is unavailable.');

  // Hash in the browser so the backend can prove it received the selected bytes.
  async function transfer(file: File) {
    const bytes = await file.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    const sha256 = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    const query = new URLSearchParams({ type: file.type, size: String(bytes.byteLength), sha256 });
    const response = await request(path + '/media?' + query, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes,
    });
    if (!response.ok) {
      const { message } = await response.json().catch(() => ({ message: '' }));
      throw new TransferError(file.name + ' was not accepted. ' + (message === 'MEDIA_LIMIT'
        ? 'This draft already keeps 20 files. Move its handoff folder away first.'
        : response.status === 400 ? 'Use a PNG, JPEG or MP4 file up to 256 MB.' : 'Reload the page to check the draft.'));
    }
    return sha256;
  }

  async function action(review: boolean) {
    if (!draft || busy) return;
    setStep('Checking the outcome…');
    setActionError('');
    try {
      const hashes: string[] = [];
      for (const [index, file] of (local ? files : []).entries()) {
        setStep(`Transferring file ${index + 1} of ${files.length}…`);
        hashes.push(await transfer(file));
      }
      if (local) setStep('Opening the page in Chrome…');
      const response = await request(path + (review ? '/review' : ''), {
        method: 'POST',
        body: JSON.stringify(review ? {} : { profile, revision: draft.updatedAt, ...(local ? { files: hashes } : {}) }),
      });
      if (response.ok) {
        await mutate((await response.json()).run, { revalidate: false });
        return;
      }
      void mutate();
      setActionError({
        400: 'Select one different, accepted file for each media item in the draft.',
        409: 'The draft changed or already has a reservation. Reload the page to inspect it.',
      }[response.status] ?? 'The request could not be completed. Check the draft status.');
    } catch (failure) {
      void mutate();
      setActionError(failure instanceof TransferError
        ? failure.message : 'The response was interrupted. Check the recorded outcome.');
    } finally {
      setStep('');
    }
  }

  async function reset() {
    if (!run || busy) return;
    setStep('Resetting…');
    setActionError('');
    try {
      const response = await request(path + '/reset', { method: 'POST', body: JSON.stringify({ reviewed: run.reason }) });
      if (!response.ok) throw new Error('Reset refused');
      await mutate(null, { revalidate: false });
    } catch {
      void mutate();
      setActionError('The run was not reset. Check the recorded outcome.');
    } finally {
      setChecked(false);
      setStep('');
    }
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-5 p-6">
      <h1 className="text-2xl font-semibold">Browser Harness 724</h1>
      <p>{cloud
        ? 'Shows a preview in Chrome on your own Mac, which collects the request from this server itself. It never publishes.'
        : local
        ? 'Opens the provider page in your own Chrome and prepares your files for you to attach. It never publishes.'
        : 'Offline rehearsal with synthetic profiles and media. Live pilot is disabled.'}</p>
      {error && <p role="alert">{error}</p>}
      {options && !cloud && <section className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          Draft
          <select className="rounded border bg-transparent p-2" value={draftId} disabled={busy}
            onChange={event => {
              setActionError('');
              setFiles([]);
              setChecked(false);
              setDraftId(event.target.value);
            }}>
            <option value="">{options.drafts.length ? 'Select a draft' : 'No eligible drafts'}</option>
            {options.drafts.map(item => (
              <option key={item.id} value={item.id}>
                {item.integration.name} · {item.integration.providerIdentifier} · {item.updatedAt} · {item.id}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Harness profile
          <select className="rounded border bg-transparent p-2" value={profile} disabled={busy}
            onChange={event => setProfile(event.target.value)}>
            <option value="">Select a profile</option>
            {options.profiles.map(name => <option key={name}>{name}</option>)}
          </select>
          {!options.profiles.length && <span>No Chrome profile is connected to Browser Harness. Saved outcomes stay available.</span>}
        </label>
        {local && !run && <label className="flex flex-col gap-1">
          Media files from this Mac. Put them in the draft's order.
          <input key={draftId} type="file" multiple accept="image/png,image/jpeg,video/mp4" disabled={!draft || busy}
            onChange={event => setFiles(Array.from(event.target.files ?? []))} />
        </label>}
        {local && !run && files.map((file, index) => <div key={index} className="flex items-center gap-3">
          <span className="break-all">{index + 1}. {file.name} · {file.size} bytes</span>
          {index > 0 && <button className="rounded border px-2 disabled:opacity-50" disabled={busy}
            onClick={() => setFiles([...files.slice(0, index - 1), file, files[index - 1], ...files.slice(index + 1)])}>
            Move up</button>}
        </div>)}
        <div className="flex gap-3">
          <button className="rounded border px-3 py-2 disabled:opacity-50"
            disabled={!draft || !profile || busy || loadingRun || Boolean(runError || run) || (local && !files.length)}
            onClick={() => void action(false)}>{local ? 'Prepare handoff' : 'Run rehearsal'}</button>
          {!local && run?.status === 'REVIEW' && <button className="rounded border px-3 py-2 disabled:opacity-50"
            disabled={busy} onClick={() => void action(true)}>Review evidence</button>}
        </div>
        <div role="status" className="flex flex-col gap-2">
          {busy && <span>{step}</span>}
          {run && <>
            {!busy && <span>{messages[run.reason] ?? run.status}</span>}
            {Boolean(run.total) && <>
              <progress aria-label="Media transfer" value={run.received} max={run.total} />
              <span>{run.received} / {run.total} bytes transferred</span>
            </>}
            {run.files && <ol className="flex list-decimal flex-col gap-1 pl-5">
              {run.files.map(file => <li key={file.sha256} className="break-all">
                {file.path}<br />SHA-256 {file.sha256} · {file.size} bytes
              </li>)}
            </ol>}
            {run.verification && <span>
              Expected channel: {draft?.integration.name} in profile {run.profile}. Account: {run.verification.account}.
              Attached media: {run.verification.media}. Permalink: {run.verification.permalink}.
            </span>}
            {run.resettable && <div className="flex flex-col items-start gap-2">
              <label className="flex gap-2">
                <input type="checkbox" checked={checked} disabled={busy} onChange={event => setChecked(event.target.checked)} />
                {local ? 'I checked Chrome and nothing from this run was posted.' : 'I reviewed this outcome.'}
              </label>
              <button className="rounded border px-3 py-2 disabled:opacity-50" disabled={!checked || busy}
                onClick={() => void reset()}>Reset this draft</button>
            </div>}
            {run.permalink && <span className="break-all">{run.permalink}</span>}
          </>}
        </div>
      </section>}
      {options && !cloud && <InventoryComponent profiles={options.profiles} />}
      {cloud && options?.delivery && <DeliveryStatus />}
      {cloud && <CloudPreviewComponent channels={options.channels ?? []} test={options.test === true} />}
    </main>
  );
}
