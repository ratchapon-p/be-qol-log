import test, { after, before, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "crypto";
import { Types } from "mongoose";
import { defaultLimiters } from "../middlewares/rateLimit.middleware";
import { LoginToken, Session, User } from "../models";
import { bootstrapOwner } from "../services/auth.service";
import { createLoginToken, LOGIN_TOKEN_TTL_MS, revokeAllSessions, SESSION_TTL_MS } from "../services/session.service";
import { ITestServer, startTestServer, TEST_WEB } from "../test/app.helper";
import { createBotHarness } from "../test/bot.helper";
import { ITestDb, setupTestDb } from "../test/db.helper";

// login เว็บทั้งสาย: ลิงก์จากบอท → POST /auth/login → cookie → REST API กับ MongoDB จริง
const OWNER = 700000011;
let db: ITestDb;
let server: ITestServer;
let ownerId: Types.ObjectId;

const root = () => server.baseUrl.replace(/\/api$/, "");
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    fetch(`${root()}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: TEST_WEB.origin, ...headers },
        body: JSON.stringify(body),
    });

const codeOf = async (res: Response) => ((await res.json()) as { code: string }).code;

const login = async (): Promise<string> => {
    const token = await createLoginToken(ownerId, OWNER);
    const res = await post("/auth/login", { token });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie")!.split(";")[0];
};

const me = (cookie: string, headers: Record<string, string> = {}) =>
    fetch(`${server.baseUrl}/v1/me`, { headers: { cookie, ...headers } });

before(async () => {
    db = await setupTestDb();
    server = await startTestServer();
    ({ userId: ownerId } = await bootstrapOwner({ telegramUserId: OWNER }));
});
after(async () => {
    await server.close();
    await db.teardown();
});
beforeEach(async () => {
    defaultLimiters.authFailure.clear();
    defaultLimiters.ip.clear();
    await Promise.all([LoginToken.deleteMany({}), Session.deleteMany({})]);
    await bootstrapOwner({ telegramUserId: OWNER });
    await User.updateOne({ _id: ownerId }, { isActive: true });
});

describe("ลิงก์ login", () => {
    test("แลกเป็น session ได้ครั้งเดียว ได้ cookie ที่ JavaScript อ่านไม่ได้", async () => {
        const token = await createLoginToken(ownerId, OWNER);
        const res = await post("/auth/login", { token });
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { data: { expiresInSeconds: SESSION_TTL_MS / 1000 } });
        assert.equal(res.headers.get("cache-control"), "no-store");
        const cookie = res.headers.get("set-cookie")!;
        assert.match(cookie, /^qol_session=[\w-]{43};/);
        assert.match(cookie, /HttpOnly/);
        assert.match(cookie, /SameSite=Strict/);

        const again = await post("/auth/login", { token });
        assert.equal(again.status, 401);
        assert.equal(await codeOf(again), "INVALID_LOGIN_TOKEN");
        assert.equal(await Session.countDocuments({}), 1);
    });

    test("backend ไม่มีหน้า HTML ของ login", async () => {
        assert.notEqual((await fetch(`${root()}/auth/login`)).status, 200);
        assert.notEqual((await fetch(`${root()}/auth/status`)).status, 200);
    });

    test("ฐานข้อมูลเก็บแค่ sha256 ของโทเคนและ session", async () => {
        const token = await createLoginToken(ownerId, OWNER);
        assert.equal((await LoginToken.findOne().lean())?._id, sha(token));
        const res = await post("/auth/login", { token });
        const session = res.headers.get("set-cookie")!.split(";")[0].split("=")[1];
        assert.equal((await Session.findOne().lean())?._id, sha(session));
    });

    test("หมดอายุ / ถูกแทนด้วยลิงก์ใหม่ / รูปแบบผิด = ใช้ไม่ได้", async () => {
        const expired = await createLoginToken(ownerId, OWNER, new Date(Date.now() - LOGIN_TOKEN_TTL_MS - 1000));
        assert.equal((await post("/auth/login", { token: expired })).status, 401);

        const first = await createLoginToken(ownerId, OWNER);
        await createLoginToken(ownerId, OWNER);
        assert.equal((await post("/auth/login", { token: first })).status, 401);

        assert.equal((await post("/auth/login", { token: "abc" })).status, 401);
        assert.equal((await post("/auth/login", {})).status, 400);
        assert.equal((await post("/auth/login", { token: "a", extra: 1 })).status, 400);
    });

    test("คำขอจากหน้าอื่น (Origin ไม่ตรง) = 403 และโทเคนยังใช้ได้", async () => {
        const token = await createLoginToken(ownerId, OWNER);
        for (const origin of ["https://evil.example.com", "null", ""]) {
            assert.equal((await post("/auth/login", { token }, { origin })).status, 403, origin);
        }
        assert.equal((await post("/auth/login", { token })).status, 200);
    });
});

describe("session กับ REST API", () => {
    test("cookie ใช้อ่านได้; เขียนต้องมี Origin ตรง (กัน CSRF)", async () => {
        const cookie = await login();
        const res = await me(cookie);
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { data: { timezone: "Asia/Bangkok", currency: "THB", source: "web" } });

        const create = (headers: Record<string, string>) =>
            fetch(`${server.baseUrl}/v1/entries`, {
                method: "POST",
                headers: { cookie, "content-type": "application/json", ...headers },
                body: JSON.stringify({ type: "expense", title: "กาแฟ", amountMinor: 6500 }),
            });
        const forged = await create({ origin: "https://evil.example.com" });
        assert.equal(forged.status, 403);
        assert.equal(((await forged.json()) as { code: string }).code, "CSRF_BLOCKED");
        assert.equal((await create({})).status, 403);
        assert.equal((await create({ origin: TEST_WEB.origin })).status, 201);
    });

    test("cookie ปลอม = 401; ส่ง Authorization ผิดมาด้วยไม่ถอยไปใช้ cookie", async () => {
        assert.equal((await me(`qol_session=${"a".repeat(43)}`)).status, 401);
        const cookie = await login();
        assert.equal((await me(cookie, { authorization: "Bearer nope" })).status, 401);
    });

    test("หมดอายุ / ผู้ใช้ถูกปิด / เจ้าของเปลี่ยน Telegram id = ใช้ไม่ได้", async () => {
        let cookie = await login();
        await Session.updateMany({}, { expiresAt: new Date(Date.now() - 1) });
        assert.equal((await me(cookie)).status, 401);
        assert.ok(SESSION_TTL_MS <= 24 * 60 * 60_000);

        cookie = await login();
        await User.updateOne({ _id: ownerId }, { isActive: false });
        assert.equal((await me(cookie)).status, 401);
        await User.updateOne({ _id: ownerId }, { isActive: true });

        await bootstrapOwner({ telegramUserId: OWNER + 1 });
        assert.equal((await me(cookie)).status, 401);
    });

    test("logout: session ถูกลบและ cookie ถูกล้าง; จากหน้าอื่นทำไม่ได้", async () => {
        const cookie = await login();
        assert.equal((await post("/auth/logout", {}, { cookie, origin: "https://evil.example.com" })).status, 403);
        assert.equal((await me(cookie)).status, 200);

        const res = await post("/auth/logout", {}, { cookie });
        assert.equal(res.status, 200);
        assert.match(res.headers.get("set-cookie")!, /qol_session=;/);
        assert.equal((await me(cookie)).status, 401);
    });

    test("revokeAllSessions ตัดทุกเครื่องและลิงก์ที่ค้าง", async () => {
        const a = await login();
        const b = await login();
        const pending = await createLoginToken(ownerId, OWNER);
        assert.equal(await revokeAllSessions(ownerId), 2);
        assert.equal((await me(a)).status, 401);
        assert.equal((await me(b)).status, 401);
        assert.equal((await post("/auth/login", { token: pending })).status, 401);
    });
});

describe("คำสั่งบอท", () => {
    test("/login ส่งลิงก์ที่ใช้ได้จริง ปิด preview; /logout ตัด session", async () => {
        const h = createBotHarness(OWNER, { webOrigin: TEST_WEB.origin });
        const [sent] = await h.sendText("/login");
        const url = sent.text.split("\n").at(-1)!;
        assert.ok(url.startsWith(`${TEST_WEB.origin}/login#token=`));
        const payload = h.callsOf("sendMessage")[0].payload;
        assert.deepEqual(payload.link_preview_options, { is_disabled: true });
        const [entity] = payload.entities as { offset: number; length: number }[];
        assert.equal(sent.text.slice(entity.offset, entity.offset + entity.length), url);

        const res = await post("/auth/login", { token: new URL(url).hash.slice("#token=".length) });
        assert.equal(res.status, 200);
        const cookie = res.headers.get("set-cookie")!.split(";")[0];

        assert.match((await h.sendText("/logout"))[0].text, /ออกจากระบบเว็บทุกเครื่องแล้ว \(1\)/);
        assert.equal((await me(cookie)).status, 401);
    });

    test("ไม่ได้ตั้งที่อยู่ frontend = ไม่ออกลิงก์", async () => {
        const [sent] = await createBotHarness(OWNER).sendText("/login");
        assert.match(sent.text, /WEB_BASE_URL/);
        assert.equal(await LoginToken.countDocuments({}), 0);
    });

    test("คนนอกขอลิงก์ไม่ได้", async () => {
        const h = createBotHarness(OWNER, { webOrigin: TEST_WEB.origin });
        const [sent] = await h.sendText("/login", { fromId: OWNER + 99 });
        assert.doesNotMatch(sent.text, /token=/);
        assert.equal(await LoginToken.countDocuments({}), 0);
    });
});
