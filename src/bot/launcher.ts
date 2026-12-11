import { Express } from "express";
import { webhookCallback } from "grammy";
import { logger } from "../utils/logger.util";
import { ALLOWED_UPDATES, createBot, IBotOptions, redactSecrets } from "./bot";
import { TelegramSettings } from "./settings";

export interface ITelegramRuntime {
    // ต่อ Telegram จริง (getMe → polling หรือ setWebhook): token ผิดจะ throw ที่นี่เพื่อให้ server ล้มตั้งแต่ start
    start: () => Promise<void>;
    stop: () => Promise<void>;
}

// ต้องเรียกก่อน notFoundHandler: โหมด webhook ผูก route รับ update ที่ path ของ TELEGRAM_WEBHOOK_URL
// grammY ตรวจ header X-Telegram-Bot-Api-Secret-Token เอง ไม่ตรง = 401 โดยไม่ประมวลผลอะไร (FR-SEC-02)
// โหมด polling ไม่เปิดพอร์ตรับอะไรเพิ่ม: ปลอดภัยโดยปริยาย (dev) แต่ห้ามรันหลาย instance กับ token เดียวกัน (Telegram ตอบ 409)
export const setupTelegram = (app: Express, settings: TelegramSettings, options: IBotOptions = {}): ITelegramRuntime => {
    const bot = createBot(settings.token, options);

    if (settings.mode === "webhook") {
        // การประเมินด้วย AI อาจนานกว่า timeout ของ webhook (10 วินาที): ตอบ 200 ไปก่อนแล้วทำต่อ
        // ไม่งั้น Telegram ส่ง update เดิมซ้ำ (error ทั้งหมดถูกจับใน bot.ts อยู่แล้ว)
        app.post(settings.path, webhookCallback(bot, "express", { secretToken: settings.secret, onTimeout: "return" }));
        return {
            start: async () => {
                await bot.init();
                await bot.api.setWebhook(settings.url, {
                    secret_token: settings.secret,
                    allowed_updates: [...ALLOWED_UPDATES],
                });
                logger.info("[Bot] webhook registered", { username: bot.botInfo.username, path: settings.path });
            },
            // ปล่อย webhook ไว้ตามเดิม: restart แล้ว Telegram เก็บ update ที่ค้างไว้ส่งให้ใหม่
            stop: async () => undefined,
        };
    }

    return {
        start: async () => {
            await bot.init();
            logger.info("[Bot] long polling started", { username: bot.botInfo.username });
            // start() จบเมื่อ stop() เท่านั้น จึงไม่ await; ล้มกลางทางให้ log ไว้ (token ถูกปิดแล้ว)
            bot.start({ allowed_updates: [...ALLOWED_UPDATES] }).catch((err: unknown) => {
                logger.error("[Bot] long polling stopped unexpectedly", {
                    error: redactSecrets(err instanceof Error ? err.message : String(err)),
                });
            });
        },
        stop: async () => {
            await bot.stop();
        },
    };
};
