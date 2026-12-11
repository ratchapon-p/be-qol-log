import { RequestHandler } from "express";
import { authenticateApiKey } from "../services/auth.service";
import { AppError } from "../utils/appError.util";
import { FixedWindowRateLimiter } from "../utils/rateLimiter.util";
import { logger } from "../utils/logger.util";
import { clientKey, rateLimitedError } from "./rateLimit.middleware";

// ยืนยันตัวตนด้วย API key (FR-SEC-04): Authorization: Bearer qol_...
//   ไม่มี Authorization       → ปล่อยผ่าน ให้ requireAuth ตอบ 401 (หรือให้ผู้ยืนยันตัวตนวิธีอื่นตั้ง res.locals.auth)
//   มีแต่ใช้ไม่ได้ (ผิดรูปแบบ/ไม่รู้จัก/เพิกถอน/หมดอายุ/ผู้ใช้ถูกปิด) → 401 INVALID_API_KEY ข้อความเดียวกันทุกกรณี
//   key ที่ใช้ไม่ได้ซ้ำจาก IP เดิมเกินโควตา → 429 แทน 401 (หน่วง/เตือนคนเดา key)
// key ที่ "ถูกต้อง" ผ่านเสมอ แม้ IP นั้นถูกล็อกอยู่: key สุ่ม 256 บิตเดาไม่ได้อยู่แล้ว การบล็อก key ถูกไม่ได้ช่วยอะไร
// แต่ทำให้คนนอกล็อกเจ้าของออกจากระบบได้ (โดยเฉพาะหลัง proxy ที่ทุกคนมี IP เดียวกัน) ภาระ DB ของการเดาถูกจำกัดด้วย limiter ต่อ IP
// ของ /api อยู่แล้ว (300 ครั้ง/นาที) และ key ที่รูปแบบผิดไม่แตะ DB เลย
// failureLimiter นับเฉพาะความล้มเหลว จึงส่งเข้ามาเพื่อให้ทดสอบด้วยโควตาเล็กได้
export const createApiKeyAuth =
    (failureLimiter: FixedWindowRateLimiter): RequestHandler =>
    async (req, res, next) => {
        const header = req.header("authorization");
        if (header === undefined) {
            next();
            return;
        }

        const match = /^Bearer\s+(\S+)$/i.exec(header);
        const result = match ? await authenticateApiKey(match[1]) : ({ ok: false, reason: "malformed" } as const);
        if (result.ok) {
            res.locals.auth = result.auth;
            next();
            return;
        }

        const ip = clientKey(req);
        const gate = failureLimiter.peek(ip);
        if (!gate.allowed) {
            // ล็อกอยู่แล้ว: ไม่นับเพิ่ม (หน้าต่างไม่ถูกต่อเวลาให้คนที่ยังเดาอยู่)
            res.setHeader("Retry-After", String(gate.retryAfterSeconds));
            next(rateLimitedError(gate.retryAfterSeconds));
            return;
        }
        failureLimiter.hit(ip);
        logger.warn("[Auth] api key rejected", { reason: result.reason, ip });
        next(new AppError(401, "INVALID_API_KEY", "Invalid API key"));
    };
