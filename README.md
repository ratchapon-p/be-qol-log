# express-template

Template สำหรับเริ่มโปรเจกต์ Node.js + Express + TypeScript (MongoDB / zod / helmet)

## เริ่มใช้งาน

```bash
cp .env.example .env   # แล้วแก้ค่าใน .env
npm install
npm run server         # dev (nodemon + ts-node)
npm run build && npm start
```

- Health check: `GET /healthCheck`
- สร้าง index ใน MongoDB: `yarn db:sync` (autoIndex ปิดอยู่ ต้องรันหลังเพิ่ม/แก้ model; บน production ใช้ `node build/scripts/syncIndexes.js`)
- เพิ่ม route ที่ `src/routes/routers.route.ts` (mount ที่ `/api`)

## โครงสร้าง

```
src/
  configs/      การเชื่อมต่อ (MongoDB)
  middlewares/  error handler, validate (zod)
  interfaces/   type และค่าคงที่ของแต่ละ model (entry, category, user, apiKey)
  models/       mongoose models และ index
  services/     business logic (route และบอทเรียกชั้นนี้)
  scripts/      งานครั้งเดียว เช่น sync index
  routes/       express routers
  static/       config จาก env
  utils/        logger และ helper ต่าง ๆ
```
