// ของใช้ร่วมกันของทุกหน้า

export const $ = (selector, root = document) => root.querySelector(selector);

/** สร้าง element โดยใส่ข้อความผ่าน textContent เสมอ ชื่อผู้เล่นจึงแทรก HTML ไม่ได้ */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const memory = new Map();
export const store = {
  get(key) {
    try { return localStorage.getItem(key) ?? memory.get(key) ?? null; } catch { return memory.get(key) ?? null; }
  },
  set(key, value) {
    memory.set(key, value);
    try { localStorage.setItem(key, value); } catch { /* โหมดส่วนตัวบางเครื่องเขียนไม่ได้ */ }
  },
  remove(key) {
    memory.delete(key);
    try { localStorage.removeItem(key); } catch { /* เช่นเดียวกัน */ }
  },
};

export function deviceId() {
  let id = store.get('ld.device');
  if (!id) {
    // crypto.randomUUID ใช้ไม่ได้บน http ที่ไม่ใช่ localhost
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    store.set('ld.device', id);
  }
  return id;
}

export const roomCode = () =>
  (new URLSearchParams(location.search).get('r') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

export const pad = (n) => String(n).padStart(2, '0');

export function myRooms() {
  try { return JSON.parse(store.get('ld.rooms')) ?? []; } catch { return []; }
}

export function rememberRoom(code, title) {
  const rooms = [{ code, title }, ...myRooms().filter((r) => r.code !== code)].slice(0, 5);
  store.set('ld.rooms', JSON.stringify(rooms));
}

export const imageUrl = (code, id) => `/api/rooms/${code}/images/${id}`;

export async function api(path, { method = 'GET', body, key } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('ต่ออินเทอร์เน็ตไม่ได้ ลองอีกครั้ง');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data.error ?? 'ระบบขัดข้อง ลองอีกครั้ง'), { status: res.status });
  }
  return data;
}

/** กล่องยืนยันก่อนทำสิ่งที่ย้อนกลับไม่ได้ (หน้าที่เรียกต้องมี <dialog id="confirm">) */
export function ask(title, message, yes) {
  const dialog = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = message;
  $('#confirm-yes').textContent = yes;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

export function forgetRoom(code) {
  store.set('ld.rooms', JSON.stringify(myRooms().filter((r) => r.code !== code)));
  store.remove(`ld.host.${code}`);
}

let toastTimer;
export function toast(message) {
  let node = $('.toast');
  if (!node) {
    node = el('div', { className: 'toast', role: 'status' });
    document.body.append(node);
  }
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3000);
}

/** ช่องทางรับสถานะสด ต่อใหม่เองเมื่อหลุดหรือมือถือตื่นจากพักหน้าจอ */
export function liveRoom(code, { auth, onState, onGone, onMoved }) {
  let ws;
  let retry = 0;
  let timer;
  let lastHeard = 0;
  let stopped = false;
  const banner = el('div', { className: 'offline', hidden: true, textContent: 'หลุดการเชื่อมต่อ กำลังต่อใหม่…' });
  document.body.append(banner);

  const hello = () => ws.send(JSON.stringify({ type: 'hello', ...auth() }));

  function open() {
    clearTimeout(timer);
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null;
      ws.close();
    }
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${scheme}://${location.host}/api/rooms/${code}/ws`);
    lastHeard = Date.now();
    ws.onopen = () => {
      retry = 0;
      banner.hidden = true;
      hello();
    };
    ws.onmessage = (event) => {
      lastHeard = Date.now();
      if (event.data === 'pong') return;
      const state = JSON.parse(event.data);
      if (state.type === 'state') onState(state);
      if (state.type === 'moved') {
        stopped = true;
        banner.hidden = true;
        onMoved(state.code);
      }
    };
    ws.onclose = (event) => {
      if (stopped) return;
      if (event.code === 4004) {
        stopped = true;
        onGone();
        return;
      }
      banner.hidden = false;
      timer = setTimeout(open, Math.min(8000, 600 * 2 ** retry++));
      if (retry >= 2) checkGone();
    };
  }

  // เครื่องที่หลับอยู่ตอนห้องถูกลบ จะไม่ได้รับรหัสปิด ต้องถามเซิร์ฟเวอร์เอง
  async function checkGone() {
    const res = await fetch(`/api/rooms/${code}`).catch(() => null);
    if (res?.status !== 404 || stopped) return;
    stopped = true;
    clearTimeout(timer);
    banner.hidden = true;
    onGone();
  }

  setInterval(() => {
    if (stopped || ws.readyState !== WebSocket.OPEN) return;
    if (Date.now() - lastHeard > 45000) open();
    else ws.send('ping');
  }, 20000);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !stopped) open();
  });
  addEventListener('online', () => { if (!stopped) open(); });

  open();
  return {
    restart: open,
    resync() {
      if (ws.readyState === WebSocket.OPEN) hello();
      else open();
    },
  };
}

