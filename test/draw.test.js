import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRoom, join, updateConfig, removePlayer, startReveal, newRound, phase, view,
} from '../src/draw.js';

const NOW = 1_000_000;
const make = (over = {}) => {
  const room = createRoom({ code: 'ABC234', hostKey: 'hk', title: 'งานปีใหม่', now: NOW });
  if (Object.keys(over).length) updateConfig(room, over, NOW);
  return room;
};
const add = (room, name, deviceId = name) => join(room, { name, deviceId, now: NOW });
const status = (code) => (err) => err.status === code;

test('ชื่อซ้ำที่ต่างแค่ตัวพิมพ์หรือเว้นวรรคถูกปฏิเสธ', () => {
  const room = make();
  add(room, 'Mind  Dee', 'd1');
  assert.throws(() => add(room, '  mind dee ', 'd2'), status(409));
});

test('ชื่อว่างหรือยาวเกิน 24 ตัวถูกปฏิเสธ', () => {
  const room = make();
  assert.throws(() => add(room, '   ', 'd1'), status(400));
  assert.throws(() => add(room, 'ก'.repeat(25), 'd2'), status(400));
});

test('เครื่องเดิมได้ตั๋วเดิม', () => {
  const room = make();
  const a = add(room, 'เอก', 'd1');
  const b = add(room, 'ชื่อใหม่', 'd1');
  assert.deepEqual(b, a);
  assert.equal(room.players.length, 1);
});

test('เลขไม่ซ้ำ อยู่ในช่วง และห้องเต็มได้', () => {
  const room = make({ capacity: 5 });
  const numbers = ['a', 'b', 'c', 'd', 'e'].map((n) => add(room, n).number);
  assert.deepEqual([...numbers].sort(), [1, 2, 3, 4, 5]);
  assert.throws(() => add(room, 'f'), status(409));
});

test('คนน้อยกว่ารางวัล: รางวัลใหญ่ออกครบก่อน', () => {
  const room = make({
    prizes: [
      { name: 'เล็ก', qty: 10, grand: false },
      { name: 'ใหญ่', qty: 2, grand: true },
    ],
  });
  ['a', 'b', 'c'].forEach((n) => add(room, n));
  startReveal(room, NOW);
  const won = room.players.map((p) => p.prize.name).sort();
  assert.deepEqual(won, ['เล็ก', 'ใหญ่', 'ใหญ่'].sort());
});

test('คนมากกว่ารางวัล: ที่เหลือได้ข้อความปลอบใจ', () => {
  const room = make({ prizes: [{ name: 'ใหญ่', qty: 1, grand: true }], consolation: 'ขนม' });
  ['a', 'b', 'c'].forEach((n) => add(room, n));
  startReveal(room, NOW);
  const won = room.players.map((p) => p.prize.name).sort();
  assert.deepEqual(won, ['ขนม', 'ขนม', 'ใหญ่'].sort());
});

test('ไม่มีผลรางวัลใน view ก่อนถึงเวลาเปิด', () => {
  const room = make({ prizes: [{ name: 'ความลับ', qty: 1, grand: true }] });
  const { token } = add(room, 'a');
  startReveal(room, NOW);
  assert.equal(phase(room, NOW), 'countdown');
  const player = view(room, NOW, { token });
  assert.equal(player.me.prize, undefined);
  const host = view(room, NOW, { hostKey: 'hk' });
  assert.equal(host.players[0].prize, undefined);

  const later = room.revealAt;
  assert.equal(phase(room, later), 'revealed');
  assert.equal(view(room, later, { token }).me.prize.name, 'ความลับ');
});

test('ผู้เล่นและผู้ชมไม่เห็นรายชื่อหรือรหัสลับ', () => {
  const room = make();
  const { token } = add(room, 'a');
  add(room, 'b');
  for (const v of [view(room, NOW, { token }), view(room, NOW, {})]) {
    assert.equal(v.players, undefined);
    assert.ok(!JSON.stringify(v).includes('hk'));
    assert.equal(v.count, 2);
  }
  assert.equal(view(room, NOW, { hostKey: 'wrong' }).players, undefined);
});

test('ปิดรับและห้ามแก้ไขหลังกดเปิดผล', () => {
  const room = make();
  add(room, 'a');
  startReveal(room, NOW);
  assert.throws(() => add(room, 'b'), status(409));
  assert.throws(() => updateConfig(room, { title: 'x' }, NOW), status(409));
  assert.throws(() => removePlayer(room, room.players[0].id, NOW), status(409));
  assert.throws(() => startReveal(room, NOW), status(409));
});

