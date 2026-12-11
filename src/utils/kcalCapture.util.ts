import { MAX_MEAL_KCAL } from "../interfaces/meal.interface";
import { ParseAskReason } from "../interfaces/parser.interface";
import { MAX_ITEMS_PER_MESSAGE, parseMessage } from "./entryParser.util";

// ข้อความธรรมดาที่พูดถึงของกิน (ฟังก์ชันล้วน การเรียก AI เป็นหน้าที่ของผู้เรียก)
//   "ข้าวมันไก่ 50 600แคล"  → รายจ่าย 50 + มื้ออาหาร 600 kcal
//   "ข้าวมันไก่ 600 แคล"    → มื้ออาหารอย่างเดียว
//   "ข้าว 2 ถ้วย"           → ให้ประเมินแคล (ไม่ใช่เงิน 2 บาท)
//   "ข้าว 2 ถ้วย 40"        → รายจ่าย 40 + ให้ประเมินแคล
// ตัวเลขถือเป็นแคลอรี่เมื่อมีหน่วยแคลตามหลัง ถือเป็นปริมาณเมื่อมีลักษณนาม/หน่วยตวงตามหลัง ตัวเลขเปล่ายังเป็นเงินเหมือนเดิม
// ข้อความที่ไม่มีทั้งสองอย่างได้ "none" ให้ผู้เรียกใช้ parseMessage ตามปกติ (พฤติกรรมเดิมไม่เปลี่ยน)

export const KCAL_UNIT = "(?:kcal|cal|กิโลแคลอรี่|กิโลแคลอรี|แคลอรี่|แคลอรี|แคล)";

export type KcalAskReason = ParseAskReason | "kcal_order" | "kcal_many" | "kcal_too_large" | "kcal_no_name" | "kcal_income";

export interface IKcalEntry {
    type: "expense" | "income";
    amountMinor: number;
    title: string;
    occurredAt: Date;
}

export interface IKcalMeal {
    name: string;
    kcal: number;
    eatenAt: Date;
}

export interface IKcalEstimate {
    // ชื่อพร้อมปริมาณ ไม่มีราคา (ส่งให้ AI)
    description: string;
    eatenAt: Date;
    // มีรายจ่ายคู่กัน: ถ้าประเมินไม่ได้เพราะไม่ใช่อาหาร ไม่ต้องรบกวนผู้ใช้
    hasPrice: boolean;
}

export type KcalCaptureResult =
    | { kind: "none" }
    | { kind: "ask"; reason: KcalAskReason; line?: number }
    | { kind: "ok"; entries: IKcalEntry[]; meals: IKcalMeal[]; estimates: IKcalEstimate[] };

const NUMBER = "\\d{1,3}(?:,\\d{3})+|\\d+";
// หน่วยต้องเป็นคำของตัวเอง: ไม่ติดตัวอักษรอื่น ("แคลเซียม", "local" ไม่นับ)
const UNIT_WORD = new RegExp(`(?<![A-Za-z])${KCAL_UNIT}(?![A-Za-z\\u0E00-\\u0E7F])`, "gi");
const NUMBER_BEFORE = new RegExp(`(?<![\\d.,-])(${NUMBER})(?:\\.\\d+)?\\s*$`);

// ตัวเลข (หรือ "ครึ่ง", "หนึ่ง") ที่ตามด้วยลักษณนาม/หน่วยตวงคือปริมาณ ไม่ใช่ราคา
// หน่วยต้องจบคำ ("50 ลูกชิ้น" ยังเป็นราคา 50) ยกเว้นต่อท้ายด้วย "ครึ่ง" ("2 ถ้วยครึ่ง")
const QUANTITY_UNIT =
    "(?:จาน|ชาม|ถ้วย|แก้ว|ขวด|กระป๋อง|กล่อง|ถุง|ห่อ|ชิ้น|ฟอง|ไม้|ลูก|ก้อน|แผ่น|ทัพพี|ช้อนโต๊ะ|ช้อนชา|ช้อน|กรัม|ขีด|กิโลกรัม|กิโล|กก\\.?|มล\\.?|ml|ซีซี|ลิตร)";
const QUANTITY = new RegExp(
    `(?:\\d+/\\d+|\\d+(?:\\.\\d+)?|ครึ่ง|หนึ่ง|สอง|สาม|สี่|ห้า)\\s*${QUANTITY_UNIT}(?:ครึ่ง)?(?![A-Za-z\\u0E00-\\u0E7F])`,
    "g",
);
const TRAILING_DATE = /^(.*?)(\s+\d{1,2}\/\d{1,2}(?:\/\d{4})?)$/;

interface ILineKcal {
    kcal: number;
    rest: string;
}

