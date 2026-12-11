import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { AppError } from "./appError.util";
import { resolveBound, resolveOptionalRange, resolveSummaryPeriod } from "./dateRange.util";

const BKK = "Asia/Bangkok";
const iso = (d: Date) => d.toISOString();

const assertAppError = (fn: () => unknown, code: string) =>
    assert.throws(fn, (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === code);

describe("resolveBound", () => {
    test("วันที่ล้วน: from = 00:00 ของวันนั้น, to = 00:00 ของวันถัดไป (ตามเขตเวลาผู้ใช้)", () => {
        assert.equal(iso(resolveBound("2026-12-09", "from", BKK)), "2026-12-08T17:00:00.000Z");
        assert.equal(iso(resolveBound("2026-12-09", "to", BKK)), "2026-12-09T17:00:00.000Z");
        assert.equal(iso(resolveBound("2026-12-31", "to", BKK)), "2026-12-31T17:00:00.000Z");
        assert.equal(iso(resolveBound("2026-12-09", "from", "UTC")), "2026-12-09T00:00:00.000Z");
    });

    test("ISO instant ใช้ตรงๆ ไม่ขยับ", () => {
        assert.equal(iso(resolveBound("2026-12-09T10:00:00+07:00", "to", BKK)), "2026-12-09T03:00:00.000Z");
        assert.equal(iso(resolveBound("2026-12-09T03:00:00Z", "from", BKK)), "2026-12-09T03:00:00.000Z");
    });
});

describe("resolveOptionalRange", () => {
    test("ระบุข้างเดียวหรือไม่ระบุได้", () => {
        assert.deepEqual(resolveOptionalRange({}, BKK), { from: undefined, to: undefined });
        assert.equal(iso(resolveOptionalRange({ from: "2026-12-01" }, BKK).from as Date), "2026-11-30T17:00:00.000Z");
        assert.equal(resolveOptionalRange({ to: "2026-12-01" }, BKK).from, undefined);
    });

    test("วันเดียวกันทั้ง from และ to = ครอบทั้งวัน", () => {
        const r = resolveOptionalRange({ from: "2026-12-09", to: "2026-12-09" }, BKK);
        assert.equal(iso(r.from as Date), "2026-12-08T17:00:00.000Z");
        assert.equal(iso(r.to as Date), "2026-12-09T17:00:00.000Z");
    });

    test("from ไม่ก่อน to → INVALID_RANGE", () => {
        assertAppError(() => resolveOptionalRange({ from: "2026-12-10", to: "2026-12-09" }, BKK), "INVALID_RANGE");
        assertAppError(() => resolveOptionalRange({ from: "2026-12-09T05:00:00Z", to: "2026-12-09T05:00:00Z" }, BKK), "INVALID_RANGE");
    });
});

describe("resolveSummaryPeriod", () => {
    const now = new Date("2026-12-09T05:00:00.000Z");

    test("ไม่ระบุอะไร = เดือนปัจจุบัน เทียบเดือนปฏิทินก่อนหน้า", () => {
        const p = resolveSummaryPeriod({}, BKK, now);
        assert.deepEqual([iso(p.current.from), iso(p.current.to)], ["2026-11-30T17:00:00.000Z", "2026-12-31T17:00:00.000Z"]);
        assert.deepEqual([iso(p.previous.from), iso(p.previous.to)], ["2026-10-31T17:00:00.000Z", "2026-11-30T17:00:00.000Z"]);
    });

    test("เดือนปัจจุบันดูตามเขตเวลาผู้ใช้: 00:30 น. วันที่ 1 ธ.ค. เวลาไทย (= 17:30Z ของ 30 พ.ย.) ต้องเป็นเดือนธันวาคม", () => {
        const edge = new Date("2026-11-30T17:30:00.000Z");
        assert.equal(iso(resolveSummaryPeriod({}, BKK, edge).current.from), "2026-11-30T17:00:00.000Z");
        // ผู้ใช้ UTC ยังอยู่เดือนพฤศจิกายน
        assert.equal(iso(resolveSummaryPeriod({}, "UTC", edge).current.from), "2026-11-01T00:00:00.000Z");
    });

    test("month ระบุเอง ข้ามปี: 2027-01 เทียบ 2026-12", () => {
        const p = resolveSummaryPeriod({ month: "2027-01" }, BKK, now);
        assert.deepEqual([iso(p.current.from), iso(p.current.to)], ["2026-12-31T17:00:00.000Z", "2027-01-31T17:00:00.000Z"]);
        assert.deepEqual([iso(p.previous.from), iso(p.previous.to)], ["2026-11-30T17:00:00.000Z", "2026-12-31T17:00:00.000Z"]);
    });

    test("month=2026-01 เทียบ 2025-12 และเดือนกุมภาพันธ์ปีอธิกสุรทิน", () => {
        const jan = resolveSummaryPeriod({ month: "2026-01" }, "UTC", now);
        assert.equal(iso(jan.previous.from), "2025-12-01T00:00:00.000Z");
        const feb = resolveSummaryPeriod({ month: "2024-02" }, "UTC", now);
        assert.equal(iso(feb.current.to), "2024-03-01T00:00:00.000Z");
        assert.equal((feb.current.to.getTime() - feb.current.from.getTime()) / 86_400_000, 29);
    });

    test("from/to กำหนดเอง: เทียบกับช่วงที่ยาวเท่ากันและต่อติดก่อนหน้า", () => {
        const p = resolveSummaryPeriod({ from: "2026-12-01", to: "2026-12-07" }, BKK, now);
        assert.deepEqual([iso(p.current.from), iso(p.current.to)], ["2026-11-30T17:00:00.000Z", "2026-12-07T17:00:00.000Z"]);
        assert.deepEqual([iso(p.previous.from), iso(p.previous.to)], ["2026-11-23T17:00:00.000Z", "2026-11-30T17:00:00.000Z"]);
    });

    test("ช่วงยาวสุด 366 วัน (ปีอธิกสุรทินทั้งปีผ่าน, 367 วันไม่ผ่าน)", () => {
        resolveSummaryPeriod({ from: "2024-01-01", to: "2024-12-31" }, BKK, now);
        resolveSummaryPeriod({ from: "2026-01-01", to: "2026-12-31" }, BKK, now);
        assertAppError(() => resolveSummaryPeriod({ from: "2026-01-01", to: "2027-01-02" }, BKK, now), "RANGE_TOO_LARGE");
    });

    test("from ไม่ก่อน to → INVALID_RANGE", () => {
        assertAppError(() => resolveSummaryPeriod({ from: "2026-12-10", to: "2026-12-09" }, BKK, now), "INVALID_RANGE");
    });
});
