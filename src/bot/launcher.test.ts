import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { Server } from "http";
import { AddressInfo } from "net";
import { globalErrorHandler, notFoundHandler } from "../middlewares/errorHandler.middleware";
import { TEST_BOT_INFO } from "../test/bot.helper";
import { setupTelegram } from "./launcher";
import { parseTelegramSettings } from "./settings";

// ตรวจ FR-SEC-02 ที่ชั้น HTTP จริง: webhook ต้องมี secret token ที่ถูกต้องก่อนถึง handler ใดๆ
// ใช้ update จากแชตกลุ่ม (บอทเมินอยู่แล้ว ไม่แตะ DB/เครือข่าย) เพื่อพิสูจน์ว่า "ผ่านด่าน secret แล้ว" โดยไม่มีผลข้างเคียง
const TOKEN = "123456789:AAH_dev-token-0123456789abcdefghij";
const SECRET = "s3cret_value-0123456789";
const PATH = "/telegram/webhook";

const listen = async (app: express.Express): Promise<{ url: string; server: Server }> => {
    const server: Server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
};

const groupUpdate = (id: number) => ({
    update_id: id,
    message: {
        message_id: 1,
        date: 1,
        chat: { id: -100, type: "group" },
        from: { id: 1, is_bot: false, first_name: "T" },
        text: "กาแฟ 65",
    },
});

const post = (url: string, headers: Record<string, string>, body: unknown = groupUpdate(1)) =>
    fetch(`${url}${PATH}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("webhook mode (FR-SEC-02)", () => {
    let url: string;
    let server: Server;
    before(async () => {
        const app = express();
        app.use(express.json());
        setupTelegram(
            app,
            parseTelegramSettings({ botToken: TOKEN, webhookUrl: `https://bot.example.com${PATH}`, webhookSecret: SECRET }),
            { botInfo: TEST_BOT_INFO },
        );
        app.use(notFoundHandler);
        app.use(globalErrorHandler);
        ({ url, server } = await listen(app));
    });
    after(() => new Promise<void>((resolve) => server.close(() => resolve())));

    test("ไม่มี header secret → 401 ไม่ประมวลผล", async () => {
        assert.equal((await post(url, {})).status, 401);
    });

    test("secret ผิด (รวมถึงผิดแค่ตัวเดียว/ยาวกว่า) → 401", async () => {
        for (const wrong of ["wrong", `${SECRET}x`, SECRET.slice(0, -1), SECRET.toUpperCase(), ""]) {
            assert.equal((await post(url, { "x-telegram-bot-api-secret-token": wrong })).status, 401, wrong);
        }
    });

    test("secret ถูก → ผ่าน 200", async () => {
        assert.equal((await post(url, { "x-telegram-bot-api-secret-token": SECRET })).status, 200);
    });

    test("route อื่นที่ไม่ใช่ path ของ webhook ไม่รับ update", async () => {
        const res = await fetch(`${url}/telegram/other`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET },
            body: JSON.stringify(groupUpdate(2)),
        });
        assert.equal(res.status, 404);
    });
});

describe("polling mode", () => {
    test("ไม่เปิด route รับ update เลย (ไม่มีทางเข้าจากภายนอก)", async () => {
        const app = express();
        app.use(express.json());
        setupTelegram(app, parseTelegramSettings({ botToken: TOKEN }), { botInfo: TEST_BOT_INFO });
        app.use(notFoundHandler);
        app.use(globalErrorHandler);
        const { url, server } = await listen(app);
        try {
            assert.equal((await post(url, { "x-telegram-bot-api-secret-token": SECRET })).status, 404);
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });
});
