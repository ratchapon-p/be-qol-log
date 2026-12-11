# CLAUDE.md

Backend ของ Personal Life-Log Bot: บันทึกรายจ่ายและเหตุการณ์ประจำวันผ่าน Telegram แล้วดู/แก้ผ่านเว็บ
Requirements ทั้งหมดอยู่ที่ `docs/requirements.md` (อ้างอิงด้วย FR ID เช่น FR-CAP-01 ในโค้ดและ commit)

## Stack และคำสั่ง

Node.js + Express 5 + TypeScript (CommonJS) + Mongoose 9 + zod + helmet + grammY (บอท Telegram) ใช้ **yarn** (lockfile เป็น yarn v1, Dockerfile ใช้ yarn 1.22.22) ไม่ใช้ npm
`engines`: Node >=26.12.1 <27

```bash
yarn server     # dev (nodemon + ts-node)
yarn build      # tsc -> build/
yarn start      # node . (หลัง build)
yarn lint       # eslint ./src
yarn db:sync    # สร้าง/ซิงก์ index ใน MongoDB (ดูข้อตกลงข้อ 5)
yarn test       # unit test (node:test + ts-node) src/**/*.test.ts ไม่แตะ DB
yarn apikey      # จัดการ API key ของเจ้าของ: create/list/revoke (ดู "ข้อควรรู้ของ auth")
docker compose up -d --build  # รัน api ใน docker (ใช้ Atlas ตาม .env) (ดู "ข้อควรรู้ของ docker compose")
yarn test:integration  # src/**/*.itest.ts กับ MongoDB จริงใน .env (dev) ผ่านฐานชั่วคราว ดูด้านล่าง
```

Test runner คือ `node:test` ของ Node (ไม่เพิ่ม dependency) รันผ่าน `ts-node/register` ไฟล์ test ชื่อ `x.test.ts` วางข้างไฟล์ที่ทดสอบ และ `tsconfig` exclude ไว้ไม่ให้ติดเข้า `build/`
ก่อนบอกว่างานเสร็จให้รัน `yarn test`, `yarn build` และ `yarn lint` ทุกครั้ง และรัน `yarn test:integration` เมื่อแก้ model/service/route

**Integration test** (`*.itest.ts`, helper ที่ `src/test/`): ต่อ MongoDB ตาม `.env` (ตอนนี้ชี้ Atlas ของ dev) แต่ใช้ฐานชั่วคราว `<DATABASE_NAME>_itest_<hex>` สร้าง index ด้วย `syncAllIndexes()` แล้ว drop ตอนจบ ไม่แตะข้อมูลในฐานจริง (`db.helper.ts` ปฏิเสธถ้าชื่อฐานไม่ตรงรูปแบบนี้) ห้ามรวมเข้า `yarn test` เพราะต้องใช้เน็ตและ secret ถ้ากระบวนการถูกฆ่ากลางทางจะมีฐาน `*_itest_*` ค้าง ลบมือได้ เจ้าของโปรเจกต์อนุญาตให้ใช้ค่าจาก `.env` สำหรับ dev นี้แล้ว (ตอนไป production ต้องเปลี่ยน) แต่ยังห้ามพิมพ์ค่า secret ลงแชต/log/commit

## โครงสร้าง `src/`

```
configs/      การเชื่อมต่อ (dbConnect)
interfaces/   type และค่าคงที่ของแต่ละ model (IEntry, ENTRY_TYPES ฯลฯ)
models/       mongoose models + index (re-export ที่ models/index.ts)
services/     business logic — route และบอทเรียกชั้นนี้เท่านั้น
bot/          บอท Telegram (grammY): handler, ข้อความ/ปุ่ม, launcher (polling/webhook) เรียก services/ เท่านั้น
routes/       express routers (mount ที่ /api ผ่าน routes/routers.route.ts)
schemas/      zod schema ของแต่ละ endpoint (x.schema.ts)
middlewares/  errorHandler, validate (zod), auth (requireAuth/requireScope)
test/         helper ของ integration test (ไม่ติดเข้า build)
scripts/      งานครั้งเดียว เช่น syncIndexes
static/       config จาก env และข้อมูลคงที่ (defaultCategories)
utils/        logger, apiKey (hash/generate), AppError, rateLimiter, entryParser, zonedDate, dateRange
```

ชื่อไฟล์ตามชนิด: `x.model.ts`, `x.interface.ts`, `x.service.ts`, `x.route.ts`, `x.middleware.ts`, `x.util.ts`, `x.config.ts`

## ข้อตกลงที่ต้องไม่ฝ่าฝืน

