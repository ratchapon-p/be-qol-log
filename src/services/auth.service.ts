import { Types } from "mongoose";
import { API_KEY_SCOPES, ApiKeyScope, IApiKey } from "../interfaces/apiKey.interface";
import { IAuthContext } from "../interfaces/auth.interface";
import { EntrySource } from "../interfaces/entry.interface";
import { IUser } from "../interfaces/user.interface";
import { ApiKey, User } from "../models";
import { AppError } from "../utils/appError.util";
import { API_KEY_PREFIX, generateApiKey, hashApiKey } from "../utils/apiKey.util";
import { logger } from "../utils/logger.util";
import { seedDefaultCategories } from "./category.service";

type UserRecord = IUser & { _id: Types.ObjectId };

const toAuthContext = (user: UserRecord, source: EntrySource, scopes: IAuthContext["scopes"]): IAuthContext => ({
    userId: user._id,
    timezone: user.timezone,
    currency: user.currency,
    source,
    scopes,
});

// ---------- เจ้าของระบบ ----------

// สร้าง (หรืออัปเดต) เจ้าของระบบคนเดียวจาก env แล้ว seed หมวดเริ่มต้น — เรียกซ้ำตอน start ได้ปลอดภัย
// OWNER_TELEGRAM_USER_ID ใน env คือที่มาของ allowlist: เปลี่ยนค่านี้ = ย้ายบัญชีเจ้าของไปใช้ Telegram id ใหม่
// (id เดิมหมดสิทธิ์ทันที) ไม่เปิดสิทธิ์ให้ทั้งสอง id
export const bootstrapOwner = async (input: {
    telegramUserId: number;
    displayName?: string;
}): Promise<{ userId: Types.ObjectId; created: boolean }> => {
    const { telegramUserId } = input;
    if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) {
        throw new Error("OWNER_TELEGRAM_USER_ID must be a positive integer (Telegram user id)");
    }

    let owner = await User.findOne({ role: "owner" });
    let created = false;
    if (!owner) {
        owner = await User.create({ displayName: input.displayName ?? "Owner", role: "owner", telegramUserId });
        created = true;
        logger.info("[Auth] owner created");
    } else if (owner.telegramUserId !== telegramUserId) {
        owner.telegramUserId = telegramUserId;
        await owner.save();
        logger.warn("[Auth] owner telegram user id changed from env; the previous id no longer has access");
    }

    await seedDefaultCategories(owner._id);
    return { userId: owner._id, created };
};

// ---------- Telegram allowlist (FR-SEC-01) ----------

// คืน context ของเจ้าของ ถ้า Telegram id นี้อยู่ใน allowlist (ผู้ใช้ role owner ที่ยัง active) ไม่งั้น null และบันทึก log
// บอท (ข้อ 5) เรียกฟังก์ชันนี้กับทุก update และตอบปฏิเสธเมื่อได้ null — ห้ามอ่านหรือเขียนข้อมูลก่อนผ่านจุดนี้
// family (LINE, phase 3) ไม่ผ่านทางนี้: สิทธิ์ของ family ต่างจาก owner
export const resolveTelegramUser = async (telegramUserId: number): Promise<IAuthContext | null> => {
    const user = await User.findOne({ telegramUserId, role: "owner", isActive: true }).lean();
    if (!user) {
        logger.warn("[Auth] telegram user rejected (not in allowlist)", { telegramUserId });
        return null;
    }
    return toAuthContext(user, "telegram", "all");
};

// ---------- API key (FR-SEC-04) ----------

export interface IApiKeyDto {
    id: string;
    name: string;
    prefix: string;
    scopes: ApiKeyScope[];
    expiresAt?: string;
    lastUsedAt?: string;
    revokedAt?: string;
    createdAt: string;
}

type ApiKeyRecord = Omit<IApiKey, "keyHash"> & { _id: Types.ObjectId };

const toApiKeyDto = (k: ApiKeyRecord): IApiKeyDto => ({
    id: k._id.toString(),
    name: k.name,
    prefix: k.prefix,
    scopes: k.scopes,
    ...(k.expiresAt === undefined ? {} : { expiresAt: k.expiresAt.toISOString() }),
    ...(k.lastUsedAt === undefined ? {} : { lastUsedAt: k.lastUsedAt.toISOString() }),
    ...(k.revokedAt === undefined ? {} : { revokedAt: k.revokedAt.toISOString() }),
    createdAt: k.createdAt.toISOString(),
});

