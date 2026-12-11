import { RequestHandler, Response } from "express";
import { ApiKeyScope } from "../interfaces/apiKey.interface";
import { IAuthContext } from "../interfaces/auth.interface";
import { AppError } from "../utils/appError.util";

// fail closed: ไม่มี res.locals.auth = ไม่ผ่าน
// ผู้ที่ตั้งค่า res.locals.auth คือ auth middleware ของข้อ 4 (Telegram session / API key) ซึ่งยังไม่มี
// ตอนนี้จึงทุก route ใต้ requireAuth ตอบ 401 เสมอจนกว่าจะต่อ auth จริง
export const requireAuth: RequestHandler = (_req, res, next) => {
    if (!res.locals.auth) {
        next(new AppError(401, "UNAUTHENTICATED", "Authentication required"));
        return;
    }
    next();
};

export const requireScope =
    (scope: ApiKeyScope): RequestHandler =>
    (_req, res, next) => {
        const { scopes } = getAuth(res);
        if (scopes !== "all" && !scopes.includes(scope)) {
            next(new AppError(403, "FORBIDDEN_SCOPE", `Missing scope: ${scope}`));
            return;
        }
        next();
    };

export const getAuth = (res: Response): IAuthContext => {
    const auth = res.locals.auth as IAuthContext | undefined;
    if (!auth) throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
    return auth;
};