1. **ชื่อ collection ขึ้นต้นด้วย `clt`**: `cltUsers`, `cltCategories`, `cltEntries`, `cltApiKeys`, `cltMeals`, `cltAiUsages`, `cltLoginTokens`, `cltSessions` ตั้งผ่านอาร์กิวเมนต์ที่ 3 ของ `model()` model ใหม่ต้องใช้ prefix เดียวกัน (ชื่อ model ในโค้ดไม่มี prefix)
2. **เงินเป็นจำนวนเต็มหน่วยย่อย** (`amountMinor`, THB = สตางค์) ห้ามใช้ float ยอดเป็นบวกเสมอ ทิศทางดูจาก `type` (expense/income) เพดาน 100 ล้านบาท (`MAX_AMOUNT_MINOR`) กัน parse เบอร์โทรเป็นยอดเงิน
3. **เวลาเก็บเป็น UTC** แสดงและจัดกลุ่มตาม `users.timezone` (default `Asia/Bangkok`)
4. **Soft delete**: ทุก query ปกติของ `cltEntries` และ `cltMeals` ต้องกรอง `deletedAt: null` มี TTL index ลบถาวรหลัง 30 วัน ห้ามลืมเงื่อนไขนี้ใน service ใหม่
5. **`autoIndex` ปิดอยู่** (`dbConnect.config.ts`) แก้ model/index แล้วต้องรัน `yarn db:sync` (production: `node build/scripts/syncIndexes.js`) โดยเฉพาะ unique index ของ `externalId` ที่ใช้กันบันทึกซ้ำ (FR-CAP-10) ถ้าไม่ sync การกันซ้ำจะไม่ทำงานเงียบๆ
6. **Idempotency**: `externalId` รูปแบบ `tg:<update_id>:<index>`, `line:<eventId>:<index>`, `app:<clientUuid>` unique ต่อ `(userId, externalId)` เฉพาะที่มีค่า
7. **Layering**: route และบอทเรียก `services/` เท่านั้น ห้ามแตะ model ตรงๆ กฎข้ามเอกสารที่ต้องอ่าน DB (เช่น ประเภทหมวดต้องตรงกับประเภท entry) อยู่ที่ service ส่วนกฎข้ามฟิลด์ในเอกสารเดียวอยู่ใน `pre("validate")` ของ model (note ห้ามมียอดและหมวด)
8. **API key**: เก็บเฉพาะ sha256 (`utils/apiKey.util.ts`) `keyHash` เป็น `select: false` ต้อง `.select("+keyHash")` เมื่อตรวจ key ห้าม log key จริง และ key จริงแสดงให้ผู้ใช้เห็นครั้งเดียวตอนสร้าง
9. **Env**: `dotenv-safe` เทียบ `.env` กับ `.env.example` เพิ่ม env ใหม่ต้องเพิ่มชื่อใน `.env.example` ด้วย (Docker image คัดลอกไฟล์นี้ไปบังคับ env ตอนรัน; ตัวแปรไม่บังคับให้เขียนเป็นคอมเมนต์ เช่น `# TRUST_PROXY=1`) ห้าม commit `.env` และห้ามพิมพ์ค่า secret ลงแชต/log/commit
10. **Logging**: ใช้ `utils/logger.util.ts` เท่านั้น ESLint ห้าม `console`

## ข้อควรรู้ของ stack

- Express 5: async handler throw ได้โดยไม่ต้องมี wrapper (error ไปที่ `globalErrorHandler`), `req.body` เป็น `undefined` เมื่อไม่มี body (`validateBody` จะตอบ 400)
- Mongoose: `pre` hook ในโปรเจกต์เขียนเป็น function ปกติโดยไม่ใช้ `next` และใช้ `this.invalidate(...)` ให้ทำตามแบบนี้ (ดู `entry.model.ts`)
- `tsconfig` เป็น CommonJS: ใช้ top-level `await` ไม่ได้ ห่อด้วย async function
- สไตล์: TS `strict`, indent 4 space, double quotes, comment ภาษาไทยได้

## ข้อควรรู้ของ parser (`parseMessage`)

- คืน `ok` (รายการ) หรือ `ask` + รหัสเหตุผล (`ParseAskReason` ใน `parser.interface.ts`) ชั้นบอทแปลงรหัสเป็นข้อความไทยเอง ไม่มี confidence: ไม่แน่ใจ = ask เสมอ
- หลายบรรทัด: พังบรรทัดใดก็ ask ทั้งข้อความ (พร้อมเลขบรรทัด) ไม่บันทึกบางส่วน; เพดาน 20 รายการต่อข้อความ; หลายรายการในบรรทัดเดียวไม่รองรับ (ได้ `ambiguous_numbers`)
- ไม่รองรับและต้อง ask: สกุลเงินอื่น ($, USD), ตัวคูณ (k, พัน, หมื่น, แสน, ล้าน, %), เบอร์โทร (มือถือ 10 หลัก, บ้าน 9 หลัก, มีขีด, +66), ปีสองหลัก, วันที่อนาคต, ยอดติดลบ/0
- วันที่: วันนี้/ไม่ระบุ = เวลา `now`, ย้อนหลัง = 12:00 ตามเขตเวลาผู้ใช้; `dd/mm` รับเฉพาะต้นหรือท้ายบรรทัด; ปี ≥ 2400 ถือเป็น พ.ศ.; ไม่ระบุปี = ปีปัจจุบันตามเขตเวลาผู้ใช้
- ห้าม `normalize("NFKC")` กับข้อความ: จะแตกสระอำ ("น้ำ" ไม่ตรง keyword หมวดอีกต่อไป)
- ยังไม่จัดหมวด (ต้องอ่าน DB — ทำใน service ข้อ 3) parser คืนแค่ `title`
- ข้อจำกัดที่รู้: ตัว parser เองยังอ่านหน่วยนับหลังตัวเลข ("กาแฟ 2 แก้ว") เป็นยอด 2 บาท (บอทดักก่อนใน `kcalCapture.util.ts` แต่ REST/ผู้เรียกอื่นไม่มีด่านนี้); "1/2 ไก่ 120" ที่ต้นบรรทัดถูกอ่านเป็นวันที่ 1 ก.พ.

