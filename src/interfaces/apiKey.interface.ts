import { Types } from "mongoose";

export const API_KEY_SCOPES = [
    "entries:read",
    "entries:write",
    "categories:read",
    "categories:write",
    "summary:read",
    "meals:read",
    "meals:write",
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export interface IApiKey {
    userId: Types.ObjectId;
    name: string;
    // ส่วนต้นของ key (ไม่ลับ) ไว้แยกแยะในหน้าจัดการ เช่น "qol_ab12cd34"
    prefix: string;
    // sha256 ของ key เต็ม — ไม่เก็บ key จริง และ select: false ไม่ให้หลุดไปกับ query ปกติ
    keyHash: string;
    scopes: ApiKeyScope[];
    expiresAt?: Date;
    lastUsedAt?: Date;
    revokedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}
