'use client';

import { FC, useCallback, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { countLength } from '@gitroom/helpers/utils/count.length';
import { LocalPreview, readMedia } from './inventory.component';
import type { Media } from './inventory.component';

export type FinalTarget = { platform: string; text: number; title?: number; audience?: boolean; media: 'optional' | 'required'; types: string[];
  channels: { id: string; name: string; profile: string; account: string; target: string }[] };
type Job = { id: string; batch: string; due: number; platform: string; target: string; profile: string; text: string; title: string; files: string[];
  state: string; reason: string | null; draft: string | null; publishLocked: true };
// What one platform gets. Without its own text it takes the shared one.
type Choice = { on?: boolean; channel?: string; text?: string; media?: string };

const names: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X', youtube: 'YouTube', tiktok: 'TikTok' };
type Support = { version: string | null; gateway: boolean | null; extension: boolean | null; composeGateway: boolean | null; composeExtension: boolean | null; reason: string | null };
const kinds: Record<string, string> = { 'image/png': 'Görsel', 'video/mp4': 'Video' };
const states: Record<string, string> = {
  WAITING: 'Zamanını bekliyor', CLAIMED: 'Hazırlanıyor', CHECKING: 'Mac onayı bekleniyor veya tarayıcıda açılıyor',
  FINAL_SHOWN: 'Son ekran görüldü ve kapatıldı. Yayınlanmadı.', REFUSED: 'Durduruldu. Siteye içerik verilmedi.', REVIEW: 'Sonuç kanıtlanamadı. Chrome’a bakın. Otomatik tekrar yok.',
  ADAPTER_REQUIRED: 'Bu platformun tarayıcı adaptörü henüz yok.', EXPIRED: 'Zamanı geçti ve başlatılmadı. Yeniden onaylayın.', CANCELLED: 'İptal edildi.',
};
const reasons: Record<string, string> = {
  BRIDGE_NOT_RUNNING: 'Mac bağlı değil veya köprü çalışmıyor.', PREPARATION_OPEN: 'Başka bir önizleme açık.', BRIDGE_MODE: 'Mac tarafındaki köprü bu sunucunun kipinde değil.',
  FINAL_NOT_PERMITTED: 'Mac köprüsü son ekran pilotu kipinde başlatılmadı.', APPROVAL_NOT_GIVEN: 'Pilot Mac üzerinde zamanında onaylanmadı.', APPROVAL_SCOPE: 'Onay bu hesap, dosya ve metinle eşleşmedi.', APPROVAL_EXPIRED: 'Pilot süresi doldu.', APPROVAL_REVOKED: 'Pilot izni Mac üzerinde geri alındı.', APPROVAL_OWNER_GONE: 'Mac üzerindeki onay penceresi kapandı, iş durduruldu.', MEDIA_PILOT_CLOSED: 'Dosyalı pilot kapalı. X ve LinkedIn yalnız metinle denenebilir.', ACCOUNT_LOCKED: 'Onaylanan hesap sayfada görülmedi, içerik verilmedi.', UPLOAD_NOT_PERMITTED: 'Browser Assistants bu dosya için izin görmüyor.', LEASE_END_UNVERIFIED: 'Pilot izninin kapandığı kanıtlanamadı. Mac üzerinde pilot-owner restore çalıştırın.', PUBLISH_LOCKED: 'Yayın kilidi bir düğmeyi durdurdu.',
  IDENTITY_MISMATCH: 'Tarayıcıda başka bir hesap açık.', LOGIN_REQUIRED: 'Tarayıcıda oturum açık değil.', FINAL_UNVERIFIED: 'Son ekran veya metin kanıtlanamadı.', INTERRUPTED: 'Başlatma yarıda kesildi.',
  FINAL_SUPPORT_UNKNOWN: 'Mac tarafının son ekran desteği henüz doğrulanamadı.', HARNESS_VERSION: 'Browser Assistants sürümü okunamadı veya eklenti sürümü uyuşmuyor.',
  FINAL_GATEWAY_MISSING: 'Browser Assistants gateway son ekranı doğrulama desteğini bildirmiyor.', FINAL_EXTENSION_MISSING: 'Bu Chrome profilindeki eklenti son ekranı doğrulama desteğini bildirmiyor.',
  COMPOSE_GATEWAY_MISSING: 'Browser Assistants gateway dosyalı gönderi hazırlama desteğini bildirmiyor. Son ekranı doğrulamak yazma yetkisi vermez.',
  COMPOSE_EXTENSION_MISSING: 'Bu Chrome profilindeki eklenti dosyalı gönderi hazırlama desteğini bildirmiyor. Son ekranı doğrulamak yazma yetkisi vermez.', LEASE_PURPOSE: 'İzin gönderi hazırlamak için verilmemiş.',
  LEASE_OTHER_SESSION: 'İzin başka bir oturuma ait.', TEXT_CHANGED: 'Metin onaylanandan farklı.',
  LINK_LOST: 'Mac bağlantısı koptu.', TARGET_NOT_ALLOWED: 'Mac bu hedefe izin vermiyor.', TARGET_UNCONFIRMED: 'Kanal, profil ve hesap izinli listede eşleşmiyor.', CHANNEL_UNKNOWN: 'Postiz kanalı artık etkin değil.',
  TEXT_TOO_LONG: 'Metin veya başlık sınırı aşıyor.', TITLE_REQUIRED: 'Başlık gerekli.', AUDIENCE_REQUIRED: 'Videonun çocuklara özel olup olmadığını belirtin.', MEDIA_REQUIRED: 'Medya veya metin eksik.', MEDIA_UNSUPPORTED: 'Bu platform seçilen dosyayı almıyor.',
  TIME_INVALID: 'Önümüzdeki 30 gün içinde bir zaman seçin.', SCHEDULE_FULL: 'Çok fazla önizleme bekliyor. Önce bazılarını iptal edin.', CANCEL_REFUSED: 'Bu iş artık iptal edilemez.',
  UPLOAD_UNCERTAIN: 'Dosyanın siteye ulaşıp ulaşmadığı bilinmiyor.', TAB_LEFT_OPEN: 'Sekme açık kalmış olabilir.', CANCELLED_BY_PANEL: 'Panelden durduruldu.', CANCELLED_BY_OWNER: 'Mac tarafında durduruldu.',
  MEDIA_LIMIT: 'Sunucudaki medya klasörü dolu.', MEDIA_INVALID: 'Dosya okunamadı veya sınırı aşıyor.', BATCH_DIFFERENT: 'İçerik değişti. Yeniden onaylayın.',
};
const active = (job: Job) => ['WAITING', 'CLAIMED', 'CHECKING'].includes(job.state);

const box = 'flex flex-col gap-[8px] rounded-[8px] border border-newTableBorder bg-newBgColorInner p-[16px]';
const field = 'w-full rounded-[8px] border border-newTableBorder bg-newBgColorInner p-[8px] text-textColor';
const button = 'self-start rounded-[8px] border border-newTableBorder px-[16px] py-[8px] disabled:opacity-50';

const useFinalJobs = () => {
  const request = useFetch();
  const load = useCallback(async (path: string): Promise<Job[]> => {
    const response = await request(path);
    if (!response.ok) throw new Error('Jobs unavailable');
    return response.json();
  }, [request]);
  return useSWR('/harness724/final724', load, { shouldRetryOnError: false, refreshInterval: jobs => jobs?.some(active) ? 2000 : 15000 });
};

const useFinalSupport = () => {
  const request = useFetch();
  const load = useCallback(async (path: string): Promise<Record<string, Support>> => {
    const response = await request(path);
    if (!response.ok) throw new Error('Support unavailable');
    return response.json();
  }, [request]);
  return useSWR('/harness724/final724/ready', load, { shouldRetryOnError: false, refreshInterval: 5000 });
};
const answers = (value?: boolean | null) => value === true ? 'var' : value === false ? 'yok' : 'doğrulanamadı';

const JobList: FC<{ jobs: Job[]; busy: boolean; cancel: (id: string) => void }> = ({ jobs, busy, cancel }) => (
  <ul className="flex flex-col gap-[8px]" aria-label="Önizleme işleri">
    {jobs.map(job => <li key={job.id} className={box}>
      <span className="break-all"><strong>{names[job.platform]}</strong> · {job.target} · {job.profile} · {new Date(job.due).toLocaleString('tr-TR')}</span>
      <span>{states[job.state] ?? job.state}</span>
      {job.reason && <span>{reasons[job.reason] ?? 'Neden: ' + job.reason}</span>}
      {job.draft === 'POSSIBLE' && <span>Site otomatik bir test taslağı saklamış olabilir.</span>}
      {['WAITING', 'CHECKING'].includes(job.state) && <button type="button" className={button} disabled={busy} onClick={() => cancel(job.id)}>İptal et</button>}
    </li>)}
  </ul>
);

// One post for up to six targets, shown on the last screen before publishing. The time is kept on the server, so this tab may be closed.
export const TargetsComponent: FC<{ targets: FinalTarget[]; test: boolean }> = ({ targets, test }) => {
  const request = useFetch();
  const { data: jobs, error: jobsError, mutate } = useFinalJobs();
  const { data: support, error: supportError, mutate: askSupport } = useFinalSupport();
  // An answer that is missing or could not be read is no yes.
  const closed = (profile: string, now = supportError ? undefined : support) => now?.[profile] ? now[profile].reason : 'FINAL_SUPPORT_UNKNOWN';
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [kids, setKids] = useState('');
  const [media, setMedia] = useState<Media[]>([]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [when, setWhen] = useState('');
  const [checkedFor, setCheckedFor] = useState('');
  const [batch, setBatch] = useState('');
  const [step, setStep] = useState('');
  const [problem, setProblem] = useState('');
  const busy = Boolean(step);
  const change = (platform: string, value: Choice) => setChoices(all => ({ ...all, [platform]: { ...all[platform], ...value } }));

  const rows = targets.map(target => {
    const choice = choices[target.platform] ?? {};
    const channel = target.channels.find(item => item.id === choice.channel) ?? (target.channels.length === 1 ? target.channels[0] : undefined);
    const own = choice.text ?? text;
    const usable = media.filter(item => target.types.includes(item.type));
    const file = choice.media === 'none' ? undefined : usable.find(item => item.type === choice.media) ?? usable[0];
    const length = countLength(target.platform, own);
    const missing = !channel ? 'Hesap seçin.' : length > target.text ? 'Metin çok uzun.' : target.title && !title.trim() ? 'Başlık gerekli.' : target.audience && !kids ? 'Çocuklara özel mi, belirtin.'
      : !file && target.media === 'required' ? (target.types.length === 1 ? 'Video gerekli.' : 'Medya gerekli.') : !file && !own.trim() ? 'Metin veya medya gerekli.'
      : file && closed(channel.profile) ? 'Dosya gönderilmez. ' + (reasons[closed(channel.profile)!] ?? closed(channel.profile)) : '';
    return { target, choice, channel, own, usable, file, length, missing, on: Boolean(choice.on) && target.channels.length > 0 };
  });
  const chosen = rows.filter(row => row.on);
  const ready = chosen.length > 0 && chosen.every(row => !row.missing);
  const posts = ready ? chosen.map(({ target, channel, own, file }) => ({ integration: channel!.id, platform: target.platform, profile: channel!.profile, target: channel!.target,
    text: own, title: target.title ? title : '', kids: target.audience ? kids === 'yes' : null, files: file ? [{ name: file.name, type: file.type, size: file.size, sha256: file.sha256 }] : [] })) : [];
  // The tick covers exactly these targets, texts, files and this time.
  const stamp = ready ? JSON.stringify([posts, when]) : '';
  const checked = Boolean(stamp) && checkedFor === stamp;
  if (checkedFor && !checked) setCheckedFor('');

  const attempt = async (label: string, operation: () => Promise<void>) => {
    setStep(label);
    setProblem('');
    await operation().catch(failure => setProblem(failure instanceof Error ? failure.message : 'İstek tamamlanamadı.')).finally(() => setStep(''));
  };
  const refusal = async (response: Response) => {
    const { message } = await response.json().catch(() => ({ message: '' }));
    return new Error(reasons[message] ?? 'İstek kabul edilmedi. Hiçbir önizleme başlatılmadı.');
  };
  const add = (files: File[]) => attempt('Dosyalar okunuyor…', async () => {
    const next = [...media];
    try {
      for (const file of files) next.push(await readMedia(file, next));
    } finally {
      setMedia(next);
    }
  });
  const send = (at: string | null) => attempt('Gönderiliyor…', async () => {
    if (at && !(Date.parse(at) > Date.now())) throw new Error(reasons.TIME_INVALID);
    // Asked once more right before the transfer. The server refuses it as well.
    const profiles = [...new Set(posts.filter(post => post.files.length).map(post => post.profile))];
    if (profiles.length) {
      const now = await askSupport().catch(() => undefined), code = profiles.map(profile => closed(profile, now)).find(Boolean);
      if (code) throw new Error('Dosya gönderilmedi. ' + (reasons[code] ?? code));
    }
    const used = media.filter(item => posts.some(post => post.files.some(file => file.sha256 === item.sha256)));
    for (const { bytes, name, type, size, sha256 } of used) {
      const response = await request('/harness724/preview130/media?' + new URLSearchParams({ name, type, size: String(size), sha256, final: profiles.join('\n') }), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes,
      });
      if (!response.ok) throw await refusal(response);
    }
    const response: Response = await request('/harness724/final724', { method: 'POST', body: JSON.stringify({ batch, at, posts }) })
      .catch((): never => { throw new Error('Yanıt alınamadı. Aynı onayla yeniden basmak ikinci bir iş oluşturmaz.'); });
    if (!response.ok) throw await refusal(response);
    setCheckedFor('');
    await mutate();
  });
  const cancel = (id: string): void => void attempt('İptal ediliyor…', async () => {
    const response = await request('/harness724/final724/cancel', { method: 'POST', body: JSON.stringify({ id }) });
    if (!response.ok) throw await refusal(response);
    await mutate();
  });

  return <section aria-label="Altı hedef" className="flex flex-col gap-[16px] text-textColor">
    <h2 className="text-[20px] font-semibold">Yayın öncesi son ekran</h2>
    <p role="note" className={box}>Yayın kilidi açık. Seçilen gönderi tarayıcıda son paylaşım ekranına kadar hazırlanır, gösterilir ve kapatılır. Paylaşma, zamanlama ve kaydetme düğmelerine basılmaz.
      {test && ' Test kipi: hesaplar ve siteler kurgusaldır.'}</p>
    <label className="flex flex-col gap-[4px]">Ortak metin ve etiketler
      <textarea className={field} rows={4} value={text} disabled={busy} onChange={event => setText(event.target.value)} /></label>
    <label className="flex flex-col gap-[4px]">Video başlığı (YouTube)
      <input className={field} value={title} maxLength={100} disabled={busy} onChange={event => setTitle(event.target.value)} /></label>
    <label className="flex flex-col gap-[4px]">YouTube için: video çocuklara özel mi?
      <select className={field} value={kids} disabled={busy} onChange={event => setKids(event.target.value)}>
        <option value="">Seçin</option>
        <option value="no">Hayır, çocuklara özel değil</option>
        <option value="yes">Evet, çocuklara özel</option>
      </select></label>
    <label className="flex flex-col gap-[4px]">Bir PNG görsel, bir MP4 video veya ikisi. Toplam 5 MB
      <input type="file" multiple accept="image/png,video/mp4" disabled={busy || media.length > 1} onChange={event => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        void add(files);
      }} /></label>
    {media.map(item => <div key={item.sha256} className={box}>
      <LocalPreview item={item} />
      <span className="break-all">{item.name} · {item.size} bayt</span>
      <button type="button" className={button} disabled={busy} aria-label={item.name + ' dosyasını kaldır'} onClick={() => setMedia(media.filter(other => other !== item))}>Kaldır</button>
    </div>)}
    <div className={box} aria-label="Dosya desteği">
      <strong>Dosyalı son ekran desteği</strong>
      {[...new Set(targets.flatMap(target => target.channels.map(item => item.profile)))].map(profile => {
        const now = supportError ? undefined : support?.[profile], code = closed(profile);
        return <span key={profile}>{profile} · Doğrulama (salt okuma): Gateway {answers(now?.gateway)}, Eklenti {answers(now?.extension)} · Hazırlama (dosya ve metin): Gateway {answers(now?.composeGateway)}, Eklenti {answers(now?.composeExtension)} · Sürüm: {now?.version ?? 'bilinmiyor'} · {code ? 'Kapalı. ' + (reasons[code] ?? code) : 'Hazır.'}</span>;
      })}
    </div>
    <div className="grid grid-cols-2 gap-[16px] mobile:grid-cols-1">
      {rows.map(({ target, choice, channel, own, usable, file, length, missing, on }) => <fieldset key={target.platform} className={box} aria-label={names[target.platform]}>
        <label className="flex gap-[8px]">
          <input type="checkbox" checked={on} disabled={busy || !target.channels.length} onChange={event => change(target.platform, { on: event.target.checked })} />
          <strong>{names[target.platform]}</strong>
        </label>
        {!target.channels.length && <span>İzinli listede doğrulanmış hesap yok.</span>}
        {on && <>
          <select className={field} aria-label={names[target.platform] + ' hesabı'} value={channel?.id ?? ''} disabled={busy} onChange={event => change(target.platform, { channel: event.target.value })}>
            <option value="">Hesap seçin</option>
            {target.channels.map(item => <option key={item.id} value={item.id}>{item.name} · {item.target} · {item.profile}</option>)}
          </select>
          <select className={field} aria-label={names[target.platform] + ' medyası'} value={file?.type ?? 'none'} disabled={busy} onChange={event => change(target.platform, { media: event.target.value })}>
            <option value="none">Medya yok</option>
            {usable.map(item => <option key={item.type} value={item.type}>{kinds[item.type]} · {item.name}</option>)}
          </select>
          <textarea className={field} rows={3} aria-label={names[target.platform] + ' metni'} value={own} disabled={busy} onChange={event => change(target.platform, { text: event.target.value })} />
          <span>{length}/{target.text}{choice.text !== undefined && choice.text !== text && ' · Bu platforma özel metin'}</span>
          {missing && <span role="alert">{missing}</span>}
        </>}
      </fieldset>)}
    </div>
    <label className="flex flex-col gap-[4px]">Önizleme zamanı
      <input type="datetime-local" step="1" className={field} value={when} disabled={busy} onChange={event => setWhen(event.target.value)} /></label>
    <span>Zaman sunucuda saklanır, sekmeyi kapatabilirsiniz. Zamanı gelen iş yalnız önizleme açar ve Postiz yayın kuyruğuna girmez.</span>
    <label className="flex gap-[8px]">
      <input type="checkbox" checked={checked} disabled={busy || !stamp} onChange={event => {
        setCheckedFor(event.target.checked ? stamp : '');
        // One tick is one batch, however often its button is pressed.
        if (event.target.checked) setBatch(crypto.randomUUID());
      }} />
      Hesapları, metinleri ve dosyaları karşılaştırdım
    </label>
    <div className="flex gap-[8px]">
      <button type="button" className={button} disabled={busy || !checked || Boolean(when)} onClick={() => void send(null)}>Şimdi son ekranı göster</button>
      <button type="button" className={button} disabled={busy || !checked || !when} onClick={() => void send(new Date(when).toISOString())}>Önizlemeyi zamanla</button>
    </div>
    <div role="status">{step}</div>
    {problem && <p role="alert">{problem}</p>}
    {jobsError && <p role="alert">İşlerin durumu okunamadı. Hiçbir şey tekrarlanmıyor.</p>}
    {jobs && jobs.length > 0 && <JobList jobs={jobs} busy={busy} cancel={cancel} />}
  </section>;
};