## ข้อควรรู้ของ REST API (v1)

ทุก route อยู่ใต้ `/api/v1` ผ่าน rate limit → `createApiKeyAuth` → `createSessionAuth` → `requireAuth` ซึ่ง **fail closed**: ตอบ 401 ถ้า `res.locals.auth` (`IAuthContext`) ว่าง ผู้ตั้งค่ามีสองทาง: API key (Bearer) และ session cookie ของเว็บ ดู "ข้อควรรู้ของ auth" (test route ที่ไม่เกี่ยวกับ auth ใช้ header จำลอง `x-test-user` ใน `test/app.helper.ts`) ผลสำเร็จเป็น `{ data }` (รายการมี `pagination`) ผลล้มเหลวเป็น `{ code, message, details? }`

| Endpoint | scope | หมายเหตุ |
| --- | --- | --- |
| `POST /entries` | entries:write | ไม่ส่ง `categoryId` = จัดหมวดอัตโนมัติ; `source` มาจาก auth ไม่ใช่ body; `externalId` ซ้ำ = 200 รายการเดิม (201 เมื่อสร้างใหม่) |
| `GET /entries` | entries:read | กรอง from/to (วันที่ล้วนตามเขตเวลาผู้ใช้ รวมวัน `to`; ISO instant `to` ไม่รวม) type categoryId min/maxAmountMinor q tag, sort, page/limit (≤100), `trashed=true` ดูถังขยะ |
| `GET/PATCH/DELETE /entries/:id` | read/write | DELETE = soft delete; PATCH เปลี่ยน type ไม่ได้, `null` ล้างหมวด/โน้ต |
| `POST /entries/:id/restore` | entries:write | กู้ภายใน 30 วัน |
| `GET/POST /categories`, `PATCH /categories/:id` | categories:read/write | ไม่มี DELETE: `PATCH {archived:true}`; ชื่อซ้ำ 409 |
| `GET /me` | - | `{timezone,currency,source}` ใช้เช็คว่าล็อกอินอยู่ |
| `GET /meals` | meals:read | from/to page/limit; รวม draft (ผู้เรียกต้องไม่นับ) ใหม่สุดก่อน |
| `PATCH /meals/:id` | meals:write | `name` (มื้อรายการเดียว) `totalKcal` (= ยืนยัน) `eatenAt` `status:"confirmed"` |
| `DELETE /meals/:id`, `POST /meals/:id/restore` | meals:write | soft delete / กู้คืน; ไม่มี POST สร้างมื้อ (ทำผ่านบอท) |
| `GET /summary` | summary:read | `month=YYYY-MM` หรือ `from`+`to` (≤366 วัน) หรือไม่ส่ง = เดือนนี้; ตอบ current/previous (ยอดรวม รายหมวด รายวัน) เฉพาะ expense/income สกุลเงินของผู้ใช้ |

- Postman collection: `docs/postman/be-qol-log.postman_collection.json` (ตัวแปร `baseUrl` ตั้งต้น `http://localhost:8080/api/v1`, Authorization เป็น Bearer `{{apiKey}}` ที่ยังเป็นที่ว่าง) ถ้าเพิ่ม/เปลี่ยน endpoint ให้แก้ไฟล์นี้ด้วย
- Express 5: `req.query` เขียนทับไม่ได้ `validateQuery/validateParams` เก็บผลไว้ที่ `res.locals` อ่านด้วย `getValidated<T>(res, "query" | "params")`
- error ที่ตั้งใจโยนใช้ `AppError(status, code)`; `ValidationError` ของ mongoose → 400 อัตโนมัติ; ห้ามให้ route ตอบ error เอง
- `createEntry` (service) รับ `externalId` ได้ทุกรูปแบบ (`tg:`/`line:`/`app:`) แต่ REST รับเฉพาะ `app:<uuid>`; กันซ้ำอาศัย unique index จริงและคืนรายการเดิมแม้ถูกลบไปแล้ว
- จัดหมวดอัตโนมัติ (`matchCategory`): คำสำคัญที่ยาวสุดในชื่อชนะ ไม่เจอ = หมวด "อื่นๆ" (`via: "fallback"` ให้บอทใช้ถามยืนยัน) ยังไม่มี "จำคำที่ผู้ใช้แก้" (FR-DATA-05 ส่วนหลัง) `/undo` ของบอทใช้ `undoLastEntry` (soft delete รายการที่ *สร้างล่าสุด*)
- `aggregate` ไม่ cast ให้เหมือน `find`: `userId` ต้องเป็น `ObjectId` เอง (ดู `buildSummaryPipeline`)

