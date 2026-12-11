// error ที่ตั้งใจโยนจาก service/middleware: globalErrorHandler ตอบ statusCode + code (รหัสคงที่ ให้ client แปลเอง) ตรงๆ
// error อื่นที่ไม่ใช่ AppError ถือเป็นข้อผิดพลาดที่ไม่คาดคิด (5xx) และไม่เปิดรายละเอียดให้ client
export class AppError extends Error {
    constructor(
        public readonly statusCode: number,
        public readonly code: string,
        message?: string,
        public readonly details?: unknown,
    ) {
        super(message ?? code);
        this.name = "AppError";
    }
}

// MongoServerError E11000; keyField ระบุให้แยกว่าชนที่ index ไหน เช่น "externalId"
export const isDuplicateKeyError = (err: unknown, keyField?: string): boolean => {
    const e = err as { code?: number; keyPattern?: Record<string, unknown> } | null;
    if (e?.code !== 11000) return false;
    return keyField === undefined || e.keyPattern?.[keyField] !== undefined;
};
