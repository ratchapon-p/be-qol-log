import express, { CookieOptions, RequestHandler } from "express";
import { assertSameOrigin, SESSION_COOKIE } from "../middlewares/sessionAuth.middleware";
import { validateBody } from "../middlewares/validate.middleware";
import { LoginBody, loginSchema } from "../schemas/auth.schema";
import { redeemLoginToken, revokeSession, SESSION_TTL_MS } from "../services/session.service";
import { AppError } from "../utils/appError.util";
import { readCookie } from "../utils/cookie.util";
import { IWebSettings } from "../utils/webSettings.util";

// API ของการ login ที่ frontend (คนละ repo/โฟลเดอร์) เรียก ดู docs/frontend.md
// เช็คสถานะ login ใช้ GET /api/v1/me
export const createAuthRouter = ({ origin, secureCookie }: IWebSettings) => {
    const router = express.Router();
    const cookieOptions: CookieOptions = { httpOnly: true, sameSite: "strict", secure: secureCookie, path: "/" };

    // กัน CSRF ทุกคำขอของ router นี้ (รวม login CSRF) และห้าม cache
    const guard: RequestHandler = (req, res, next) => {
        assertSameOrigin(req, origin);
        res.setHeader("Cache-Control", "no-store");
        next();
    };

    router.post("/login", guard, validateBody(loginSchema), async (req, res) => {
        const result = await redeemLoginToken((req.body as LoginBody).token);
        if (!result) throw new AppError(401, "INVALID_LOGIN_TOKEN", "Invalid or expired login link");
        res.cookie(SESSION_COOKIE, result.sessionToken, { ...cookieOptions, maxAge: SESSION_TTL_MS });
        res.json({ data: { expiresInSeconds: SESSION_TTL_MS / 1000 } });
    });

    router.post("/logout", guard, async (req, res) => {
        const token = readCookie(req.header("cookie"), SESSION_COOKIE);
        if (token) await revokeSession(token);
        res.clearCookie(SESSION_COOKIE, cookieOptions);
        res.json({ data: { loggedOut: true } });
    });

    return router;
};
