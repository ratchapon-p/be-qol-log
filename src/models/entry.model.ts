import { Schema, model } from "mongoose";
import {
    ATTACHMENT_KINDS,
    ENTRY_SOURCES,
    ENTRY_TYPES,
    IEntry,
    IEntryAi,
    IEntryAttachment,
    MAX_AMOUNT_MINOR,
    MAX_TAGS,
} from "../interfaces/entry.interface";

const SOFT_DELETE_RETENTION_SECONDS = 30 * 24 * 60 * 60;

const attachmentSchema = new Schema<IEntryAttachment>(
    {
        kind: { type: String, enum: ATTACHMENT_KINDS, required: true },
        telegramFileId: { type: String, trim: true },
        storageKey: { type: String, trim: true },
        mimeType: { type: String, trim: true },
        sizeBytes: { type: Number, min: 0 },
    },
    { _id: false },
);

const aiSchema = new Schema<IEntryAi>(
    {
        used: { type: Boolean, required: true },
        llm: { type: String, trim: true },
        confidence: { type: Number, min: 0, max: 1 },
        confirmedByUser: { type: Boolean, default: false },
    },
    { _id: false },
);

const normalizeTags = (tags: string[]): string[] => [
    ...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean)),
];

const entrySchema = new Schema<IEntry>(
    {
        userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        type: { type: String, enum: ENTRY_TYPES, required: true },
        amountMinor: {
            type: Number,
            min: [1, "amountMinor must be at least 1"],
            max: [MAX_AMOUNT_MINOR, "amountMinor is too large"],
            validate: {
                validator: Number.isSafeInteger,
                message: "amountMinor must be an integer (minor units)",
            },
        },
        currency: { type: String, default: "THB", uppercase: true, match: /^[A-Z]{3}$/, required: true },
        categoryId: { type: Schema.Types.ObjectId, ref: "Category" },
        title: { type: String, required: true, trim: true, maxlength: 200 },
        note: { type: String, trim: true, maxlength: 2000 },
        tags: {
            type: [String],
            default: [],
            set: normalizeTags,
            validate: {
                validator: (tags: string[]) => tags.length <= MAX_TAGS,
                message: `tags must not exceed ${MAX_TAGS} items`,
            },
        },
        occurredAt: { type: Date, default: Date.now, required: true },
        source: { type: String, enum: ENTRY_SOURCES, required: true },
        externalId: { type: String, trim: true },
        attachments: { type: [attachmentSchema], default: [] },
        ai: { type: aiSchema },
        deletedAt: { type: Date },
    },
    { timestamps: true },
);

// กฎข้ามฟิลด์: expense/income ต้องมียอด, note ต้องไม่มียอดและไม่มีหมวด
entrySchema.pre("validate", function () {
    if (this.type === "note") {
        if (this.amountMinor != null) {
            this.invalidate("amountMinor", "A note must not have an amount", this.amountMinor);
        }
        if (this.categoryId != null) {
            this.invalidate("categoryId", "A note must not have a category", this.categoryId);
        }
    } else if (this.amountMinor == null) {
        this.invalidate("amountMinor", "amountMinor is required for expense and income");
    }
});

// หมายเหตุ: ตรวจว่าประเภทของหมวดตรงกับ entry (expense ↔ หมวด expense) ต้องทำที่ service layer เพราะต้องอ่าน DB

// ทุก index นำหน้าด้วย userId + deletedAt: query ปกติคือ { userId, deletedAt: null } เรียงตามเวลา
entrySchema.index({ userId: 1, deletedAt: 1, occurredAt: -1 });
entrySchema.index({ userId: 1, deletedAt: 1, categoryId: 1, occurredAt: -1 });

// กันบันทึกซ้ำ (FR-CAP-10) — ต้อง unique จริงในฐานข้อมูล ไม่พึ่งการเช็คในโค้ด
entrySchema.index(
    { userId: 1, externalId: 1 },
    { unique: true, partialFilterExpression: { externalId: { $type: "string" } } },
);

// TTL: ลบถาวรเมื่อ deletedAt ผ่านไป 30 วัน (เอกสารที่ไม่มี deletedAt ไม่ถูกแตะ)
entrySchema.index({ deletedAt: 1 }, { expireAfterSeconds: SOFT_DELETE_RETENTION_SECONDS });

export const Entry = model<IEntry>("Entry", entrySchema, "cltEntries");
