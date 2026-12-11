import { MAX_AMOUNT_MINOR } from "../interfaces/entry.interface";
import { IParseOptions, IParsedEntry, ParseAskReason, ParseResult } from "../interfaces/parser.interface";
import { ILocalDate, addDays, compareLocalDate, getLocalDate, isValidLocalDate, localTimeToUtc } from "./zonedDate.util";

// parser ข้อความของบอท (FR-CAP-01, FR-CAP-04) เป็น pure function: ไม่แตะ DB ไม่อ่านเวลาเอง
// หลักการ: ไม่เดา — ถ้าไม่แน่ใจคืน "ask" พร้อมรหัสเหตุผล ไม่บันทึกมั่ว

// กันวางข้อความยาวแล้วสร้างรายการเป็นร้อย
export const MAX_ITEMS_PER_MESSAGE = 20;
// ตรงกับ maxlength ของ title ใน entry.model
export const MAX_TITLE_LENGTH = 200;

// "N วันก่อน" ย้อนได้ไม่เกินนี้ (เกินถือว่าพิมพ์ผิด)
const MAX_DAYS_BACK = 365;
// วันย้อนหลังบันทึกเป็นเวลา 12:00 ตามเขตเวลาของผู้ใช้ (ไม่รู้เวลาจริง เที่ยงวันคลาดวันน้อยที่สุด)
const BACKDATED_HOUR = 12;

type LineResult = { ok: true; item: IParsedEntry } | { ok: false; reason: ParseAskReason };
type DateFound = { date: ILocalDate } | { reason: ParseAskReason };

interface IParseContext {
    now: Date;
    timezone: string;
    // วันนี้ตามเขตเวลาของผู้ใช้ (คำนวณครั้งเดียวต่อข้อความ)
    today: ILocalDate;
}

// คำบอกวันที่: "N วันก่อน" (มี เมื่อ นำหน้าได้) / เมื่อวานซืน / เมื่อวาน / วานนี้ / วันนี้ / พรุ่งนี้ / มะรืน
// ลำดับสำคัญ: คำยาวต้องมาก่อนคำสั้นที่เป็นส่วนหนึ่งของมัน
const DATE_WORD_RE = /(?:เมื่อ\s*)?(\d+)\s*วัน(?:ก่อน|ที่แล้ว)|เมื่อวานนี้|เมื่อวานซืน|เมื่อวาน|วานนี้|วันนี้|พรุ่งนี้|มะรืน(?:นี้)?/g;
const DATE_WORD_OFFSETS: Record<string, number> = {
    เมื่อวานซืน: -2,
    เมื่อวานนี้: -1,
    เมื่อวาน: -1,
    วานนี้: -1,
    วันนี้: 0,
};
// วันที่แบบตัวเลข dd/mm, dd/mm/yy, dd/mm/yyyy ยอมรับเฉพาะ "ต้นหรือท้ายบรรทัด" กัน "ไก่ 1/2 ตัว 120" ถูกอ่านเป็นวันที่
const DATE_AT_START_RE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d+))?(?=\s|$)/;
const DATE_AT_END_RE = /(?:^|\s)(\d{1,2})\/(\d{1,2})(?:\/(\d+))?$/;

// ตัวเลข 1 ก้อน: 65 / 65.50 / 1,200 และก้อนที่ต่อกันด้วยขีด เช่น 7-11, 081-234-5678
const NUMBER_RUN_RE = /\d(?:[\d,]*\d)?(?:\.\d+)?(?:[-–]\d(?:[\d,]*\d)?(?:\.\d+)?)*/g;
// ตัวเลขที่เป็นจำนวนเงินได้: จำนวนเต็ม (มี , คั่นพันถูกตำแหน่งได้) + ทศนิยมไม่บังคับ
const AMOUNT_RE = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/;
// เบอร์โทรไทย: มือถือ 10 หลัก (0xxxxxxxxx) บ้าน 9 หลัก (02xxxxxxx, 0[3-7]xxxxxxx) และรูปแบบ +66 / 66
const PHONE_DIGITS_RE = /^(?:0\d{8,9}|66\d{8,9})$/;
// สกุลเงินอื่น: ไม่ตีเป็นบาท
const FOREIGN_CURRENCY_RE =
    /[$€£¥₩₹]|(?<![a-z])(?:usd|eur|gbp|jpy|cny|rmb|sgd|krw|aud|cad|hkd|twd|myr|inr)(?![a-z])|ดอลลาร์|ดอลล่าร์|ยูโร|เยน|หยวน/i;
// ตัวคูณที่ไม่รองรับต่อท้ายตัวเลข (k, พัน ฯลฯ) และ %
const AMOUNT_SUFFIX_RE = /^\s*(?:k(?![a-z])|พัน|หมื่น|แสน|ล้าน|%)/i;
// หน่วยบาทที่ตัดทิ้งได้
const BAHT_AFTER_RE = /^\s*(?:บาท|฿|บ\.|บ(?![\u0E00-\u0E7F])|baht|thb)/i;
const BAHT_BEFORE_RE = /(?:฿|(?<![a-z])thb)\s*$/i;
const EDGE_PUNCTUATION_RE = /^[\s:：,;=\-–—.]+|[\s:：,;=\-–—.]+$/g;

