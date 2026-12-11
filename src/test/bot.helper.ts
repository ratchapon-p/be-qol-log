import { Bot } from "grammy";
import type { BotFullInfo, InlineKeyboardMarkup } from "grammy/types";
import { createBot, IBotOptions } from "../bot/bot";
import { BotContext } from "../bot/context";

// บอทจริง (handler/allowlist/service/DB ครบ) แต่ตัดเครือข่ายออก: ทุกการเรียก Telegram API ถูกดักไว้ใน calls แล้วตอบกลับจำลอง
// ส่ง update เข้าด้วย bot.handleUpdate จึงทดสอบทั้งสายโดยไม่ต้องมี token จริง

export interface IApiCall {
    method: string;
    payload: Record<string, unknown>;
    // เฉพาะ sendMessage: message_id ที่ตอบกลับให้
    messageId?: number;
}

export interface ISentMessage {
    messageId: number;
    text: string;
    replyMarkup?: InlineKeyboardMarkup;
    forceReply: boolean;
}

export interface IBotHarness {
    bot: Bot<BotContext>;
    calls: IApiCall[];
    // ส่งข้อความ (ขึ้นต้น "/" จะใส่ entity bot_command ให้เหมือน Telegram จริง); คืนข้อความที่บอทส่งออกระหว่าง update นี้
    sendText: (text: string, opts?: ISendOptions) => Promise<ISentMessage[]>;
    sendRaw: (message: Record<string, unknown>, opts?: ISendOptions) => Promise<ISentMessage[]>;
    // กดปุ่ม inline ของข้อความที่บอทส่งไว้ (ใช้ reply_markup เดิมของข้อความนั้น)
    press: (data: string, message: ISentMessage, opts?: { fromId?: number }) => Promise<IApiCall[]>;
    resetCalls: () => void;
    callsOf: (method: string) => IApiCall[];
}

export interface ISendOptions {
    fromId?: number;
    updateId?: number;
    chatType?: string;
    replyToMessageId?: number;
    // เวลาของข้อความ (วินาที) ไม่ระบุ = ตอนนี้
    date?: number;
}

export const TEST_BOT_INFO = {
    id: 999,
    is_bot: true,
    first_name: "QolTest",
    username: "qol_test_bot",
    can_join_groups: false,
    can_read_all_group_messages: false,
    supports_inline_queries: false,
} as unknown as BotFullInfo;

export const createBotHarness = (ownerTelegramId: number, options: IBotOptions = {}): IBotHarness => {
    const bot = createBot("123456789:AAH_test-token-0123456789abcdefghij", { ...options, botInfo: TEST_BOT_INFO });
    const calls: IApiCall[] = [];
    let nextMessageId = 5000;
    let nextUpdateId = 1;

    bot.api.config.use(async (_prev, method, payload) => {
        const p = payload as Record<string, unknown>;
        if (method === "sendMessage") {
            const messageId = nextMessageId++;
            calls.push({ method, payload: p, messageId });
            return {
                ok: true,
                result: { message_id: messageId, date: Math.floor(Date.now() / 1000), chat: { id: p.chat_id, type: "private" }, text: p.text },
            } as never;
        }
        calls.push({ method, payload: p });
        return { ok: true, result: true } as never;
    });

    const toSent = (call: IApiCall): ISentMessage => ({
        messageId: call.messageId ?? 0,
        text: String(call.payload.text),
        replyMarkup: call.payload.reply_markup as InlineKeyboardMarkup | undefined,
        forceReply: (call.payload.reply_markup as { force_reply?: boolean } | undefined)?.force_reply === true,
    });

    const sentSince = (start: number): ISentMessage[] =>
        calls
            .slice(start)
            .filter((c) => c.method === "sendMessage")
            .map(toSent);

    const sendRaw: IBotHarness["sendRaw"] = async (message, opts = {}) => {
        const start = calls.length;
        const fromId = opts.fromId ?? ownerTelegramId;
        await bot.handleUpdate({
            update_id: opts.updateId ?? nextUpdateId++,
            message: {
                message_id: 100 + nextUpdateId,
                date: opts.date ?? Math.floor(Date.now() / 1000),
                chat: { id: fromId, type: opts.chatType ?? "private" },
                from: { id: fromId, is_bot: false, first_name: "T" },
                ...(opts.replyToMessageId === undefined
                    ? {}
                    : { reply_to_message: { message_id: opts.replyToMessageId, date: 1, chat: { id: fromId, type: "private" } } }),
                ...message,
            },
        } as never);
        return sentSince(start);
    };

    return {
        bot,
        calls,
        sendRaw,
        sendText: (text, opts) =>
            sendRaw(
                {
                    text,
                    ...(text.startsWith("/")
                        ? { entities: [{ type: "bot_command", offset: 0, length: text.split(/[\s\n]/)[0].length }] }
                        : {}),
                },
                opts,
            ),
        press: async (data, message, opts = {}) => {
            const start = calls.length;
            const fromId = opts.fromId ?? ownerTelegramId;
            await bot.handleUpdate({
                update_id: nextUpdateId++,
                callback_query: {
                    id: `cb${nextUpdateId}`,
                    from: { id: fromId, is_bot: false, first_name: "T" },
                    chat_instance: "ci",
                    data,
                    message: {
                        message_id: message.messageId,
                        date: Math.floor(Date.now() / 1000),
                        chat: { id: fromId, type: "private" },
                        text: message.text,
                        reply_markup: message.replyMarkup,
                    },
                },
            } as never);
            return calls.slice(start);
        },
        resetCalls: () => {
            calls.length = 0;
        },
        callsOf: (method) => calls.filter((c) => c.method === method),
    };
};

// callback_data ทั้งหมดของปุ่มบนข้อความ (เรียงตามแถว)
export const buttonData = (message: { replyMarkup?: InlineKeyboardMarkup }): string[] =>
    (message.replyMarkup?.inline_keyboard ?? []).flat().flatMap((b) => ("callback_data" in b && b.callback_data ? [b.callback_data] : []));

export const buttonByPrefix = (message: ISentMessage, prefix: string): string => {
    const found = buttonData(message).find((d) => d.startsWith(prefix));
    if (!found) throw new Error(`no button with prefix "${prefix}" in: ${buttonData(message).join(", ")}`);
    return found;
};
