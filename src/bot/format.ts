import { MAX_AMOUNT_MINOR } from "../interfaces/entry.interface";
import { ParseAskReason } from "../interfaces/parser.interface";
import { FALLBACK_CATEGORY_NAME } from "../static/defaultCategories";
import { ICategoryDto } from "../services/category.service";
import { IEntryDto } from "../services/entry.service";
import { ISummaryRange } from "../services/summary.service";
import { MAX_ITEMS_PER_MESSAGE, MAX_TITLE_LENGTH } from "../utils/entryParser.util";
import { getLocalDate, ILocalDate } from "../utils/zonedDate.util";

// ข้อความทั้งหมดที่บอทตอบ เป็นฟังก์ชันล้วน (ไม่ใช้ parse_mode: ชื่อรายการของผู้ใช้อาจมีอักขระพิเศษ ส่งเป็นข้อความธรรมดาจึงปลอดภัย)

export const formatMoney = (minor: number): string => {
    const sign = minor < 0 ? "-" : "";
    const abs = Math.abs(minor);
    const baht = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const satang = abs % 100;
    return `${sign}${baht}${satang === 0 ? "" : `.${String(satang).padStart(2, "0")}`}`;
};

export const currencyLabel = (currency: string): string => (currency === "THB" ? "บาท" : currency);

const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

// "9 ธ.ค." (ปีเดียวกับ now) หรือ "9 ธ.ค. 2568" (ปี พ.ศ.)
export const formatLocalDate = (date: ILocalDate, today: ILocalDate): string => {
    const base = `${date.day} ${THAI_MONTHS[date.month - 1]}`;
    return date.year === today.year ? base : `${base} ${date.year + 543}`;
};

export const truncate = (text: string, max: number): string => {
    const chars = Array.from(text);
    return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
};

const amountText = (entry: IEntryDto): string => {
    if (entry.amountMinor === undefined) return "";
    const sign = entry.type === "income" ? "+" : "";
    return `${sign}${formatMoney(entry.amountMinor)} ${currencyLabel(entry.currency)}`;
};

const categoryLabel = (entry: IEntryDto, categories: readonly ICategoryDto[]): string => {
    const category = categories.find((c) => c.id === entry.categoryId);
    return category ? `${category.icon ?? "📂"} ${category.name}` : "📂 ยังไม่มีหมวด";
};

// หมวดที่ "เดาไม่ออก" = ตกไปที่หมวดสำรอง หรือไม่มีหมวดเลย (บอทถามยืนยันด้วยปุ่ม FR-CAP-04)
export const isUncertainCategory = (entry: IEntryDto, categories: readonly ICategoryDto[]): boolean => {
    if (entry.type === "note") return false;
    const category = categories.find((c) => c.id === entry.categoryId);
    return category === undefined || category.name === FALLBACK_CATEGORY_NAME;
};

export interface IConfirmOptions {
    categories: readonly ICategoryDto[];
    timezone: string;
    now: Date;
    uncertain?: boolean;
}

export const formatEntryConfirmation = (entry: IEntryDto, opts: IConfirmOptions, heading?: string): string => {
    const today = getLocalDate(opts.now, opts.timezone);
    const occurred = getLocalDate(new Date(entry.occurredAt), opts.timezone);
    const lines = [
        heading ?? (entry.type === "income" ? "✅ บันทึกรายรับแล้ว" : "✅ บันทึกรายจ่ายแล้ว"),
        `${truncate(entry.title, 80)} · ${amountText(entry)}`,
        categoryLabel(entry, opts.categories),
    ];
    if (occurred.year !== today.year || occurred.month !== today.month || occurred.day !== today.day) {
        lines.push(`📅 ${formatLocalDate(occurred, today)}`);
    }
    if (opts.uncertain) {
        lines.push("", "❓ เดาหมวดไม่ออก เลยจัดไว้ที่ \"อื่นๆ\" ก่อน เลือกหมวดที่ถูกต้องได้ด้านล่าง");
    }
    return lines.join("\n");
};

export const formatBatchConfirmation = (entries: readonly IEntryDto[], opts: IConfirmOptions): string => {
    const lines = [`✅ บันทึก ${entries.length} รายการแล้ว`];
    entries.forEach((entry, i) => {
        const uncertain = isUncertainCategory(entry, opts.categories) ? " ❓" : "";
        lines.push(`${i + 1}. ${truncate(entry.title, 40)} · ${amountText(entry)} · ${categoryLabel(entry, opts.categories)}${uncertain}`);
    });
    return lines.join("\n");
};

