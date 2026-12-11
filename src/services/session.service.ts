import { createHash, randomBytes } from "crypto";
import { Types } from "mongoose";
import { IAuthContext } from "../interfaces/auth.interface";
import { LoginToken, Session, User } from "../models";

// login เว็บด้วยลิงก์ใช้ครั้งเดียวจากบอท (FR-SEC-03): ผู้ที่ขอลิงก์ได้คือเจ้าของในแชตส่วนตัวเท่านั้น (ผ่าน allowlist แล้ว)

export const LOGIN_TOKEN_TTL_MS = 5 * 60_000;
export const SESSION_TTL_MS = 12 * 60 * 60_000;
// โทเคนสุ่ม 256 บิต (base64url 43 ตัว) จึงใช้ sha256 ธรรมดาได้ เหมือน API key
export const WEB_TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

const newToken = (): string => randomBytes(32).toString("base64url");
const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

// ออกลิงก์ใหม่ = ลิงก์เก่าที่ยังไม่ใช้เป็นโมฆะ
export const createLoginToken = async (userId: Types.ObjectId, telegramUserId: number, now: Date = new Date()): Promise<string> => {
    await LoginToken.deleteMany({ userId });
    const token = newToken();
    await LoginToken.create({
        _id: hashToken(token),
        userId,
        telegramUserId,
        expiresAt: new Date(now.getTime() + LOGIN_TOKEN_TTL_MS),
    });
    return token;
};

const findOwner = (userId: Types.ObjectId, telegramUserId: number) =>
    User.findOne({ _id: userId, telegramUserId, role: "owner", isActive: true }).lean();

// null = ไม่รู้จัก/หมดอายุ/ถูกใช้แล้ว/เจ้าของเปลี่ยน (ไม่บอกว่าเพราะอะไร)
export const redeemLoginToken = async (token: string, now: Date = new Date()): Promise<{ sessionToken: string } | null> => {
    if (!WEB_TOKEN_SHAPE.test(token)) return null;
    // ลบพร้อมอ่านในคำสั่งเดียว: กดสองครั้งพร้อมกันได้ session เดียว
    const found = await LoginToken.findOneAndDelete({ _id: hashToken(token), expiresAt: { $gt: now } }).lean();
    if (!found || !(await findOwner(found.userId, found.telegramUserId))) return null;

    const sessionToken = newToken();
    await Session.create({
        _id: hashToken(sessionToken),
        userId: found.userId,
        telegramUserId: found.telegramUserId,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    });
    return { sessionToken };
};

export const authenticateSession = async (token: string, now: Date = new Date()): Promise<IAuthContext | null> => {
    if (!WEB_TOKEN_SHAPE.test(token)) return null;
    const session = await Session.findOne({ _id: hashToken(token), expiresAt: { $gt: now } }).lean();
    if (!session) return null;
    const user = await findOwner(session.userId, session.telegramUserId);
    if (!user) return null;
    return { userId: user._id, timezone: user.timezone, currency: user.currency, source: "web", scopes: "all" };
};

export const revokeSession = async (token: string): Promise<void> => {
    if (WEB_TOKEN_SHAPE.test(token)) await Session.deleteOne({ _id: hashToken(token) });
};

// /logout ของบอท: ออกจากระบบทุกเครื่อง และยกเลิกลิงก์ที่ยังไม่ใช้
export const revokeAllSessions = async (userId: Types.ObjectId): Promise<number> => {
    await LoginToken.deleteMany({ userId });
    const result = await Session.deleteMany({ userId });
    return result.deletedCount;
};
