# สิ่งที่ frontend ต้องรู้ (backend: be-qol-log)

## ต่อกับ backend

- frontend กับ backend ต้องอยู่ **origin เดียวกันในมุมของเบราว์เซอร์**: ตอน dev ให้ dev server ของ frontend proxy `/api` และ `/auth` ไป `http://localhost:8080` ตอน production ใช้ reverse proxy โดเมนเดียว backend ไม่เปิด CORS
- ตั้ง `WEB_BASE_URL` ใน `.env` ของ backend เป็น origin ของ frontend (เช่น `http://localhost:5173`) แล้ว restart ค่านี้ใช้ทำลิงก์ `/login` และตรวจ `Origin`

## Login

1. เจ้าของพิมพ์ `/login` ในบอท ได้ลิงก์ `<WEB_BASE_URL>/login#token=<token>` (ใช้ครั้งเดียว อายุ 5 นาที)
2. **frontend ต้องมีหน้า `/login`**: อ่าน token จาก `location.hash` ลบออกจาก URL ด้วย `history.replaceState` แล้วแสดงปุ่มให้กดยืนยัน
3. กดปุ่ม → `POST /auth/login` body `{"token":"..."}` สำเร็จได้ 200 และ cookie `qol_session` (HttpOnly อ่านจาก JavaScript ไม่ได้ อายุ 12 ชม.) ลิงก์ใช้ไม่ได้ = 401 `INVALID_LOGIN_TOKEN` ให้บอกผู้ใช้ขอลิงก์ใหม่
4. เช็คสถานะ: `GET /api/v1/me` → 200 `{data:{timezone,currency,source}}` หรือ 401
5. ออกจากระบบ: `POST /auth/logout`

เบราว์เซอร์ใส่ cookie และ header `Origin` ให้เองเมื่อเรียก path เดียวกัน (`fetch("/api/v1/...")`) ห้ามตั้ง `Referrer-Policy: no-referrer` ใน frontend เพราะจะทำให้ POST ส่ง `Origin: null` แล้วได้ 403 `CSRF_BLOCKED` (ใช้ `same-origin` ได้) ไม่ต้องใช้ API key ในเว็บ และห้ามใส่ key ลงในโค้ด frontend

## ข้อมูล

- ผลสำเร็จเป็น `{ data }` (รายการมี `pagination`) ผลล้มเหลวเป็น `{ code, message, details? }`
- ยอดเงินเป็นจำนวนเต็มหน่วยย่อย (`amountMinor`, สตางค์) เวลาเป็น UTC ให้แสดงตาม `timezone` จาก `/me`
- endpoint ที่มี: `/api/v1/entries`, `/api/v1/categories`, `/api/v1/summary`, `/api/v1/meals` ตัวอย่างครบใน [Postman collection](postman/be-qol-log.postman_collection.json)
- มื้ออาหาร: `status` = `draft` (AI ประเมิน รอยืนยัน **ห้ามนับในยอด**) หรือ `confirmed`; เพิ่มมื้อใหม่ผ่านบอทเท่านั้น
