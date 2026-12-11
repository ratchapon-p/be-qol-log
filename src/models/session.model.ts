import { Schema, Types, model } from "mongoose";

// session ของเว็บ (FR-SEC-03): cookie ถือโทเคนสุ่ม ฐานข้อมูลเก็บแค่ sha256 (เป็น _id) จึงเพิกถอนได้ทันที
export interface ISession {
    _id: string;
    userId: Types.ObjectId;
    telegramUserId: number;
    expiresAt: Date;
    createdAt: Date;
}

const sessionSchema = new Schema<ISession>(
    {
        _id: { type: String, required: true },
        userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        telegramUserId: { type: Number, required: true },
        expiresAt: { type: Date, required: true },
    },
    { timestamps: { createdAt: true, updatedAt: false } },
);

sessionSchema.index({ userId: 1 });
// TTL แค่เก็บกวาด: การตรวจหมดอายุทำใน query ทุกครั้ง
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = model<ISession>("Session", sessionSchema, "cltSessions");