export const formatDeleted = (entry: IEntryDto, heading = "🗑 ลบแล้ว"): string =>
    `${heading}\n${truncate(entry.title, 80)} · ${amountText(entry)}`;

// ---------- สรุปยอด (/today /week /month) ----------

export type SummaryKind = "today" | "week" | "month";

export const summaryTitle = (kind: SummaryKind, today: ILocalDate, weekStart: ILocalDate): string => {
    if (kind === "today") return `📊 วันนี้ (${formatLocalDate(today, today)})`;
    if (kind === "week") return `📊 สัปดาห์นี้ (${formatLocalDate(weekStart, today)} – ${formatLocalDate(today, today)})`;
    return `📊 เดือนนี้ (${THAI_MONTHS[today.month - 1]} ${today.year + 543})`;
};

const TOP_CATEGORIES = 5;

export const formatSummary = (
    title: string,
    current: ISummaryRange,
    currency: string,
    previousExpenseMinor?: number,
): string => {
    const unit = currencyLabel(currency);
    const { totals } = current;
    if (totals.expenseCount === 0 && totals.incomeCount === 0) return `${title}\nยังไม่มีรายการ`;

    const lines = [
        title,
        `รายจ่าย ${formatMoney(totals.expenseMinor)} ${unit} (${totals.expenseCount} รายการ)`,
        `รายรับ ${formatMoney(totals.incomeMinor)} ${unit} (${totals.incomeCount} รายการ)`,
        `สุทธิ ${totals.netMinor > 0 ? "+" : ""}${formatMoney(totals.netMinor)} ${unit}`,
    ];

    for (const [type, label] of [
        ["expense", "หมวดรายจ่าย"],
        ["income", "หมวดรายรับ"],
    ] as const) {
        const rows = current.byCategory
            .filter((r) => r.type === type)
            .sort((a, b) => b.totalMinor - a.totalMinor || a.count - b.count)
            .slice(0, TOP_CATEGORIES);
        if (rows.length === 0) continue;
        lines.push("", label);
        for (const r of rows) {
            lines.push(`${r.icon ?? "📂"} ${r.name ?? "ไม่มีหมวด"}  ${formatMoney(r.totalMinor)} (${r.count})`);
        }
    }

    if (previousExpenseMinor !== undefined) {
        lines.push("", `เดือนก่อนจ่ายไป ${formatMoney(previousExpenseMinor)} ${unit}`);
    }
    return lines.join("\n");
};

// ---------- ถามกลับเมื่ออ่านไม่ได้ (FR-CAP-04) ----------

// Record แบบครบทุกรหัส: เพิ่มรหัสใหม่ใน parser แล้วลืมใส่ข้อความ = คอมไพล์ไม่ผ่าน
const ASK_TEXT: Record<ParseAskReason, string> = {
    empty: "ข้อความว่างเปล่า",
    command: "ไม่รู้จักคำสั่งนี้ ดูคำสั่งทั้งหมดที่ /help",
    too_many_items: `ส่งได้ไม่เกิน ${MAX_ITEMS_PER_MESSAGE} รายการต่อข้อความ`,
    unsupported_syntax: "ขึ้นต้นด้วยเครื่องหมายที่ไม่รองรับ (ใช้ + นำหน้าได้อย่างเดียว สำหรับรายรับ)",
    no_amount: "ไม่เจอจำนวนเงิน",
    ambiguous_numbers: "มีตัวเลขหลายตัว ไม่แน่ใจว่าตัวไหนคือยอดเงิน (ส่งบรรทัดละหนึ่งรายการ)",
    invalid_amount: "อ่านจำนวนเงินไม่ได้",
    amount_not_positive: "จำนวนเงินต้องมากกว่า 0",
    too_many_decimals: "ทศนิยมได้ไม่เกิน 2 ตำแหน่ง",
    amount_too_large: `จำนวนเงินมากเกินไป (สูงสุด ${formatMoney(MAX_AMOUNT_MINOR)} บาท)`,
    looks_like_phone: "ตัวเลขนี้ดูเหมือนเบอร์โทร เลยไม่ถือเป็นจำนวนเงิน",
    unsupported_currency: "รองรับเฉพาะเงินบาท",
    unsupported_amount_suffix: "ยังไม่รองรับหน่วยอย่าง k พัน หมื่น แสน ล้าน หรือ % ให้พิมพ์เป็นตัวเลขเต็ม เช่น 1500",
    no_title: "ไม่เจอชื่อรายการ ใส่ชื่อไว้หน้ายอดด้วย",
    title_too_long: `ชื่อรายการยาวเกิน ${MAX_TITLE_LENGTH} ตัวอักษร`,
    invalid_date: "อ่านวันที่ไม่ได้",
    ambiguous_year: "ปีสองหลักตีความไม่ได้ ใช้ปีสี่หลัก เช่น 2569 หรือ 2026",
    future_date: "ยังไม่รองรับวันที่ในอนาคต",
    conflicting_dates: "ระบุวันที่มากกว่าหนึ่งแบบในบรรทัดเดียว",
};