## ข้อควรรู้ของ auth

- **ตัวตนเจ้าของ**: env `OWNER_TELEGRAM_USER_ID` (บังคับ — `dotenv-safe` จะไม่ให้ start ถ้าไม่มีใน `.env`) `bootstrapOwner` ใน `server.ts` สร้าง user role `owner` คนเดียว + seed หมวดเริ่มต้นทุกครั้งที่ start (เรียกซ้ำได้) เปลี่ยนค่า env = ย้ายเจ้าของคนเดิมไป Telegram id ใหม่ id เดิมหมดสิทธิ์ทันที บัญชีที่ถูกปิด (`isActive:false`) ไม่ถูกเปิดให้เอง
- **Telegram allowlist (FR-SEC-01)**: บอทเรียก `resolveTelegramUser(telegramUserId)` กับทุก update ได้ `IAuthContext` หรือ `null` (+ log warn พร้อม id) แล้วตอบปฏิเสธ ห้ามแตะข้อมูลก่อนผ่านจุดนี้ ผ่านเฉพาะ role `owner` ที่ active (family ใช้ LINE ใน phase 3) ส่วน secret token ของ webhook (FR-SEC-02) ดู "ข้อควรรู้ของบอท"
- **API key (FR-SEC-04)**: `Authorization: Bearer qol_...` ตรวจด้วย sha256, เพิกถอน/หมดอายุ/ผู้ใช้ถูกปิดมีผลทุก request ทุกกรณีที่ใช้ไม่ได้ตอบ 401 `INVALID_API_KEY` ข้อความเดียวกัน (เหตุผลจริงอยู่ใน log เป็นรหัสเท่านั้น ห้าม log key) source ของรายการที่สร้างผ่าน key เป็น `n8n` ทุกกรณี (ยังไม่มี `source` ต่อ key — ถ้าจะแยก mobile ต้องเพิ่มฟิลด์ใน `ApiKey` ก่อน) `lastUsedAt` เขียนอย่างมากนาทีละครั้ง
- **สร้าง key**: `yarn apikey create --name n8n --scopes entries:read,entries:write [--days 90]` พิมพ์ key ออก stdout ครั้งเดียว (ไม่ผ่าน logger) ไม่ใส่ `--days` = ไม่หมดอายุ; `yarn apikey list`; `yarn apikey revoke <id>` ต้อง start server อย่างน้อยหนึ่งครั้งก่อนเพื่อให้มี owner
- **Rate limit (FR-SEC-05)**: `utils/rateLimiter.util.ts` ในหน่วยความจำของ process เดียว (ต้องย้ายไป Redis/Mongo ถ้ารันหลาย instance) ต่อ IP 300 ครั้ง/นาทีทั้ง `/api`; key ที่ใช้ไม่ได้ครบ 10 ครั้งใน 15 นาที → key ผิดถัดไปได้ 429 แทน 401 **แต่ key ที่ถูกต้องผ่านเสมอ** (ตั้งใจ: key สุ่ม 256 บิตเดาไม่ได้ การบล็อก key ถูกไม่ช่วยอะไรและทำให้คนนอกล็อกเจ้าของออกได้ โดยเฉพาะหลัง proxy ที่ทุกคนมี IP เดียวกัน) ตรวจ key ก่อนเสมอ ความพยายามที่ถูกบล็อกไม่ถูกนับเพิ่ม คนที่ไม่ส่ง key ไม่ถูกกระทบ **หลัง reverse proxy/tunnel ต้องตั้ง env `TRUST_PROXY`** = จำนวนชั้น proxy ที่คุมเอง (1-5, ไม่รับ `true`) ไม่ตั้ง = ไม่มี proxy: ตั้งน้อยไป = ทุกคนใช้โควตา IP เดียวกัน ตั้งมากไป = ปลอม `X-Forwarded-For` หลบ rate limit ได้ (`utils/trustProxy.util.ts`)
- **เว็บ login (FR-SEC-03)**: เจ้าของพิมพ์ `/login` ในบอท → ลิงก์ใช้ครั้งเดียวอายุ 5 นาที (`<WEB_BASE_URL>/login#token=...`) → frontend เรียก `POST /auth/login {token}` → cookie `qol_session` (HttpOnly, SameSite=Strict, Secure เมื่อ https) อายุ 12 ชม. ไม่ต่ออายุ; `/logout` ในบอทตัดทุกเครื่อง DB เก็บแค่ sha256 (`services/session.service.ts`) **ไม่ใช่ Telegram Login ตาม requirement** (เจ้าของเลือกแบบนี้ 2026-12-10 เพราะยังไม่มีโดเมน) เพิ่มทีหลังได้โดยใช้ session เดิม
- **CSRF**: คำขอที่ไม่ใช่ GET/HEAD/OPTIONS ที่ใช้ cookie ต้องมี `Origin` ตรงกับ `WEB_BASE_URL` (403 `CSRF_BLOCKED`) ส่ง `Authorization` มา = ไม่ดู cookie; `POST /auth/login` และ `/auth/logout` ตรวจ `Origin` ทุกครั้ง
- **env** `WEB_BASE_URL` = origin ของ frontend (ไม่บังคับ; ไม่ตั้ง = `/login` ไม่ออกลิงก์; นอก localhost ต้อง https)
- **frontend อยู่คนละโฟลเดอร์** (เจ้าของสั่ง): repo นี้เป็น API อย่างเดียว ห้ามใส่หน้า HTML; สัญญาระหว่างสองฝั่งอยู่ที่ `docs/frontend.md` แก้ endpoint auth แล้วต้องแก้ไฟล์นี้ด้วย
- **ยังไม่มี**: endpoint จัดการ key ผ่าน REST

