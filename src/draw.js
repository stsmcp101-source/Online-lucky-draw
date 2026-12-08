// กติกาจับฉลากทั้งหมด เป็นฟังก์ชันล้วน ไม่ผูกกับ Cloudflare

export const COUNTDOWN_MS = 4000;
export const ROOM_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class DrawError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => {
  throw new DrawError(status, message);
};

function randomInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % max;
}

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const clean = (value) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

function text(value, max, label) {
  const out = clean(value);
  if (!out) fail(400, `กรุณาใส่${label}`);
  if ([...out].length > max) fail(400, `${label}ยาวเกิน ${max} ตัวอักษร`);
  return out;
}

function integer(value, min, max, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${label}ต้องอยู่ระหว่าง ${min}–${max}`);
  return n;
}

/** เทียบรหัสลับโดยใช้เวลาคงที่ ไม่ให้เดาจากเวลาตอบกลับได้ */
export function sameSecret(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string') return false;
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export function createRoom({ code, hostKey, title, now }) {
  return {
    code,
    hostKey,
    title: clean(title) ? text(title, 60, 'ชื่องาน') : 'จับฉลากของขวัญ',
    capacity: 50,
    prizes: [
      { name: 'รางวัลที่ 1', qty: 1, grand: true },
      { name: 'รางวัลที่ 2', qty: 1, grand: true },
      { name: 'รางวัลที่ 3', qty: 1, grand: true },
    ],
    consolation: 'รางวัลปลอบใจ',
    players: [],
    revealAt: null,
    nextId: 1,
    expiresAt: now + ROOM_TTL_MS,
  };
}

export function phase(room, now) {
  if (!room.revealAt) return 'open';
  return now < room.revealAt ? 'countdown' : 'revealed';
}

function requireOpen(room, now) {
  if (phase(room, now) !== 'open') fail(409, 'รอบนี้เปิดผลไปแล้ว');
}

export function join(room, { name, deviceId, now }) {
  const device = text(deviceId, 80, 'รหัสเครื่อง');
  const mine = room.players.find((p) => p.deviceId === device);
  if (mine) return { token: mine.token, number: mine.number };

  requireOpen(room, now);
  const display = text(name, 24, 'ชื่อ');
  const key = display.toLowerCase();
  if (room.players.some((p) => p.name.toLowerCase() === key)) {
    fail(409, 'มีคนใช้ชื่อนี้แล้ว ลองเติมนามสกุลหรือแผนก');
  }

  const taken = new Set(room.players.map((p) => p.number));
  const free = [];
  for (let n = 1; n <= room.capacity; n++) if (!taken.has(n)) free.push(n);
  if (!free.length) fail(409, 'ตั๋วหมดแล้ว');

  const player = {
    id: room.nextId++,
    token: crypto.randomUUID(),
    deviceId: device,
    name: display,
    number: free[randomInt(free.length)],
    prize: null,
  };
  room.players.push(player);
  return { token: player.token, number: player.number };
}

function parsePrizes(list) {
  if (!Array.isArray(list) || list.length > 100) fail(400, 'รายการรางวัลไม่ถูกต้อง');
  return list.map((p) => ({
    name: text(p?.name, 80, 'ชื่อรางวัล'),
    qty: integer(p?.qty, 1, 500, 'จำนวนรางวัล'),
    grand: Boolean(p?.grand),
  }));
}

export function updateConfig(room, patch, now) {
  requireOpen(room, now);
  // ตรวจให้ครบก่อนแล้วค่อยเปลี่ยน เพื่อไม่ให้ค่าถูกแก้ครึ่งๆ กลางๆ
  const next = {};
  if (patch.title !== undefined) next.title = text(patch.title, 60, 'ชื่องาน');
  if (patch.consolation !== undefined) next.consolation = text(patch.consolation, 80, 'ข้อความปลอบใจ');
  if (patch.prizes !== undefined) next.prizes = parsePrizes(patch.prizes);
  if (patch.capacity !== undefined) {
    next.capacity = integer(patch.capacity, 2, 500, 'จำนวนตั๋ว');
    const highest = Math.max(0, ...room.players.map((p) => p.number));
    if (next.capacity < highest) fail(409, `แจกเลข ${highest} ไปแล้ว ลดจำนวนตั๋วต่ำกว่านี้ไม่ได้`);
  }
  Object.assign(room, next);
}

export function removePlayer(room, id, now) {
  requireOpen(room, now);
  const index = room.players.findIndex((p) => p.id === Number(id));
  if (index < 0) fail(404, 'ไม่พบผู้เล่นคนนี้');
  room.players.splice(index, 1);
}

export function startReveal(room, now) {
  requireOpen(room, now);
  if (!room.players.length) fail(409, 'ยังไม่มีคนรับตั๋ว');

  // รางวัลใหญ่อยู่หัวแถว จึงออกครบก่อนเสมอ แล้วสุ่มว่าใครได้
  const ordered = [...room.prizes.filter((p) => p.grand), ...room.prizes.filter((p) => !p.grand)];
  const pool = ordered.flatMap((p) => Array.from({ length: p.qty }, () => ({ name: p.name, grand: p.grand })));
  shuffle(room.players).forEach((player, i) => {
    player.prize = pool[i] ?? { name: room.consolation, grand: false };
  });
  room.revealAt = now + COUNTDOWN_MS;
}

export function newRound(room) {
  room.players = [];
  room.revealAt = null;
}

export function view(room, now, { hostKey, token } = {}) {
  const current = phase(room, now);
  const show = current === 'revealed';
  const publicPlayer = (p) => ({
    id: p.id,
    number: p.number,
    name: p.name,
    ...(show && { prize: p.prize }),
  });
  const base = {
    code: room.code,
    title: room.title,
    capacity: room.capacity,
    count: room.players.length,
    phase: current,
    revealAt: room.revealAt,
    now,
  };

  if (sameSecret(hostKey, room.hostKey)) {
    return {
      ...base,
      role: 'host',
      prizes: room.prizes,
      consolation: room.consolation,
      players: room.players.map(publicPlayer),
    };
  }
  const me = token ? room.players.find((p) => p.token === token) : null;
  return { ...base, role: 'player', me: me ? publicPlayer(me) : null };
}