// key จริง (plain) อยู่ในค่าที่คืนครั้งนี้เท่านั้น: ฐานข้อมูลเก็บแค่ sha256 และ prefix จึงเรียกดูย้อนหลังไม่ได้
export const createApiKey = async (
    userId: Types.ObjectId,
    input: { name: string; scopes: ApiKeyScope[]; expiresAt?: Date },
    now: Date = new Date(),
): Promise<IApiKeyDto & { plain: string }> => {
    if (input.expiresAt && input.expiresAt.getTime() <= now.getTime()) {
        throw new AppError(400, "INVALID_EXPIRY", "expiresAt must be in the future");
    }
    const { plain, prefix, keyHash } = generateApiKey();
    const doc = await ApiKey.create({ userId, name: input.name, scopes: input.scopes, expiresAt: input.expiresAt, prefix, keyHash });
    return { ...toApiKeyDto(doc.toObject() as ApiKeyRecord), plain };
};

export const listApiKeys = async (userId: Types.ObjectId): Promise<IApiKeyDto[]> => {
    const keys = await ApiKey.find({ userId }).sort({ createdAt: -1 }).lean();
    return keys.map(toApiKeyDto);
};

// เพิกถอนซ้ำได้ (คงเวลาเดิม) key ที่เพิกถอนแล้วใช้ไม่ได้ทันที เพราะตรวจ revokedAt ทุก request
export const revokeApiKey = async (userId: Types.ObjectId, id: string, now: Date = new Date()): Promise<IApiKeyDto> => {
    const key = await ApiKey.findOne({ _id: id, userId });
    if (!key) throw new AppError(404, "API_KEY_NOT_FOUND", "API key not found");
    if (!key.revokedAt) {
        key.revokedAt = now;
        await key.save();
    }
    return toApiKeyDto(key.toObject() as ApiKeyRecord);
};

export const API_KEY_FAILURES = ["malformed", "unknown", "revoked", "expired", "user_inactive"] as const;
export type ApiKeyFailure = (typeof API_KEY_FAILURES)[number];

export type ApiKeyAuthResult = { ok: true; auth: IAuthContext; keyId: Types.ObjectId } | { ok: false; reason: ApiKeyFailure };

// เขียน lastUsedAt อย่างมากนาทีละครั้งต่อ key ไม่ให้ทุก request กลายเป็นการเขียน DB
const LAST_USED_WRITE_INTERVAL_MS = 60_000;
const KEY_SHAPE = /^[A-Za-z0-9_-]{8,128}$/;

// ตรวจ key ที่ client ส่งมา: ค้นด้วย sha256 (ไม่เทียบสตริง plain) แล้วตรวจเพิกถอน/หมดอายุ/ผู้ใช้ยัง active
// ห้าม log ตัว key — เหตุผลของความล้มเหลวเป็นรหัสเท่านั้น (ผู้เรียกเลือกว่าจะเปิดเผยแค่ไหนต่อ client: ควรตอบแบบเดียวกันหมด)
export const authenticateApiKey = async (plain: string, now: Date = new Date()): Promise<ApiKeyAuthResult> => {
    if (!plain.startsWith(API_KEY_PREFIX) || !KEY_SHAPE.test(plain)) return { ok: false, reason: "malformed" };

    const key = await ApiKey.findOne({ keyHash: hashApiKey(plain) }).lean();
    if (!key) return { ok: false, reason: "unknown" };
    if (key.revokedAt) return { ok: false, reason: "revoked" };
    if (key.expiresAt && key.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" };

    const user = await User.findOne({ _id: key.userId, isActive: true }).lean();
    if (!user) return { ok: false, reason: "user_inactive" };

    if (!key.lastUsedAt || now.getTime() - key.lastUsedAt.getTime() >= LAST_USED_WRITE_INTERVAL_MS) {
        // ไม่รอผล: ความล้มเหลวในการบันทึกเวลาใช้งานต้องไม่ทำให้ request ล้ม
        ApiKey.updateOne({ _id: key._id }, { $set: { lastUsedAt: now } }).catch((err) =>
            logger.error("[Auth] failed to update api key lastUsedAt", { error: String(err) }),
        );
    }

    return { ok: true, keyId: key._id, auth: toAuthContext(user, "n8n", key.scopes) };
};

export const isApiKeyScope = (value: string): value is ApiKeyScope => (API_KEY_SCOPES as readonly string[]).includes(value);
