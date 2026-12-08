import {
  $, store, api, toast, pad, roomCode, deviceId, liveRoom, countdown, confetti, sound, imageUrl,
} from './common.js';

const code = roomCode();
const tokenKey = `ld.player.${code}`;
let previousPhase = null;
let live;

function show(id) {
  for (const section of ['#join', '#ticket-area', '#notice']) $(section).hidden = section !== id;
}

function notice(title, text) {
  show('#notice');
  $('#notice-title').textContent = title;
  $('#notice-text').textContent = text;
}

function gone() {
  $('#title').textContent = 'ไม่พบห้องนี้';
  $('#meta').textContent = '';
  notice('ห้องปิดแล้วหรือรหัสผิด', 'ลองสแกน QR บนจอผู้จัดอีกครั้ง');
}

function render(state) {
  $('#title').textContent = state.title;
  $('#meta').textContent = `ห้อง ${state.code} · รับตั๋วแล้ว ${state.count}/${state.capacity}`;
  const justOpened = state.phase === 'revealed' && previousPhase !== null && previousPhase !== 'revealed';
  previousPhase = state.phase;
  countdown(state, () => live.resync());

  const { me } = state;
  if (!me) {
    if (store.get(tokenKey)) {
      store.remove(tokenKey);
      toast('ตั๋วเดิมถูกยกเลิก หรือผู้จัดเริ่มรอบใหม่แล้ว');
    }
    if (state.phase !== 'open') notice('รอบนี้ปิดรับแล้ว', 'รอผู้จัดเริ่มรอบใหม่ หน้านี้จะเปลี่ยนเอง');
    else if (state.count >= state.capacity) notice('ตั๋วหมดแล้ว', 'แจ้งผู้จัดให้เพิ่มจำนวนตั๋ว หน้านี้จะเปลี่ยนเอง');
    else show('#join');
    return;
  }

  show('#ticket-area');
  $('#number').textContent = pad(me.number);
  $('#owner').textContent = me.name;

  const ticket = $('#ticket');
  const opened = state.phase === 'revealed' && Boolean(me.prize);
  ticket.classList.toggle('counting', state.phase === 'countdown');
  ticket.classList.toggle('opened', opened);
  ticket.classList.toggle('grand', opened && me.prize.grand);
  if (!opened) ticket.classList.remove('tearing');

  // ก่อนเปิดผล ไม่มีข้อมูลรางวัลอยู่ในหน้าเลย
  $('#prize').textContent = opened ? me.prize.name : '';
  $('#result-stamp').textContent = opened ? (me.prize.grand ? 'ถูกรางวัลใหญ่!' : 'เปิดแล้ว') : '';
  $('#result-note').textContent = opened ? 'โชว์หน้านี้ให้ผู้จัดเพื่อรับของ' : '';
  showPicture(opened ? me.prize : null);

  if (opened && justOpened) {
    ticket.classList.add('tearing');
    sound.fanfare();
    navigator.vibrate?.([80, 60, 160]);
    if (me.prize.grand) confetti();
  }
}

function showPicture(prize) {
  const img = $('#prize-image');
  if (!prize?.image) {
    img.hidden = true;
    img.removeAttribute('src');
    return;
  }
  const src = imageUrl(code, prize.image);
  if (img.getAttribute('src') === src) return;
  img.alt = prize.name;
  img.onload = () => { img.hidden = false; };
  img.onerror = () => { img.hidden = true; };
  img.src = src;
}

$('#join').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#join button');
  const name = $('#name').value;
  button.disabled = true;
  $('#join-error').textContent = '';
  try {
    const { token } = await api(`/api/rooms/${code}/join`, {
      method: 'POST',
      body: { name, deviceId: deviceId() },
    });
    store.set(tokenKey, token);
    store.set('ld.name', name.trim());
    sound.join();
    // เปิดช่องใหม่ ข้อความค้างจากช่องเก่า (ที่ยังไม่รู้จักตั๋ว) จะไม่ลบตั๋วทิ้ง
    live.restart();
  } catch (err) {
    $('#join-error').textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

async function start() {
  if (code.length !== 6) return gone();
  try {
    await api(`/api/rooms/${code}`);
  } catch (err) {
    if (err.status === 404) return gone();
    $('#title').textContent = 'ต่อห้องไม่ได้';
    notice('ยังต่อไม่ได้', err.message);
    return setTimeout(start, 3000);
  }
  $('#name').value = store.get('ld.name') ?? '';
  live = liveRoom(code, {
    auth: () => ({ token: store.get(tokenKey), deviceId: deviceId() }),
    onState: render,
    onGone: gone,
    onMoved: (next) => {
      const token = store.get(tokenKey);
      if (token) store.set(`ld.player.${next}`, token);
      location.replace(`/play?r=${next}`);
    },
  });
}

start();
