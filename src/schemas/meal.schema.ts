import { z } from "zod";
import { MAX_MEAL_KCAL, MAX_MEAL_NAME_LENGTH } from "../interfaces/meal.interface";
import { dateBoundSchema, paginationQuerySchema } from "./common.schema";

export const listMealsQuerySchema = z.object({
    from: dateBoundSchema.optional(),
    to: dateBoundSchema.optional(),
    ...paginationQuerySchema,
});
export type ListMealsQuery = z.output<typeof listMealsQuerySchema>;

// status รับแค่ "confirmed": ยืนยันค่าที่ AI ประเมิน (ย้อนกลับเป็น draft ไม่ได้)
export const updateMealSchema = z
    .strictObject({
        name: z.string().trim().min(1).max(MAX_MEAL_NAME_LENGTH),
        totalKcal: z.number().int().min(0).max(MAX_MEAL_KCAL),
        eatenAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
        status: z.literal("confirmed"),
    })
    .partial()
    .refine((body) => Object.keys(body).length > 0, "at least one field is required");
export type UpdateMealBody = z.output<typeof updateMealSchema>;
