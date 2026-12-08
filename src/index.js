export { Room } from './room.js';

// ตัดตัวที่อ่านสับสนออก (0/O, 1/I)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHABET[b % ALPHABET.length]).join('');

const error = (status, message) => Response.json({ error: message }, { status });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode();
        const res = await env.ROOMS.getByName(code).fetch('https://room/create', {
          method: 'POST',
          body: JSON.stringify({ code, title: body?.title }),
        });
        if (res.status !== 409) return res;
      }
      return error(503, 'สร้างห้องไม่สำเร็จ ลองอีกครั้ง');
    }

    const match = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{6})(\/.*)?$/);
    if (match) {
      const code = match[1].toUpperCase();
      const target = new URL(`https://room${match[2] ?? '/'}`);
      if (target.pathname === '/create') return error(404, 'ไม่พบคำสั่งนี้');
      return env.ROOMS.getByName(code).fetch(new Request(target, request));
    }

    return error(404, 'ไม่พบหน้านี้');
  },
};
