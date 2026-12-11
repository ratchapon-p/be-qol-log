import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { addDays, compareLocalDate, getLocalDate, isValidLocalDate, localTimeToUtc } from "./zonedDate.util";

describe("getLocalDate", () => {
    // 00:30 วันที่ 9 ธ.ค. เวลาไทย = 17:30 UTC ของวันที่ 8
    const instant = new Date("2026-12-08T17:30:00.000Z");

    test("วันที่เปลี่ยนตามเขตเวลา", () => {
        assert.deepEqual(getLocalDate(instant, "Asia/Bangkok"), { year: 2026, month: 12, day: 9 });
        assert.deepEqual(getLocalDate(instant, "UTC"), { year: 2026, month: 12, day: 8 });
        assert.deepEqual(getLocalDate(instant, "America/Los_Angeles"), { year: 2026, month: 12, day: 8 });
    });

    test("ตอนเที่ยงคืนพอดีได้วันใหม่ ไม่ใช่วันที่ 0 หรือ 24:00 ของวันเดิม", () => {
        assert.deepEqual(getLocalDate(new Date("2026-12-08T17:00:00.000Z"), "Asia/Bangkok"), { year: 2026, month: 12, day: 9 });
    });

    test("timezone ผิดต้อง throw ไม่เงียบ", () => {
        assert.throws(() => getLocalDate(instant, "Mars/Olympus"), RangeError);
    });
});

describe("localTimeToUtc", () => {
    test("กรุงเทพ (UTC+7 ไม่มี DST): 12:00 = 05:00Z", () => {
        assert.equal(localTimeToUtc({ year: 2026, month: 12, day: 9 }, 12, 0, "Asia/Bangkok").toISOString(), "2026-12-09T05:00:00.000Z");
    });

    test("นิวยอร์ก: ฤดูร้อน (EDT) กับฤดูหนาว (EST)", () => {
        assert.equal(localTimeToUtc({ year: 2026, month: 7, day: 1 }, 12, 0, "America/New_York").toISOString(), "2026-07-01T16:00:00.000Z");
        assert.equal(localTimeToUtc({ year: 2026, month: 12, day: 9 }, 12, 0, "America/New_York").toISOString(), "2026-12-09T17:00:00.000Z");
    });

    test("วันที่เปลี่ยน DST: 8 มี.ค. 2026 (เปลี่ยนตอนตี 2) และ 1 พ.ย. 2026", () => {
        assert.equal(localTimeToUtc({ year: 2026, month: 3, day: 8 }, 12, 0, "America/New_York").toISOString(), "2026-03-08T16:00:00.000Z");
        assert.equal(localTimeToUtc({ year: 2026, month: 11, day: 1 }, 12, 0, "America/New_York").toISOString(), "2026-11-01T17:00:00.000Z");
    });

    test("แปลงกลับด้วย getLocalDate ได้วันเดิม", () => {
        const local = { year: 2026, month: 12, day: 8 };
        assert.deepEqual(getLocalDate(localTimeToUtc(local, 12, 0, "Asia/Bangkok"), "Asia/Bangkok"), local);
    });
});

describe("addDays / isValidLocalDate / compareLocalDate", () => {
    test("addDays ข้ามเดือน ปี และปีอธิกสุรทิน", () => {
        assert.deepEqual(addDays({ year: 2026, month: 3, day: 1 }, -1), { year: 2026, month: 2, day: 28 });
        assert.deepEqual(addDays({ year: 2024, month: 3, day: 1 }, -1), { year: 2024, month: 2, day: 29 });
        assert.deepEqual(addDays({ year: 2026, month: 1, day: 1 }, -1), { year: 2025, month: 12, day: 31 });
        assert.deepEqual(addDays({ year: 2026, month: 12, day: 31 }, 1), { year: 2027, month: 1, day: 1 });
    });

    test("isValidLocalDate", () => {
        assert.equal(isValidLocalDate(2024, 2, 29), true);
        assert.equal(isValidLocalDate(2026, 2, 29), false);
        assert.equal(isValidLocalDate(2026, 4, 31), false);
        assert.equal(isValidLocalDate(2026, 13, 1), false);
        assert.equal(isValidLocalDate(2026, 0, 1), false);
        assert.equal(isValidLocalDate(2026, 1, 0), false);
    });

    test("compareLocalDate", () => {
        const a = { year: 2026, month: 12, day: 9 };
        assert.equal(compareLocalDate(a, { ...a }), 0);
        assert.ok(compareLocalDate(a, { ...a, day: 10 }) < 0);
        assert.ok(compareLocalDate(a, { ...a, year: 2025, month: 12, day: 31 }) > 0);
    });
});
