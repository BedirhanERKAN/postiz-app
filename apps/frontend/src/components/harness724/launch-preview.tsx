'use client';

import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { CloudPreviewComponent } from './inventory.component';
import type { CloudChannel } from './inventory.component';
import { TargetsComponent } from './targets.component';
import type { FinalTarget } from './targets.component';

type Options = { mode: string; channels: CloudChannel[]; targets?: FinalTarget[]; test?: boolean };

const useLaunchOptions = () => {
  const request = useFetch();
  const load = useCallback(async (path: string): Promise<Options> => {
    const response = await request(path);
    const options = response.ok ? await response.json() : undefined;
    if (options?.mode !== 'cloud' || !Array.isArray(options.channels)) throw new Error('Preview unavailable');
    return options;
  }, [request]);
  return useSWR('/harness724', load, { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false });
};

export default function LaunchPreview() {
  const { data: options, error } = useLaunchOptions();
  return <section className="flex flex-col gap-[24px] p-[16px]" aria-label="Yayın öncesi önizleme">
    {error ? <p role="alert">Tarayıcı bağlantısı doğrulanamadı.</p> : !options ? <p>Hedefler yükleniyor…</p> : <>
      {options.targets && <TargetsComponent targets={options.targets} test={options.test === true} />}
      <CloudPreviewComponent channels={options.channels} test={options.test === true} />
    </>}
  </section>;
}
