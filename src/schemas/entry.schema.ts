import { z } from "zod";
import { ENTRY_TYPES, MAX_AMOUNT_MINOR, MAX_TAGS } from "../interfaces/entry.interface";
import {
    boolQuerySchema,
    dateBoundSchema,
    intQuerySchema,
    objectIdSchema,
    paginationQuerySchema,
} from "./common.schema";

const titleSchema = z.string().trim().min(1).max(200);
const noteSchema = z.string().trim().min(1).max(2000);
const amountMinorSchema = z.number().int().min(1).max(MAX_AMOUNT_MINOR);
const tagsSchema = z.array(z.string().trim().min(1).max(50)).max(MAX_TAGS);
const occurredAtSchema = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

// กฎข้ามฟิลด์ (note ห้ามมียอด/หมวด, expense/income ต้องมียอด) อยู่ใน pre("validate") ของ entry.model — ไม่ซ้ำที่นี่
// ผ่าน REST ใช้ externalId ได้เฉพาะรูปแบบ app:<clientUuid> (FR-APP-03); tg:/line: เป็นของบอท เรียกผ่าน service โดยตรง
export const createEntrySchema = z.strictObject({
    type: z.enum(ENTRY_TYPES),
    amountMinor: amountMinorSchema.optional(),
    currency: z
        .string()
        .regex(/^[A-Za-z]{3}$/)
        .transform((v) => v.toUpperCase())
        .optional(),
    // ไม่ส่ง = จัดหมวดอัตโนมัติจากคำสำคัญ (FR-DATA-05)
    categoryId: objectIdSchema.optional(),
    title: titleSchema,
    note: noteSchema.optional(),
    tags: tagsSchema.optional(),
    occurredAt: occurredAtSchema.optional(),
    externalId: z
        .string()
        .regex(/^app:[A-Za-z0-9-]{8,64}$/)
        .optional(),
});
export type CreateEntryBody = z.output<typeof createEntrySchema>;

// ชนิดของรายการเปลี่ยนไม่ได้ (ลบแล้วสร้างใหม่) เพื่อไม่ให้ยอด/หมวดขัดกับประเภท; null = ล้างค่า
export const updateEntrySchema = z
    .strictObject({
        title: titleSchema,
        amountMinor: amountMinorSchema,
        categoryId: objectIdSchema.nullable(),
        note: noteSchema.nullable(),
        tags: tagsSchema,
        occurredAt: occurredAtSchema,
    })
    .partial()
    .refine((body) => Object.keys(body).length > 0, "at least one field is required");
export type UpdateEntryBody = z.output<typeof updateEntrySchema>;

export const ENTRY_SORTS = ["-occurredAt", "occurredAt", "-amountMinor", "amountMinor"] as const;

export const listEntriesQuerySchema = z
    .object({
        from: dateBoundSchema.optional(),
        to: dateBoundSchema.optional(),
        type: z.enum(ENTRY_TYPES).optional(),
        categoryId: objectIdSchema.optional(),
        minAmountMinor: intQuerySchema.optional(),
        maxAmountMinor: intQuerySchema.optional(),
        q: z.string().trim().min(1).max(100).optional(),
        tag: z
            .string()
            .trim()
            .min(1)
            .max(50)
            .transform((v) => v.toLowerCase())
            .optional(),
        sort: z.enum(ENTRY_SORTS).default("-occurredAt"),
        // true = ดูถังขยะ (รายการที่ลบแล้วและยังกู้คืนได้ภายใน 30 วัน — FR-DATA-03)
        trashed: boolQuerySchema.default(false),
        ...paginationQuerySchema,
    })
    .refine(
        (q) => q.minAmountMinor === undefined || q.maxAmountMinor === undefined || q.minAmountMinor <= q.maxAmountMinor,
        { message: "minAmountMinor must not exceed maxAmountMinor", path: ["minAmountMinor"] },
    );
export type ListEntriesQuery = z.output<typeof listEntriesQuerySchema>;
