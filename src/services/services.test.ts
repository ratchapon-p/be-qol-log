import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { buildEntryFilter } from "./entry.service";
import { pickCategoryByKeywords } from "./category.service";
import { buildSummaryPipeline } from "./summary.service";

const cat = (name: string, keywords: string[]) => ({ _id: new Types.ObjectId(), name, keywords });

describe("pickCategoryByKeywords (FR-DATA-05)", () => {
    const food = cat("อาหารและเครื่องดื่ม", ["กาแฟ", "ข้าว", "น้ำ"]);
    const travel = cat("เดินทาง", ["น้ำมัน", "grab"]);
    const other = cat("อื่นๆ", []);
    const all = [food, travel, other];

    test("จับคำสำคัญได้", () => {
        assert.deepEqual(pickCategoryByKeywords("กาแฟ", all), { categoryId: food._id, via: "keyword" });
        assert.deepEqual(pickCategoryByKeywords("ข้าวมันไก่", all), { categoryId: food._id, via: "keyword" });
    });

    test("คำที่ยาวกว่าชนะ: 'น้ำมัน' เป็นของเดินทาง ไม่ใช่ 'น้ำ' ของอาหาร", () => {
        assert.deepEqual(pickCategoryByKeywords("น้ำมัน", all), { categoryId: travel._id, via: "keyword" });
    });

    test("ไม่สนตัวพิมพ์ใหญ่เล็กของชื่อรายการ", () => {
        assert.deepEqual(pickCategoryByKeywords("GRAB กลับบ้าน", all), { categoryId: travel._id, via: "keyword" });
    });

    test("ความยาวเท่ากัน: หมวดที่มาก่อน (sortOrder ต่ำกว่า) ชนะ", () => {
        const a = cat("A", ["abc"]);
        const b = cat("B", ["xyz"]);
        assert.equal(pickCategoryByKeywords("abc xyz", [a, b])?.categoryId, a._id);
        assert.equal(pickCategoryByKeywords("abc xyz", [b, a])?.categoryId, b._id);
    });

    test("ไม่เจอคำสำคัญ → หมวด 'อื่นๆ' (via: fallback) ถ้าไม่มีหมวดนั้น → null", () => {
        assert.deepEqual(pickCategoryByKeywords("ของแปลก", all), { categoryId: other._id, via: "fallback" });
        assert.equal(pickCategoryByKeywords("ของแปลก", [food, travel]), null);
    });

    test("keyword ว่างไม่จับทุกอย่าง", () => {
        assert.deepEqual(pickCategoryByKeywords("อะไรก็ได้", [cat("X", [""]), other]), { categoryId: other._id, via: "fallback" });
    });
});

describe("buildEntryFilter", () => {
    const userId = new Types.ObjectId();
    const base = { trashed: false };

    test("ปกติกรองเฉพาะของผู้ใช้และยังไม่ถูกลบ (CLAUDE.md ข้อ 4)", () => {
        assert.deepEqual(buildEntryFilter(userId, base), { userId, deletedAt: null });
    });

    test("ถังขยะ = deletedAt ไม่ใช่ null และยังกรอง userId", () => {
        assert.deepEqual(buildEntryFilter(userId, { trashed: true }), { userId, deletedAt: { $ne: null } });
    });

    test("ทุกเงื่อนไขรวมกัน", () => {
        const from = new Date("2026-12-01T00:00:00Z");
        const to = new Date("2026-12-09T00:00:00Z");
        const categoryId = new Types.ObjectId();
        const filter = buildEntryFilter(userId, {
            ...base,
            from,
            to,
            type: "expense",
            categoryId: categoryId.toString(),
            minAmountMinor: 100,
            maxAmountMinor: 900,
            tag: "work",
        });
        assert.deepEqual(filter, {
            userId,
            deletedAt: null,
            type: "expense",
            categoryId,
            occurredAt: { $gte: from, $lt: to },
            amountMinor: { $gte: 100, $lte: 900 },
            tags: "work",
        });
        assert.ok(filter.categoryId instanceof Types.ObjectId);
    });

    test("ระบุข้างเดียวของช่วงวันที่/ยอด", () => {
        const from = new Date("2026-12-01T00:00:00Z");
        assert.deepEqual(buildEntryFilter(userId, { ...base, from }).occurredAt, { $gte: from });
        assert.deepEqual(buildEntryFilter(userId, { ...base, maxAmountMinor: 5 }).amountMinor, { $lte: 5 });
    });

    test("คำค้น: escape เป็นข้อความตรงตัว ค้นทั้ง title และ note ไม่สนตัวพิมพ์", () => {
        const filter = buildEntryFilter(userId, { ...base, q: "a.b(" });
        assert.equal(filter.$or?.length, 2);
        const [byTitle, byNote] = filter.$or as { title?: RegExp; note?: RegExp }[];
        const pattern = byTitle.title as RegExp;
        assert.ok(byNote.note instanceof RegExp);
        assert.equal(pattern.flags, "i");
        assert.ok(pattern.test("xA.B(y"));
        assert.equal(pattern.test("xaxb(y"), false); // "." ต้องไม่เป็น wildcard
        // ตัวอักษรพิเศษของ regex ต้องไม่ทำให้ compile พัง/ค้าง
        for (const q of ["(", "[", "\\", "*", "+", "?", "a|b", "(a+)+$", "$^"]) {
            assert.doesNotThrow(() => buildEntryFilter(userId, { ...base, q }), q);
        }
    });
});

describe("buildSummaryPipeline", () => {
    const userId = new Types.ObjectId();
    const range = { from: new Date("2026-11-30T17:00:00Z"), to: new Date("2026-12-31T17:00:00Z") };

    test("$match: ของผู้ใช้ (ObjectId), ไม่ลบ, เฉพาะ expense/income, สกุลเงินเดียว, ช่วงเวลา [from, to)", () => {
        const [match] = buildSummaryPipeline(userId, "THB", range, "Asia/Bangkok");
        assert.deepEqual(match, {
            $match: {
                userId,
                deletedAt: null,
                type: { $in: ["expense", "income"] },
                currency: "THB",
                occurredAt: { $gte: range.from, $lt: range.to },
            },
        });
        assert.ok((match as { $match: { userId: unknown } }).$match.userId instanceof Types.ObjectId);
    });

    test("จัดกลุ่มรายวันตามเขตเวลาของผู้ใช้", () => {
        const pipeline = buildSummaryPipeline(userId, "THB", range, "Asia/Bangkok");
        assert.match(JSON.stringify(pipeline), /"\$dateToString":\{"format":"%Y-%m-%d","date":"\$occurredAt","timezone":"Asia\/Bangkok"\}/);
    });
});
