import { EntryType } from "./entry.interface";

// ผลลัพธ์ของ parser ข้อความ (FR-CAP-01, 02, 04)
// parser ไม่เดา: ถ้าไม่แน่ใจต้องคืน "ask" เสมอ จึงไม่มีฟิลด์ confidence — ok แปลว่าบันทึกได้เลย

// เหตุผลที่ต้องถามกลับ — เป็นรหัส ไม่ใช่ข้อความ ให้ชั้นบอทแปลงเป็นข้อความไทย/ปุ่มเอง
export const PARSE_ASK_REASONS = [
    "empty", // ข้อความว่าง
    "command", // ขึ้นต้นด้วย "/" เป็นหน้าที่ของ router คำสั่ง
    "too_many_items", // หลายบรรทัดเกิน MAX_ITEMS_PER_MESSAGE
    "unsupported_syntax", // เครื่องหมายนำหน้าที่ยังไม่รองรับ เช่น "-"
    "no_amount", // ไม่พบจำนวนเงิน
    "ambiguous_numbers", // มีตัวเลขหลายตัว เช่น "ก๋วยเตี๋ยว 2 ชาม 60"
    "invalid_amount", // รูปแบบตัวเลขผิด เช่น "1,2,3" หรือ "05"
    "amount_not_positive", // ยอด 0 หรือติดลบ
    "too_many_decimals", // ทศนิยมเกิน 2 ตำแหน่ง
    "amount_too_large", // เกิน MAX_AMOUNT_MINOR
    "looks_like_phone", // เบอร์โทร (มือถือ 10 หลัก บ้าน 9 หลัก มีหรือไม่มีขีด +66)
    "unsupported_currency", // $, USD ฯลฯ — ไม่ตีเป็นบาท
    "unsupported_amount_suffix", // k, พัน, หมื่น, แสน, ล้าน, %
    "no_title", // ไม่มีชื่อรายการ
    "title_too_long", // ชื่อเกิน MAX_TITLE_LENGTH
    "invalid_date", // วันที่ไม่มีจริง หรือปีอยู่นอกช่วงที่รองรับ
    "ambiguous_year", // ปีสองหลัก (พ.ศ. หรือ ค.ศ. ไม่ชัด)
    "future_date", // วันที่อยู่ในอนาคต
    "conflicting_dates", // ระบุวันที่มากกว่าหนึ่งแบบในบรรทัดเดียว
] as const;
export type ParseAskReason = (typeof PARSE_ASK_REASONS)[number];

export interface IParsedEntry {
    // parser สร้างได้เฉพาะ expense/income; note มาจาก /note (FR-CAP-08)
    type: Exclude<EntryType, "note">;
    // จำนวนเต็มหน่วยย่อย (สตางค์) บวกเสมอ และไม่เกิน MAX_AMOUNT_MINOR
    amountMinor: number;
    // ข้อความที่เหลือหลังตัดยอดและวันที่ออก — ยังไม่จัดหมวด (หน้าที่ของ service)
    title: string;
    // เวลาจริงของเหตุการณ์ (UTC): วันนี้/ไม่ระบุวัน = เวลา now, วันย้อนหลัง = 12:00 ตามเขตเวลาของผู้ใช้
    occurredAt: Date;
}

export type ParseResult =
    | { status: "ok"; items: IParsedEntry[] }
    // line = เลขบรรทัด (เริ่มที่ 1 นับบรรทัดว่างด้วย) ที่ทำให้ต้องถาม; ไม่มีเมื่อเป็นเรื่องของทั้งข้อความ
    // หลายบรรทัด: พังบรรทัดไหนก็ ask ทั้งข้อความ ไม่บันทึกบางส่วน
    | { status: "ask"; reason: ParseAskReason; line?: number };

export interface IParseOptions {
    // เวลาปัจจุบัน ส่งเข้ามาเพื่อให้ parser เป็น pure และทดสอบได้
    now: Date;
    // IANA timezone ของผู้ใช้ (users.timezone) ใช้ตัดสินว่า "วันนี้/เมื่อวาน" คือวันไหน
    // ต้องเป็นชื่อที่ถูกต้อง ไม่งั้น parseMessage โยน RangeError (เป็นความผิดของ config ไม่ใช่ของข้อความ)
    timezone: string;
}