test('เปิดผลไม่ได้ถ้ายังไม่มีคน', () => {
  assert.throws(() => startReveal(make(), NOW), status(409));
});

test('ลดจำนวนตั๋วต่ำกว่าเลขที่แจกแล้วไม่ได้ และจำนวนต้องอยู่ใน 2-500', () => {
  const room = make({ capacity: 10 });
  add(room, 'a');
  room.players[0].number = 8;
  assert.throws(() => updateConfig(room, { capacity: 7 }, NOW), status(409));
  updateConfig(room, { capacity: 8 }, NOW);
  assert.throws(() => updateConfig(room, { capacity: 1 }, NOW), status(400));
  assert.throws(() => updateConfig(room, { capacity: 501 }, NOW), status(400));
});

test('แก้ค่าที่ผิดจะไม่เปลี่ยนอะไรเลย', () => {
  const room = make();
  assert.throws(() => updateConfig(room, { title: 'ใหม่', capacity: 9999 }, NOW), status(400));
  assert.equal(room.title, 'งานปีใหม่');
});

test('ลบผู้เล่นและเริ่มรอบใหม่ เก็บรางวัลไว้', () => {
  const room = make({ prizes: [{ name: 'ใหญ่', qty: 1, grand: true }] });
  const { token } = add(room, 'a');
  removePlayer(room, room.players[0].id, NOW);
  assert.equal(view(room, NOW, { token }).me, null);
  add(room, 'b');
  startReveal(room, NOW);
  newRound(room);
  assert.equal(room.players.length, 0);
  assert.equal(phase(room, NOW), 'open');
  assert.equal(room.prizes[0].name, 'ใหญ่');
});

test('ค่าเริ่มต้น: ตั๋ว 49 ใบ รางวัลจริง 12 รายการ รวม 49 ชิ้น ใหญ่ 3 ชิ้น', () => {
  const room = make();
  assert.equal(room.capacity, 49);
  assert.equal(room.prizes.length, 12);
  assert.equal(room.prizes.reduce((sum, p) => sum + p.qty, 0), 49);
  assert.deepEqual(
    room.prizes.filter((p) => p.grand).map((p) => p.name),
    ['ที่ชงกาแฟ Simplus', 'หม้อไฟฟ้า Otto', 'หม้อไฟฟ้า Simplus'],
  );
});

// เล่นหนึ่งรอบแล้วคืนค่า ชื่อ -> ของที่ได้
const playRound = (room, people) => {
  people.forEach(([name, device]) => add(room, name, device));
  startReveal(room, NOW);
  const won = Object.fromEntries(room.players.map((p) => [p.name, p.prize.name]));
  newRound(room);
  return won;
};
const people = (n) => Array.from({ length: n }, (_, i) => [`คน${i}`, `dev${i}`]);

test('เริ่มรอบใหม่ คนเดิมไม่ได้ของเดิม', () => {
  for (let trial = 0; trial < 50; trial++) {
    const room = make();
    const first = playRound(room, people(49));
    const second = playRound(room, people(49));
    for (const name of Object.keys(first)) assert.notEqual(second[name], first[name]);
  }
});

test('ไม่ได้ของซ้ำตลอดหลายรอบ ถ้ายังมีทางเลี่ยง', () => {
  const room = make({ prizes: ['ก', 'ข', 'ค', 'ง'].map((name) => ({ name, qty: 1, grand: false })) });
  const rounds = [1, 2, 3, 4].map(() => playRound(room, people(4)));
  for (const [name] of people(4)) assert.equal(new Set(rounds.map((r) => r[name])).size, 4);
  // รอบที่ 5 ได้ครบทุกอย่างแล้ว อย่างน้อยต้องไม่ซ้ำกับรอบที่ 4
  const fifth = playRound(room, people(4));
  for (const [name] of people(4)) assert.notEqual(fifth[name], rounds[3][name]);
});

test('คนเล่นน้อยกว่ารางวัลก็ไม่ได้ของเดิม', () => {
  for (let trial = 0; trial < 50; trial++) {
    const room = make();
    const first = playRound(room, people(1));
    const second = playRound(room, people(1));
    assert.notEqual(second['คน0'], first['คน0']);
  }
});

