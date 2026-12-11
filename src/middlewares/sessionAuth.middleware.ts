import { Request, RequestHandler } from "express";
import { authenticateSession } from "../services/session.service";
import { AppError } from "../utils/appError.util";
import { readCookie } from "../utils/cookie.util";

export const SESSION_COOKIE = "qol_session";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// กัน CSRF: คำขอที่เปลี่ยนข้อมูลด้วย cookie ต้องมาจากหน้าเว็บของเราเอง (เบราว์เซอร์ใส่ Origin ให้ และหน้าอื่นปลอมไม่ได้)
export const assertSameOrigin = (req: Request, origin: string): void => {
    if (!SAFE_METHODS.has(req.method) && req.header("origin") !== origin) {
        throw new AppError(403, "CSRF_BLOCKED", "Origin not allowed");
    }
};

// ผู้ยืนยันตัวตนลำดับที่สองต่อจาก API key: ใช้เมื่อไม่ได้ส่ง Authorization มา
// cookie ใช้ไม่ได้ = ปล่อยผ่านให้ requireAuth ตอบ 401
export const createSessionAuth =
    (origin: string): RequestHandler =>
    async (req, res, next) => {
        const token = readCookie(req.header("cookie"), SESSION_COOKIE);
        if (!token || res.locals.auth || req.header("authorization") !== undefined) {
            next();
            return;
        }
        const auth = await authenticateSession(token);
        if (auth) {
            assertSameOrigin(req, origin);
            res.locals.auth = auth;
        }
        next();
    };
