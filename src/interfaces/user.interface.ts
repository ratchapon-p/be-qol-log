export const USER_ROLES = ["owner", "family"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface IUser {
    // Telegram user id ใช้เป็น allowlist ของบอท (FR-SEC-01) — เกิน 32 bit ได้ แต่ยังอยู่ในช่วง safe integer ของ JS
    telegramUserId?: number;
    // LINE userId (phase 3) — ผูกบัญชีผ่านลิงก์ที่ owner อนุมัติ (FR-LINE-03)
    lineUserId?: string;
    displayName: string;
    role: UserRole;
    // ใช้จัดกลุ่มสรุปรายวัน/เดือน ($dateToString timezone) ส่วนเวลาที่เก็บเป็น UTC เสมอ
    timezone: string;
    currency: string;
    // false = ปิดการใช้งานโดยไม่ลบข้อมูล (บอทจะตอบปฏิเสธเหมือนคนนอก allowlist)
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}