export const askReasonText = (reason: ParseAskReason): string => ASK_TEXT[reason];

export const formatAsk = (reason: ParseAskReason, line?: number): string => {
    const where = line === undefined ? "" : ` (บรรทัดที่ ${line})`;
    const examples = reason === "command" ? "" : "\nตัวอย่าง: กาแฟ 65 · เมื่อวาน ข้าว 80 · + เงินเดือน 30000";
    const nothingSaved = reason === "command" ? "" : "\nยังไม่ได้บันทึกอะไรเลย";
    return `🤔 บันทึกไม่ได้${where}: ${ASK_TEXT[reason]}${nothingSaved}${examples}`;
};

export const formatAmountReplyAsk = (reason: ParseAskReason | "not_just_amount"): string =>
    reason === "not_just_amount"
        ? "🤔 ตอบเป็นจำนวนเงินอย่างเดียว เช่น 80 หรือ 1250.50 (ตอบข้อความเดิมอีกครั้ง)"
        : `🤔 ${reason === "no_title" || reason === "empty" ? "ไม่เจอจำนวนเงิน" : ASK_TEXT[reason]} ลองตอบข้อความเดิมอีกครั้ง เช่น 80`;

// ---------- ข้อความคงที่ ----------

export const HELP_TEXT = [
    "บันทึกรายจ่ายด้วยข้อความเดียว:",
    "• กาแฟ 65",
    "• เมื่อวาน ข้าว 80  (หรือ 3 วันก่อน / 8/12)",
    "• + เงินเดือน 30000  (รายรับ)",
    "• หลายรายการ: พิมพ์บรรทัดละรายการ",
    "",
    "คำสั่ง:",
    "/today ยอดวันนี้",
    "/week ยอดสัปดาห์นี้ (เริ่มวันจันทร์)",
    "/month ยอดเดือนนี้",
    "/undo ลบรายการเงินล่าสุด",
    "/login ขอลิงก์เข้าเว็บ  ·  /logout ออกจากระบบทุกเครื่อง",
    "/help แสดงข้อความนี้",
    "",
    "แคลอรี่:",
    "• ข้าวมันไก่ 50 600แคล  (จดราคาพร้อมแคลได้เลย ต้องมีคำว่าแคลหรือ kcal)",
    "• ข้าวมันไก่ 600แคล  (แคลอย่างเดียว)",
    "• ข้าว 2 ถ้วย 40  (บอกปริมาณ: ถ้วย กรัม ถุง จาน ฯลฯ ให้ AI ประเมินแคล ใส่ราคาด้วยได้)",
    "• ส่งรูปอาหาร ให้ AI ประเมิน (ใส่คำบรรยายบอกปริมาณได้)",
    "• /eat ข้าวมันไก่ 600  (กรอกเอง)",
    "• /eat ข้าวมันไก่ครึ่งจาน  (ให้ AI ประเมิน)",
    "• /cal ยอดแคลอรี่วันนี้และสัปดาห์นี้",
    "⚠️ รูปที่ส่งจะถูกส่งต่อให้บริการ AI ภายนอก อย่าส่งสลิปหรือเอกสาร",
].join("\n");

export const REFUSAL_TEXT = "บอทนี้เป็นบอทส่วนตัว ใช้งานไม่ได้สำหรับบัญชีนี้";
export const UNSUPPORTED_MESSAGE_TEXT = "ตอนนี้รับข้อความตัวอักษรและรูปอาหาร (เสียงและไฟล์แนบยังไม่รองรับ)";
export const GENERIC_ERROR_TEXT = "เกิดข้อผิดพลาดชั่วคราว ลองใหม่อีกครั้ง (ถ้าส่งหลายรายการ บางรายการอาจบันทึกไปแล้ว ตรวจด้วย /today)";
export const ENTRY_GONE_TEXT = "ไม่พบรายการนี้แล้ว (อาจถูกลบไปแล้ว)";
export const NOTHING_TO_UNDO_TEXT = "ไม่มีรายการให้ลบ";
