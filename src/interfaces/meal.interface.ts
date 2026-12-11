import { Types } from "mongoose";

export const MEAL_SOURCES = ["manual", "ai"] as const;
export type MealSource = (typeof MEAL_SOURCES)[number];

// draft = ผลจาก AI ที่ผู้ใช้ยังไม่ยืนยัน ไม่ถูกนับในยอด (FR-CAL-04)
export const MEAL_STATUSES = ["draft", "confirmed"] as const;
export type MealStatus = (typeof MEAL_STATUSES)[number];

export const MAX_MEAL_KCAL = 20_000;
export const MAX_MEAL_ITEMS = 20;
export const MAX_MEAL_NAME_LENGTH = 200;

export interface IMealItem {
    name: string;
    // ปริมาณที่ใช้คิด เช่น "ครึ่งจาน"
    portion?: string;
    kcal: number;
}

export interface IMeal {
    userId: Types.ObjectId;
    status: MealStatus;
    source: MealSource;
    items: IMealItem[];
    // ยอดที่ใช้นับ (ผู้ใช้แก้ได้ จึงอาจไม่เท่าผลรวมของ items เมื่อมีหลายรายการ)
    totalKcal: number;
    // ยอดที่ AI ประเมินไว้ตอนแรก เก็บไว้เทียบกับค่าที่คนแก้ (FR-CAL-04)
    aiKcal?: number;
    aiModel?: string;
    eatenAt: Date;
    // กันบันทึกซ้ำ รูปแบบเดียวกับ entry: "tg:<update_id>:<index>"
    externalId?: string;
    deletedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}