test('จำคนเดิมได้แม้เปลี่ยนชื่อหรือเปลี่ยนเครื่อง', () => {
  const prizes = ['ก', 'ข'].map((name) => ({ name, qty: 1, grand: true }));
  for (let trial = 0; trial < 30; trial++) {
    const room = make({ prizes });
    const first = playRound(room, [['เอ', 'd1'], ['บี', 'd2']]);
    const second = playRound(room, [['ชื่อใหม่', 'd1'], ['บี', 'เครื่องใหม่']]);
    assert.notEqual(second['ชื่อใหม่'], first['เอ']);
    assert.notEqual(second['บี'], first['บี']);
  }
});

test('เลี่ยงของซ้ำแล้วรางวัลใหญ่ยังออกครบ และประวัติไม่หลุดไปถึงหน้าเว็บ', () => {
  const room = make({
    prizes: [{ name: 'ใหญ่', qty: 1, grand: true }],
    consolation: 'ปลอบใจ',
  });
  const first = playRound(room, people(3));
  const second = playRound(room, people(3));
  const winner = (round) => Object.keys(round).filter((n) => round[n] === 'ใหญ่');
  assert.equal(winner(second).length, 1);
  assert.notEqual(winner(second)[0], winner(first)[0]);
  assert.equal(view(room, NOW, { hostKey: 'hk' }).history, undefined);
});

test('500 คนและรางวัลน้อย เปิดผลได้เร็วแม้เลี่ยงซ้ำไม่ได้ทุกคน', () => {
  const room = make({ capacity: 500, prizes: [{ name: 'ใหญ่', qty: 3, grand: true }] });
  const started = performance.now();
  for (let round = 0; round < 3; round++) playRound(room, people(500));
  assert.ok(performance.now() - started < 3000);
});

test('รูปรางวัลติดไปกับผล และไม่ถูกส่งให้ผู้เล่นก่อนเปิด', () => {
  const image = 'a'.repeat(32);
  const room = make({ prizes: [{ name: 'หม้อ', qty: 1, grand: true, image }] });
  const { token } = add(room, 'a');
  startReveal(room, NOW);
  assert.ok(!JSON.stringify(view(room, NOW, { token })).includes(image));
  assert.equal(view(room, room.revealAt, { token }).me.prize.image, image);
});

test('รหัสรูปที่ผิดรูปแบบถูกปฏิเสธ และรางวัลไม่มีรูปได้', () => {
  const room = make();
  const bad = [{ name: 'x', qty: 1, image: '../hack' }];
  assert.throws(() => updateConfig(room, { prizes: bad }, NOW), status(400));
  updateConfig(room, { prizes: [{ name: 'x', qty: 1, image: '' }] }, NOW);
  assert.equal(room.prizes[0].image, undefined);
});

test('เครื่องเดิมเห็นตั๋วตัวเองได้จากรหัสเครื่อง แม้ไม่มีโทเคน', () => {
  const room = make();
  add(room, 'เอก', 'dev-ek');
  assert.equal(view(room, NOW, { deviceId: 'dev-ek' }).me.name, 'เอก');
  assert.equal(view(room, NOW, { deviceId: 'อื่น' }).me, null);
  assert.equal(view(room, NOW, {}).me, null);
});

test('นับถอยหลังเริ่มต้น 5 วินาที และตั้งเองได้ 3-60', () => {
  const room = make();
  assert.equal(view(room, NOW, { hostKey: 'hk' }).countdown, 5);
  add(room, 'a');
  startReveal(room, NOW);
  assert.equal(room.revealAt, NOW + 5000);

  newRound(room);
  updateConfig(room, { countdown: 12 }, NOW);
  add(room, 'a');
  startReveal(room, NOW);
  assert.equal(room.revealAt, NOW + 12000);

  newRound(room);
  for (const bad of [2, 61, 4.5, 'x']) {
    assert.throws(() => updateConfig(room, { countdown: bad }, NOW), status(400));
  }
  assert.equal(room.countdown, 12);
});

test('ห้องที่สร้างก่อนมีการตั้งเวลา ใช้ 5 วินาที', () => {
  const room = make();
  delete room.countdown;
  add(room, 'a');
  startReveal(room, NOW);
  assert.equal(room.revealAt, NOW + 5000);
});
