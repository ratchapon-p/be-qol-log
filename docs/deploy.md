# Deploy ขึ้น server

เครื่องเดียวรันสามอย่าง: `web` (Caddy ออกใบรับรอง HTTPS ให้เอง + หน้าเว็บ), `api` (REST + บอท), `backup` (สำรองฐานทุกคืน)
ฐานข้อมูลอยู่บน MongoDB Atlas เหมือนเดิม

อิมเมจ build บนเครื่องของคุณ แล้ว push ผ่าน SSH ขึ้น registry ที่รันอยู่บน server เอง ส่วน server แค่ pull มารัน จึงไม่ต้องมีซอร์สโค้ดบน server

```
https://<โดเมน>  →  Caddy ┬ /api, /auth  → api:8080
                          └ อื่นๆ         → ไฟล์หน้าเว็บ
```

ค่าที่ต้องแทนในคำสั่ง: `SERVER_IP` = IP ของ server, โดเมนตัวอย่างคือ `log.example.com`

## 1. สิ่งที่ต้องเตรียม

**Server** (แนะนำ AWS Lightsail, Singapore, Ubuntu LTS, RAM 2 GB)
- ผูก Static IP กับเครื่อง
- แท็บ Networking เปิดพอร์ต 22, 80, 443 (ต้องเปิด 80 ด้วย ใช้ออกใบรับรอง)
- ดาวน์โหลด SSH key

**โดเมน** (Cloudflare)
- เพิ่ม A record ชื่อ `log` ชี้ไป `SERVER_IP`
- Proxy status ต้องเป็น **DNS only** (เมฆสีเทา) ถ้าเปิดเมฆสีส้ม rate limit จะเห็นทุกคนเป็น IP ของ Cloudflare ต้องแก้ค่าก่อน

**MongoDB Atlas** (แยกจาก dev)
- Database Access: สร้างผู้ใช้ใหม่ ให้สิทธิ์ `readWrite` บนฐาน `QOL_prod` และ `QOL_restore` (ฐานหลังไว้ใช้ตอนกู้ข้อมูล)
- Network Access: เพิ่ม `SERVER_IP` (ไม่ต้องเปิด 0.0.0.0/0)

**Telegram**
- สร้างบอทตัวใหม่ที่ @BotFather สำหรับใช้จริง (token เดียวกันรันสองที่พร้อมกันไม่ได้)
- เปิดแชตกับบอทตัวใหม่แล้วกด Start หนึ่งครั้ง ไม่งั้นบอทส่งผล backup ให้ไม่ได้

## 2. ติดตั้ง Docker บน server

```bash
ssh -i <ไฟล์ key> ubuntu@SERVER_IP
```

```bash
curl -fsSL https://get.docker.com | sudo sh
```

```bash
sudo usermod -aG docker $USER
```

ออกจาก SSH แล้วเข้าใหม่หนึ่งครั้ง

## 3. Registry บน server และการ push อิมเมจ

registry ฟังเฉพาะ `127.0.0.1` ของ server จึงไม่ต้องเปิดพอร์ตใน firewall และคนนอกเข้าไม่ได้
**ห้ามเปลี่ยนเป็น `-p 5000:5000`** registry ตัวนี้ไม่มีรหัสผ่าน ใครเข้าถึงได้ก็วางอิมเมจให้ server ของคุณรันได้

**บน server** (ครั้งเดียว)

```bash
docker run -d --name registry --restart unless-stopped -p 127.0.0.1:5000:5000 -v registry_data:/var/lib/registry -e OTEL_TRACES_EXPORTER=none registry:3
```

**บนเครื่องของคุณ** เปิด tunnel ทิ้งไว้ในเทอร์มินัลหนึ่งหน้าต่าง (ไม่มีข้อความขึ้นคือปกติ ปิดด้วย Ctrl+C)

```bash
ssh -i <ไฟล์ key> -N -L 5055:localhost:5000 ubuntu@SERVER_IP
```

ใช้พอร์ต 5055 ฝั่งเครื่องคุณ เพราะ 5000 บน macOS มักถูก AirPlay ใช้อยู่

อีกหน้าต่างหนึ่ง จากโฟลเดอร์ `be-qol-log`

```bash
docker buildx build --platform linux/amd64 --output type=image,name=host.docker.internal:5055/be-qol-log:v1.0.0,push=true,registry.insecure=true .
```

```bash
docker buildx build --platform linux/amd64 --output type=image,name=host.docker.internal:5055/fe-qol-log:v1.0.0,push=true,registry.insecure=true ../fe-qol-log
```

หรือใช้คำสั่งเดียว `deploy/push.sh v1.0.0` ที่ทำสองอย่างนี้ให้

- `host.docker.internal` คือเครื่องของคุณเมื่อมองจากใน Docker (`localhost` ใช้ไม่ได้ เพราะชี้ไปข้างใน Docker เอง)
- `registry.insecure=true` ทำให้ไม่ต้องแก้ค่า Docker Desktop ข้อมูลช่วงข้ามอินเทอร์เน็ตเข้ารหัสด้วย SSH อยู่แล้ว
- server เห็นอิมเมจเดียวกันนี้ในชื่อ `localhost:5000/be-qol-log:v1.0.0`

