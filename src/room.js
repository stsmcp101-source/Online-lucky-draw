import { DurableObject } from 'cloudflare:workers';
import {
  DrawError, createRoom, join, updateConfig, removePlayer, startReveal, newRound, view, sameSecret,
} from './draw.js';

/** หนึ่ง Durable Object ต่อหนึ่งห้อง */
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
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

    if (pathname === '/' && method === 'GET') return Response.json(view(this.room, now));

    if (pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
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

    const player = pathname.match(/^\/players\/(\d+)$/);
    if (pathname === '/config' && method === 'PUT') {
      updateConfig(this.room, await body(), now);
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
      for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'expired');
      this.room = null;
      await this.ctx.storage.deleteAll();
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
