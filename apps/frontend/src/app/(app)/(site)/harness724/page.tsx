'use client';

import { useEffect, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

type Options = {
  drafts: { id: string; updatedAt: string; integration: { name: string; providerIdentifier: string } }[];
  profiles: string[];
};
type Run = {
  status: 'REVIEW' | 'HANDOFF' | 'VERIFIED_SYNTHETIC';
  reason: string;
  received: number;
  total: number;
  permalink?: string;
};

const messages: Record<string, string> = {
  EVIDENCE_MATCHED: 'Synthetic account, permalink and post evidence verified.',
  OUTCOME_PENDING: 'Outcome uncertain. Review the saved evidence before taking another action.',
  PROFILE_ACCOUNT_OR_TAB_UNVERIFIED: 'The profile, account or tab could not be verified. An operator must check the binding.',
  PROVIDER_UPLOAD_UNAVAILABLE: 'The provider could not authorize upload. An operator must take over.',
  MEDIA_OR_PROVIDER_UNSUPPORTED: 'This draft needs an operator to handle unsupported media or provider requirements.',
};

export default function Harness724Page() {
  const request = useFetch();
  const [options, setOptions] = useState<Options>();
  const [draftId, setDraftId] = useState('');
  const [profile, setProfile] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingRun, setLoadingRun] = useState(false);
  const [error, setError] = useState('');
  const draft = options?.drafts.find(item => item.id === draftId);
  const path = '/harness724/' + encodeURIComponent(draftId);

  useEffect(() => {
    const controller = new AbortController();
    request('/harness724', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const data: Options = await response.json();
      if (!controller.signal.aborted) setOptions(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Offline Harness 724 is unavailable for this workspace.');
    });
    return () => controller.abort();
  }, [request]);

  useEffect(() => {
    if (!draftId) return;
    const controller = new AbortController();
    const update = async () => {
      try {
        const response = await request(path, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setRun(data.run);
      } catch {
        if (!controller.signal.aborted && !busy) setError('Draft status is unavailable.');
      } finally {
        if (!controller.signal.aborted) setLoadingRun(false);
      }
    };
    void update();
    const interval = busy ? setInterval(update, 500) : undefined;
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [busy, draftId, path, request]);

  async function action(review: boolean) {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await request(path + (review ? '/review' : ''), {
        method: 'POST',
        body: JSON.stringify(review ? {} : { profile, revision: draft.updatedAt }),
      });
      if (!response.ok) {
        setError(response.status === 409
          ? 'The draft changed or already has a reservation. Reload the page to inspect it.'
          : 'The rehearsal request could not be completed. Check the draft status.');
        return;
      }
      setRun((await response.json()).run);
    } catch {
      setError('The response was interrupted. Check the recorded outcome.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-5 p-6">
      <h1 className="text-2xl font-semibold">Browser Harness 724</h1>
      <p>Offline rehearsal with synthetic profiles and media. Live pilot is disabled.</p>
      {error && <p role="alert">{error}</p>}
      {options && <section className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          Draft
          <select className="rounded border bg-transparent p-2" value={draftId} disabled={busy}
            onChange={event => {
              setRun(null);
              setError('');
              setLoadingRun(Boolean(event.target.value));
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
        </label>
        <div className="flex gap-3">
          <button className="rounded border px-3 py-2 disabled:opacity-50"
            disabled={!draft || !profile || busy || loadingRun || Boolean(run)}
            onClick={() => void action(false)}>Run rehearsal</button>
          {run?.status === 'REVIEW' && <button className="rounded border px-3 py-2 disabled:opacity-50"
            disabled={busy} onClick={() => void action(true)}>Review evidence</button>}
        </div>
        <div role="status" className="flex flex-col gap-2">
          {busy && <span>Checking rehearsal outcome…</span>}
          {run && <>
            <span>{messages[run.reason] ?? run.status}</span>
            {run.total > 0 && <>
              <progress aria-label="Media transfer" value={run.received} max={run.total} />
              <span>{run.received} / {run.total} bytes transferred</span>
            </>}
            {run.permalink && <span className="break-all">{run.permalink}</span>}
          </>}
        </div>
      </section>}
    </main>
  );
}
