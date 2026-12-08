import { $, el, store, api } from './common.js';

function myRooms() {
  try { return JSON.parse(store.get('ld.rooms')) ?? []; } catch { return []; }
}

$('#create').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#create button');
  button.disabled = true;
  $('#create-error').textContent = '';
  try {
    const { code, hostKey } = await api('/api/rooms', { method: 'POST', body: { title: $('#title').value } });
    store.set(`ld.host.${code}`, hostKey);
    const rooms = [{ code, title: $('#title').value.trim() || 'จับฉลากของขวัญ' }, ...myRooms()].slice(0, 5);
    store.set('ld.rooms', JSON.stringify(rooms));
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

const rooms = myRooms();
$('#mine').hidden = rooms.length === 0;
$('#mine-list').append(
  ...rooms.map((r) => el('li', {}, el('a', { href: `/host?r=${r.code}`, textContent: `${r.code} · ${r.title}` }))),
);
