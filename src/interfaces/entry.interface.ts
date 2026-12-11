import { Types } from "mongoose";

export const ENTRY_TYPES = ["expense", "income", "note"] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export const ENTRY_SOURCES = ["telegram", "web", "n8n", "line", "app"] as const;
export type EntrySource = (typeof ENTRY_SOURCES)[number];

export const ATTACHMENT_KINDS = ["slip", "receipt", "voice", "image"] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

// เงินเก็บเป็นจำนวนเต็มหน่วยย่อย (THB = สตางค์, 1 บาท = 100) ไม่ใช้ float
// เพดาน 100 ล้านบาท กันกรณี parse ผิด เช่น เบอร์โทร "0812345678" ถูกอ่านเป็นยอดเงิน
export const MAX_AMOUNT_MINOR = 10_000_000_000;
export const MAX_TAGS = 20;

export interface IEntryAttachment {
    kind: AttachmentKind;
    telegramFileId?: string;
    storageKey?: string;
    mimeType?: string;
    sizeBytes?: number;
}

// ร่องรอยการใช้ AI เพื่อแยกผลที่เครื่องเดาออกจากผลที่คนยืนยัน (FR-AI-06)
export interface IEntryAi {
    used: boolean;
    llm?: string;
    confidence?: number;
    confirmedByUser: boolean;
}

export interface IEntry {
    userId: Types.ObjectId;
    type: EntryType;
    // ยอดเป็นค่าบวกเสมอ ทิศทางเงินดูจาก type; note ต้องไม่มียอด
    amountMinor?: number;
    currency: string;
    categoryId?: Types.ObjectId;
    // ชื่อรายการ เช่น "กาแฟ"; ของ note ใช้เป็นหัวข้อ
    title: string;
    note?: string;
    tags: string[];
    // เวลาที่เหตุการณ์เกิดขึ้นจริง (รองรับ "เมื่อวาน ข้าว 80") เก็บ UTC
    occurredAt: Date;
    source: EntrySource;
    // กันบันทึกซ้ำ (FR-CAP-10): "tg:<update_id>:<index>", "line:<eventId>:<index>", "app:<clientUuid>"
    externalId?: string;
    attachments: IEntryAttachment[];
    ai?: IEntryAi;
    // soft delete (FR-DATA-03) ทุก query ปกติต้องกรอง deletedAt: null; TTL index ลบจริงหลัง 30 วัน
    deletedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
}
