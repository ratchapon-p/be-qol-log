import { createHash, randomBytes } from "crypto";

export const API_KEY_PREFIX = "qol_";

export const hashApiKey = (plain: string): string => createHash("sha256").update(plain).digest("hex");

// key สุ่ม 256 bit จึงใช้ sha256 ธรรมดาได้ (ไม่ต้อง bcrypt เพราะไม่ใช่รหัสผ่านที่คนตั้ง)
// plain แสดงให้ผู้ใช้เห็นครั้งเดียวตอนสร้าง; ในฐานข้อมูลเก็บแค่ prefix และ keyHash
export const generateApiKey = (): { plain: string; prefix: string; keyHash: string } => {
    const plain = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
    return { plain, prefix: plain.slice(0, 12), keyHash: hashApiKey(plain) };
};