// null = บรรทัดนี้ไม่พูดถึงแคลอรี่
const takeKcal = (line: string): ILineKcal | { ask: KcalAskReason } | null => {
    const found: { start: number; end: number; digits: string }[] = [];
    for (const unit of line.matchAll(UNIT_WORD)) {
        const left = line.slice(0, unit.index);
        const right = line.slice(unit.index + unit[0].length);
        const before = NUMBER_BEFORE.exec(left);
        const numberAfter = /^\s*\d/.test(right);
        if (!before) {
            if (numberAfter) return { ask: "kcal_order" }; // "แคล 600"
            continue;
        }
        // เลขขนาบสองข้าง ("50 แคล 600") ตีความได้สองแบบ ยกเว้นหน่วยติดกับเลขหน้าและเว้นจากเลขหลัง ("600แคล 50")
        if (numberAfter && !(/\d$/.test(left) && /^\s+\d/.test(right))) return { ask: "kcal_order" };
        found.push({ start: before.index, end: unit.index + unit[0].length, digits: before[1] });
    }

    if (found.length === 0) return null;
    if (found.length > 1) return { ask: "kcal_many" };
    const [{ start, end, digits }] = found;
    const kcal = Number(digits.replace(/,/g, ""));
    if (kcal > MAX_MEAL_KCAL) return { ask: "kcal_too_large" };
    return { kcal, rest: `${line.slice(0, start)} ${line.slice(end)}`.trim().replace(/\s+/g, " ") };
};

const maskQuantities = (text: string): { masked: string; restore: (title: string) => string } => {
    const quantities: string[] = [];
    const token = (i: number): string => `qty${String.fromCharCode(97 + i)}x`;
    const masked = text.replace(QUANTITY, (match) => {
        quantities.push(match);
        return token(quantities.length - 1);
    });
    return {
        masked,
        restore: (title) => quantities.reduce((acc, q, i) => acc.replace(token(i), q), title),
    };
};

const hasQuantity = (line: string): boolean => line.search(QUANTITY) !== -1;

interface ILineFood {
    entry?: IKcalEntry;
    title: string;
    eatenAt: Date;
}

// บรรทัดที่รู้ว่าพูดถึงของกิน: แยกราคา (ถ้ามี) ชื่อ และวันที่ ด้วย parser รายการเงินตัวเดิม
const parseFoodLine = (text: string, opts: { now: Date; timezone: string }): ILineFood | { ask: ParseAskReason } => {
    const { masked, restore } = maskQuantities(text);
    const withAmount = parseMessage(masked, opts);
    if (withAmount.status === "ok") {
        const [item] = withAmount.items;
        const title = restore(item.title);
        return { entry: { ...item, title }, title, eatenAt: item.occurredAt };
    }
    if (withAmount.reason !== "no_amount") return { ask: withAmount.reason };

    // ไม่มีราคา: เติมยอดสมมติเพื่อให้ parser แยกชื่อกับวันที่ด้วยกฎเดียวกับรายการเงิน
    const dated = TRAILING_DATE.exec(masked);
    const nameOnly = parseMessage(dated ? `${dated[1]} 1${dated[2]}` : `${masked} 1`, opts);
    if (nameOnly.status === "ask") return { ask: nameOnly.reason };
    const [item] = nameOnly.items;
    // "+ ..." ที่ไม่มียอด = รายรับที่ลืมใส่เงิน
    if (item.type === "income") return { ask: "no_amount" };
    return { title: restore(item.title), eatenAt: item.occurredAt };
};

export const parseKcalCapture = (text: string, opts: { now: Date; timezone: string }): KcalCaptureResult => {
    if (text.trimStart().startsWith("/")) return { kind: "none" };
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const taken = lines.map(takeKcal);
    if (taken.every((t) => t === null) && !lines.some(hasQuantity)) return { kind: "none" };

    const at = (index: number) => (lines.length > 1 ? { line: index + 1 } : {});
    const ask = (reason: KcalAskReason, index: number): KcalCaptureResult => ({ kind: "ask", reason, ...at(index) });
    if (lines.length > MAX_ITEMS_PER_MESSAGE) return { kind: "ask", reason: "too_many_items" };

    const entries: IKcalEntry[] = [];
    const meals: IKcalMeal[] = [];
    const estimates: IKcalEstimate[] = [];
    for (const [index, line] of lines.entries()) {
        const kcalLine = taken[index];
        if (kcalLine !== null && "ask" in kcalLine) return ask(kcalLine.ask, index);

        // พิมพ์แคลมาเอง: นับตามนั้น ไม่ต้องประเมิน
        if (kcalLine !== null) {
            if (kcalLine.rest === "") return ask("kcal_no_name", index);
            const food = parseFoodLine(kcalLine.rest, opts);
            if ("ask" in food) return ask(food.ask, index);
            if (food.entry?.type === "income") return ask("kcal_income", index);
            if (food.entry) entries.push(food.entry);
            meals.push({ name: food.title, kcal: kcalLine.kcal, eatenAt: food.eatenAt });
            continue;
        }

        if (hasQuantity(line)) {
            const food = parseFoodLine(line, opts);
            if ("ask" in food) return ask(food.ask, index);
            if (food.entry) entries.push(food.entry);
            // รายรับ (ขายของ) ไม่ใช่ของที่กิน
            if (food.entry?.type !== "income") {
                estimates.push({ description: food.title, eatenAt: food.eatenAt, hasPrice: food.entry !== undefined });
            }
            continue;
        }

        const parsed = parseMessage(line, opts);
        if (parsed.status === "ask") return ask(parsed.reason, index);
        entries.push(...parsed.items);
    }

    return { kind: "ok", entries, meals, estimates };
};
