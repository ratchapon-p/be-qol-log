import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { MAX_AMOUNT_MINOR } from "../interfaces/entry.interface";
import { DEFAULT_CATEGORIES } from "../static/defaultCategories";
import { seedDefaultCategories } from "../services/category.service";
import { ApiKey, Category, Entry, User } from "./index";
import { ITestDb, setupTestDb } from "../test/db.helper";

// ตรวจข้อ 1 (ออกแบบข้อมูล) กับ MongoDB จริง — ส่วนที่ tsc/eslint ตรวจให้ไม่ได้
let db: ITestDb;
before(async () => {
    db = await setupTestDb();
});
after(async () => {
    await db.teardown();
});

const base = (userId: Types.ObjectId, extra: Record<string, unknown> = {}) => ({
    userId,
    type: "expense" as const,
    amountMinor: 6500,
    title: "กาแฟ",
    source: "telegram" as const,
    ...extra,
});

describe("indexes (yarn db:sync)", () => {
    test("Entry: unique partial (userId, externalId) และ TTL ของ deletedAt 30 วัน", async () => {
        const indexes = await Entry.collection.indexes();
        const unique = indexes.find((i) => i.unique && i.key.externalId === 1);
        assert.ok(unique, "ไม่มี unique index ของ externalId");
        assert.deepEqual(unique.key, { userId: 1, externalId: 1 });
        assert.deepEqual(unique.partialFilterExpression, { externalId: { $type: "string" } });

        const ttl = indexes.find((i) => i.key.deletedAt === 1 && i.expireAfterSeconds !== undefined);
        assert.ok(ttl, "ไม่มี TTL index");
        assert.equal(ttl.expireAfterSeconds, 30 * 24 * 60 * 60);
    });
});

describe("Entry", () => {
    test("externalId ซ้ำในผู้ใช้เดียวกันถูกปฏิเสธที่ DB (FR-CAP-10) แต่คนละผู้ใช้ซ้ำได้", async () => {
        const a = new Types.ObjectId();
        const b = new Types.ObjectId();
        await Entry.create(base(a, { externalId: "tg:1:0" }));
        await assert.rejects(Entry.create(base(a, { externalId: "tg:1:0" })), (err: { code?: number }) => err.code === 11000);
        await Entry.create(base(b, { externalId: "tg:1:0" }));
    });

    test("ไม่มี externalId ซ้ำกันได้ (partial index ไม่นับ)", async () => {
        const a = new Types.ObjectId();
        await Entry.create(base(a));
        await Entry.create(base(a));
    });

    test("รายการที่ soft delete แล้วยังกัน externalId ซ้ำ (Telegram ส่ง update เดิมหลัง /undo ต้องไม่สร้างใหม่)", async () => {
        const a = new Types.ObjectId();
        await Entry.create(base(a, { externalId: "tg:2:0", deletedAt: new Date() }));
        await assert.rejects(Entry.create(base(a, { externalId: "tg:2:0" })), (err: { code?: number }) => err.code === 11000);
    });

    test("กฎใน model: note ห้ามมียอด/หมวด, expense ต้องมียอด, ยอดต้องเป็นจำนวนเต็มในช่วงที่กำหนด", async () => {
        const a = new Types.ObjectId();
        const bad = [
            { type: "note", amountMinor: 100 },
            { type: "note", amountMinor: undefined, categoryId: new Types.ObjectId() },
            { amountMinor: undefined },
            { amountMinor: 0 },
            { amountMinor: 1.5 },
            { amountMinor: MAX_AMOUNT_MINOR + 1 },
            { title: "" },
            { title: "ก".repeat(201) },
        ];
        for (const extra of bad) {
            await assert.rejects(Entry.create(base(a, extra)), /validation/i, JSON.stringify(extra));
        }
        await Entry.create(base(a, { amountMinor: MAX_AMOUNT_MINOR }));
        await Entry.create({ userId: a, type: "note", title: "จดไว้", source: "web" });
    });
});

describe("seedDefaultCategories", () => {
    test("สร้างหมวดครบ เรียกซ้ำไม่ซ้ำ และไม่ทับสิ่งที่ผู้ใช้แก้ไว้", async () => {
        const userId = new Types.ObjectId();
        await seedDefaultCategories(userId);
        assert.equal(await Category.countDocuments({ userId }), DEFAULT_CATEGORIES.length);

        await Category.updateOne({ userId, type: "expense", name: "เดินทาง" }, { $set: { keywords: ["จักรยาน"], sortOrder: 99 } });
        await seedDefaultCategories(userId);

        assert.equal(await Category.countDocuments({ userId }), DEFAULT_CATEGORIES.length);
        const travel = await Category.findOne({ userId, type: "expense", name: "เดินทาง" }).lean();
        assert.deepEqual(travel?.keywords, ["จักรยาน"]);
        assert.equal(travel?.sortOrder, 99);
    });

    test("ชื่อ 'อื่นๆ' มีได้ทั้งรายจ่ายและรายรับ แต่ซ้ำในประเภทเดียวกันไม่ได้", async () => {
        const userId = new Types.ObjectId();
        await seedDefaultCategories(userId);
        const others = await Category.find({ userId, name: "อื่นๆ" }).lean();
        assert.deepEqual(others.map((c) => c.type).sort(), ["expense", "income"]);
        await assert.rejects(Category.create({ userId, type: "expense", name: "อื่นๆ" }), (err: { code?: number }) => err.code === 11000);
    });

    test("keywords ถูก normalize เป็นตัวพิมพ์เล็กและไม่ซ้ำ", async () => {
        const userId = new Types.ObjectId();
        const c = await Category.create({ userId, type: "expense", name: "ทดสอบ", keywords: [" Grab ", "grab", "BTS", ""] });
        assert.deepEqual(c.keywords, ["grab", "bts"]);
    });
});

describe("ApiKey / User", () => {
    test("keyHash เป็น select:false ต้อง .select('+keyHash') ถึงจะเห็น", async () => {
        const userId = new Types.ObjectId();
        await ApiKey.create({ userId, name: "n8n", prefix: "qol_ab12cd34", keyHash: "a".repeat(64), scopes: ["entries:read"] });
        const plain = await ApiKey.findOne({ userId }).lean();
        assert.equal(plain?.keyHash, undefined);
        const withHash = await ApiKey.findOne({ userId }).select("+keyHash").lean();
        assert.equal(withHash?.keyHash, "a".repeat(64));
    });

    test("keyHash ซ้ำไม่ได้ และ scopes ว่างไม่ได้", async () => {
        const userId = new Types.ObjectId();
        await ApiKey.create({ userId, name: "k1", prefix: "qol_11111111", keyHash: "b".repeat(64), scopes: ["entries:read"] });
        await assert.rejects(
            ApiKey.create({ userId, name: "k2", prefix: "qol_22222222", keyHash: "b".repeat(64), scopes: ["entries:read"] }),
            (err: { code?: number }) => err.code === 11000,
        );
        await assert.rejects(ApiKey.create({ userId, name: "k3", prefix: "qol_33333333", keyHash: "c".repeat(64), scopes: [] }), /validation/i);
    });

    test("telegramUserId unique เฉพาะที่มีค่า: ผู้ใช้ที่ไม่มีค่านี้มีได้หลายคน", async () => {
        await User.create({ displayName: "A" });
        await User.create({ displayName: "B" });
        await User.create({ displayName: "C", telegramUserId: 123456789012 });
        await assert.rejects(User.create({ displayName: "D", telegramUserId: 123456789012 }), (err: { code?: number }) => err.code === 11000);
    });
});