// เลขไทย/เลขเต็มความกว้างเป็นเลขอารบิก และลบอักขระล่องหน
// ห้ามใช้ normalize("NFKC") เพราะจะแตก "ำ" (สระอำ) เป็น "ํ"+"า" ทำให้ชื่อ เช่น "น้ำ" ไม่ตรงกับ keyword ของหมวด
function normalizeText(text: string): string {
    return text
        .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
        .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 0x0e50))
        .replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))
        .replace(/＋/g, "+");
}

function isPhoneNumberRun(run: string): boolean {
    // เบอร์โทรมีแต่ตัวเลขกับขีด (ไม่มี , หรือ .)
    if (!/^\d+(?:[-–]\d+)*$/.test(run)) return false;
    return PHONE_DIGITS_RE.test(run.replace(/\D/g, ""));
}

// แปลง "1,200.5" เป็นสตางค์โดยไม่ผ่าน float
function toAmountMinor(amountText: string): { minor: number } | { reason: ParseAskReason } {
    const match = AMOUNT_RE.exec(amountText);
    if (!match) return { reason: "invalid_amount" };

    const fraction = match[1] ?? "";
    if (fraction.length > 2) return { reason: "too_many_decimals" };

    const integerPart = amountText.split(".")[0].replace(/,/g, "");
    // ศูนย์นำหน้า เช่น "05", "0812" ไม่ใช่ยอดเงินจริง
    if (integerPart.length > 1 && integerPart.startsWith("0")) return { reason: "invalid_amount" };
    // 10 หลักขึ้นไปเกินเพดานแน่นอน และกันเลขใหญ่เกินช่วง safe integer
    if (integerPart.length > 10) return { reason: "amount_too_large" };

    const minor = Number(integerPart) * 100 + Number(fraction.padEnd(2, "0"));
    if (minor === 0) return { reason: "amount_not_positive" };
    if (minor > MAX_AMOUNT_MINOR) return { reason: "amount_too_large" };
    return { minor };
}

function cleanTitle(before: string, after: string): string {
    return `${before} ${after}`.replace(/\s+/g, " ").replace(EDGE_PUNCTUATION_RE, "");
}

type AmountAndTitle = { ok: true; amountMinor: number; title: string } | { ok: false; reason: ParseAskReason };

// ดึงยอดและชื่อจากข้อความที่ตัดคำนำหน้ารายรับและวันที่ออกแล้ว
function parseAmountAndTitle(line: string): AmountAndTitle {
    // เครื่องหมายนำหน้าที่ไม่รองรับ (เช่น "-", "++") ถามกลับ ไม่บันทึกเป็นรายจ่ายเงียบๆ
    if (/^[+\-–−]/.test(line)) return { ok: false, reason: "unsupported_syntax" };
    if (FOREIGN_CURRENCY_RE.test(line)) return { ok: false, reason: "unsupported_currency" };

    const candidates: { text: string; start: number; end: number }[] = [];
    for (const match of line.matchAll(NUMBER_RUN_RE)) {
        const run = match[0];
        if (isPhoneNumberRun(run)) return { ok: false, reason: "looks_like_phone" };
        // ก้อนที่มีขีดและไม่ใช่เบอร์ เช่น "7-11" เป็นส่วนของชื่อ ไม่ใช่ยอด
        if (/[-–]/.test(run)) continue;
        candidates.push({ text: run, start: match.index, end: match.index + run.length });
    }

    if (candidates.length === 0) return { ok: false, reason: "no_amount" };
    if (candidates.length > 1) return { ok: false, reason: "ambiguous_numbers" };

    const [candidate] = candidates;
    const before = line.slice(0, candidate.start);
    let after = line.slice(candidate.end);

    // ขีดติดหน้าตัวเลข ("กาแฟ -65") คือยอดติดลบ ส่วน "ข้าว - 80" (มีเว้นวรรค) ถือเป็นตัวคั่น
    if (/[-–−]$/.test(before)) return { ok: false, reason: "amount_not_positive" };
    if (AMOUNT_SUFFIX_RE.test(after)) return { ok: false, reason: "unsupported_amount_suffix" };

    const amount = toAmountMinor(candidate.text);
    if ("reason" in amount) return { ok: false, reason: amount.reason };

    after = after.replace(BAHT_AFTER_RE, "");
    const title = cleanTitle(before.replace(BAHT_BEFORE_RE, ""), after);
    if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(title)) return { ok: false, reason: "no_title" };
    if (title.length > MAX_TITLE_LENGTH) return { ok: false, reason: "title_too_long" };

    return { ok: true, amountMinor: amount.minor, title };
}

function resolveDateWord(word: string, days: string | undefined, today: ILocalDate): DateFound {
    if (days !== undefined) {
        const n = Number(days);
        return n >= 1 && n <= MAX_DAYS_BACK ? { date: addDays(today, -n) } : { reason: "invalid_date" };
    }
    if (/^(?:พรุ่งนี้|มะรืน)/.test(word)) return { reason: "future_date" };
    return { date: addDays(today, DATE_WORD_OFFSETS[word]) };
}

