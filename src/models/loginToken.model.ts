import { Schema, Types, model } from "mongoose";

// โทเคนของลิงก์ login ที่บอทส่งให้ (ใช้ครั้งเดียว อายุสั้น)
// _id = sha256 ของโทเคน: ฐานข้อมูลไม่มีค่าที่ใช้ login ได้ และ unique เองโดยไม่ต้องพึ่ง db:sync
export interface ILoginToken {
    _id: string;
    userId: Types.ObjectId;
    // ผูกกับ Telegram id ตอนออก: เปลี่ยนเจ้าของ (env) แล้วของเก่าใช้ไม่ได้
    telegramUserId: number;
    expiresAt: Date;
}

const loginTokenSchema = new Schema<ILoginToken>({
    _id: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    telegramUserId: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
});

loginTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const LoginToken = model<ILoginToken>("LoginToken", loginTokenSchema, "cltLoginTokens");
