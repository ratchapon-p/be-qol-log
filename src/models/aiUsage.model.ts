import { Schema, Types, model } from "mongoose";

// ตัวนับการเรียก AI ต่อผู้ใช้ต่อวัน (FR-CAL-06)
// _id = "<userId>:<YYYY-MM-DD>" ซึ่ง unique เสมอโดยไม่ต้องพึ่ง db:sync: โควตาจึงไม่หลุดเงียบๆ ถ้าลืมซิงก์ index
export interface IAiUsage {
    _id: string;
    userId: Types.ObjectId;
    day: string;
    count: number;
}

const aiUsageSchema = new Schema<IAiUsage>({
    _id: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    day: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
});

export const AiUsage = model<IAiUsage>("AiUsage", aiUsageSchema, "cltAiUsages");
