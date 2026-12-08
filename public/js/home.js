import { $, el, store, api, toast, ask, myRooms, rememberRoom, forgetRoom } from './common.js';

$('#create').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#create button');
  button.disabled = true;
  $('#create-error').textContent = '';
  try {
    const { code, hostKey } = await api('/api/rooms', { method: 'POST', body: { title: $('#title').value } });
    store.set(`ld.host.${code}`, hostKey);
    rememberRoom(code, $('#title').value.trim() || 'จับฉลากของขวัญ');
    location.href = `/host?r=${code}`;
  } catch (err) {
    $('#create-error').textContent = err.message;
    button.disabled = false;
  }
});

$('#enter').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = $('#code').value.trim().toUpperCase();
  if (code) location.href = `/play?r=${encodeURIComponent(code)}`;
});

async function deleteRoom({ code, title }) {
  const sure = await ask(
    `ลบห้อง ${code}?`,
    `“${title}” รายชื่อ ผลจับฉลาก และรูปรางวัลจะถูกลบถาวร กู้คืนไม่ได้`,
    'ลบห้อง',
  );
  if (!sure) return;
  try {
    await api(`/api/rooms/${code}`, { method: 'DELETE', key: store.get(`ld.host.${code}`) });
    toast(`ลบห้อง ${code} แล้ว`);
  } catch (err) {
    // 404 = ห้องหมดอายุหรือถูกลบไปแล้ว เอาออกจากรายการได้เลย
    if (err.status !== 404) return toast(err.message);
    toast('ห้องนี้ถูกลบไปแล้ว นำออกจากรายการให้');
  }
  forgetRoom(code);
  renderRooms();
}

function roomItem(room) {
  const link = el('a', { href: `/host?r=${room.code}`, textContent: `${room.code} · ${room.title}` });
  const remove = el('button', { type: 'button', className: 'btn btn-small', textContent: 'ลบ', ariaLabel: `ลบห้อง ${room.code}` });
  remove.addEventListener('click', () => deleteRoom(room));
  return el('li', {}, link, remove);
}

function renderRooms() {
  const rooms = myRooms();
  $('#mine').hidden = rooms.length === 0;
  $('#mine-list').replaceChildren(...rooms.map(roomItem));
}

// pageshow ทำงานทั้งตอนเปิดหน้าและตอนกดย้อนกลับ (เบราว์เซอร์คืนหน้าเดิมที่ปุ่มยังถูกปิดอยู่)
addEventListener('pageshow', () => {
  $('#create button').disabled = false;
  renderRooms();
});
