import { IMealItem, MAX_MEAL_ITEMS, MAX_MEAL_KCAL, MAX_MEAL_NAME_LENGTH } from "../interfaces/meal.interface";
import { KCAL_UNIT } from "../utils/kcalCapture.util";

// อ่านข้อความหลังคำสั่ง /eat (ฟังก์ชันล้วน) หลักเดียวกับ parser เงิน: ไม่แน่ใจ = ถามกลับ ไม่เดา
//   "ข้าวมันไก่ 600" หรือ "ข้าวมันไก่ 600 kcal" → กรอกเอง
//   "ข้าวมันไก่ครึ่งจาน"                        → ให้ AI ประเมิน
//   "ไข่ต้ม 2"                                 → ถาม (2 คือจำนวนหรือแคลอรี่)
// หลายบรรทัดได้ถ้าเป็นแบบเดียวกันทุกบรรทัด

export type EatAskReason = "small_number" | "no_name" | "too_large" | "name_too_long" | "too_many_items" | "mixed";

export type EatInput =
    | { kind: "help" }
    | { kind: "ask"; reason: EatAskReason }
    | { kind: "manual"; items: IMealItem[] }
    | { kind: "estimate"; description: string };

// เลขเปล่าต่ำกว่านี้มักเป็นจำนวนชิ้น ไม่ใช่แคลอรี่
const MIN_BARE_KCAL = 20;
const MAX_DESCRIPTION_LENGTH = 500;

const NUMBER = "(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?";
const WITH_UNIT = new RegExp(`^(.*?)\\s*(?<![\\d.,-])${NUMBER}\\s*${KCAL_UNIT}$`, "i");
const BARE = new RegExp(`^(.*?)(?:^|\\s)${NUMBER}$`);
const KCAL_ONLY = new RegExp(`^\\s*${NUMBER}\\s*${KCAL_UNIT}?\\s*$`, "i");

const toKcal = (digits: string): number => Number(digits.replace(/,/g, ""));

type Line = IMealItem | { ask: EatAskReason } | { estimate: string };

const parseLine = (line: string): Line => {
    const withUnit = WITH_UNIT.exec(line);
    const match = withUnit ?? BARE.exec(line);
    if (!match) return { estimate: line };

    const name = match[1].trim();
    const kcal = toKcal(match[2]);
    if (name === "") return { ask: "no_name" };
    if (!withUnit && kcal < MIN_BARE_KCAL) return { ask: "small_number" };
    if (kcal > MAX_MEAL_KCAL) return { ask: "too_large" };
    if (Array.from(name).length > MAX_MEAL_NAME_LENGTH) return { ask: "name_too_long" };
    return { name, kcal };
};

export const parseEatText = (text: string): EatInput => {
    const lines = text
        .split("\n")
        .map((l) => l.trim().replace(/\s+/g, " "))
        .filter(Boolean);
    if (lines.length === 0) return { kind: "help" };
    if (lines.length > MAX_MEAL_ITEMS) return { kind: "ask", reason: "too_many_items" };

    const items: IMealItem[] = [];
    let estimates = 0;
    for (const line of lines) {
        const parsed = parseLine(line);
        if ("ask" in parsed) return { kind: "ask", reason: parsed.ask };
        if ("estimate" in parsed) estimates++;
        else items.push(parsed);
    }

    if (estimates === 0) return { kind: "manual", items };
    if (items.length > 0) return { kind: "ask", reason: "mixed" };
    const description = lines.join("\n");
    return description.length > MAX_DESCRIPTION_LENGTH
        ? { kind: "ask", reason: "name_too_long" }
        : { kind: "estimate", description };
};

// ยอดที่ตอบกลับตอนแก้แคลอรี่ ("450", "450 kcal") null = อ่านไม่ได้
export const parseKcalReply = (text: string): number | null => {
    const match = KCAL_ONLY.exec(text);
    if (!match) return null;
    const kcal = toKcal(match[1]);
    return kcal <= MAX_MEAL_KCAL ? kcal : null;
};
