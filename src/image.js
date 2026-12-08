import { DrawError } from './draw.js';

export const MAX_IMAGE_BYTES = 300_000;
export const MAX_IMAGES = 150;

/** ดูชนิดจากเนื้อไฟล์จริง ไม่เชื่อ Content-Type ที่ส่งมา (ไม่รับ SVG เพราะรันสคริปต์ได้) */
function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  const ascii = (from, to) => String.fromCharCode(...b.subarray(from, to));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function readImage(request) {
  const tooBig = () => new DrawError(413, 'รูปใหญ่เกินไป');
  if (Number(request.headers.get('Content-Length')) > MAX_IMAGE_BYTES) throw tooBig();
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw tooBig();
  const type = sniff(bytes);
  if (!type) throw new DrawError(415, 'ใช้ได้เฉพาะรูป JPG, PNG หรือ WebP');
  return { type, bytes };
}
