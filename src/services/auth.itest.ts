import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { defaultLimiters } from "../middlewares/rateLimit.middleware";
import { ApiKey, Category, Entry, User } from "../models";
import { hashApiKey } from "../utils/apiKey.util";
import { AppError } from "../utils/appError.util";
import { ITestServer, makeClient, startTestServer } from "../test/app.helper";
import { ITestDb, setupTestDb } from "../test/db.helper";
import {
    authenticateApiKey,
    bootstrapOwner,
    createApiKey,
    listApiKeys,
    resolveTelegramUser,
    revokeApiKey,
} from "./auth.service";

// ผ่าน auth จริงทั้งสาย (ไม่ใช้ header จำลอง x-test-user): API key → middleware → route → service → MongoDB จริง
let db: ITestDb;
let server: ITestServer;
let ownerId: Types.ObjectId;
const TELEGRAM_ID = 700000001;

const withKey = (plain: string, scheme = "Bearer") => makeClient(server.baseUrl, { authorization: `${scheme} ${plain}` });
const anonymous = () => makeClient(server.baseUrl, {});

before(async () => {
    db = await setupTestDb();
    server = await startTestServer();
    defaultLimiters.authFailure.clear();
    defaultLimiters.ip.clear();
});
after(async () => {
    await server.close();
    await db.teardown();
});

describe("bootstrapOwner", () => {
    test("สร้างเจ้าของ + หมวดเริ่มต้น; เรียกซ้ำไม่ซ้ำ", async () => {
        const first = await bootstrapOwner({ telegramUserId: TELEGRAM_ID });
        ownerId = first.userId;
        assert.equal(first.created, true);
        const owner = await User.findById(ownerId).lean();
        assert.equal(owner?.role, "owner");
        assert.equal(owner?.timezone, "Asia/Bangkok");
        assert.equal(owner?.isActive, true);
        assert.equal(await Category.countDocuments({ userId: ownerId }), 10);

        const second = await bootstrapOwner({ telegramUserId: TELEGRAM_ID });
        assert.equal(second.created, false);
        assert.equal(second.userId.toString(), ownerId.toString());
        assert.equal(await User.countDocuments({ role: "owner" }), 1);
        assert.equal(await Category.countDocuments({ userId: ownerId }), 10);
    });

    test("env เปลี่ยน Telegram id: ย้ายเจ้าของคนเดิม (ไม่สร้างคนที่สอง) และ id เดิมหมดสิทธิ์ทันที", async () => {
        const moved = await bootstrapOwner({ telegramUserId: TELEGRAM_ID + 1 });
        assert.equal(moved.userId.toString(), ownerId.toString());
        assert.equal(await User.countDocuments({ role: "owner" }), 1);
        assert.equal(await resolveTelegramUser(TELEGRAM_ID), null);
        assert.ok(await resolveTelegramUser(TELEGRAM_ID + 1));
        // คืนค่าเดิมให้ test ถัดไป
        await bootstrapOwner({ telegramUserId: TELEGRAM_ID });
    });

    test("ไม่เปิดใช้งานบัญชีที่ถูกปิดไว้ให้เอง", async () => {
        await User.updateOne({ _id: ownerId }, { isActive: false });
        await bootstrapOwner({ telegramUserId: TELEGRAM_ID });
        assert.equal((await User.findById(ownerId).lean())?.isActive, false);
        await User.updateOne({ _id: ownerId }, { isActive: true });
    });

    test("Telegram id ที่ไม่ใช่จำนวนเต็มบวกถูกปฏิเสธ", async () => {
        for (const id of [0, -5, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
            await assert.rejects(bootstrapOwner({ telegramUserId: id }), /OWNER_TELEGRAM_USER_ID/, String(id));
        }
    });
});

describe("resolveTelegramUser (allowlist, FR-SEC-01)", () => {
    test("owner ที่ active ผ่าน: ได้ context ครบและสิทธิ์ทั้งหมด", async () => {
        const auth = await resolveTelegramUser(TELEGRAM_ID);
        assert.ok(auth);
        assert.equal(auth.userId.toString(), ownerId.toString());
        assert.equal(auth.source, "telegram");
        assert.equal(auth.scopes, "all");
        assert.equal(auth.timezone, "Asia/Bangkok");
        assert.equal(auth.currency, "THB");
    });

    test("คนนอก allowlist ได้ null และถูกบันทึก log พร้อม id", async () => {
        const original = process.stdout.write.bind(process.stdout);
        const captured: string[] = [];
        process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
            captured.push(String(chunk));
            return (original as (...args: unknown[]) => boolean)(chunk, ...rest);
        }) as typeof process.stdout.write;
        try {
            assert.equal(await resolveTelegramUser(999000111), null);
        } finally {
            process.stdout.write = original;
        }
        assert.ok(captured.some((line) => line.includes("[WARN]") && line.includes("rejected") && line.includes("999000111")), captured.join("|"));
    });

    test("owner ที่ถูกปิด (isActive=false) และ family ที่มี Telegram id ไม่ผ่าน", async () => {
        await User.updateOne({ _id: ownerId }, { isActive: false });
        assert.equal(await resolveTelegramUser(TELEGRAM_ID), null);
        await User.updateOne({ _id: ownerId }, { isActive: true });

        await User.create({ displayName: "ญาติ", role: "family", telegramUserId: 700000555 });
        assert.equal(await resolveTelegramUser(700000555), null);
    });
});

