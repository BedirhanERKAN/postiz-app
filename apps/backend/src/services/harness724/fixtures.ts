// Generated black 16×16, one-frame H.264 sample and a 1×1 PNG.
export const fixtures = new Map([
  ['harness724:pixel.png', {
    type: 'image/png',
    bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgYGAAAAAEAAGjChXjAAAAAElFTkSuQmCC', 'base64'),
  }],
  ['harness724:clip.mp4', {
    type: 'video/mp4',
    bytes: Buffer.from(
      'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMUbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAA' +
      'AAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAA' +
      'Aj90cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAA' +
      'AAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAG3bWRpYQAAACBtZGhk' +
      'AAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABYm1p' +
      'bmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAASJzdGJsAAAAvnN0c2QA' +
      'AAAAAAAAAQAAAK5hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2Mi4xMS4xMDAgbGli' +
      'eDI2NAAAAAAAAAAAAAAAGP//AAAANGF2Y0MBZAAK/+EAF2dkAAqs2V7ARAAAAwAEAAADAAg8SJZYAQAGaOvjyyLA/fj4AAAAABBw' +
      'YXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAABW4AAAAAAAAABhzdHRzAAAAAAAAAAEAAAABAABAAAAAABxzdHNjAAAAAAAAAAEAAAAB' +
      'AAAAAQAAAAEAAAAUc3RzegAAAAAAAAK3AAAAAQAAABRzdGNvAAAAAAAAAAEAAANEAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRs' +
      'cgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAAACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2Mi4zLjEwMAAAAAhm' +
      'cmVlAAACv21kYXQAAAKfBgX//5vcRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY1IC0gSC4yNjQvTVBFRy00IEFWQyBjb2Rl' +
      'YyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFj' +
      'PTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDow' +
      'LjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0y' +
      'MSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRf' +
      'dGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAg' +
      'YmZyYW1lcz0zIGJfcHlyYW1pZD0yIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWln' +
      'aHRwPTIga2V5aW50PTI1MCBrZXlpbnRfbWluPTEgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCBy' +
      'Yz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAg' +
      'YXE9MToxLjAwAIAAAAAQZYiEABX//vfJ78Cm69vfgQ==',
      'base64'
    ),
  }],
]);

// Clips whose colours are known, by SHA-256. Harness proves that a video plays only by colours it was told to expect.
export const clipColors = new Map([
  // The green and blue test clip of Browser Assistants 1.3.0.
  ['520a15295fb96c9af4d088e90c6efa1fab336017f5abd8ea317609c0ced9ecb2', ['#209f40', '#2040c0']],
]);

// Fictional brands. The same ones appear under different spellings on purpose.
const brands = ['Örnek Kahve', 'Kurgu Çiçekçilik', 'Işıltı Örnek Optik', 'Hayali Fırın', 'Deneme Şubesi 1', 'Deneme Şubesi 2',
  'Düş Kitabevi', 'Masal Oyuncak', 'Sahte Güneş Turizm'];
const plain = (name: string) => name.normalize('NFKD').toLowerCase().replace(/ı/g, 'i').replace(/[^a-z0-9]/g, '');
// The 20 fictional companies behind "Tümünü göster (20)". Two share a name and differ in address.
export const companies = [...brands, 'Örnek Kahve', ...Array.from({ length: 10 }, (_, index) => 'Kurgu Şirket ' + (index + 1))]
  .map((name, index) => ({ name, slug: plain(name) + (index === brands.length ? '-2' : '') }));
export const fictional = { brands, plain };
type FixtureItem = { ref?: string; role: string; name: string; href?: string; type?: string };
const link = (name: string, href: string): FixtureItem => ({ role: 'link', name, href });
const button = (name: string): FixtureItem => ({ role: 'button', name });

// Synthetic account pages in the shape Harness snapshots use. Not copies of a real page.
export function socialPage(profile: string, address: string, expanded = false): { url: string; lines: string[]; elements: FixtureItem[] } | undefined {
  const first = profile === 'Synthetic A';
  const { origin } = new URL(address);
  switch (address) {
    case 'https://www.facebook.com/pages/?category=your_pages':
      if (!first) return { url: origin + '/login/?next=pages', lines: ['Log in'], elements: [button('Log in')] };
      // The sidebar repeats the first four pages under a numeric address. The last two have an address name.
      return { url: address,
        lines: ['Sayfalar', ...brands.slice(0, 4), 'Yeni Sayfa oluştur', 'Yönettiğin Sayfalar',
          ...brands.flatMap(name => [name, '2 bildirim', 'Gönderi oluştur']), 'Önerilen Sayfalar', 'Örnek Öneri', 'Takip Et'],
        elements: [...brands.slice(0, 4).map((name, index) => link(name, origin + '/' + (900000000001 + index))), button('Yeni Sayfa oluştur'),
          ...brands.flatMap((name, index) => [
            link(name, origin + (index < 7 ? '/profile.php?id=' + (900000000001 + index) : '/kurgu.' + plain(name))), button('Gönderi oluştur')]),
          link('Örnek Öneri', origin + '/ornekoneri')] };
    case 'https://www.youtube.com/channel_switcher': {
      const names = first ? [...brands, ...Array.from({ length: 13 }, (_, index) => 'Kurgu Kanal ' + (index + 1))] : ['ORNEK KAHVE TV', 'Kurgu Cicekcilik'];
      return { url: origin + '/account', elements: [button('Kanal oluştur'), ...names.map(name => button(name + ' @' + plain(name)))],
        lines: ['Tüm kanallar', 'Kanallarınızı arayın', 'Kanal oluştur',
          ...names.flatMap((name, index) => [name, '@' + plain(name), index % 2 ? '13 abone' : 'Abone yok'])] };
    }
    case 'https://www.linkedin.com/feed/':
      if (!first) return { url: address, lines: ["You don't have permission to view this page"], elements: [] };
      return { url: origin + '/feed/foryou/',
        lines: ['Yönet', ...brands.slice(0, 4), 'Tümünü göster (20)', 'Advertise on LinkedIn', 'Örnek Akış Sayfası', 'Kurgu gönderi',
          ...(expanded ? ['Yönet (20)', ...companies.map(item => item.name)] : [])],
        elements: [...brands.slice(0, 4).map(name => link(name, origin + '/company/' + plain(name) + '/')),
          { ...button('Tümünü göster (20)'), ref: 'expand' }, link('Örnek Akış Sayfası', origin + '/company/ornek-akis/'),
          ...(expanded ? [{ role: 'dialog', name: 'Yönet (20)' },
            ...companies.map(item => link(item.name, origin + '/company/' + item.slug + '/'))] : [])] };
    case 'https://www.instagram.com/':
      return { url: address, lines: ['Kurgu akış'],
        elements: [link('akis.yazari', origin + '/akis.yazari/'), link('Profile', origin + (first ? '/ornekkahve/' : '/kurgu.cicekcilik/'))] };
    case 'https://www.tiktok.com/':
      return { url: address, lines: ['Kurgu akış'],
        elements: [link('akis.yazari', origin + '/@akis.yazari'), link('Profil', origin + (first ? '/@ornekkahve' : '/@kurgucicek'))] };
  }
  return undefined;
}
