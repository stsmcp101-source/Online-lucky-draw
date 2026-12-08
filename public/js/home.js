import { $, el, store, api, myRooms, rememberRoom } from './common.js';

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

// pageshow ทำงานทั้งตอนเปิดหน้าและตอนกดย้อนกลับ (เบราว์เซอร์คืนหน้าเดิมที่ปุ่มยังถูกปิดอยู่)
addEventListener('pageshow', () => {
  $('#create button').disabled = false;
  const rooms = myRooms();
  $('#mine').hidden = rooms.length === 0;
  $('#mine-list').replaceChildren(
    ...rooms.map((r) => el('li', {}, el('a', { href: `/host?r=${r.code}`, textContent: `${r.code} · ${r.title}` }))),
  );
});