describe("API key: สร้าง/เก็บ/เพิกถอน (FR-SEC-04)", () => {
    test("เก็บเฉพาะ sha256 + prefix ไม่มี key จริงที่ใดในฐานข้อมูลและใน list", async () => {
        const key = await createApiKey(ownerId, { name: "n8n", scopes: ["entries:read", "entries:write"] });
        assert.match(key.plain, /^qol_[A-Za-z0-9_-]{43}$/);

        const raw = await ApiKey.collection.findOne({ _id: new Types.ObjectId(key.id) });
        assert.equal(raw?.keyHash, hashApiKey(key.plain));
        assert.equal(raw?.prefix, key.plain.slice(0, 12));
        assert.ok(!JSON.stringify(raw).includes(key.plain), "ห้ามมี key จริงใน document");

        const listed = await listApiKeys(ownerId);
        const dto = listed.find((k) => k.id === key.id);
        assert.ok(dto);
        assert.ok(!JSON.stringify(listed).includes(key.plain));
        assert.equal("keyHash" in dto, false);
        assert.equal("plain" in dto, false);
    });

    test("สร้างหลายครั้งได้ key ไม่ซ้ำกัน", async () => {
        const a = await createApiKey(ownerId, { name: "a", scopes: ["entries:read"] });
        const b = await createApiKey(ownerId, { name: "b", scopes: ["entries:read"] });
        assert.notEqual(a.plain, b.plain);
    });

    test("หมดอายุย้อนหลังหรือ scopes ว่างสร้างไม่ได้", async () => {
        await assert.rejects(
            createApiKey(ownerId, { name: "x", scopes: ["entries:read"], expiresAt: new Date(Date.now() - 1000) }),
            (err: unknown) => err instanceof AppError && err.code === "INVALID_EXPIRY",
        );
        await assert.rejects(createApiKey(ownerId, { name: "x", scopes: [] }), /scopes must not be empty/);
    });

    test("revoke: ซ้ำได้ (คงเวลาเดิม), ของคนอื่น/ไม่มี → 404", async () => {
        const key = await createApiKey(ownerId, { name: "tmp", scopes: ["entries:read"] });
        const first = await revokeApiKey(ownerId, key.id);
        const again = await revokeApiKey(ownerId, key.id);
        assert.ok(first.revokedAt);
        assert.equal(again.revokedAt, first.revokedAt);
        for (const [user, id] of [
            [new Types.ObjectId(), key.id],
            [ownerId, new Types.ObjectId().toString()],
        ] as const) {
            await assert.rejects(revokeApiKey(user, id), (err: unknown) => err instanceof AppError && err.statusCode === 404);
        }
    });

    test("authenticateApiKey: เหตุผลที่ไม่ผ่านแต่ละแบบ", async () => {
        assert.deepEqual(await authenticateApiKey("garbage"), { ok: false, reason: "malformed" });
        assert.deepEqual(await authenticateApiKey(`qol_${"a".repeat(43)}`), { ok: false, reason: "unknown" });

        const revoked = await createApiKey(ownerId, { name: "r", scopes: ["entries:read"] });
        await revokeApiKey(ownerId, revoked.id);
        assert.deepEqual(await authenticateApiKey(revoked.plain), { ok: false, reason: "revoked" });

        const expiring = await createApiKey(ownerId, { name: "e", scopes: ["entries:read"], expiresAt: new Date(Date.now() + 60_000) });
        assert.equal((await authenticateApiKey(expiring.plain)).ok, true);
        assert.deepEqual(await authenticateApiKey(expiring.plain, new Date(Date.now() + 61_000)), { ok: false, reason: "expired" });

        const orphan = new Types.ObjectId();
        const orphanKey = await createApiKey(orphan, { name: "o", scopes: ["entries:read"] });
        assert.deepEqual(await authenticateApiKey(orphanKey.plain), { ok: false, reason: "user_inactive" });
    });
});