## ข้อควรรู้ของบอท (`src/bot/`)

- **env**: `TELEGRAM_BOT_TOKEN` (บังคับ จาก @BotFather; ใช้บอท dev แยกจาก prod) โหมด: ไม่ตั้ง `TELEGRAM_WEBHOOK_URL` = long polling (dev) ตั้ง = webhook (prod) ต้องตั้ง `TELEGRAM_WEBHOOK_SECRET` คู่กัน (16-256 ตัว `A-Za-z0-9_-`) URL ต้อง https มี path ค่าผิดรูปแบบ server ล้มตั้งแต่ start ก่อนต่อ DB (`bot/settings.ts`) ห้าม log token (`redactSecrets` ปิดไว้ใน error log) token ผิด/เน็ตไม่ถึง Telegram = `bot.init()` throw → server ไม่ start
- **ด่านต่อ update** (`bot/bot.ts`): (1) จับ error ทั้งหมดเอง (log + ตอบ "เกิดข้อผิดพลาดชั่วคราว") เพราะ webhook ของ grammY ไม่เรียก `bot.catch` — ปล่อยให้หลุดจะ 500 แล้ว Telegram ส่งซ้ำไม่หยุด (2) เฉพาะแชตส่วนตัว (กลุ่มถูกเมินเงียบ) (3) `resolveTelegramUser` (FR-SEC-01) คนนอกได้ข้อความปฏิเสธ อย่างมากนาทีละครั้งต่อ id (4) handler รับ `allowed_updates` แค่ `message` กับ `callback_query`
- **webhook (FR-SEC-02)**: grammY ตรวจ `X-Telegram-Bot-Api-Secret-Token` เอง ไม่ตรง = 401 ก่อนถึง handler; route อยู่ที่ path ของ `TELEGRAM_WEBHOOK_URL` (นอก `/api` ไม่ผ่าน rate limit/API key) polling ไม่เปิด route รับ update; ห้ามรันหลาย instance กับ token เดียวกัน (409)
- **บันทึก** (`capture.ts`): ข้อความ → `parseMessage` (`now` = เวลาของข้อความจาก Telegram ไม่ใช่เวลาประมวลผล) → `createEntry` ทีละรายการ `externalId = tg:<update_id>:<index>` update ซ้ำ = รายการเดิม และบอท *ตอบยืนยันซ้ำ* (ไม่ให้เงียบ) parse ไม่ได้ = ถามกลับพร้อมเหตุผลภาษาไทยจาก `ASK_TEXT` (Record ครบทุกรหัส เพิ่มรหัสใน parser แล้วลืมใส่ = คอมไพล์ไม่ผ่าน) ไม่บันทึกบางส่วน เดาหมวดไม่ออก (ตกหมวด "อื่นๆ") = บันทึกไว้ก่อนแล้วขึ้น *ปุ่มเลือกหมวด* แทนปุ่มปกติ (FR-CAP-04)
- **ปุ่ม** (`callbackData.ts`, `callbacks.ts`): callback_data = `<d|r|c|a|x|m|s>:<entryId>[:<categoryId>]` ≤ 64 ไบต์ ถอดรหัสเข้มงวด (ผิดรูป = เงียบ) service กรอง userId เสมอ ลบ → ข้อความ "ลบแล้ว" + ปุ่มกู้คืน; หลายรายการในข้อความเดียวมีแค่ปุ่มลบทีละรายการ (แก้ข้อความสรุปทีละบรรทัดไม่ได้ จึงเอาปุ่มออก + toast) ข้อความทั้งหมดส่งเป็น *ข้อความธรรมดา* (ไม่ใช้ parse_mode เพราะชื่อรายการของผู้ใช้มีอักขระพิเศษได้)
- **แก้ยอด**: กดปุ่ม → บอทส่งข้อความ force reply → ผู้ใช้ต้อง *ตอบ (reply)* ข้อความนั้น (`pendingEdits.ts` จำ message id → entryId ในหน่วยความจำ อายุ 10 นาที restart แล้วหาย) ข้อความที่ไม่ใช่การตอบยังเป็นการบันทึกใหม่ ยอดอ่านด้วย parser ตัวเดิม (`amountReply.ts` เติมชื่อสมมติหน้าข้อความ) รับเฉพาะยอดล้วน
- **คำสั่ง**: `/start` `/help` `/today` `/week` (เริ่มวันจันทร์) `/month` (เทียบเดือนก่อน) `/undo`; `/login` `/logout` (ดู "ข้อควรรู้ของ auth"); `/eat` `/cal` และรูปอาหาร (ดู "ข้อควรรู้ของแคลอรี่"); ยังไม่ทำ `/list` `/find` `/budget` `/note` และเสียง/ไฟล์แนบ (ตอบว่ายังไม่รองรับ)
- **ทดสอบ**: `bot.test.ts` (ฟังก์ชันล้วน), `launcher.test.ts` (webhook secret ผ่าน HTTP จริง), `bot.itest.ts` (ส่ง update จำลองเข้าบอทจริง + Mongo ชั่วคราว ดักการเรียก Telegram API ที่ `test/bot.helper.ts` ไม่ต้องมี token จริง) ทุกชุดที่ import `config` ต้องมี `TELEGRAM_BOT_TOKEN` ใน env (ใส่ในรูปแบบถูก ค่าอะไรก็ได้ตอนทดสอบ) **ยังไม่เคยทดสอบกับ Telegram จริง**

