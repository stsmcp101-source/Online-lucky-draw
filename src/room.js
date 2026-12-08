import { DurableObject } from 'cloudflare:workers';
import {
  DrawError, createRoom, join, updateConfig, removePlayer, startReveal, newRound, view, sameSecret, phase,
} from './draw.js';
import { readImage, MAX_IMAGES } from './image.js';
import { newCode } from './code.js';

/** หนึ่ง Durable Object ต่อหนึ่งห้อง */
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.moving = false;
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get('room')) ?? null;
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    try {
      return await this.route(request);
    } catch (err) {
      if (err instanceof DrawError) return Response.json({ error: err.message }, { status: err.status });
      console.error(err);
      return Response.json({ error: 'ระบบขัดข้อง ลองอีกครั้ง' }, { status: 500 });
    }
  }

  async route(request) {
    const { pathname } = new URL(request.url);
    const { method } = request;
    const now = Date.now();
    const body = async () => (await request.json().catch(() => null)) ?? {};

    if (pathname === '/create' && method === 'POST') {
      if (this.room) throw new DrawError(409, 'รหัสห้องซ้ำ');
      const { code, title } = await body();
      const hostKey = crypto.randomUUID().replaceAll('-', '');
      this.room = createRoom({ code, hostKey, title, now });
      await this.ctx.storage.put('room', this.room);
      await this.ctx.storage.setAlarm(this.room.expiresAt);
      return Response.json({ code, hostKey }, { status: 201 });
    }

    if (!this.room) throw new DrawError(404, 'ไม่พบห้องนี้ อาจหมดอายุแล้ว');

    // ระหว่างย้ายห้อง ห้ามมีอะไรเปลี่ยน ไม่อย่างนั้นข้อมูลจะตกหล่น
    if (this.moving && method !== 'GET') throw new DrawError(409, 'กำลังเปลี่ยนรหัสห้อง ลองอีกครั้ง');

    if (pathname === '/' && method === 'GET') return Response.json(view(this.room, now));

    if (pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    // รหัสรูปเดาไม่ได้ และผู้เล่นรู้รหัสเมื่อเปิดผลแล้วเท่านั้น
    const picture = pathname.match(/^\/images\/([a-f0-9]{32})$/);
    if (picture && method === 'GET') {
      const stored = await this.ctx.storage.get(`img:${picture[1]}`);
      if (!stored) throw new DrawError(404, 'ไม่พบรูป');
      return new Response(stored.bytes, {
        headers: {
          'Content-Type': stored.type,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, max-age=604800, immutable',
        },
      });
    }

    if (pathname === '/join' && method === 'POST') {
      const { name, deviceId } = await body();
      const ticket = join(this.room, { name, deviceId, now });
      await this.commit();
      return Response.json(ticket);
    }

    // ต่อจากนี้เป็นคำสั่งของผู้จัดเท่านั้น
    if (!sameSecret(request.headers.get('Authorization'), `Bearer ${this.room.hostKey}`)) {
      throw new DrawError(401, 'เฉพาะผู้จัดเท่านั้น');
    }

    if (pathname === '/' && method === 'DELETE') {
      await this.destroy();
      return Response.json({ ok: true });
    }

    if (pathname === '/rekey' && method === 'POST') {
      if (phase(this.room, now) === 'countdown') throw new DrawError(409, 'กำลังเปิดผล รอสักครู่');
      return Response.json({ code: await this.rekey() });
    }

    if (pathname === '/images' && method === 'PUT') {
      if ((this.room.images?.length ?? 0) >= MAX_IMAGES) throw new DrawError(409, 'รูปเต็มแล้ว กดบันทึกเพื่อล้างรูปที่ไม่ได้ใช้');
      const image = await readImage(request);
      const id = crypto.randomUUID().replaceAll('-', '');
      await this.ctx.storage.put(`img:${id}`, image);
      (this.room.images ??= []).push(id);
      await this.ctx.storage.put('room', this.room);
      return Response.json({ id }, { status: 201 });
    }

    const player = pathname.match(/^\/players\/(\d+)$/);
    if (pathname === '/config' && method === 'PUT') {
      updateConfig(this.room, await body(), now);
      await this.dropUnusedImages();
    } else if (pathname === '/reveal' && method === 'POST') {
      startReveal(this.room, now);
      await this.ctx.storage.setAlarm(this.room.revealAt);
    } else if (pathname === '/new-round' && method === 'POST') {
      newRound(this.room);
      await this.ctx.storage.setAlarm(this.room.expiresAt);
    } else if (player && method === 'DELETE') {
      removePlayer(this.room, player[1], now);
    } else {
      throw new DrawError(404, 'ไม่พบคำสั่งนี้');
    }
    await this.commit();
    return Response.json({ ok: true });
  }

  /** ลบห้องถาวร: ตัดทุกการเชื่อมต่อ แล้วล้างข้อมูลรวมถึงรูป */
  async destroy() {
    this.room = null;
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'closed');
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /** ย้ายทั้งห้องไปรหัสใหม่ รหัสและ QR เดิมใช้ไม่ได้ทันที */
  async rekey() {
    this.moving = true;
    try {
      let code;
      let target;
      for (let attempt = 0; attempt < 5 && !target; attempt++) {
        code = newCode();
        const candidate = this.env.ROOMS.getByName(code);
        if (await candidate.adopt({ ...this.room, code })) target = candidate;
      }
      if (!target) throw new DrawError(503, 'เปลี่ยนรหัสไม่สำเร็จ ลองอีกครั้ง');

      try {
        for (const id of this.room.images ?? []) {
          const image = await this.ctx.storage.get(`img:${id}`);
          if (image) await target.putImage(id, image);
        }
      } catch (err) {
        await target.destroy(); // ห้องเดิมยังอยู่ครบ ทิ้งห้องที่ย้ายไม่เสร็จ
        throw err;
      }

      // บอกรหัสใหม่เฉพาะผู้จัดและคนที่มีตั๋วแล้ว คนอื่นที่ถือ QR เก่าจะถูกตัด
      for (const ws of this.ctx.getWebSockets()) {
        const auth = ws.deserializeAttachment();
        if (!auth) continue;
        const seen = view(this.room, Date.now(), auth);
        if (seen.role === 'host' || seen.me) ws.send(JSON.stringify({ type: 'moved', code }));
      }
      await this.destroy();
      return code;
    } finally {
      this.moving = false;
    }
  }

  // สองคำสั่งนี้เรียกได้จากห้องอื่นภายในระบบเท่านั้น (ไม่มีเส้นทาง HTTP)
  async adopt(room) {
    if (this.room) return false;
    this.room = room;
    await this.ctx.storage.put('room', room);
    await this.ctx.storage.setAlarm(room.expiresAt);
    return true;
  }

  async putImage(id, image) {
    await this.ctx.storage.put(`img:${id}`, image);
  }

  async dropUnusedImages() {
    const used = new Set(this.room.prizes.map((p) => p.image));
    const unused = (this.room.images ?? []).filter((id) => !used.has(id));
    if (!unused.length) return;
    this.room.images = this.room.images.filter((id) => used.has(id));
    for (const id of unused) await this.ctx.storage.delete(`img:${id}`);
  }

  async commit() {
    await this.ctx.storage.put('room', this.room);
    this.broadcast();
  }

  send(ws, now = Date.now()) {
    const auth = ws.deserializeAttachment();
    if (!auth || !this.room) return;
    try {
      ws.send(JSON.stringify({ type: 'state', ...view(this.room, now, auth) }));
    } catch {
      // ซ็อกเก็ตปิดไปแล้ว ฝั่งเว็บจะต่อใหม่เอง
    }
  }

  broadcast() {
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) this.send(ws, now);
  }

  webSocketMessage(ws, message) {
    let data;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }
    if (data?.type !== 'hello') return;
    ws.serializeAttachment({
      hostKey: typeof data.hostKey === 'string' ? data.hostKey.slice(0, 64) : null,
      token: typeof data.token === 'string' ? data.token.slice(0, 64) : null,
      deviceId: typeof data.deviceId === 'string' ? data.deviceId.slice(0, 80) : null,
    });
    this.send(ws);
  }

  webSocketClose(ws) {
    try {
      ws.close();
    } catch {
      // ปิดไปแล้ว
    }
  }

  async alarm() {
    if (!this.room) return;
    const now = Date.now();
    if (now >= this.room.expiresAt) {
      await this.destroy();
      return;
    }
    if (this.room.revealAt && now < this.room.revealAt) {
      await this.ctx.storage.setAlarm(this.room.revealAt);
      return;
    }
    this.broadcast();
    await this.ctx.storage.setAlarm(this.room.expiresAt);
  }
}
