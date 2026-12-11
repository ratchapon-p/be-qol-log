import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { MAX_AMOUNT_MINOR } from "../interfaces/entry.interface";
import { createCategorySchema, listCategoriesQuerySchema, updateCategorySchema } from "./category.schema";
import { createEntrySchema, listEntriesQuerySchema, updateEntrySchema } from "./entry.schema";
import { summaryQuerySchema } from "./summary.schema";

const ID = "64b7f0c2a1b2c3d4e5f60718";
const issuePaths = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
    r.success ? [] : (r.error?.issues.map((i) => i.path.join(".")) ?? []);

describe("createEntrySchema", () => {
    test("ผ่าน: ตัดช่องว่าง, currency เป็นตัวใหญ่, occurredAt เป็น Date", () => {
        const r = createEntrySchema.parse({
            type: "expense",
            amountMinor: 6500,
            currency: "thb",
            title: "  กาแฟ ",
            tags: [" Work "],
            occurredAt: "2026-12-09T10:00:00+07:00",
            externalId: "app:123e4567-e89b-12d3-a456-426614174000",
            categoryId: ID,
        });
        assert.equal(r.title, "กาแฟ");
        assert.equal(r.currency, "THB");
        assert.equal(r.occurredAt?.toISOString(), "2026-12-09T03:00:00.000Z");
        assert.deepEqual(r.tags, ["Work"]); // lowercase ทำที่ model (setter)
    });

    test("ผ่าน: note ไม่มียอด (กฎข้ามฟิลด์อยู่ที่ model)", () => {
        assert.ok(createEntrySchema.safeParse({ type: "note", title: "จดไว้" }).success);
    });

    const bad: [string, Record<string, unknown>, string][] = [
        ["ฟิลด์ที่ไม่รู้จัก (source)", { type: "expense", amountMinor: 1, title: "x", source: "telegram" }, ""],
        ["ฟิลด์ที่ไม่รู้จัก (userId)", { type: "expense", amountMinor: 1, title: "x", userId: ID }, ""],
        ["type ผิด", { type: "transfer", amountMinor: 1, title: "x" }, "type"],
        ["ไม่มี title", { type: "expense", amountMinor: 1 }, "title"],
        ["title ว่างหลัง trim", { type: "expense", amountMinor: 1, title: "   " }, "title"],
        ["title ยาวเกิน 200", { type: "expense", amountMinor: 1, title: "ก".repeat(201) }, "title"],
        ["ยอด 0", { type: "expense", amountMinor: 0, title: "x" }, "amountMinor"],
        ["ยอดทศนิยม", { type: "expense", amountMinor: 1.5, title: "x" }, "amountMinor"],
        ["ยอดเป็นสตริง", { type: "expense", amountMinor: "65", title: "x" }, "amountMinor"],
        ["ยอดเกินเพดาน", { type: "expense", amountMinor: MAX_AMOUNT_MINOR + 1, title: "x" }, "amountMinor"],
        ["categoryId ไม่ใช่ ObjectId", { type: "expense", amountMinor: 1, title: "x", categoryId: "abc" }, "categoryId"],
        ["occurredAt ไม่มีเวลา/เขตเวลา", { type: "expense", amountMinor: 1, title: "x", occurredAt: "2026-12-09" }, "occurredAt"],
        ["currency ผิด", { type: "expense", amountMinor: 1, title: "x", currency: "BAHT" }, "currency"],
        ["externalId ของบอท (tg:) ไม่รับทาง REST", { type: "expense", amountMinor: 1, title: "x", externalId: "tg:1:0" }, "externalId"],
        ["tags เกิน 20", { type: "expense", amountMinor: 1, title: "x", tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }, "tags"],
    ];
    for (const [name, body, path] of bad) {
        test(`ปฏิเสธ: ${name}`, () => {
            const r = createEntrySchema.safeParse(body);
            assert.equal(r.success, false);
            if (path) assert.ok(issuePaths(r).includes(path), `issues: ${issuePaths(r)}`);
        });
    }
});

describe("updateEntrySchema", () => {
    test("ผ่าน: แก้บางฟิลด์ และ null = ล้างค่า", () => {
        assert.ok(updateEntrySchema.safeParse({ amountMinor: 7000 }).success);
        assert.deepEqual(updateEntrySchema.parse({ categoryId: null, note: null }), { categoryId: null, note: null });
    });

    test("ปฏิเสธ: ว่างเปล่า, เปลี่ยน type, ฟิลด์แปลก, ยอดผิด", () => {
        for (const body of [{}, { type: "income" }, { source: "web" }, { amountMinor: -1 }, { title: " " }]) {
            assert.equal(updateEntrySchema.safeParse(body).success, false, JSON.stringify(body));
        }
    });
});