## ข้อควรรู้ของแคลอรี่ (FR-CAL)

- **ข้อความธรรมดา** (`utils/kcalCapture.util.ts`, ไม่ใช้ AI): ตัวเลขเป็นแคลอรี่เมื่อมีหน่วยตามหลังเท่านั้น (`แคล`, `kcal` ฯลฯ) `ข้าว 50 600แคล` = รายจ่าย + มื้อ (บอทตอบ 2 ข้อความ ลบแยกกัน ยังไม่ผูกกัน), `ข้าว 600แคล` = มื้ออย่างเดียว; `50 แคล 600` / `แคล 600` ถามกลับ; บรรทัดที่มีแคลเท่านั้นที่ถือ "เลข+ลักษณนาม" (`2 จาน`) เป็นจำนวน; ราคาอย่างเดียวไม่ประเมินแคลให้เอง
- **บอกเป็นปริมาณ** (ไฟล์เดียวกัน): เลข/ครึ่ง/หนึ่ง + ลักษณนามหรือหน่วยตวง (ถ้วย กรัม ถุง จาน ขีด มล. ฯลฯ) = ปริมาณ ไม่ใช่เงิน; `ข้าว 2 ถ้วย 40` = รายจ่าย 40 + ให้ AI ประเมิน (draft) ส่งให้ AI เฉพาะชื่อกับปริมาณ; มีรายจ่ายคู่กันแล้ว AI ปิดหรือบอกว่าไม่ใช่อาหาร = เงียบ ข้อความที่ไม่มีหน่วยแคล/ปริมาณใช้ `parseMessage` ตามเดิม
- **ข้อมูล**: มื้ออาหารอยู่ใน `cltMeals` แยกจากรายการเงิน `status` = `draft` (ผลจาก AI รอยืนยัน **ไม่นับ**) / `confirmed`; `aiKcal` เก็บค่าที่ AI ประเมินไว้แม้ผู้ใช้แก้ `totalKcal` แล้ว; `externalId = tg:<update_id>:0` กัน update ซ้ำ (ต้อง `yarn db:sync`); ตัวนับโควตา `cltAiUsages` ใช้ `_id` เป็น `<userId>:<วัน>` จึงกันได้โดยไม่พึ่ง index
- **บอท**: `/eat <อาหาร> <kcal>` กรอกเอง (นับทันที), `/eat <อาหาร>` หรือรูป = ให้ AI ประเมิน, `/cal` ยอดวันนี้+รายวันของสัปดาห์ เลขเปล่าต่ำกว่า 20 ถามกลับ (จำนวนหรือแคลอรี่) แก้ตัวเลข = ตอบข้อความ force reply (นับเป็นยืนยัน) `/undo` ไม่แตะมื้ออาหาร ใช้ปุ่มลบ
- **AI** (`services/calorieEstimator.service.ts`): `@anthropic-ai/sdk`, structured output, `effort: low`, fallback `"default"` เฉพาะรุ่นที่รองรับ; Express เรียกตรง ไม่ผ่าน n8n (ต่างจาก requirements หัวข้อ AI features ยังรอเจ้าของยืนยัน) รูป**ไม่ถูกเก็บ** และทุกรูปที่เจ้าของส่งจะถูกส่งออกไปบริการภายนอกเมื่อเปิด AI
- **env** (ไม่บังคับ): `ANTHROPIC_API_KEY` (มี = เปิด AI), `CALORIE_AI` on/off, `CALORIE_MODEL` (default `claude-opus-5-5`), `CALORIE_DAILY_LIMIT` (default 20 ต่อผู้ใช้ต่อวัน นับก่อนเรียก แม้เรียกแล้วล้ม)
- **ทดสอบ**: ห้ามเรียก API จริงในเทสต์ (มีค่าใช้จ่าย) — `createBot` ไม่ระบุ estimator = ปิด AI; `calorieEstimator.test.ts` ดัก `fetch` ของ SDK **ยังไม่เคยเรียก API จริง** จึงยังไม่รู้ความแม่นกับอาหารจริง
- **ยังไม่มี**: สร้างมื้อผ่าน REST, ผูกมื้อกับรายจ่าย, ผู้ใช้คนที่สอง; ส่งรูปหลายรูปในอัลบั้มเดียว = หลายมื้อ

