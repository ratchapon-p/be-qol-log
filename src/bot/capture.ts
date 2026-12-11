import { Filter } from "grammy";
import { createEntry, IEntryDto, updateEntry } from "../services/entry.service";
import { createMeal } from "../services/meal.service";
import { AppError } from "../utils/appError.util";
import { parseMessage } from "../utils/entryParser.util";
import { IKcalEntry, IKcalEstimate, IKcalMeal, parseKcalCapture } from "../utils/kcalCapture.util";
import { parseAmountReply } from "./amountReply";
import { BotContext, ignoringEditErrors, messageTime } from "./context";
import { loadCategories, singleEntryView } from "./entryView";
import {
    currencyLabel,
    ENTRY_GONE_TEXT,
    formatAmountReplyAsk,
    formatAsk,
    formatBatchConfirmation,
    formatMoney,
} from "./format";
import { batchKeyboard } from "./keyboards";
import { formatKcalAsk } from "./mealFormat";
import { applyKcalReply, ICalorieDeps, replyMeal, runEstimate } from "./meals";
import { PendingEdits } from "./pendingEdits";

type TextContext = Filter<BotContext, "message:text">;

// ตอบ (reply) ข้อความ "พิมพ์ยอดใหม่" ที่บอทถามไว้หลังกดปุ่มแก้ยอด
const applyAmountReply = async (
    ctx: TextContext,
    pending: PendingEdits,
    promptMessageId: number,
    edit: { entryId: string; confirmMessageId?: number },
): Promise<void> => {
    const { auth } = ctx;
    const now = messageTime(ctx);
    const parsed = parseAmountReply(ctx.message.text, now, auth.timezone);
    if (!parsed.ok) {
        // ยังรอยอดอยู่ (ไม่ลบสถานะ) ให้ตอบข้อความเดิมใหม่ได้
        await ctx.reply(formatAmountReplyAsk(parsed.reason));
        return;
    }

    let entry: IEntryDto;
    try {
        entry = await updateEntry(auth.userId, edit.entryId, { amountMinor: parsed.amountMinor });
    } catch (err) {
        if (err instanceof AppError && err.code === "ENTRY_NOT_FOUND") {
            pending.delete(ctx.chat.id, promptMessageId);
            await ctx.reply(ENTRY_GONE_TEXT);
            return;
        }
        throw err;
    }
    pending.delete(ctx.chat.id, promptMessageId);

    if (edit.confirmMessageId !== undefined) {
        const view = singleEntryView(entry, await loadCategories(auth), auth, now);
        const messageId = edit.confirmMessageId;
        await ignoringEditErrors(() =>
            ctx.api.editMessageText(ctx.chat.id, messageId, view.text, { reply_markup: view.reply_markup }),
        );
    }
    await ctx.reply(`✏️ แก้ยอดเป็น ${formatMoney(parsed.amountMinor)} ${currencyLabel(entry.currency)} แล้ว`);
};

// บันทึกรายการเงินแล้วตอบยืนยัน
// externalId = update_id + ลำดับรายการ: Telegram ส่ง update เดิมซ้ำ (หรือบอท retry) ก็ไม่เกิดรายการซ้ำ (FR-CAP-10)
// ถ้าซ้ำ createEntry คืนรายการเดิม เราตอบยืนยันเดิมอีกครั้ง (ข้อมูลไม่เพิ่ม แต่ผู้ใช้ที่ยังไม่เห็นคำตอบรอบแรกก็ไม่เงียบหาย)
const saveEntries = async (ctx: TextContext, items: readonly IKcalEntry[], now: Date): Promise<void> => {
    const { auth } = ctx;
    const entries: IEntryDto[] = [];
    for (const [index, item] of items.entries()) {
        const { entry } = await createEntry(auth.userId, {
            type: item.type,
            amountMinor: item.amountMinor,
            currency: auth.currency,
            title: item.title,
            occurredAt: item.occurredAt,
            source: auth.source,
            externalId: `tg:${ctx.update.update_id}:${index}`,
        });
        entries.push(entry);
    }

    const categories = await loadCategories(auth);
    if (entries.length === 1) {
        const view = singleEntryView(entries[0], categories, auth, now, true);
        await ctx.reply(view.text, { reply_markup: view.reply_markup });
        return;
    }
    await ctx.reply(formatBatchConfirmation(entries, { categories, timezone: auth.timezone, now }), {
        reply_markup: batchKeyboard(entries),
    });
};

