// ตั้งค่าบอทจาก env: ไม่ตั้ง TELEGRAM_WEBHOOK_URL = long polling (dev), ตั้ง = webhook (prod) ต้องมี secret คู่กันเสมอ (FR-SEC-02)
// error ไม่ใส่ค่า token/secret ลงข้อความ (ข้อความนี้ไปอยู่ใน log ตอน start ล้มเหลว)

export interface ITelegramEnv {
    botToken?: string;
    webhookUrl?: string;
    webhookSecret?: string;
}

export type TelegramSettings =
    | { mode: "polling"; token: string }
    | { mode: "webhook"; token: string; url: string; path: string; secret: string };

const TOKEN_SHAPE = /^\d{6,}:[A-Za-z0-9_-]{20,}$/;
// ข้อจำกัดของ Telegram: secret_token ใช้ได้เฉพาะ A-Z a-z 0-9 _ - ยาว 1-256; เราบังคับขั้นต่ำ 16 ให้เดายาก
const SECRET_SHAPE = /^[A-Za-z0-9_-]{16,256}$/;

export const parseTelegramSettings = (env: ITelegramEnv): TelegramSettings => {
    const token = env.botToken?.trim() ?? "";
    if (!TOKEN_SHAPE.test(token)) {
        throw new Error("TELEGRAM_BOT_TOKEN is missing or malformed (expected the token from @BotFather, like 123456789:AA...)");
    }

    const rawUrl = env.webhookUrl?.trim() ?? "";
    const secret = env.webhookSecret?.trim() ?? "";
    if (rawUrl === "") {
        if (secret !== "") throw new Error("TELEGRAM_WEBHOOK_SECRET is set but TELEGRAM_WEBHOOK_URL is empty");
        return { mode: "polling", token };
    }

    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error("TELEGRAM_WEBHOOK_URL is not a valid URL");
    }
    if (url.protocol !== "https:") throw new Error("TELEGRAM_WEBHOOK_URL must be https (Telegram requires it)");
    if (url.pathname === "/") throw new Error("TELEGRAM_WEBHOOK_URL must include a path, e.g. https://example.com/telegram/webhook");
    if (!SECRET_SHAPE.test(secret)) {
        throw new Error("TELEGRAM_WEBHOOK_SECRET is required with a webhook: 16-256 characters of A-Z a-z 0-9 _ -");
    }
    return { mode: "webhook", token, url: url.toString(), path: url.pathname, secret };
};