## ข้อควรรู้ของ docker compose

- **ฐานข้อมูลคือ MongoDB Atlas เท่านั้น** (เจ้าของโปรเจกต์ไม่ใช้ mongo ในเครื่อง ห้ามเพิ่ม service mongo ใน compose) compose อ่านค่า `CONNECTION_STRING`/`DATABASE_*`/`OWNER_TELEGRAM_USER_ID`/`TELEGRAM_BOT_TOKEN` จาก `.env` ข้างไฟล์ผ่าน `${...}` (ไม่ส่งไฟล์ `.env` เข้า container — `.dockerignore` กันไว้) ขาดตัวไหน `compose up` ล้มพร้อมบอกชื่อ ต้องเพิ่ม IP ของเครื่องที่รัน docker ใน Network Access ของ Atlas
- **บริการ**: `api` (เปิด `127.0.0.1:${API_PORT:-8080}` เท่านั้น มี healthcheck `/healthCheck`; container `read_only`, `cap_drop: ALL`, `no-new-privileges`, user ไม่ใช่ root) และ `db-sync` (profile `tools` ไม่รันตอน `up` สั่งเองด้วย `docker compose run --rm db-sync` เพราะการซิงก์แก้ index ของฐานจริง)
- **บอท**: ไม่ตั้ง `TELEGRAM_WEBHOOK_URL` = long polling (ใช้ได้เลยที่บ้านโดยไม่ต้องมี URL สาธารณะ) **ห้ามรันพร้อม `yarn server` ที่ใช้ token เดียวกัน** (409) dev/prod แยกบอทและแยกฐาน: `docker compose --env-file .env.prod up -d` (`.env.prod` อยู่ใน `.gitignore`) token ผิด = api start ไม่ผ่านและ restart วนไป (ตั้งใจ ดู `docker compose logs api`)
- **ใช้งานใน container**: `docker compose exec api node build/scripts/apiKey.js create --name n8n --scopes entries:read` (list/revoke เหมือน `yarn apikey`)
- backup อัตโนมัติมีเฉพาะ stack ของ server จริง (ดูหัวข้อถัดไป) ฐาน dev ไม่มี; ถ้าจะเปิด api ออกอินเทอร์เน็ตผ่าน proxy/tunnel ต้องตั้ง `TRUST_PROXY` ใน `.env` ก่อน (compose ส่งต่อให้) ดู "ข้อควรรู้ของ auth"
- **ตรวจแล้ว**: build อิมเมจ (ไม่มี `.env` ในอิมเมจ), `db-sync` และ `api` ใน container ต่อ Atlas ผ่านบนฐานชั่วคราว (สร้าง owner, ซิงก์ index, start จนถึงขั้นเรียก Telegram) **ยังไม่เคยรันครบวงกับ token จริงใน container**

## ข้อควรรู้ของการ deploy (server จริง)

- คู่มือ `docs/deploy.md`; รัน `docker-compose.yml` ซ้อนด้วย `docker-compose.prod.yml` กับ `.env.prod` (ตัวอย่าง `deploy/env.prod.example`)
- **อิมเมจ build บนเครื่อง dev** ด้วย `deploy/push.sh <tag>` แล้ว push ผ่าน SSH tunnel ขึ้น `registry:3` บน server ที่ฟังเฉพาะ `127.0.0.1:5000` (ไม่มีรหัสผ่าน ห้ามเปิดออกอินเทอร์เน็ต; Mac push เป็น `host.docker.internal:5055`, server pull เป็น `localhost:5000`) (`linux/amd64`; ต้องมี `../fe-qol-log`) server แค่ pull ตาม `REGISTRY`/`TAG` ใน `.env.prod` ไม่มีซอร์สโค้ดบน server; ขั้น build ใน Dockerfile รันแบบ `--platform=$BUILDPLATFORM` **ถ้าเพิ่ม dependency ที่มีโค้ด native ต้องเอาออก**
- `web` = Caddy (`deploy/Caddyfile`) จุดเดียวที่เปิดออกอินเทอร์เน็ต (80/443) เสิร์ฟหน้าเว็บและส่ง `/api` `/auth` ให้ `api`; prod ตั้ง `TRUST_PROXY=1` และ `WEB_BASE_URL=https://$DOMAIN` ให้เอง **เพิ่ม path ของ backend นอก `/api` `/auth` (เช่น webhook) ต้องเพิ่มใน Caddyfile ด้วย** และถ้าเพิ่ม proxy อีกชั้น (เมฆส้มของ Cloudflare) ต้องแก้ `TRUST_PROXY` กับ `trusted_proxies`
- CSP ของหน้าเว็บอยู่ใน Caddyfile: ถ้าหน้าเว็บเริ่มโหลดของจากโดเมนอื่นต้องแก้ที่นี่
- `backup` (`deploy/backup.sh` ในอิมเมจ `mongo:8.0`): `mongodump` ฐานของแอปตอน 02:00 ไทย (และตอน start ถ้าไม่มีไฟล์ใน 24 ชม.) เก็บ 14 วันใน volume `backups` แจ้งผลทาง Telegram; `restore` กู้ลงฐานชื่ออื่นเท่านั้น **ต่างจาก FR-N8N-06 ที่ระบุ cloud storage**: ไฟล์อยู่บน server เครื่องเดียว
- **ตรวจแล้วบนเครื่อง dev** (2026-12-10): build ทั้งสองอิมเมจ, db-sync/backup/restore กับ Atlas บนฐานชั่วคราว (ลบแล้ว), แจ้งผลกับ Telegram ปลอม, หน้าเว็บผ่าน Caddy ในเบราว์เซอร์ (CSP ไม่บล็อก), HTTPS ด้วยใบรับรองในเครื่อง, ปลอม `X-Forwarded-For` ไม่ผ่าน อิมเมจ `linux/amd64` ที่ build จาก Mac โหลดโมดูลได้ และ compose รันได้โดยมีแต่ไฟล์ตั้งค่า **ยังไม่เคย push ขึ้น registry จริง หรือรันบน server จริง โดเมนจริง หรือ token จริง**

