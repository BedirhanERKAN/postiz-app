import { open } from 'node:fs/promises';
import sharp from 'sharp';

type Box = { type: string; start: number; end: number };
type Read = (offset: number, length: number) => Promise<Buffer>;
const maxIndex = 32 * 1024 * 1024;

// Lists the MP4 boxes in a range. They must fill it exactly, so a cut file is refused.
async function boxes(read: Read, start: number, end: number) {
  const found: Box[] = [];
  for (let offset = start; offset < end;) {
    const header = await read(offset, Math.min(16, end - offset));
    if (header.length < 8 || found.length >= 10000) throw new Error('MEDIA_INVALID');
    let size = header.readUInt32BE(0);
    let body = offset + 8;
    if (size === 1 && header.length === 16) {
      size = Number(header.readBigUInt64BE(8));
      body = offset + 16;
    } else if (size === 0) size = end - offset;
    if (offset + size < body || offset + size > end) throw new Error('MEDIA_INVALID');
    found.push({ type: header.toString('latin1', 4, 8), start: body, end: offset + size });
    offset += size;
  }
  return found;
}

// Checks structure and that every video chunk points into media data. It does not decode video.
async function checkVideo(read: Read, size: number) {
  const top = await boxes(read, 0, size);
  const data = top.filter(box => box.type === 'mdat');
  const moov = top.filter(box => box.type === 'moov');
  if (top[0]?.type !== 'ftyp' || moov.length !== 1 || moov[0].end - moov[0].start > maxIndex) throw new Error('MEDIA_INVALID');
  const index = await read(moov[0].start, moov[0].end - moov[0].start);
  const local: Read = async (offset, length) => index.subarray(offset, offset + length);
  const child = async (parent: Box, type: string) =>
    (await boxes(local, parent.start, parent.end)).find(box => box.type === type);
  let videos = 0;
  for (const track of (await boxes(local, 0, index.length)).filter(box => box.type === 'trak')) {
    const mdia = await child(track, 'mdia');
    const handler = mdia && await child(mdia, 'hdlr');
    if (!handler || index.toString('latin1', handler.start + 8, handler.start + 12) !== 'vide') continue;
    const minf = await child(mdia, 'minf');
    const table = minf && await child(minf, 'stbl');
    const offsets = table && (await child(table, 'stco') ?? await child(table, 'co64'));
    if (!offsets) throw new Error('MEDIA_INVALID');
    const width = await child(table, 'stco') ? 4 : 8;
    const count = offsets.end - offsets.start >= 8 ? index.readUInt32BE(offsets.start + 4) : 0;
    if (!count || offsets.start + 8 + count * width > offsets.end) throw new Error('MEDIA_INVALID');
    for (let entry = 0; entry < count; entry++) {
      const at = offsets.start + 8 + entry * width;
      const position = width === 4 ? index.readUInt32BE(at) : Number(index.readBigUInt64BE(at));
      if (!data.some(box => position >= box.start && position < box.end)) throw new Error('MEDIA_INVALID');
    }
    videos++;
  }
  if (!videos) throw new Error('MEDIA_INVALID');
}

// Looks past the signature: images are decoded in full, MP4 files are checked box by box.
export async function validateMedia(type: string, source: Buffer | string) {
  try {
    if (type !== 'video/mp4') {
      const { format } = await sharp(source).metadata();
      if ('image/' + format !== type) throw new Error('MEDIA_INVALID');
      await sharp(source).stats();
    } else if (typeof source === 'string') {
      const file = await open(source, 'r');
      try {
        const read: Read = async (offset, length) => {
          const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, offset);
          return buffer.subarray(0, bytesRead);
        };
        await checkVideo(read, (await file.stat()).size);
      } finally {
        await file.close();
      }
    } else {
      await checkVideo(async (offset, length) => source.subarray(offset, offset + length), source.length);
    }
  } catch {
    throw new Error('MEDIA_INVALID');
  }
}
