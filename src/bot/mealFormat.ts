import { InlineKeyboard } from "grammy";
import { IMealDto } from "../services/meal.service";
import { ParseAskReason } from "../interfaces/parser.interface";
import { KcalAskReason } from "../utils/kcalCapture.util";
import { addDays, getLocalDate, ILocalDate } from "../utils/zonedDate.util";
import { encodeCallback } from "./callbackData";
import { EatAskReason } from "./eatInput";
import { formatAsk, formatLocalDate, truncate } from "./format";

// ข้อความและปุ่มของส่วนแคลอรี่ (ข้อความธรรมดา ไม่ใช้ parse_mode)

export const formatKcal = (kcal: number): string => String(kcal).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

// รายการย่อยแสดงยอดของตัวเองเฉพาะเมื่อผลรวมตรงกับยอดรวม (ผู้ใช้แก้ยอดรวมของหลายรายการแล้วตัวเลขย่อยจะไม่ตรง)
const itemLines = (meal: IMealDto, approx: boolean): string[] => {
    const matches = meal.items.reduce((sum, i) => sum + i.kcal, 0) === meal.totalKcal;
    return meal.items.map((item) => {
        const portion = item.portion ? ` (${truncate(item.portion, 40)})` : "";
        const kcal = matches ? ` · ${approx ? "~" : ""}${formatKcal(item.kcal)} kcal` : "";
        return `• ${truncate(item.name, 60)}${portion}${kcal}`;
    });
};

export interface IMealView {
    text: string;
    reply_markup: InlineKeyboard;
}

// todayTotal: ยอดรวมของวันที่กินมื้อนั้น แสดงเฉพาะมื้อที่นับแล้ว
export const mealView = (meal: IMealDto, todayTotal?: number): IMealView => {
    const draft = meal.status === "draft";
    const aiEstimate = meal.source === "ai" && meal.totalKcal === meal.aiKcal;
    const lines = [draft ? "🤖 AI ประเมินให้ (ยังไม่นับ)" : "🍽 บันทึกมื้ออาหารแล้ว", ...itemLines(meal, aiEstimate)];
    lines.push(`รวม ${aiEstimate ? "~" : ""}${formatKcal(meal.totalKcal)} kcal`);

    if (meal.source === "ai" && !aiEstimate && meal.aiKcal !== undefined) {
        lines.push(`(AI ประเมินไว้ ~${formatKcal(meal.aiKcal)})`);
    }
    if (draft) lines.push("", "เป็นค่าประมาณ กดยืนยันเพื่อนับ หรือแก้ตัวเลข");
    else if (todayTotal !== undefined) lines.push("", `วันนั้นรวม ${formatKcal(todayTotal)} kcal`);

    const mealId = meal.id;
    const reply_markup = new InlineKeyboard();
    if (draft) reply_markup.text("✅ ยืนยัน", encodeCallback({ kind: "mealConfirm", mealId }));
    reply_markup
        .text("✏️ แก้ kcal", encodeCallback({ kind: "mealEdit", mealId }))
        .text(draft ? "✖️ ยกเลิก" : "🗑 ลบ", encodeCallback({ kind: "mealDelete", mealId }));
    return { text: lines.join("\n"), reply_markup };
};

export const deletedMealView = (meal: IMealDto): IMealView => ({
    text: `🗑 ลบแล้ว\n${truncate(meal.items.map((i) => i.name).join(", "), 80)} · ${formatKcal(meal.totalKcal)} kcal`,
    reply_markup: new InlineKeyboard().text("↩️ กู้คืน", encodeCallback({ kind: "mealRestore", mealId: meal.id })),
});

const localTime = (iso: string, timezone: string): string =>
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
        new Date(iso),
    );

const MAX_LISTED_MEALS = 30;

// /cal (FR-CAL-05): มื้อของวันนี้ + ยอดรายวันของสัปดาห์นี้ meals ต้องเป็นมื้อที่ยืนยันแล้วตั้งแต่ weekStart ถึงวันนี้
export const formatCalorieReport = (
    meals: readonly IMealDto[],
    opts: { today: ILocalDate; weekStart: ILocalDate; timezone: string; drafts: number },
): string => {
    const { today, weekStart, timezone } = opts;
    const key = (d: ILocalDate): string => `${d.year}-${d.month}-${d.day}`;
    const byDay = new Map<string, IMealDto[]>();
    for (const meal of meals) {
        const day = key(getLocalDate(new Date(meal.eatenAt), timezone));
        byDay.set(day, [...(byDay.get(day) ?? []), meal]);
    }
    const total = (list: readonly IMealDto[]): number => list.reduce((sum, m) => sum + m.totalKcal, 0);

    const todayMeals = byDay.get(key(today)) ?? [];
    const lines = [`🍽 แคลอรี่วันนี้ (${formatLocalDate(today, today)}): ${formatKcal(total(todayMeals))} kcal`];
    if (todayMeals.length === 0) lines.push("ยังไม่มีมื้อที่บันทึก");
    for (const meal of todayMeals.slice(0, MAX_LISTED_MEALS)) {
        const names = truncate(meal.items.map((i) => i.name).join(", "), 50);
        lines.push(`${localTime(meal.eatenAt, timezone)} ${names} · ${formatKcal(meal.totalKcal)}`);
    }
    if (todayMeals.length > MAX_LISTED_MEALS) lines.push(`… อีก ${todayMeals.length - MAX_LISTED_MEALS} มื้อ`);

    lines.push("", `สัปดาห์นี้: ${formatKcal(total(meals))} kcal จาก ${byDay.size} วันที่บันทึก`);
    for (let day = weekStart; ; day = addDays(day, 1)) {
        const list = byDay.get(key(day));
        lines.push(`${formatLocalDate(day, today)}  ${list ? formatKcal(total(list)) : "-"}`);
        if (key(day) === key(today)) break;
    }

    if (opts.drafts > 0) lines.push("", `มี ${opts.drafts} มื้อรอยืนยัน (ยังไม่นับ)`);
    return lines.join("\n");
};