describe("listEntriesQuerySchema", () => {
    test("ค่าเริ่มต้น", () => {
        const q = listEntriesQuerySchema.parse({});
        assert.deepEqual(q, { sort: "-occurredAt", trashed: false, page: 1, limit: 20 });
    });

    test("แปลงสตริงจาก query string เป็นชนิดที่ถูกต้อง", () => {
        const q = listEntriesQuerySchema.parse({
            from: "2026-12-01",
            to: "2026-12-09T10:00:00Z",
            type: "expense",
            categoryId: ID,
            minAmountMinor: "1000",
            maxAmountMinor: "5000",
            q: " กาแฟ ",
            tag: " Work ",
            sort: "amountMinor",
            trashed: "true",
            page: "2",
            limit: "50",
        });
        assert.equal(q.minAmountMinor, 1000);
        assert.equal(q.maxAmountMinor, 5000);
        assert.equal(q.q, "กาแฟ");
        assert.equal(q.tag, "work");
        assert.equal(q.trashed, true);
        assert.equal(q.page, 2);
        assert.equal(q.limit, 50);
    });

    const bad: Record<string, unknown>[] = [
        { limit: "0" },
        { limit: "101" },
        { page: "0" },
        { page: "abc" },
        { page: "" }, // ต้องไม่ถูกแปลงเป็น 0 เงียบๆ
        { minAmountMinor: "" },
        { minAmountMinor: "-5" },
        { minAmountMinor: "10", maxAmountMinor: "5" },
        { from: "2026-02-30" },
        { from: "09/12/2026" },
        { type: "transfer" },
        { sort: "title" },
        { trashed: "yes" },
        { categoryId: "nope" },
        { q: "" },
        { q: "x".repeat(101) },
        { q: ["a", "b"] },
    ];
    for (const query of bad) {
        test(`ปฏิเสธ ${JSON.stringify(query)}`, () => {
            assert.equal(listEntriesQuerySchema.safeParse(query).success, false);
        });
    }
});

describe("category schemas", () => {
    test("create: ผ่าน/ไม่ผ่าน", () => {
        assert.ok(createCategorySchema.safeParse({ type: "expense", name: "กีฬา", keywords: ["ฟุตบอล"], icon: "⚽", sortOrder: 3 }).success);
        for (const body of [{ type: "note", name: "x" }, { type: "expense" }, { type: "expense", name: " " }, { type: "expense", name: "x", extra: 1 }]) {
            assert.equal(createCategorySchema.safeParse(body).success, false, JSON.stringify(body));
        }
    });

    test("update: archived เป็น boolean, type แก้ไม่ได้, ห้ามว่าง", () => {
        assert.ok(updateCategorySchema.safeParse({ archived: true }).success);
        assert.ok(updateCategorySchema.safeParse({ icon: null }).success);
        for (const body of [{}, { type: "income" }, { archived: "true" }]) {
            assert.equal(updateCategorySchema.safeParse(body).success, false, JSON.stringify(body));
        }
    });

    test("list query", () => {
        assert.deepEqual(listCategoriesQuerySchema.parse({}), { includeArchived: false });
        assert.equal(listCategoriesQuerySchema.parse({ includeArchived: "true", type: "income" }).includeArchived, true);
        assert.equal(listCategoriesQuerySchema.safeParse({ type: "note" }).success, false);
    });
});

describe("summaryQuerySchema", () => {
    test("ผ่าน", () => {
        for (const q of [{}, { month: "2026-12" }, { from: "2026-12-01", to: "2026-12-09" }]) {
            assert.ok(summaryQuerySchema.safeParse(q).success, JSON.stringify(q));
        }
    });

    test("ปฏิเสธ: เดือนผิด, from ไม่มี to, ใช้ month ร่วมกับ from/to", () => {
        for (const q of [{ month: "2026-13" }, { month: "2026-1" }, { from: "2026-12-01" }, { to: "2026-12-01" }, { month: "2026-12", from: "2026-12-01", to: "2026-12-09" }]) {
            assert.equal(summaryQuerySchema.safeParse(q).success, false, JSON.stringify(q));
        }
    });
});
