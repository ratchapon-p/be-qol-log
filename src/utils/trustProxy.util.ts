// ค่า TRUST_PROXY ใน env → ค่าที่ส่งให้ app.set("trust proxy", ...) (ตัวนับ rate limit ใช้ req.ip)
//   ไม่ตั้ง/ว่าง = ปิด: ใช้ IP ของการเชื่อมต่อตรง (ถูกต้องเมื่อไม่มี proxy คั่น)
//   จำนวนเต็ม 1-5 = จำนวนชั้น proxy ที่เราคุมเอง (เช่น cloudflared/nginx 1 ชั้น = 1) ถึงจะเชื่อ X-Forwarded-For จากชั้นนั้น
// ไม่รับ "true" โดยตั้งใจ: เท่ากับเชื่อ X-Forwarded-For ทุกตัว ใครก็ปลอม IP หลบ rate limit ได้
// ผิดชั้นก็อันตรายทั้งสองทาง: ตั้งน้อยไป = ทุกคนมี IP ของ proxy เดียวกัน, ตั้งมากไป = ผู้โจมตีปลอม IP ได้
export const parseTrustProxy = (raw: string | undefined): number | false => {
    const value = raw?.trim() ?? "";
    if (value === "" || value === "0") return false;
    if (!/^[1-5]$/.test(value)) {
        throw new Error("TRUST_PROXY must be empty (off) or the number of proxy hops you control (1-5), not \"true\"");
    }
    return Number(value);
};
