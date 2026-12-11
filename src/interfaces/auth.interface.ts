import { Types } from "mongoose";
import { ApiKeyScope } from "./apiKey.interface";
import { EntrySource } from "./entry.interface";

// ผลการยืนยันตัวตนที่ auth middleware (ข้อ 4) วางไว้ที่ res.locals.auth ก่อนถึง route
// route/service ไม่รู้ว่ามาจาก session ของเว็บหรือ API key — รู้แค่ว่า "ใคร" และ "ทำอะไรได้"
export interface IAuthContext {
    userId: Types.ObjectId;
    // ค่าของผู้ใช้ ใช้จัดกลุ่มวัน (CLAUDE.md ข้อ 3) และเป็นสกุลเงินตั้งต้นของรายการใหม่
    timezone: string;
    currency: string;
    // ช่องทางที่เรียก ใช้เป็น entries.source (ไม่ให้ client ระบุเอง)
    source: EntrySource;
    // "all" = ผู้ใช้ที่ล็อกอินปกติ; API key ระบุ scope เป็นรายการ
    scopes: "all" | readonly ApiKeyScope[];
}