const EAT_ASK_TEXT: Record<EatAskReason, string> = {
    small_number: "ตัวเลขนี้คือจำนวนหรือแคลอรี่? ใส่หน่วยด้วย เช่น /eat ไข่ต้ม 2 ฟอง (ให้ AI ประเมิน) หรือ /eat ไข่ต้ม 150 kcal",
    no_name: "ใส่ชื่ออาหารด้วย เช่น /eat ข้าวมันไก่ 600",
    too_large: "แคลอรี่มากเกินไป",
    name_too_long: "ข้อความยาวเกินไป",
    too_many_items: "ส่งได้ไม่เกิน 20 รายการต่อครั้ง",
    mixed: "บางบรรทัดมีแคลอรี่ บางบรรทัดไม่มี ส่งแยกกันคนละครั้ง",
};

export const formatEatAsk = (reason: EatAskReason): string => `🤔 ยังไม่ได้บันทึก: ${EAT_ASK_TEXT[reason]}`;

const KCAL_ASK_TEXT: Record<Exclude<KcalAskReason, ParseAskReason>, string> = {
    kcal_order: "ไม่แน่ใจว่าตัวเลขไหนคือแคลอรี่ ใส่หน่วยติดหลังตัวเลข เช่น ข้าว 50 600แคล",
    kcal_many: "มีแคลอรี่มากกว่าหนึ่งค่าในบรรทัดเดียว ส่งบรรทัดละหนึ่งรายการ",
    kcal_too_large: "แคลอรี่มากเกินไป",
    kcal_no_name: "ใส่ชื่ออาหารด้วย เช่น ข้าวมันไก่ 600แคล",
    kcal_income: "รายรับใส่แคลอรี่ไม่ได้",
};

const isKcalOnlyReason = (reason: KcalAskReason): reason is Exclude<KcalAskReason, ParseAskReason> => reason in KCAL_ASK_TEXT;

export const formatKcalAsk = (reason: KcalAskReason, line?: number): string => {
    if (!isKcalOnlyReason(reason)) return formatAsk(reason, line);
    const where = line === undefined ? "" : ` (บรรทัดที่ ${line})`;
    return `🤔 บันทึกไม่ได้${where}: ${KCAL_ASK_TEXT[reason]}\nยังไม่ได้บันทึกอะไรเลย`;
};

export const EAT_HELP_TEXT = [
    "บันทึกสิ่งที่กิน:",
    "• ข้าวมันไก่ 50 600แคล  (ราคา + แคล ไม่ต้องมีคำสั่ง)",
    "• ข้าว 2 ถ้วย หรือ อกไก่ 150 กรัม  (AI ประเมินให้)",
    "• /eat ข้าวมันไก่ 600  (กรอกแคลอรี่เอง)",
    "• /eat ข้าวมันไก่ครึ่งจาน  (ให้ AI ประเมิน)",
    "• ส่งรูปอาหาร ใส่คำบรรยายบอกปริมาณได้",
    "• /cal ดูยอดวันนี้และสัปดาห์นี้",
].join("\n");

export const AI_DISABLED_TEXT =
    "ยังไม่ได้เปิดการประเมินด้วย AI (ตั้งค่า ANTHROPIC_API_KEY ใน .env) กรอกเองได้ เช่น /eat ข้าวมันไก่ 600";
export const AI_QUOTA_TEXT = "ใช้ AI ครบโควตาของวันนี้แล้ว กรอกเองได้ เช่น /eat ข้าวมันไก่ 600";
export const NOT_FOOD_TEXT = "ไม่เห็นอาหารหรือเครื่องดื่ม เลยไม่ได้บันทึก";
export const MEAL_GONE_TEXT = "ไม่พบมื้อนี้แล้ว (อาจถูกลบไปแล้ว)";
export const KCAL_REPLY_ASK_TEXT = "🤔 ตอบเป็นแคลอรี่อย่างเดียว เช่น 450 (ตอบข้อความเดิมอีกครั้ง)";

export const AI_FAILURE_TEXT = {
    auth: "ใช้ AI ไม่ได้: API key ไม่ถูกต้องหรือยังไม่ได้ตั้งค่า",
    rate_limit: "AI ถูกใช้ถี่เกินไป รอสักครู่แล้วส่งใหม่",
    refused: "AI ไม่ประเมินรูป/ข้อความนี้ ลองกรอกเอง เช่น /eat ข้าวมันไก่ 600",
    bad_output: "อ่านผลจาก AI ไม่ได้ ลองส่งใหม่ หรือกรอกเอง",
    unavailable: "ติดต่อ AI ไม่ได้ตอนนี้ ลองใหม่ภายหลัง หรือกรอกเอง",
} as const;
