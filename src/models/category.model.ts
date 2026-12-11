import { Schema, model } from "mongoose";
import { CATEGORY_TYPES, ICategory } from "../interfaces/category.interface";

const normalizeKeywords = (keywords: string[]): string[] => [
    ...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean)),
];

const categorySchema = new Schema<ICategory>(
    {
        userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        type: { type: String, enum: CATEGORY_TYPES, required: true },
        name: { type: String, required: true, trim: true, maxlength: 60 },
        keywords: { type: [String], default: [], set: normalizeKeywords },
        icon: { type: String, trim: true, maxlength: 16 },
        sortOrder: { type: Number, default: 0 },
        archivedAt: { type: Date },
    },
    { timestamps: true },
);

// ชื่อหมวดไม่ซ้ำภายในผู้ใช้และประเภทเดียวกัน (หมวด "อื่นๆ" มีได้ทั้งรายจ่ายและรายรับ)
categorySchema.index({ userId: 1, type: 1, name: 1 }, { unique: true });

export const Category = model<ICategory>("Category", categorySchema, "cltCategories");
