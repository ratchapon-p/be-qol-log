import { Filter } from "grammy";
import { deleteEntry, getEntry, restoreEntry, updateEntry } from "../services/entry.service";
import { AppError } from "../utils/appError.util";
import { decodeCallback, encodeCallback, EntryCallbackAction } from "./callbackData";
import { BotContext, ignoringEditErrors } from "./context";
import { choosableCategories, loadCategories, singleEntryView } from "./entryView";
import { ENTRY_GONE_TEXT, formatDeleted, truncate } from "./format";
import { categoryKeyboard, entryKeyboard, restoreKeyboard } from "./keyboards";
import { MEAL_GONE_TEXT } from "./mealFormat";
import { handleMealCallback } from "./meals";
import { PendingEdits } from "./pendingEdits";

type CallbackContext = Filter<BotContext, "callback_query:data">;

// ปุ่ม inline ใต้ข้อความยืนยัน (FR-CAP-03): ทุกปุ่มพก entryId ใน callback_data และผ่าน allowlist ใน bot.ts แล้ว
// service กรอง userId ทุกครั้ง จึงกดปุ่มของรายการคนอื่นไม่ได้แม้ปลอม callback_data
const handle = async (ctx: CallbackContext, pending: PendingEdits, action: EntryCallbackAction): Promise<string | undefined> => {
    const { auth } = ctx;
    const now = new Date();

    switch (action.kind) {
        case "delete": {
            const entry = await deleteEntry(auth.userId, action.entryId);
            await ignoringEditErrors(() => ctx.editMessageText(formatDeleted(entry), { reply_markup: restoreKeyboard(entry.id) }));
            return;
        }
        case "restore": {
            const entry = await restoreEntry(auth.userId, action.entryId);
            const view = singleEntryView(entry, await loadCategories(auth), auth, now);
            await ignoringEditErrors(() => ctx.editMessageText(view.text, { reply_markup: view.reply_markup }));
            return;
        }
        case "chooseCategory": {
            const entry = await getEntry(auth.userId, action.entryId);
            const categories = choosableCategories(await loadCategories(auth), entry);
            await ignoringEditErrors(() =>
                ctx.editMessageReplyMarkup({ reply_markup: categoryKeyboard(entry.id, categories, "cancel") }),
            );
            return;
        }
        case "setCategory": {
            const entry = await updateEntry(auth.userId, action.entryId, { categoryId: action.categoryId });
            const view = singleEntryView(entry, await loadCategories(auth), auth, now);
            await ignoringEditErrors(() => ctx.editMessageText(view.text, { reply_markup: view.reply_markup }));
            return;
        }
        case "cancel": {
            const entry = await getEntry(auth.userId, action.entryId);
            await ignoringEditErrors(() => ctx.editMessageReplyMarkup({ reply_markup: entryKeyboard(entry.id) }));
            return;
        }
        case "editAmount": {
            const entry = await getEntry(auth.userId, action.entryId);
            const prompt = await ctx.reply(`✏️ พิมพ์ยอดใหม่ของ "${truncate(entry.title, 40)}" (ตอบข้อความนี้ เช่น 80)`, {
                reply_markup: { force_reply: true, input_field_placeholder: "ยอดเงิน เช่น 80", selective: true },
            });
            pending.set(prompt.chat.id, prompt.message_id, {
                entryId: entry.id,
                confirmMessageId: ctx.callbackQuery.message?.message_id,
            });
            return;
        }
        case "deleteFromBatch": {
            const entry = await deleteEntry(auth.userId, action.entryId);
            // ข้อความสรุปหลายรายการแก้ทีละบรรทัดไม่ได้ จึงเอาปุ่มของรายการนี้ออกแล้วแจ้งทาง toast
            const rows = ctx.callbackQuery.message?.reply_markup?.inline_keyboard ?? [];
            const gone = encodeCallback({ kind: "deleteFromBatch", entryId: entry.id });
            const remaining = rows.filter((row) => row.length > 0 && !row.some((b) => "callback_data" in b && b.callback_data === gone));
            await ignoringEditErrors(() => ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: remaining } }));
            return `ลบแล้ว: ${truncate(entry.title, 40)}`;
        }
    }
};

export const createCallbackHandler =
    (pending: PendingEdits) =>
    async (ctx: CallbackContext): Promise<void> => {
        const action = decodeCallback(ctx.callbackQuery.data);
        if (!action) {
            await ctx.answerCallbackQuery();
            return;
        }
        try {
            let toast: string | undefined;
            if ("mealId" in action) await handleMealCallback(ctx, pending, action);
            else toast = await handle(ctx, pending, action);
            await ctx.answerCallbackQuery(toast === undefined ? undefined : { text: toast });
        } catch (err) {
            if (err instanceof AppError && err.code === "MEAL_NOT_FOUND") {
                await ctx.answerCallbackQuery({ text: MEAL_GONE_TEXT, show_alert: true });
                return;
            }
            if (err instanceof AppError && (err.code === "ENTRY_NOT_FOUND" || err.code === "INVALID_CATEGORY")) {
                await ctx.answerCallbackQuery({
                    text: err.code === "ENTRY_NOT_FOUND" ? ENTRY_GONE_TEXT : "หมวดนี้ใช้ไม่ได้แล้ว",
                    show_alert: true,
                });
                return;
            }
            throw err;
        }
    };
