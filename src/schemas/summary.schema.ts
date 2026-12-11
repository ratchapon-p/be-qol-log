import { z } from "zod";
import { dateBoundSchema } from "./common.schema";

// ระบุได้อย่างใดอย่างหนึ่ง: month (YYYY-MM) หรือ from+to; ไม่ระบุเลย = เดือนปัจจุบันตามเขตเวลาผู้ใช้
export const summaryQuerySchema = z
    .object({
        month: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "must be YYYY-MM")
            .optional(),
        from: dateBoundSchema.optional(),
        to: dateBoundSchema.optional(),
    })
    .refine((q) => (q.from === undefined) === (q.to === undefined), {
        message: "from and to must be given together",
        path: ["from"],
    })
    .refine((q) => q.month === undefined || q.from === undefined, {
        message: "use either month or from/to, not both",
        path: ["month"],
    });
export type SummaryQuery = z.output<typeof summaryQuerySchema>;
