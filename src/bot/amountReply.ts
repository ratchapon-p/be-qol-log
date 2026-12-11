import { ParseAskReason } from "../interfaces/parser.interface";
import { parseMessage } from "../utils/entryParser.util";

// อ่านยอดจากข้อความที่ผู้ใช้ตอบกลับตอนแก้ยอด ("80", "80 บาท", "1,250.50")
// ใช้ parser ตัวเดิมเพื่อให้กฎเดียวกันทุกอย่าง (เบอร์โทร สกุลเงิน หน่วย k/พัน ยอดเกินเพดาน) โดยเติมชื่อสมมติหน้าข้อความ
// แล้วรับเฉพาะกรณีที่เหลือแค่ยอดล้วนๆ: ชื่อต้องยังเป็นชื่อสมมติและไม่มีวันที่ย้อนหลัง (ไม่ปล่อยให้ข้อความอื่นถูกกลืนเงียบๆ)
const SENTINEL_TITLE = "รายการ";

export type AmountReplyResult = { ok: true; amountMinor: number } | { ok: false; reason: ParseAskReason | "not_just_amount" };

export const parseAmountReply = (text: string, now: Date, timezone: string): AmountReplyResult => {
    if (text.includes("\n")) return { ok: false, reason: "not_just_amount" };
    const parsed = parseMessage(`${SENTINEL_TITLE} ${text}`, { now, timezone });
    if (parsed.status === "ask") {
        // ไม่มีตัวเลขเลยให้ตอบว่าไม่เจอยอด ไม่ใช่ "ไม่เจอชื่อ"
        return { ok: false, reason: parsed.reason };
    }
    const [item] = parsed.items;
    if (parsed.items.length !== 1 || item.title !== SENTINEL_TITLE || item.occurredAt.getTime() !== now.getTime()) {
        return { ok: false, reason: "not_just_amount" };
    }
    return { ok: true, amountMinor: item.amountMinor };
};
