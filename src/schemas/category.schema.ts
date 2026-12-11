import { z } from "zod";
import { CATEGORY_TYPES } from "../interfaces/category.interface";
import { boolQuerySchema } from "./common.schema";

const nameSchema = z.string().trim().min(1).max(60);
const keywordsSchema = z.array(z.string().trim().min(1).max(50)).max(100);
const iconSchema = z.string().trim().min(1).max(16);
const sortOrderSchema = z.number().int().min(0).max(10000);

export const createCategorySchema = z.strictObject({
    type: z.enum(CATEGORY_TYPES),
    name: nameSchema,
    keywords: keywordsSchema.optional(),
    icon: iconSchema.optional(),
    sortOrder: sortOrderSchema.optional(),
});
export type CreateCategoryBody = z.output<typeof createCategorySchema>;

// type เปลี่ยนไม่ได้ (entry เก่าอ้างอิงอยู่); archived: true = เลิกใช้ (ไม่ลบ), false = นำกลับมา
export const updateCategorySchema = z
    .strictObject({
        name: nameSchema,
        keywords: keywordsSchema,
        icon: iconSchema.nullable(),
        sortOrder: sortOrderSchema,
        archived: z.boolean(),
    })
    .partial()
    .refine((body) => Object.keys(body).length > 0, "at least one field is required");
export type UpdateCategoryBody = z.output<typeof updateCategorySchema>;

export const listCategoriesQuerySchema = z.object({
    type: z.enum(CATEGORY_TYPES).optional(),
    includeArchived: boolQuerySchema.default(false),
});
export type ListCategoriesQuery = z.output<typeof listCategoriesQuerySchema>;
