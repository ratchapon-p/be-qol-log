import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { Server } from "http";
import { AddressInfo } from "net";
import { createApiKeyAuth } from "./apiKeyAuth.middleware";
import { globalErrorHandler } from "./errorHandler.middleware";
import { rateLimit } from "./rateLimit.middleware";
import { FixedWindowRateLimiter } from "../utils/rateLimiter.util";

// ทดสอบ middleware ด้านความปลอดภัยแยกจาก DB: เส้นทางที่ไม่ถึงการค้น key (ไม่มี header / รูปแบบผิด / ถูกบล็อก)
const listen = async (app: express.Express): Promise<{ url: string; server: Server }> => {
    const server: Server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
};

describe("rateLimit middleware", () => {
    let url: string;
    let server: Server;
    before(async () => {
        const app = express();
        app.set("trust proxy", true); // ให้ทดสอบหลาย IP ผ่าน X-Forwarded-For
        app.use(rateLimit(new FixedWindowRateLimiter({ windowMs: 60_000, max: 2 })));
        app.get("/", (_req, res) => {
            res.json({ ok: true });
        });
        app.use(globalErrorHandler);
        ({ url, server } = await listen(app));
    });
    after(() => new Promise<void>((resolve) => server.close(() => resolve())));

    test("เกินโควตา → 429 RATE_LIMITED พร้อม Retry-After และ header โควตา", async () => {
        const call = () => fetch(url, { headers: { "x-forwarded-for": "10.0.0.1" } });
        const first = await call();
        assert.equal(first.status, 200);
        assert.equal(first.headers.get("ratelimit-limit"), "2");
        assert.equal(first.headers.get("ratelimit-remaining"), "1");
        assert.equal((await call()).status, 200);

        const blocked = await call();
        assert.equal(blocked.status, 429);
        assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
        const body = (await blocked.json()) as { code: string };
        assert.equal(body.code, "RATE_LIMITED");
    });

    test("IP อื่นไม่โดนผลของ IP ที่ถูกบล็อก", async () => {
        const res = await fetch(url, { headers: { "x-forwarded-for": "10.0.0.2" } });
        assert.equal(res.status, 200);
    });
});

describe("createApiKeyAuth (เส้นทางที่ไม่ถึง DB)", () => {
    let url: string;
    let server: Server;
    before(async () => {
        const app = express();
        app.set("trust proxy", true);
        app.use(createApiKeyAuth(new FixedWindowRateLimiter({ windowMs: 60_000, max: 3 })));
        app.get("/", (_req, res) => {
            res.json({ authenticated: res.locals.auth !== undefined });
        });
        app.use(globalErrorHandler);
        ({ url, server } = await listen(app));
    });
    after(() => new Promise<void>((resolve) => server.close(() => resolve())));

    const get = (ip: string, authorization?: string) =>
        fetch(url, { headers: { "x-forwarded-for": ip, ...(authorization === undefined ? {} : { authorization }) } });

    test("ไม่มี Authorization → ผ่านไปโดยไม่ตั้ง auth (requireAuth เป็นคนตัดสิน) และไม่นับเป็นความล้มเหลว", async () => {
        for (let i = 0; i < 10; i++) {
            const res = await get("10.1.0.1");
            assert.equal(res.status, 200);
            assert.deepEqual(await res.json(), { authenticated: false });
        }
    });

    test("รูปแบบผิดทุกแบบ → 401 INVALID_API_KEY ข้อความเดียวกัน", async () => {
        for (const header of ["Basic dXNlcjpwYXNz", "Bearer", "Bearer a b", "Bearer not_a_qol_key", "Bearer qol_", "qol_abcdefgh12345678"]) {
            const res = await get(`10.2.0.${Math.floor(Math.random() * 200)}`, header);
            assert.equal(res.status, 401, header);
            assert.deepEqual(await res.json(), { code: "INVALID_API_KEY", message: "Invalid API key" }, header);
        }
    });

    test("ผิดครบโควตา → key ผิดถัดไปได้ 429 (ไม่ใช่ 401) และ IP อื่นไม่ถูกกระทบ", async () => {
        const ip = "10.3.0.1";
        for (let i = 0; i < 3; i++) assert.equal((await get(ip, "Bearer bad")).status, 401);
        const locked = await get(ip, "Bearer still-bad");
        assert.equal(locked.status, 429);
        assert.ok(Number(locked.headers.get("retry-after")) >= 1);
        assert.equal(((await locked.json()) as { code: string }).code, "RATE_LIMITED");

        assert.equal((await get("10.3.0.2", "Bearer bad")).status, 401);
        // คนไม่ส่ง credential ไม่ถูกบล็อกด้วย (ไปถึง requireAuth ได้ตามปกติ)
        assert.equal((await get(ip)).status, 200);
    });
});
