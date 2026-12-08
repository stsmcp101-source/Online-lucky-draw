// กติกาจับฉลากทั้งหมด เป็นฟังก์ชันล้วน ไม่ผูกกับ Cloudflare

const DEFAULT_COUNTDOWN = 5; // วินาที
export const ROOM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// ชื่อ, จำนวนชิ้น, เป็นรางวัลใหญ่หรือไม่ (รวม 49 ชิ้น)
const DEFAULT_PRIZES = [
  ['ที่ชงกาแฟ Simplus', 1, true],
  ['หม้อไฟฟ้า Otto', 1, true],
  ['หม้อไฟฟ้า Simplus', 1, true],
  ['Power bank', 2],
  ['หัวชาร์จ baseus 45W', 5],
  ['กระเป๋าสะพายไหล่', 5],
  ['ผ้าเช็ดตัว ขุนแสน Soft Touch', 5],
  ['ถุงเท้าข้อสั้น', 5],
  ['สายชาร์จ', 5],
  ['หมวก camping', 8],
  ['ชุดกรรไกรตัดเล็บ', 5],
  ['เข็มขัด', 6],
];
const DEFAULT_CAPACITY = 49;
const HISTORY_DEPTH = 20;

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
    capacity: DEFAULT_CAPACITY,
    prizes: DEFAULT_PRIZES.map(([name, qty, grand = false]) => ({ name, qty, grand })),
    consolation: 'รางวัลปลอบใจ',
    countdown: DEFAULT_COUNTDOWN,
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
  return list.map((p) => {
    const prize = {
      name: text(p?.name, 80, 'ชื่อรางวัล'),
      qty: integer(p?.qty, 1, 500, 'จำนวนรางวัล'),
      grand: Boolean(p?.grand),
    };
    if (p?.image) {
      if (!/^[a-f0-9]{32}$/.test(p.image)) fail(400, 'รูปรางวัลไม่ถูกต้อง');
      prize.image = p.image;
    }
    return prize;
  });
}

