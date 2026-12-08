import {
  $, el, store, api, toast, pad, roomCode, liveRoom, countdown, confetti, sound,
} from './common.js';

const code = roomCode();
const keyName = `ld.host.${code}`;

// ลิงก์ผู้จัดพกรหัสมาหลัง # (ไม่ถูกส่งไปเซิร์ฟเวอร์) เก็บแล้วลบออกจากแถบที่อยู่
const fromLink = new URLSearchParams(location.hash.slice(1)).get('k');
if (fromLink) {
  store.set(keyName, fromLink);
  history.replaceState(null, '', location.pathname + location.search);
}
const hostKey = store.get(keyName);
const joinUrl = `${location.origin}/play?r=${code}`;

let state = null;
let live;
let dirty = false;
let knownIds = null;

const command = async (path, method = 'POST', body) => {
  try {
    await api(`/api/rooms/${code}${path}`, { method, body, key: hostKey });
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  }
};

function ask(title, text, yes) {
  const dialog = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-yes').textContent = yes;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

function denied(title, text) {
  $('#app').hidden = true;
  $('#denied').hidden = false;
  if (title) $('#denied-title').textContent = title;
  if (text) $('#denied-text').textContent = text;
}

/* ---------- กระดาน ---------- */
function ticket(number, player) {
  if (!player) {
    return el('div', { className: 'tix free' }, el('b', { textContent: pad(number) }));
  }
  const opened = state.phase === 'revealed';
  const open = state.phase === 'open';
  const classes = ['tix', 'taken'];
  if (state.phase === 'countdown') classes.push('counting');
  if (opened) classes.push(player.prize.grand ? 'grand' : 'won');
  if (knownIds && !knownIds.has(player.id)) classes.push('fresh');

  const node = el(
    open ? 'button' : 'div',
    { className: classes.join(' ') },
    el('b', { textContent: pad(number) }),
    el('span', { textContent: player.name }),
    opened && el('small', { textContent: player.prize.name }),
  );
  if (open) {
    node.type = 'button';
    node.title = 'กดเพื่อนำออก';
    node.addEventListener('click', async () => {
      if (await ask(`นำ “${player.name}” ออก?`, `หมายเลข ${pad(number)} จะว่าง และคนอื่นรับได้`, 'นำออก')) {
        await command(`/players/${player.id}`, 'DELETE');
      }
    });
  }
  return node;
}

function renderBoard() {
  const byNumber = new Map(state.players.map((p) => [p.number, p]));
  $('#board').replaceChildren(
    ...Array.from({ length: state.capacity }, (_, i) => ticket(i + 1, byNumber.get(i + 1))),
  );

  const winners = state.phase === 'revealed'
    ? state.players.filter((p) => p.prize.grand).sort((a, b) => a.number - b.number)
    : [];
  $('#winners').hidden = winners.length === 0;
  $('#winner-list').replaceChildren(...winners.map((p) => el(
    'li', {},
    el('b', { textContent: pad(p.number) }),
    el('div', {}, el('strong', { textContent: p.name }), el('span', { textContent: p.prize.name })),
  )));
}

function render(next) {
  if (next.role !== 'host') return denied('รหัสผู้จัดไม่ถูกต้อง');
  const previous = state;
  state = next;
  $('#app').hidden = false;
  countdown(state, () => live.resync());

  const { phase, count, capacity } = state;
  $('#title').textContent = state.title;
  document.title = `${state.title} — โต๊ะผู้จัด`;
  $('#count').textContent = count;
  $('#capacity').textContent = `จาก ${capacity} ใบ`;
  $('#meter').style.width = `${Math.min(100, (count / capacity) * 100)}%`;
  $('#btn-reveal').hidden = phase === 'revealed';
  $('#btn-reveal').disabled = phase !== 'open' || count === 0;
  $('#btn-csv').hidden = phase !== 'revealed';
  $('#btn-new').hidden = phase !== 'revealed';
  $('#hint').textContent = {
    open: count ? 'กดชื่อบนกระดานเพื่อนำคนที่เข้าผิดออก' : 'รอคนแรกสแกน…',
    countdown: 'กำลังเปิด…',
    revealed: 'เปิดผลแล้ว ดาวน์โหลดเก็บไว้ก่อนเริ่มรอบใหม่',
  }[phase];

  if (knownIds && state.players.some((p) => !knownIds.has(p.id))) sound.join();
  renderBoard();
  knownIds = new Set(state.players.map((p) => p.id));

  if (!dirty) fillSettings();
  $('#btn-save').disabled = phase !== 'open';
  if (phase === 'revealed' && previous && previous.phase !== 'revealed') {
    showTab('board');
    sound.fanfare();
    confetti();
  }
}

/* ---------- ตั้งค่า ---------- */
function prizeRow({ name = '', qty = 1, grand = false } = {}) {
  const row = el(
    'div', { className: 'prize-row' },
    el('input', { type: 'text', value: name, maxLength: 80, placeholder: 'ชื่อรางวัล', ariaLabel: 'ชื่อรางวัล' }),
    el('input', { type: 'number', value: qty, min: 1, max: 500, ariaLabel: 'จำนวน', inputMode: 'numeric' }),
    el('label', {}, el('input', { type: 'checkbox', checked: grand }), 'รางวัลใหญ่'),
  );
  const remove = el('button', { type: 'button', className: 'btn btn-small', textContent: 'ลบ' });
  remove.addEventListener('click', () => {
    row.remove();
    dirty = true;
    summarize();
  });
  row.append(remove);
  return row;
}

function readPrizes() {
  return [...$('#prize-rows').children].map((row) => {
    const [name, qty, grand] = row.querySelectorAll('input');
    return { name: name.value, qty: Number(qty.value), grand: grand.checked };
  });
}

function summarize() {
  const total = readPrizes().reduce((sum, p) => sum + (p.qty || 0), 0);
  const capacity = Number($('#set-capacity').value) || 0;
  const extra = total > capacity
    ? ' รางวัลมากกว่าตั๋ว รางวัลเล็กบางชิ้นจะเหลือ'
    : '';
  $('#prize-summary').textContent =
    `รางวัล ${total} ชิ้น ต่อตั๋ว ${capacity} ใบ ระบบสุ่มตอนกดเปิด เฉพาะคนที่รับตั๋ว รางวัลใหญ่ออกก่อน${extra}`;
}

function fillSettings() {
  $('#set-title').value = state.title;
  $('#set-capacity').value = state.capacity;
  $('#set-consolation').value = state.consolation;
  $('#prize-rows').replaceChildren(...state.prizes.map(prizeRow));
  summarize();
}

$('#panel-settings').addEventListener('input', () => {
  dirty = true;
  summarize();
});

$('#btn-add-prize').addEventListener('click', () => {
  const row = prizeRow();
  $('#prize-rows').append(row);
  row.querySelector('input').focus();
  dirty = true;
  summarize();
});

$('#panel-settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#settings-error').textContent = '';
  const body = {
    title: $('#set-title').value,
    capacity: Number($('#set-capacity').value),
    prizes: readPrizes(),
    consolation: $('#set-consolation').value,
  };
  try {
    dirty = false;
    await api(`/api/rooms/${code}/config`, { method: 'PUT', body, key: hostKey });
    toast('บันทึกแล้ว');
    showTab('board');
  } catch (err) {
    dirty = true;
    $('#settings-error').textContent = err.message;
  }
});