function resolveNumericDate(dayText: string, monthText: string, yearText: string | undefined, today: ILocalDate): DateFound {
    const day = Number(dayText);
    const month = Number(monthText);
    let year = today.year;
    if (yearText !== undefined) {
        // ปีสองหลักตีความเป็น พ.ศ. หรือ ค.ศ. ไม่ได้แน่ชัด จึงถามกลับ
        if (yearText.length === 2) return { reason: "ambiguous_year" };
        if (yearText.length !== 4) return { reason: "invalid_date" };
        const given = Number(yearText);
        // ตั้งแต่ 2400 ขึ้นไปถือเป็น พ.ศ.; ช่วงที่รองรับหลังแปลงคือ ค.ศ. 2000-2399
        year = given >= 2400 ? given - 543 : given;
        if (year < 2000 || year > 2399) return { reason: "invalid_date" };
    }
    return isValidLocalDate(year, month, day) ? { date: { year, month, day } } : { reason: "invalid_date" };
}

// ดึงวันที่ออกจากข้อความ: คำบอกวันที่อยู่ตรงไหนก็ได้ ส่วน dd/mm อยู่ต้นหรือท้ายบรรทัดเท่านั้น
// ระบุวันที่ได้แบบเดียวต่อบรรทัด (มากกว่านั้นถามกลับ)
function extractDate(body: string, today: ILocalDate): { rest: string; date: ILocalDate | null } | { reason: ParseAskReason } {
    const found: DateFound[] = [];

    let rest = body
        .replace(DATE_WORD_RE, (word, days: string | undefined) => {
            found.push(resolveDateWord(word, days, today));
            return " ";
        })
        .trim();

    const atStart = DATE_AT_START_RE.exec(rest);
    if (atStart) {
        found.push(resolveNumericDate(atStart[1], atStart[2], atStart[3], today));
        rest = rest.slice(atStart[0].length).trim();
    }
    const atEnd = DATE_AT_END_RE.exec(rest);
    if (atEnd) {
        found.push(resolveNumericDate(atEnd[1], atEnd[2], atEnd[3], today));
        rest = rest.slice(0, atEnd.index).trim();
    }

    if (found.length === 0) return { rest, date: null };
    if (found.length > 1) return { reason: "conflicting_dates" };
    const [only] = found;
    return "reason" in only ? { reason: only.reason } : { rest, date: only.date };
}

// วันนี้ = เวลา now, ย้อนหลัง = 12:00 ตามเขตเวลาผู้ใช้, อนาคต = ถามกลับ
function resolveOccurredAt(date: ILocalDate | null, ctx: IParseContext): Date | { reason: ParseAskReason } {
    const order = date === null ? 0 : compareLocalDate(date, ctx.today);
    if (order > 0) return { reason: "future_date" };
    if (date === null || order === 0) return new Date(ctx.now.getTime());
    return localTimeToUtc(date, BACKDATED_HOUR, 0, ctx.timezone);
}

function parseLine(line: string, ctx: IParseContext): LineResult {
    if (line.startsWith("/")) return { ok: false, reason: "command" };

    // "+" นำหน้าบรรทัด = รายรับ (FR-CAP-02)
    let type: IParsedEntry["type"] = "expense";
    let body = line;
    if (body.startsWith("+")) {
        type = "income";
        body = body.slice(1).trim();
    }

    const extracted = extractDate(body, ctx.today);
    if ("reason" in extracted) return { ok: false, reason: extracted.reason };
    const occurredAt = resolveOccurredAt(extracted.date, ctx);
    if (!(occurredAt instanceof Date)) return { ok: false, reason: occurredAt.reason };

    const parsed = parseAmountAndTitle(extracted.rest);
    if (!parsed.ok) return parsed;
    return { ok: true, item: { type, amountMinor: parsed.amountMinor, title: parsed.title, occurredAt } };
}

export function parseMessage(text: string, options: IParseOptions): ParseResult {
    const ctx: IParseContext = { ...options, today: getLocalDate(options.now, options.timezone) };
    const lines = normalizeText(text)
        .split(/\r\n|\r|\n/)
        .map((raw, index) => ({ text: raw.replace(/\s+/g, " ").trim(), line: index + 1 }))
        .filter((l) => l.text.length > 0);

    if (lines.length === 0) return { status: "ask", reason: "empty" };
    if (lines.length > MAX_ITEMS_PER_MESSAGE) return { status: "ask", reason: "too_many_items" };

    const items: IParsedEntry[] = [];
    for (const { text: lineText, line } of lines) {
        const result = parseLine(lineText, ctx);
        // พังบรรทัดไหนก็ถามทั้งข้อความ ไม่บันทึกเฉพาะบรรทัดที่ผ่าน
        if (!result.ok) return { status: "ask", reason: result.reason, line };
        items.push(result.item);
    }
    return { status: "ok", items };
}
