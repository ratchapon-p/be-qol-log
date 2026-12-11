import { Types } from "mongoose";

export const CATEGORY_TYPES = ["expense", "income"] as const;
export type CategoryType = (typeof CATEGORY_TYPES)[number];

export interface ICategory {
    userId: Types.ObjectId;
    type: CategoryType;
    name: string;
    // คำสำคัญสำหรับจัดหมวดอัตโนมัติ (FR-DATA-05) เก็บเป็นตัวพิมพ์เล็กและไม่ซ้ำ
    keywords: string[];
    icon?: string;
    sortOrder: number;
    // archive แทนการลบ เพื่อไม่ให้ entry เก่าชี้ไปหาหมวดที่หายไป
    archivedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}
