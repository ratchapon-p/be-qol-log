import { Request, RequestHandler } from "express";
import { AppError } from "../utils/appError.util";
import { FixedWindowRateLimiter } from "../utils/rateLimiter.util";

// ค่าเริ่มต้น (FR-SEC-05): ตัวนับในหน่วยความจำของ process เดียว
//   ip            : ทุก request ของ /api ต่อ IP — กัน client พังที่ยิงไม่หยุด (n8n วนลูปผิด)
//   authFailure   : เฉพาะ request ที่ยืนยันตัวตนไม่ผ่าน ผิดครบ 10 ครั้งใน 15 นาทีจะถูกบล็อกจากนั้น
// หมายเหตุ: ถ้าวางหลัง reverse proxy (cloudflared/Tailscale funnel) ต้องตั้ง app.set("trust proxy", ...) ตอน deploy
// ไม่งั้น req.ip เป็นของ proxy ทุก request จะใช้ตัวนับร่วมกัน
export const defaultLimiters = {
    ip: new FixedWindowRateLimiter({ windowMs: 60_000, max: 300 }),
    authFailure: new FixedWindowRateLimiter({ windowMs: 15 * 60_000, max: 10 }),
};

export const clientKey = (req: Request): string => req.ip ?? "unknown";

export const rateLimitedError = (retryAfterSeconds: number): AppError =>
    new AppError(429, "RATE_LIMITED", "Too many requests", { retryAfterSeconds });

export const rateLimit =
    (limiter: FixedWindowRateLimiter, keyOf: (req: Request) => string = clientKey): RequestHandler =>
    (req, res, next) => {
        const result = limiter.hit(keyOf(req));
        res.setHeader("RateLimit-Limit", String(limiter.max));
        res.setHeader("RateLimit-Remaining", String(result.remaining));
        if (!result.allowed) {
            res.setHeader("Retry-After", String(result.retryAfterSeconds));
            next(rateLimitedError(result.retryAfterSeconds));
            return;
        }
        next();
    };