## สถาปัตยกรรมที่ตกลงไว้

- **Express + grammY ถือบอท Telegram หลัก** (dev: long polling, prod: webhook พร้อม secret token) บอท 1 ตัวมี webhook ได้ที่เดียว ห้ามให้ n8n ใช้ Telegram Trigger กับ token เดียวกัน
- **n8n** ทำงานตั้งเวลาและ integration: รับ event จาก Express ทาง webhook (secret header) และเรียก REST API ด้วย API key แบบมี scope (`entries:read` ฯลฯ) ไม่ใช้ token ผู้ใช้
- ข้อมูลทุกอย่างผ่าน REST API ชุดเดียวกัน (บอท เว็บ n8n มือถือ) ไม่สร้างตรรกะซ้ำต่อช่องทาง

## สถานะงาน

- [x] 0. เก็บของค้างใน template (`.env.example`, exit(1) เมื่อ start ล้มเหลว, Express 5, Mongoose 9)
- [x] 1. ออกแบบข้อมูล: user, category, entry, apiKey + index + หมวดเริ่มต้น + `db:sync`
- [x] 2. Parser ข้อความ ("กาแฟ 65", "เมื่อวาน ข้าว 80", "+ เงินเดือน 30000") เป็น pure function พร้อม unit test และเลือก test runner — `utils/entryParser.util.ts` (`parseMessage`) + `utils/zonedDate.util.ts` ดู "ข้อควรรู้ของ parser" ด้านล่าง
- [x] 3. Service layer + REST (entries CRUD, categories, `GET /summary`) ใช้ zod ต่อ endpoint — ดู "ข้อควรรู้ของ REST API" (ยังเรียกใช้จริงไม่ได้จนกว่าจะทำ auth ข้อ 4)
- [x] 4. Auth: Telegram allowlist, API key middleware, rate limit, bootstrap owner user + `seedDefaultCategories` — ดู "ข้อควรรู้ของ auth"
- [x] 5. Telegram bot (grammY): handler ข้อความ, `/undo` `/today` `/week` `/month`, ปุ่ม inline, webhook secret — ดู "ข้อควรรู้ของบอท" (ยังไม่ได้ลองกับ Telegram จริง)
- [ ] 7. deploy ขึ้น server (ไฟล์พร้อมแล้ว เจ้าของยังต้องสร้าง server/โดเมน/บอท prod เอง)
- [x] 6. `docker-compose.yml` (api ใช้ Atlas ไม่มี mongo ในเครื่อง) — ดู "ข้อควรรู้ของ docker compose" ยังเหลือเพิ่ม n8n/web ใน phase 2

## ค้างอยู่และยังไม่ได้ตรวจ

- ตรวจกับ MongoDB จริงแล้ว (integration test, Atlas 8.0): unique partial index ของ `externalId`, TTL 30 วัน (ตรวจที่ตัว index ไม่ได้รอ 30 วันจริง), `seedDefaultCategories`, `keyHash` select:false ฐาน `QOL` ของ dev ยังว่าง (ไม่มี collection) ต้องรัน `yarn db:sync` ก่อนใช้งานจริง
- ยังไม่ได้ทดสอบ: ความช้าเมื่อข้อมูลเยอะ (ค้นคำใช้ regex หลังกรอง userId+deletedAt ด้วย index ซึ่งพอสำหรับข้อมูลส่วนตัว), การรันพร้อมกันหลาย instance
- `src/utils/validator.util.ts` เป็น zod schema ของโปรเจกต์อื่น (fuel transaction) ที่ติดมากับ template ควรลบ
- `README.md` ยังเขียนคำสั่ง npm ทั้งที่โปรเจกต์ใช้ yarn

## วิธีทำงานร่วมกัน

- ก่อนเปลี่ยน schema หรือ index ให้บอกผลกระทบต่อข้อมูลเดิมก่อน
- อย่า commit หรือ push ถ้าไม่ได้ถูกสั่ง และอย่าเปิด/อ่านค่าใน `.env`
- เจอสิ่งที่ขัดกับ `docs/requirements.md` ให้บอก ไม่ต้องแก้ requirement เอง
