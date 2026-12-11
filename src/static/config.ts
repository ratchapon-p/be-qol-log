// eslint-disable-next-line @typescript-eslint/no-require-imports
require("dotenv-safe").config();

export const config = {
    serverSetting: {
        port: process.env.PORT || 8080,
    },
    // เจ้าของระบบคนเดียว: Telegram user id นี้คือ allowlist ของบอท (FR-SEC-01) สร้างเป็น user ตอน start
    ownerSetting: {
        telegramUserId: Number(process.env.OWNER_TELEGRAM_USER_ID),
    },
    // บอท Telegram (ดู bot/settings.ts): ไม่ตั้ง webhookUrl = long polling (dev), ตั้ง = webhook + secret (prod)
    telegramSetting: {
        botToken: process.env.TELEGRAM_BOT_TOKEN,
        webhookUrl: process.env.TELEGRAM_WEBHOOK_URL,
        webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET,
    },
    // ที่อยู่ที่เบราว์เซอร์ใช้เปิดระบบ (ดู utils/webSettings.util.ts)
    webSetting: {
        baseUrl: process.env.WEB_BASE_URL,
    },
    // แคลอรี่ (ดู utils/calorieSettings.util.ts) key ถูกอ่านโดย SDK เอง ที่นี่ใช้แค่ตัดสินว่าเปิด AI ไหม
    calorieSetting: {
        apiKey: process.env.ANTHROPIC_API_KEY,
        ai: process.env.CALORIE_AI,
        model: process.env.CALORIE_MODEL,
        dailyLimit: process.env.CALORIE_DAILY_LIMIT,
    },
    // จำนวนชั้น reverse proxy/tunnel ที่เราคุมอยู่หน้า api (ไม่ตั้ง = ไม่มี proxy) ดู utils/trustProxy.util.ts
    trustProxy: process.env.TRUST_PROXY,
    mongoSetting: {
        connectionString: process.env.CONNECTION_STRING || "",
        username: process.env.DATABASE_USERNAME || "",
        password: process.env.DATABASE_PASSWORD || "",
        databaseName: process.env.DATABASE_NAME || ""
    },
}
