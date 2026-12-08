// ต้องรัน `npm run dev` ค้างไว้ก่อน แล้วจึงรัน `npm run test:e2e`
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8787';

async function api(path, { method = 'GET', body, key } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

function listen(code, hello) {
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/api/rooms/${code}/ws`);
  const seen = [];
  ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'hello', ...hello })));
  ws.addEventListener('message', (e) => seen.push(JSON.parse(e.data)));
  const until = async (match, timeout = 8000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const last = seen.at(-1);
      if (last && match(last)) return last;
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`timeout: ${JSON.stringify(seen.at(-1))}`);
  };
  return { ws, seen, until };
}

test('ใช้งานครบรอบ', async () => {
  const created = await api('/api/rooms', { method: 'POST', body: { title: 'ทดสอบ' } });
  assert.equal(created.status, 201);
  const { code, hostKey } = created.data;
  const room = `/api/rooms/${code}`;

  const config = { capacity: 3, prizes: [{ name: 'ทีวี', qty: 1, grand: true }] };
  assert.equal((await api(`${room}/config`, { method: 'PUT', body: config })).status, 401);
  assert.equal((await api(`${room}/config`, { method: 'PUT', body: config, key: 'x' })).status, 401);
  assert.equal((await api(`${room}/config`, { method: 'PUT', body: config, key: hostKey })).status, 200);

  const joinAs = (name, deviceId) => api(`${room}/join`, { method: 'POST', body: { name, deviceId } });
  const a = (await joinAs('เอ', 'dev-a')).data;
  const again = (await joinAs('เอ', 'dev-a')).data;
  assert.deepEqual(again, a);
  const b = (await joinAs('บี', 'dev-b')).data;

  const host = listen(code, { hostKey });
  const phone = listen(code, { token: a.token });
  const other = listen(code, { token: b.token });
  await host.until((s) => s.players?.length === 2);

  const bId = host.seen.at(-1).players.find((p) => p.name === 'บี').id;
  assert.equal((await api(`${room}/players/${bId}`, { method: 'DELETE', key: hostKey })).status, 200);
  await other.until((s) => s.me === null);

  assert.equal((await api(`${room}/reveal`, { method: 'POST' })).status, 401);
  assert.equal((await api(`${room}/reveal`, { method: 'POST', key: hostKey })).status, 200);
  const counting = await phone.until((s) => s.phase === 'countdown');
  assert.equal(counting.me.prize, undefined);

  const done = await phone.until((s) => s.phase === 'revealed');
  assert.equal(done.me.prize.name, 'ทีวี');
  assert.equal((await host.until((s) => s.phase === 'revealed')).players[0].prize.name, 'ทีวี');
  assert.equal((await joinAs('ซี', 'dev-c')).status, 409);

  assert.equal((await api(`${room}/new-round`, { method: 'POST', key: hostKey })).status, 200);
  await phone.until((s) => s.phase === 'open' && s.me === null);

  for (const c of [host, phone, other]) c.ws.close();
});

test('ห้องที่ไม่มีอยู่ และเส้นทางสร้างห้องภายใน', async () => {
  assert.equal((await api('/api/rooms/ZZZZZZ')).status, 404);
  assert.equal((await api('/api/rooms/ZZZZZZ/create', { method: 'POST', body: {} })).status, 404);
});

test('รูปรางวัล: อัปโหลด เปิดดู และลบเมื่อไม่ใช้', async () => {
  const { code, hostKey } = (await api('/api/rooms', { method: 'POST', body: { title: 'รูป' } })).data;
  const room = `/api/rooms/${code}`;
  const upload = (bytes, key = hostKey) => fetch(`${BASE}${room}/images`, {
    method: 'PUT',
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    body: bytes,
  });
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

  assert.equal((await upload(jpeg, null)).status, 401);
  assert.equal((await upload(new TextEncoder().encode('<svg onload=alert(1)>'))).status, 415);
  const huge = new Uint8Array(400_000);
  huge.set(jpeg);
  assert.equal((await upload(huge)).status, 413);

  const ok = await upload(jpeg);
  assert.equal(ok.status, 201);
  const { id } = await ok.json();

  const got = await fetch(`${BASE}${room}/images/${id}`);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), jpeg);

  const save = (prizes) => api(`${room}/config`, { method: 'PUT', body: { prizes }, key: hostKey });
  assert.equal((await save([{ name: 'หม้อ', qty: 1, image: id }])).status, 200);
  assert.equal((await fetch(`${BASE}${room}/images/${id}`)).status, 200);
  assert.equal((await save([{ name: 'หม้อ', qty: 1 }])).status, 200);
  assert.equal((await fetch(`${BASE}${room}/images/${id}`)).status, 404);
});

test('ลบห้อง: เฉพาะผู้จัด ผู้เล่นถูกตัด และข้อมูลหายหมด', async (t) => {
  const { code, hostKey } = (await api('/api/rooms', { method: 'POST', body: { title: 'ลบ' } })).data;
  const room = `/api/rooms/${code}`;
  const ticket = (await api(`${room}/join`, { method: 'POST', body: { name: 'a', deviceId: 'd' } })).data;
  const phone = listen(code, { token: ticket.token });
  t.after(() => phone.ws.close());
  await phone.until((s) => s.me);
  const closed = new Promise((resolve) => phone.ws.addEventListener('close', (e) => resolve(e.code)));

  assert.equal((await api(room, { method: 'DELETE' })).status, 401);
  assert.equal((await api(room, { method: 'DELETE', key: 'x' })).status, 401);
  assert.equal((await api(room, { method: 'DELETE', key: hostKey })).status, 200);

  assert.equal(await closed, 4004);
  assert.equal((await api(room)).status, 404);
  assert.equal((await api(room, { method: 'DELETE', key: hostKey })).status, 404);
});

test('เปลี่ยนรหัสห้อง: ของเดิมครบ รหัสเก่าใช้ไม่ได้ คนมีตั๋วย้ายตาม', async (t) => {
  const { code, hostKey } = (await api('/api/rooms', { method: 'POST', body: { title: 'ย้าย' } })).data;
  const room = `/api/rooms/${code}`;
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6]);
  const { id } = await (await fetch(`${BASE}${room}/images`, {
    method: 'PUT', headers: { Authorization: `Bearer ${hostKey}` }, body: jpeg,
  })).json();
  await api(`${room}/config`, { method: 'PUT', body: { prizes: [{ name: 'หม้อ', qty: 1, image: id }] }, key: hostKey });
  const ticket = (await api(`${room}/join`, { method: 'POST', body: { name: 'a', deviceId: 'dev-a' } })).data;

  const phone = listen(code, { token: ticket.token });
  const stranger = listen(code, {});
  t.after(() => { phone.ws.close(); stranger.ws.close(); });
  await phone.until((s) => s.me);
  await stranger.until((s) => s.count === 1);

  assert.equal((await api(`${room}/rekey`, { method: 'POST' })).status, 401);
  const moved = await api(`${room}/rekey`, { method: 'POST', key: hostKey });
  assert.equal(moved.status, 200);
  const next = moved.data.code;
  assert.match(next, /^[A-Z2-9]{6}$/);
  assert.notEqual(next, code);

  assert.equal((await phone.until((s) => s.type === 'moved')).code, next);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!stranger.seen.some((s) => s.type === 'moved'));

  assert.equal((await api(room)).status, 404);
  assert.equal((await api(`/api/rooms/${next}`)).data.title, 'ย้าย');
  const same = await api(`/api/rooms/${next}/join`, { method: 'POST', body: { name: 'x', deviceId: 'dev-a' } });
  assert.deepEqual(same.data, ticket);
  const image = await fetch(`${BASE}/api/rooms/${next}/images/${id}`);
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), jpeg);

  const host = listen(next, { hostKey });
  const rescanned = listen(next, { deviceId: 'dev-a' });
  t.after(() => { host.ws.close(); rescanned.ws.close(); });
  const state = await host.until((s) => s.players);
  assert.equal(state.players.length, 1);
  assert.equal(state.prizes[0].image, id);
  assert.equal((await rescanned.until((s) => s.type === 'state')).me.number, ticket.number);
});