describe("HTTP ผ่าน auth จริง", () => {
    let readKey: string;
    let writeKey: string;

    before(async () => {
        readKey = (await createApiKey(ownerId, { name: "read", scopes: ["entries:read", "categories:read", "summary:read"] })).plain;
        writeKey = (await createApiKey(ownerId, { name: "write", scopes: ["entries:write", "entries:read"] })).plain;
    });

    test("ไม่ส่ง key → 401 UNAUTHENTICATED", async () => {
        const res = await anonymous().get("/v1/categories");
        assert.equal(res.status, 401);
        assert.equal(res.body.code, "UNAUTHENTICATED");
    });

    test("key ที่ถูกต้อง: อ่านข้อมูลของเจ้าของได้ (scheme ไม่สนตัวพิมพ์)", async () => {
        const res = await withKey(readKey).get("/v1/categories");
        assert.equal(res.status, 200);
        assert.equal((res.body.data as unknown[]).length, 10);
        assert.equal((await withKey(readKey, "bearer").get("/v1/categories")).status, 200);
    });

    test("scope ไม่พอ → 403 FORBIDDEN_SCOPE (อ่านได้แต่เขียนไม่ได้ และกลับกัน)", async () => {
        const write = await withKey(readKey).post("/v1/entries", { type: "expense", amountMinor: 100, title: "x" });
        assert.equal(write.status, 403);
        assert.equal(write.body.code, "FORBIDDEN_SCOPE");
        assert.equal((await withKey(writeKey).get("/v1/summary")).status, 403);
    });

    test("เขียนผ่าน key: source = n8n และเป็นของเจ้าของ", async () => {
        const res = await withKey(writeKey).post("/v1/entries", { type: "expense", amountMinor: 6500, title: "กาแฟ" });
        assert.equal(res.status, 201);
        assert.equal((res.body.data as { source: string }).source, "n8n");
        const doc = await Entry.findOne({ _id: (res.body.data as { id: string }).id }).lean();
        assert.equal(doc?.userId.toString(), ownerId.toString());
    });

    test("lastUsedAt ถูกบันทึก และไม่เขียนซ้ำทุก request", async () => {
        const key = await createApiKey(ownerId, { name: "touch", scopes: ["categories:read"] });
        assert.equal((await withKey(key.plain).get("/v1/categories")).status, 200);
        let firstUse: Date | undefined;
        for (let i = 0; i < 20 && !firstUse; i++) {
            firstUse = (await ApiKey.findById(key.id).lean())?.lastUsedAt;
            if (!firstUse) await new Promise((r) => setTimeout(r, 50));
        }
        assert.ok(firstUse, "ต้องมี lastUsedAt");
        assert.equal((await withKey(key.plain).get("/v1/categories")).status, 200);
        await new Promise((r) => setTimeout(r, 200));
        assert.equal((await ApiKey.findById(key.id).lean())?.lastUsedAt?.getTime(), firstUse.getTime());
    });

    test("key ใช้ไม่ได้ทุกแบบ → 401 INVALID_API_KEY ข้อความเดียวกัน (ไม่บอกว่าผิดเพราะอะไร)", async () => {
        const revoked = await createApiKey(ownerId, { name: "to-revoke", scopes: ["categories:read"] });
        assert.equal((await withKey(revoked.plain).get("/v1/categories")).status, 200);
        await revokeApiKey(ownerId, revoked.id);

        const expired = await createApiKey(ownerId, { name: "to-expire", scopes: ["categories:read"], expiresAt: new Date(Date.now() + 60_000) });
        await ApiKey.updateOne({ _id: expired.id }, { expiresAt: new Date(Date.now() - 1000) });

        const inactive = await User.create({ displayName: "ถูกปิด", role: "family", isActive: false });
        const inactiveKey = await createApiKey(inactive._id, { name: "inactive", scopes: ["categories:read"] });

        const bodies = new Set<string>();
        for (const plain of [revoked.plain, expired.plain, inactiveKey.plain, `qol_${"z".repeat(43)}`]) {
            const res = await withKey(plain).get("/v1/categories");
            assert.equal(res.status, 401);
            assert.equal(res.body.code, "INVALID_API_KEY");
            bodies.add(JSON.stringify(res.body));
        }
        assert.equal(bodies.size, 1);
    });

    test("ผิดครบโควตา → key ผิดได้ 429 แต่ key ถูกต้องยังผ่านเสมอ (คนนอกล็อกเจ้าของออกไม่ได้); ผู้ไม่ส่ง key ไม่ถูกกระทบ", async () => {
        defaultLimiters.authFailure.clear();
        let unauthorized = 0;
        let limited = 0;
        for (let i = 0; i < 14; i++) {
            const res = await withKey(`qol_${String(i).padStart(43, "x")}`).get("/v1/categories");
            if (res.status === 401) unauthorized++;
            if (res.status === 429) limited++;
        }
        assert.equal(unauthorized, defaultLimiters.authFailure.max);
        assert.equal(limited, 14 - defaultLimiters.authFailure.max);

        // ล็อกอยู่: key ถูกต้องผ่านตามปกติ (ทั้ง read และ write) ส่วน key ผิดยัง 429
        const valid = await withKey(readKey).get("/v1/categories");
        assert.equal(valid.status, 200);
        assert.equal((await withKey(writeKey).post("/v1/entries", { type: "expense", amountMinor: 100, title: "ขณะถูกล็อก" })).status, 201);
        const stillBad = await withKey(`qol_${"y".repeat(43)}`).get("/v1/categories");
        assert.equal(stillBad.status, 429);
        assert.equal(stillBad.body.code, "RATE_LIMITED");
        assert.equal((await anonymous().get("/v1/categories")).status, 401);

        defaultLimiters.authFailure.clear();
        assert.equal((await withKey(`qol_${"y".repeat(43)}`).get("/v1/categories")).status, 401);
    });

    test("ทุกคำตอบของ /api มี header โควตาต่อ IP", async () => {
        const res = await fetch(`${server.baseUrl}/v1/categories`, { headers: { authorization: `Bearer ${readKey}` } });
        assert.equal(res.headers.get("ratelimit-limit"), String(defaultLimiters.ip.max));
        assert.ok(Number(res.headers.get("ratelimit-remaining")) < defaultLimiters.ip.max);
    });
});