## 4. ตั้งค่าและเปิดใช้

**ส่งไฟล์ตั้งค่าขึ้น server** (บนเครื่องของคุณ จากโฟลเดอร์ `be-qol-log`)

```bash
rsync -avz -e "ssh -i <ไฟล์ key>" docker-compose.yml docker-compose.prod.yml deploy ubuntu@SERVER_IP:~/qol/
```

**ที่เหลือทำบน server**

```bash
cd ~/qol && cp deploy/env.prod.example .env.prod && chmod 600 .env.prod && nano .env.prod
```

กรอกให้ครบตามคอมเมนต์ในไฟล์ (รวม `REGISTRY` กับ `TAG` ที่เพิ่ง push) แล้วตั้งคำสั่งย่อ `qol` ไว้ใช้ต่อ

```bash
echo "alias qol='docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml'" >> ~/.bashrc && source ~/.bashrc
```

คำสั่ง `qol` ทุกคำสั่งต้องรันในโฟลเดอร์ `~/qol`

```bash
qol pull
```

```bash
qol run --rm db-sync
```

```bash
qol up -d
```

## 5. ตรวจว่าใช้ได้

```bash
qol ps
```

- ทั้ง `api` `web` `backup` ต้องเป็น running และ `api` เป็น healthy
- เปิด `https://log.example.com` เห็นหน้าเข้าสู่ระบบ
- พิมพ์ `กาแฟ 65` ในบอท prod แล้วพิมพ์ `/login` กดลิงก์ เห็นรายการบนเว็บ
- มีข้อความ "สำรองข้อมูลสำเร็จ" จากบอท (ทำครั้งแรกตอนเปิด ครั้งต่อไปตี 2 เวลาไทย)

## Backup และกู้คืน

ไฟล์อยู่ใน volume `backups` บน server เก็บ 14 วัน

```bash
qol run --rm backup now
```

```bash
qol run --rm backup list
```

**กู้คืน** กู้ลงฐานใหม่เสมอ (สคริปต์ไม่ยอมเขียนทับฐานที่ใช้อยู่) แล้วค่อยแก้ `DATABASE_NAME=QOL_restore` ใน `.env.prod` และ `qol up -d`

```bash
qol run --rm backup restore <ชื่อไฟล์> QOL_restore
```

FR-OPS-03: ลองกู้อย่างน้อยหนึ่งครั้งก่อนใช้จริง แล้วลบฐาน `QOL_restore` ใน Atlas

**สำเนานอก server** (ควรทำเป็นระยะ เพราะถ้าเครื่องหาย ไฟล์ backup หายด้วย)

```bash
cd ~/qol && mkdir -p ~/qol-backups && qol cp backup:/backups/. ~/qol-backups
```

```bash
rsync -avz -e "ssh -i <ไฟล์ key>" ubuntu@SERVER_IP:~/qol-backups/ ~/qol-backups/
```

คำสั่งแรกรันบน server คำสั่งที่สองรันบนเครื่องของคุณ

## อัปเดตเวอร์ชัน

บนเครื่องของคุณ เปิด tunnel (ข้อ 3) แล้ว push ด้วย tag ใหม่ (ห้ามใช้ tag เดิมซ้ำ จะย้อนกลับไม่ได้)

```bash
deploy/push.sh v1.0.1
```

บน server แก้ `TAG=v1.0.1` ใน `.env.prod` แล้ว

```bash
cd ~/qol && qol pull && qol up -d
```

- ถ้าแก้ model หรือ index ให้รัน `qol run --rm db-sync` ก่อน `up -d`
- ถ้าแก้ไฟล์ compose หรือใน `deploy/` ต้องส่งไฟล์ตั้งค่าขึ้นไปใหม่ด้วย (ข้อ 4)
- ย้อนเวอร์ชัน: เปลี่ยน `TAG` กลับเป็นตัวเก่าแล้วรันคำสั่งเดิม

## เมื่อมีปัญหา

| อาการ | ดูที่ |
| --- | --- |
| เปิดเว็บไม่ได้ / ใบรับรองไม่ออก | `qol logs web` มักเป็น DNS ยังไม่ชี้มา หรือพอร์ต 80/443 ปิด |
| `api` restart วน | `qol logs api` มักเป็น IP ไม่อยู่ใน Network Access ของ Atlas, รหัสฐานผิด หรือ token ผิด |
| บอทไม่ตอบ / log ขึ้น 409 | มีที่อื่นรัน token เดียวกันอยู่ |
| `/login` ไม่ออกลิงก์ | ตรวจ `DOMAIN` ใน `.env.prod` |
| push ขึ้น `connection refused` | tunnel ปิดอยู่ หรือ registry บน server ไม่ได้รัน (`docker ps`) |
| `qol pull` ขึ้น `not found` | tag ใน `.env.prod` ไม่ตรงกับที่ push |
| `exec format error` | อิมเมจผิดสถาปัตยกรรม ให้ build ด้วย `deploy/push.sh` |
| backup ล้ม | `qol logs backup` |

**ห้ามรัน `qol down -v`** ตัว `-v` ลบไฟล์ backup และใบรับรอง HTTPS ทิ้ง
