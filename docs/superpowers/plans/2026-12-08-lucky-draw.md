# Lucky Draw Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** เว็บสแกนจับฉลากที่มือถือหลายเครื่องใช้ห้องเดียวกันได้จริง และเปิดผลพร้อมกัน

**Architecture:** Cloudflare Worker ตัวเดียว เสิร์ฟ `public/` และส่ง `/api/rooms/*` ไปยัง Durable Object `Room` (หนึ่งตัวต่อห้อง) กติกาจับฉลากเป็นฟังก์ชันล้วนใน `src/draw.js`

**Tech Stack:** JavaScript (ES modules), Wrangler, `node:test`, HTML/CSS ธรรมดา, `qrcode-generator` (คัดลอกไว้ใน `public/vendor/`)

**Spec:** `docs/superpowers/specs/2026-12-08-lucky-draw-design.md`

## Global Constraints

- จำนวนตั๋ว 2–500 · ชื่อ 1–24 ตัวอักษร ห้ามซ้ำในห้อง · เครื่องหนึ่งได้ตั๋วเดียว
- ผลรางวัลต้องไม่ถูกส่งให้ไคลเอนต์ก่อนถึง `revealAt`
- รหัสผู้จัดส่งทาง `Authorization: Bearer` หรือข้อความแรกของ WebSocket เท่านั้น ลิงก์ผู้จัดเก็บรหัสใน `#fragment`
- ห้องหมดอายุใน 7 วัน · ข้อความหน้าเว็บเป็นภาษาไทย · หน้าเว็บไม่ต้อง build

## Review Focus

- ชื่อซ้ำที่ต่างแค่ตัวพิมพ์หรือเว้นวรรค ต้องถูกปฏิเสธ (Task 1)
- ลดจำนวนตั๋วต่ำกว่าเลขที่แจกไปแล้ว ต้องถูกปฏิเสธ (Task 1)
- กดรับตั๋วซ้ำ/รีเฟรชจากเครื่องเดิม ต้องได้ตั๋วเดิม (Task 1, 2)
- ผู้เล่นถูกลบหรือเริ่มรอบใหม่ มือถือต้องกลับไปหน้าใส่ชื่อ (Task 2)
- มือถือหลับหน้าจอแล้วตื่น ต้องต่อใหม่และเห็นสถานะล่าสุด (Task 3 ตรวจในเบราว์เซอร์)

### Task 1: กติกาจับฉลาก

**Files:** Create `src/draw.js`, `test/draw.test.js`, `package.json`

**Produces:**
- `createRoom({code, hostKey, title, now}) -> room`
- `join(room, {name, deviceId, now}) -> {token, number}`
- `updateConfig(room, {title, capacity, prizes, consolation}, now)`
- `removePlayer(room, id, now)` · `startReveal(room, now)` · `newRound(room)`
- `phase(room, now) -> 'open'|'countdown'|'revealed'`
- `view(room, now, {hostKey?, token?}) -> object`
- ความผิดพลาดโยน `DrawError(status, message)`

- [ ] เขียนเทสต์: ชื่อซ้ำ, เครื่องเดิม, ห้องเต็ม, เลขไม่ซ้ำ, รางวัลใหญ่ออกครบเมื่อคนน้อย, ไม่มีรางวัลใน view ก่อน `revealAt`, ลดจำนวนตั๋ว
- [ ] รัน `npm test` ให้ล้มเหลว → เขียน `src/draw.js` → รันให้ผ่าน

### Task 2: Worker และ Durable Object

**Files:** Create `src/index.js`, `src/room.js`, `wrangler.jsonc`, `test/e2e.mjs`

**Consumes:** ฟังก์ชันจาก Task 1

**Produces (HTTP):** `POST /api/rooms {title} -> {code, hostKey}` · `GET /api/rooms/:code` · `POST /:code/join` · `PUT /:code/config` · `POST /:code/reveal` · `DELETE /:code/players/:id` · `POST /:code/new-round` · `GET /:code/ws` (ส่ง `{type:'hello', hostKey?|token?}` แล้วรับ `{type:'state', ...view}`)

- [ ] เขียน `test/e2e.mjs`: สร้างห้อง, เข้าร่วม, สิทธิ์ผู้จัด (401), นับถอยหลังแล้วได้ผลทาง WebSocket, ลบผู้เล่น, รอบใหม่
- [ ] เขียน Worker + DO → รัน `npm run dev` แล้ว `npm run test:e2e` ให้ผ่าน

### Task 3: หน้าเว็บ

**Files:** Create `public/{index,host,play}.html`, `public/css/style.css`, `public/js/{common,home,host,play}.js`, `public/vendor/qrcode.js`

- [ ] หน้าแรก, หน้าผู้จัด (`/host?r=CODE`), หน้าผู้เล่น (`/play?r=CODE`) ธีมฉลากกระดาษงานวัด
- [ ] ทดสอบในเบราว์เซอร์: จอคอมและขนาดมือถือ, เปิดผลจริง, console ไม่มี error

### Task 4: คู่มือนำขึ้นออนไลน์

**Files:** Create `README.md`, `.gitignore`

- [ ] เขียนขั้นตอน `npm install` → `npx wrangler login` → `npm run deploy`
- [ ] รัน `npx wrangler deploy --dry-run` ให้ผ่าน