/* ---------- ปุ่มทั่วไป ---------- */
function showTab(name) {
  for (const tab of ['board', 'settings']) {
    $(`#panel-${tab}`).hidden = tab !== name;
    $(`#tab-${tab}`).setAttribute('aria-selected', String(tab === name));
  }
}
$('#tab-board').addEventListener('click', () => showTab('board'));
$('#tab-settings').addEventListener('click', () => showTab('settings'));

$('#btn-reveal').addEventListener('click', async () => {
  if (dirty) {
    showTab('settings');
    toast('มีการแก้ไขที่ยังไม่บันทึก');
    return;
  }
  const total = state.prizes.reduce((sum, p) => sum + p.qty, 0);
  const ok = await ask(
    'เปิดฉลากเลยไหม?',
    `มีคนรับตั๋ว ${state.count} คน รางวัล ${total} ชิ้น เปิดแล้วปิดรับคนเพิ่ม และย้อนกลับไม่ได้`,
    'เปิดเลย',
  );
  if (ok) await command('/reveal');
});

$('#btn-new').addEventListener('click', async () => {
  const ok = await ask('เริ่มรอบใหม่?', 'รายชื่อและผลรอบนี้จะถูกลบ ให้ทุกคนกดรับตั๋วใหม่ รายการรางวัลยังอยู่ และคนเดิมจะไม่ได้ของเดิม', 'เริ่มรอบใหม่');
  if (ok) await command('/new-round');
});

$('#btn-csv').addEventListener('click', () => {
  // ใส่ ' นำหน้าค่าที่ Excel จะตีความเป็นสูตร
  const cell = (value) => {
    const text = String(value);
    return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
  };
  const rows = [['หมายเลข', 'ชื่อ', 'รางวัล', 'รางวัลใหญ่']].concat(
    [...state.players]
      .sort((a, b) => a.number - b.number)
      .map((p) => [p.number, p.name, p.prize.name, p.prize.grand ? 'ใช่' : '']),
  );
  const csv = `﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  el('a', { href: url, download: `จับฉลาก-${code}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    prompt('คัดลอกลิงก์นี้', text);
  }
}
$('#btn-copy').addEventListener('click', () => copy(joinUrl, 'คัดลอกลิงก์เข้าร่วมแล้ว'));
$('#btn-host-link').addEventListener('click', () =>
  copy(`${location.origin}/host?r=${code}#k=${hostKey}`, 'คัดลอกลิงก์ผู้จัดแล้ว เก็บไว้เอง อย่าส่งให้ผู้เล่น'));

const soundLabel = () => { $('#btn-sound').textContent = sound.muted ? 'เสียง: ปิด' : 'เสียง: เปิด'; };
$('#btn-sound').addEventListener('click', () => { sound.toggle(); soundLabel(); });
soundLabel();

$('#btn-full').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
});

/* ---------- เริ่ม ---------- */
const gone = () => denied('ไม่พบห้องนี้', 'ห้องอาจหมดอายุแล้ว (เก็บ 7 วัน) สร้างห้องใหม่จากหน้าแรกได้');

async function start() {
  if (code.length !== 6) return gone();
  if (!hostKey) return denied();
  try {
    await api(`/api/rooms/${code}`);
  } catch (err) {
    if (err.status === 404) return gone();
    toast(err.message);
    return setTimeout(start, 3000);
  }

  $('#code').textContent = code;
  $('#join-url').textContent = joinUrl;
  const qr = window.qrcode(0, 'M');
  qr.addData(joinUrl);
  qr.make();
  $('#qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });

  live = liveRoom(code, { auth: () => ({ hostKey }), onState: render, onGone: gone });
}

start();