export function updateConfig(room, patch, now) {
  requireOpen(room, now);
  // ตรวจให้ครบก่อนแล้วค่อยเปลี่ยน เพื่อไม่ให้ค่าถูกแก้ครึ่งๆ กลางๆ
  const next = {};
  if (patch.title !== undefined) next.title = text(patch.title, 60, 'ชื่องาน');
  if (patch.consolation !== undefined) next.consolation = text(patch.consolation, 80, 'ข้อความปลอบใจ');
  if (patch.prizes !== undefined) next.prizes = parsePrizes(patch.prizes);
  if (patch.countdown !== undefined) next.countdown = integer(patch.countdown, 3, 60, 'เวลานับถอยหลัง');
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

// ประวัติว่าใครเคยได้อะไร จำทั้งจากเครื่องและจากชื่อ (เก็บชื่อรางวัลเป็นเลขลำดับให้ข้อมูลเล็ก)
const historyKeys = (player) => [`d:${player.deviceId}`, `n:${player.name.toLowerCase()}`];

function alreadyHad(room, player, depth) {
  const { names = [], seen = {} } = room.history ?? {};
  return new Set(historyKeys(player).flatMap((key) => (seen[key] ?? []).slice(-depth)).map((i) => names[i]));
}

function remember(room) {
  room.history ??= { names: [], seen: {} };
  const { names, seen } = room.history;
  for (const player of room.players) {
    let index = names.indexOf(player.prize.name);
    if (index < 0) index = names.push(player.prize.name) - 1;
    for (const key of historyKeys(player)) seen[key] = [...(seen[key] ?? []), index].slice(-HISTORY_DEPTH);
  }
}

/** รางวัลที่จะออกในรอบนี้ ชิ้นต่อคน: รางวัลใหญ่มาก่อน ที่เหลือสุ่มจากรางวัลเล็ก */
function drawPool(room, size) {
  const expand = (grand) => shuffle(room.prizes
    .filter((p) => p.grand === grand)
    .flatMap((p) => Array.from({ length: p.qty }, () => ({ name: p.name, grand, ...(p.image && { image: p.image }) }))));
  const pool = [...expand(true), ...expand(false)].slice(0, size);
  while (pool.length < size) pool.push({ name: room.consolation, grand: false });
  return shuffle(pool);
}

/** จับคู่ให้คนได้ของซ้ำน้อยที่สุด ใช้เมื่อสุ่มตรงๆ แล้วยังเลี่ยงไม่ได้ */
function bestMatch(banned, pool) {
  const stock = new Map();
  for (const prize of pool) stock.set(prize.name, [...(stock.get(prize.name) ?? []), prize]);
  const holders = new Map([...stock.keys()].map((name) => [name, []]));

  const place = (person, visited) => {
    for (const name of shuffle([...stock.keys()])) {
      if (visited.has(name) || banned[person].has(name)) continue;
      visited.add(name);
      const held = holders.get(name);
      if (held.length < stock.get(name).length) {
        held.push(person);
        return true;
      }
      // ของหมด: ลองย้ายคนที่ถืออยู่ไปรับอย่างอื่น
      for (let i = 0; i < held.length; i++) {
        if (place(held[i], visited)) {
          held[i] = person;
          return true;
        }
      }
    }
    return false;
  };
  shuffle(banned.map((_, i) => i)).forEach((person) => place(person, new Set()));

  const result = new Array(banned.length).fill(null);
  const left = [];
  for (const [name, prizes] of stock) {
    holders.get(name).forEach((person, i) => { result[person] = prizes[i]; });
    left.push(...prizes.slice(holders.get(name).length));
  }
  shuffle(left);
  let repeats = 0;
  for (let i = 0; i < result.length; i++) {
    if (!result[i]) {
      result[i] = left.pop();
      repeats++;
    }
  }
  return { result, repeats };
}

function assignPrizes(room) {
  const size = room.players.length;
  let fallback;
  // พยายามไม่ให้ซ้ำกับทุกรอบก่อนหน้า ถ้าเป็นไปไม่ได้ อย่างน้อยต้องไม่ซ้ำกับรอบล่าสุด
  for (const depth of [HISTORY_DEPTH, 1]) {
    const banned = room.players.map((player) => alreadyHad(room, player, depth));
    for (let attempt = 0; attempt < 100; attempt++) {
      const pool = drawPool(room, size);
      if (pool.every((prize, i) => !banned[i].has(prize.name))) return pool;
    }
    fallback = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const match = bestMatch(banned, drawPool(room, size));
      if (match.repeats === 0) return match.result;
      if (!fallback || match.repeats < fallback.repeats) fallback = match;
    }
  }
  return fallback.result;
}

export function startReveal(room, now) {
  requireOpen(room, now);
  if (!room.players.length) fail(409, 'ยังไม่มีคนรับตั๋ว');

  const prizes = assignPrizes(room);
  room.players.forEach((player, i) => { player.prize = prizes[i]; });
  remember(room);
  room.revealAt = now + (room.countdown ?? DEFAULT_COUNTDOWN) * 1000;
}

export function newRound(room) {
  room.players = [];
  room.revealAt = null;
}

export function view(room, now, { hostKey, token, deviceId } = {}) {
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
      countdown: room.countdown ?? DEFAULT_COUNTDOWN,
      players: room.players.map(publicPlayer),
    };
  }
  // รหัสเครื่องช่วยให้คนที่สแกน QR ใหม่ (หลังเปลี่ยนรหัสห้อง) เห็นตั๋วเดิมได้เลย
  const me = (token && room.players.find((p) => p.token === token))
    || (deviceId && room.players.find((p) => p.deviceId === deviceId));
  return { ...base, role: 'player', me: me ? publicPlayer(me) : null };
}
