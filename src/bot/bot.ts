import { Bot } from "grammy";
import type { BotFullInfo } from "grammy/types";
import { resolveTelegramUser } from "../services/auth.service";
import { logger } from "../utils/logger.util";
import { FixedWindowRateLimiter } from "../utils/rateLimiter.util";
import { createCallbackHandler } from "./callbacks";
import { createTextHandler } from "./capture";
import { helpCommand, summaryCommand, undoCommand } from "./commands";
import { BotContext } from "./context";
import { GENERIC_ERROR_TEXT, REFUSAL_TEXT, UNSUPPORTED_MESSAGE_TEXT } from "./format";
import { calCommand, createPhotoHandler, createTelegramDownloader, eatCommand, ICalorieDeps } from "./meals";
import { PendingEdits } from "./pendingEdits";
import { redactSecrets } from "./redact";
import { loginCommand, logoutCommand } from "./webLogin";

// ชนิด update ที่บอทใช้จริง: จำกัดตั้งแต่ขอรับ (polling/webhook) ไม่รับ edited_message, inline_query ฯลฯ
export const ALLOWED_UPDATES = ["message", "callback_query"] as const;

export { redactSecrets };

const errorText = (err: unknown): string => redactSecrets(err instanceof Error ? `${err.name}: ${err.message}` : String(err));

export interface IBotOptions {
    // botInfo: ใส่ตอนทดสอบเพื่อไม่ต้องเรียก getMe; ตอนใช้งานจริงปล่อยว่างแล้ว bot.init()/start() จะดึงเอง
    botInfo?: BotFullInfo;
    // ไม่ระบุ = ปิด AI (ตอนทดสอบจึงไม่มีทางเรียก API จริงโดยไม่ตั้งใจ)
    calorie?: Partial<ICalorieDeps>;
    // ที่อยู่เว็บสำหรับลิงก์ /login ไม่ระบุ = ปิด
    webOrigin?: string;
}

export const createBot = (token: string, options: IBotOptions = {}): Bot<BotContext> => {
    const calorie: ICalorieDeps = {
        estimator: options.calorie?.estimator ?? null,
        dailyLimit: options.calorie?.dailyLimit ?? 20,
        downloadPhoto: options.calorie?.downloadPhoto ?? createTelegramDownloader(token),
    };
    const bot = new Bot<BotContext>(token, { botInfo: options.botInfo });
    const pending = new PendingEdits();
    // คนนอก allowlist ที่ส่งมารัวๆ: log ทุกครั้ง (resolveTelegramUser) แต่ตอบปฏิเสธอย่างมากนาทีละครั้งต่อ id
    const refusals = new FixedWindowRateLimiter({ windowMs: 60_000, max: 1 });

    // ชั้นนอกสุด: ไม่ปล่อยให้ error หลุดออกจาก handleUpdate
    // โหมด webhook ของ grammY ไม่เรียก bot.catch ให้ (error ขึ้นไปที่ Express → 500 → Telegram ส่ง update เดิมซ้ำไม่หยุด)
    // จึงจับเองที่นี่: log (ปิด token) แล้วบอกผู้ใช้ให้ลองใหม่ การส่งซ้ำของ Telegram ไม่ทำให้ข้อมูลซ้ำอยู่แล้ว (externalId)
    // แต่ error ที่ซ้ำเดิมทุกครั้งจะวนไม่จบ ผู้ใช้จึงเป็นคนตัดสินใจลองใหม่เอง
    bot.use(async (ctx, next) => {
        try {
            await next();
        } catch (error) {
            logger.error("[Bot] update handler failed", { updateId: ctx.update.update_id, error: errorText(error) });
            try {
                if (ctx.callbackQuery) {
                    await ctx.answerCallbackQuery({ text: GENERIC_ERROR_TEXT, show_alert: true });
                } else {
                    await ctx.reply(GENERIC_ERROR_TEXT);
                }
            } catch (replyError) {
                logger.error("[Bot] could not report the error to the user", { error: errorText(replyError) });
            }
        }
    });

    // ด่านต่อมาของทุก update (FR-SEC-01): ตอบเฉพาะแชตส่วนตัวของเจ้าของที่อยู่ใน allowlist ก่อนแตะข้อมูลใดๆ
    bot.use(async (ctx, next) => {
        if (ctx.chat?.type !== "private" || !ctx.from) return;
        const auth = await resolveTelegramUser(ctx.from.id);
        if (!auth) {
            if (ctx.callbackQuery) {
                await ctx.answerCallbackQuery({ text: REFUSAL_TEXT, show_alert: true });
            } else if (refusals.hit(String(ctx.from.id)).allowed) {
                await ctx.reply(REFUSAL_TEXT);
            }
            return;
        }
        ctx.auth = auth;
        await next();
    });

    // รูปต้องมาก่อน command: คำบรรยายรูปที่ขึ้นต้นด้วย "/eat" ยังต้องประเมินจากรูป
    bot.on("message:photo", createPhotoHandler(calorie));
    bot.command(["start", "help"], helpCommand);
    bot.command("eat", eatCommand(calorie));
    bot.command("cal", calCommand);
    bot.command("today", summaryCommand("today"));
    bot.command("week", summaryCommand("week"));
    bot.command("month", summaryCommand("month"));
    bot.command("undo", undoCommand);
    bot.command("login", loginCommand(options.webOrigin));
    bot.command("logout", logoutCommand);

    bot.on("callback_query:data", createCallbackHandler(pending));
    bot.on("message:text", createTextHandler(pending, calorie));
    bot.on("message", async (ctx) => {
        await ctx.reply(UNSUPPORTED_MESSAGE_TEXT);
    });

    // กันชั้นสุดท้ายสำหรับโหมด polling (เช่น ตอนส่งข้อความแจ้ง error เองยังพัง)
    bot.catch(({ error, ctx }) => {
        logger.error("[Bot] unhandled error escaped the handler", { updateId: ctx.update.update_id, error: errorText(error) });
    });

    return bot;
};
