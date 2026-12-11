import { Schema, model } from "mongoose";
import { IUser, USER_ROLES } from "../interfaces/user.interface";

const userSchema = new Schema<IUser>(
    {
        telegramUserId: { type: Number },
        lineUserId: { type: String, trim: true },
        displayName: { type: String, required: true, trim: true, maxlength: 100 },
        role: { type: String, enum: USER_ROLES, default: "owner", required: true },
        timezone: { type: String, default: "Asia/Bangkok", required: true },
        currency: { type: String, default: "THB", uppercase: true, match: /^[A-Z]{3}$/, required: true },
        isActive: { type: Boolean, default: true, required: true },
    },
    { timestamps: true },
);

// unique เฉพาะเอกสารที่มีค่า (partial) เพราะ user ที่ใช้แค่ LINE จะไม่มี telegramUserId และกลับกัน
userSchema.index(
    { telegramUserId: 1 },
    { unique: true, partialFilterExpression: { telegramUserId: { $type: "number" } } },
);
userSchema.index(
    { lineUserId: 1 },
    { unique: true, partialFilterExpression: { lineUserId: { $type: "string" } } },
);

export const User = model<IUser>("User", userSchema, "cltUsers");
