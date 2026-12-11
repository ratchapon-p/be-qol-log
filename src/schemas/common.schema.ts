import { z } from "zod";

// zod schema ของแต่ละ endpoint (CLAUDE.md: ใช้ zod ต่อ endpoint) — body ใช้ strictObject เพื่อปฏิเสธฟิลด์ที่ไม่รู้จัก
// ส่วน query ใช้ object ธรรมดา (ตัดฟิลด์เกินทิ้ง) กัน client ใส่ param แปลก เช่น cache buster แล้วพัง

export const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, "must be a 24-character hex ObjectId");

export const idParamsSchema = z.strictObject({ id: objectIdSchema });

// query string มาเป็นสตริงเสมอ: ใช้ regex + transform แทน z.coerce.number() เพราะ coerce แปลง "" เป็น 0 เงียบๆ
export const intQuerySchema = z
    .string()
    .regex(/^\d{1,15}$/, "must be a non-negative integer")
    .transform(Number);

export const boolQuerySchema = z.enum(["true", "false"]).transform((v) => v === "true");

// ขอบเขตวันที่: "YYYY-MM-DD" (ตีความตามเขตเวลาผู้ใช้ ดู dateRange.util) หรือ ISO datetime ที่มี offset/Z
export const dateBoundSchema = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

export const paginationQuerySchema = {
    page: intQuerySchema.pipe(z.number().int().min(1).max(100000)).default(1),
    limit: intQuerySchema.pipe(z.number().int().min(1).max(100)).default(20),
};
