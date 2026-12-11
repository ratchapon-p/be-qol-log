import { getSummary } from "../services/summary.service";
import { undoLastEntry } from "../services/entry.service";
import { resolveSummaryPeriod } from "../utils/dateRange.util";
import { getLocalDate } from "../utils/zonedDate.util";
import { BotContext, messageTime } from "./context";
import { isoDate, startOfWeek } from "./dates";
import { formatDeleted, formatSummary, HELP_TEXT, NOTHING_TO_UNDO_TEXT, SummaryKind, summaryTitle } from "./format";
import { restoreKeyboard } from "./keyboards";

export const helpCommand = async (ctx: BotContext): Promise<void> => {
    await ctx.reply(HELP_TEXT);
};

// /today /week /month (FR-CAP-05): ใช้ summary service ตัวเดียวกับ REST — วันที่ล้วนรวมวัน to ตามเขตเวลาผู้ใช้
export const summaryCommand =
    (kind: SummaryKind) =>
    async (ctx: BotContext): Promise<void> => {
        const { auth } = ctx;
        const now = messageTime(ctx);
        const today = getLocalDate(now, auth.timezone);
        const weekStart = startOfWeek(today);

        const input =
            kind === "today"
                ? { from: isoDate(today), to: isoDate(today) }
                : kind === "week"
                  ? { from: isoDate(weekStart), to: isoDate(today) }
                  : {};
        const result = await getSummary(auth.userId, {
            currency: auth.currency,
            timezone: auth.timezone,
            period: resolveSummaryPeriod(input, auth.timezone, now),
        });

        // เทียบกับช่วงก่อนหน้าเฉพาะรายเดือน (เดือนปฏิทินก่อนหน้า): วัน/สัปดาห์ที่ผ่านไปไม่ครบช่วงเทียบแล้วชวนเข้าใจผิด
        await ctx.reply(
            formatSummary(
                summaryTitle(kind, today, weekStart),
                result.current,
                result.currency,
                kind === "month" ? result.previous.totals.expenseMinor : undefined,
            ),
        );
    };

// /undo: ลบ (soft delete) รายการที่สร้างล่าสุด กู้คืนได้ด้วยปุ่ม
export const undoCommand = async (ctx: BotContext): Promise<void> => {
    const entry = await undoLastEntry(ctx.auth.userId);
    if (!entry) {
        await ctx.reply(NOTHING_TO_UNDO_TEXT);
        return;
    }
    await ctx.reply(formatDeleted(entry, "↩️ ลบรายการล่าสุดแล้ว"), { reply_markup: restoreKeyboard(entry.id) });
};