// แคลอรี่ที่พิมพ์มาเองนับทันที บรรทัดที่เวลาเดียวกันรวมเป็นมื้อเดียว (ข้อความย้อนหลังคนละวันแยกคนละมื้อ)
const saveMeals = async (ctx: TextContext, meals: readonly IKcalMeal[]): Promise<void> => {
    const byTime = new Map<number, IKcalMeal[]>();
    for (const meal of meals) {
        byTime.set(meal.eatenAt.getTime(), [...(byTime.get(meal.eatenAt.getTime()) ?? []), meal]);
    }
    let index = 0;
    for (const group of byTime.values()) {
        const saved = await createMeal(ctx.auth.userId, {
            source: "manual",
            items: group.map(({ name, kcal }) => ({ name, kcal })),
            eatenAt: group[0].eatenAt,
            externalId: `tg:${ctx.update.update_id}:${index++}`,
        });
        await replyMeal(ctx, saved);
    }
};

// ของกินที่บอกเป็นปริมาณ ("ข้าว 2 ถ้วย") ให้ AI ประเมิน (FR-CAL-03) เวลาเดียวกันรวมเป็นการเรียกครั้งเดียว
// ส่งให้ AI เฉพาะชื่อกับปริมาณ ไม่ส่งราคา
const estimateMeals = async (ctx: TextContext, deps: ICalorieDeps, estimates: readonly IKcalEstimate[]): Promise<void> => {
    const byTime = new Map<number, IKcalEstimate[]>();
    for (const e of estimates) byTime.set(e.eatenAt.getTime(), [...(byTime.get(e.eatenAt.getTime()) ?? []), e]);
    let index = 0;
    for (const group of byTime.values()) {
        const description = group.map((e) => e.description).join("\n");
        await runEstimate(ctx, deps, async () => ({ description }), {
            eatenAt: group[0].eatenAt,
            // "a" นำหน้า: ไม่ชนกับมื้อที่กรอกแคลเองในข้อความเดียวกัน
            externalId: `tg:${ctx.update.update_id}:a${index++}`,
            afterExpense: group.some((e) => e.hasPrice),
        });
    }
};

// ข้อความธรรมดา = บันทึกรายการ (FR-CAP-01/02/03/04/10) และแคลอรี่ถ้าพิมพ์แคลหรือปริมาณมาด้วย (FR-CAL-01, 03)
export const createTextHandler =
    (pending: PendingEdits, deps: ICalorieDeps) =>
    async (ctx: TextContext): Promise<void> => {
        const { auth, message } = ctx;

        const replyTo = message.reply_to_message?.message_id;
        const edit = replyTo === undefined ? undefined : pending.get(ctx.chat.id, replyTo);
        if (edit && replyTo !== undefined) {
            if (edit.kind === "meal") await applyKcalReply(ctx, pending, replyTo, edit);
            else await applyAmountReply(ctx, pending, replyTo, edit);
            return;
        }

        const now = messageTime(ctx);
        const options = { now, timezone: auth.timezone };
        const withKcal = parseKcalCapture(message.text, options);
        if (withKcal.kind === "ask") {
            await ctx.reply(formatKcalAsk(withKcal.reason, withKcal.line));
            return;
        }
        if (withKcal.kind === "ok") {
            if (withKcal.entries.length > 0) await saveEntries(ctx, withKcal.entries, now);
            await saveMeals(ctx, withKcal.meals);
            await estimateMeals(ctx, deps, withKcal.estimates);
            return;
        }

        const parsed = parseMessage(message.text, options);
        if (parsed.status === "ask") {
            // ไม่ไล่เดา ไม่บันทึกบางส่วน: ถามกลับพร้อมเหตุผลเสมอ
            await ctx.reply(formatAsk(parsed.reason, parsed.line));
            return;
        }
        await saveEntries(ctx, parsed.items, now);
    };