/* ---------- เสียง ---------- */
let audio;
let muted = store.get('ld.muted') === '1';

function context() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!audio && Ctx) audio = new Ctx();
  if (audio?.state === 'suspended') audio.resume().catch(() => {});
  return audio;
}
addEventListener('pointerdown', context, { once: true });

function tone(freq, duration, type = 'triangle', delay = 0) {
  const c = muted ? null : context();
  if (!c || c.state !== 'running') return;
  const at = c.currentTime + delay;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.001, at);
  gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
  osc.connect(gain).connect(c.destination);
  osc.start(at);
  osc.stop(at + duration + 0.02);
}

export const sound = {
  get muted() { return muted; },
  toggle() {
    muted = !muted;
    store.set('ld.muted', muted ? '1' : '0');
    return muted;
  },
  join: () => { tone(660, 0.1); tone(990, 0.16, 'triangle', 0.08); },
  tick: () => tone(392, 0.18, 'square'),
  fanfare: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i === 5 ? 0.7 : 0.18, 'triangle', i * 0.12)),
};

/* ---------- นับถอยหลังตามเวลาของเซิร์ฟเวอร์ ---------- */
let counting = null;

export function countdown(state, onOverdue) {
  if (state.phase !== 'countdown') {
    if (counting) {
      clearInterval(counting.timer);
      counting.node.remove();
      counting = null;
    }
    return;
  }
  if (counting) return;

  const endsAt = Date.now() + (state.revealAt - state.now);
  const number = el('strong');
  const node = el('div', { className: 'countdown' }, el('span', { textContent: 'เปิดฉลากพร้อมกัน' }), number);
  document.body.append(node);

  let shown = '';
  let asked = 0;
  const tick = () => {
    const left = endsAt - Date.now();
    const label = left > 3000 ? 'พร้อม!' : String(Math.max(1, Math.ceil(left / 1000)));
    if (label !== shown) {
      shown = label;
      number.textContent = label;
      number.className = label.length > 1 ? 'word' : '';
      void number.offsetWidth; // เริ่มแอนิเมชันใหม่
      number.classList.add('pop');
      sound.tick();
    }
    // ถ้าข้อความผลลัพธ์หายระหว่างทาง ให้ขอสถานะซ้ำ
    if (left < -1200 && Date.now() - asked > 2000) {
      asked = Date.now();
      onOverdue();
    }
  };
  counting = { node, timer: setInterval(tick, 80) };
  tick();
}

/* ---------- เศษกระดาษโปรย ---------- */
export function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = el('canvas', { className: 'confetti' });
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  document.body.append(canvas);
  const g = canvas.getContext('2d');
  const colors = ['#cf3a24', '#eda812', '#1f6b4c', '#1c2252', '#fffdf5'];
  const bits = Array.from({ length: 160 }, (_, i) => ({
    x: Math.random() * canvas.width,
    y: -Math.random() * canvas.height,
    vx: (Math.random() - 0.5) * 2,
    vy: 3 + Math.random() * 4,
    spin: Math.random() * Math.PI,
    color: colors[i % colors.length],
  }));
  const start = performance.now();
  const frame = (t) => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    for (const b of bits) {
      b.x += b.vx;
      b.y += b.vy;
      b.spin += 0.12;
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.spin);
      g.fillStyle = b.color;
      g.fillRect(-5, -3 * Math.abs(Math.cos(b.spin * 1.7)), 10, 6 * Math.abs(Math.cos(b.spin * 1.7)));
      g.restore();
    }
    if (t - start < 5000) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}
