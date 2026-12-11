import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { FixedWindowRateLimiter } from "./rateLimiter.util";

const T0 = 1_000_000;

describe("FixedWindowRateLimiter.hit", () => {
    test("ผ่านถึงครั้งที่ max, ครั้งที่ max+1 ถูกบล็อก", () => {
        const limiter = new FixedWindowRateLimiter({ windowMs: 60_000, max: 3 });
        assert.deepEqual([1, 2, 3].map(() => limiter.hit("ip", T0).allowed), [true, true, true]);
        const blocked = limiter.hit("ip", T0);
        assert.equal(blocked.allowed, false);
        assert.equal(blocked.remaining, 0);
    });

    test("remaining ลดลงทีละ 1 และ retryAfter บอกเวลาที่เหลือของหน้าต่าง (ปัดขึ้น)", () => {
        const limiter = new FixedWindowRateLimiter({ windowMs: 60_000, max: 5 });
        assert.equal(limiter.hit("k", T0).remaining, 4);
        const second = limiter.hit("k", T0 + 10_500);
        assert.equal(second.remaining, 3);
        assert.equal(second.retryAfterSeconds, 50); // เหลือ 49.5 วินาที
    });

    test("หมดหน้าต่างแล้วเริ่มนับใหม่", () => {
        const limiter = new FixedWindowRateLimiter({ windowMs: 1000, max: 1 });
        assert.equal(limiter.hit("k", T0).allowed, true);
        assert.equal(limiter.hit("k", T0 + 999).allowed, false);
        assert.equal(limiter.hit("k", T0 + 1000).allowed, true);
    });

    test("แต่ละ key นับแยกกัน", () => {
        const limiter = new FixedWindowRateLimiter({ windowMs: 1000, max: 1 });
        assert.equal(limiter.hit("a", T0).allowed, true);
        assert.equal(limiter.hit("b", T0).allowed, true);
        assert.equal(limiter.hit("a", T0).allowed, false);
    });
});

describe("FixedWindowRateLimiter.peek", () => {
    test("ไม่นับ: ดูกี่ครั้งก็ไม่เปลี่ยนสถานะ", () => {
        const limiter = new FixedWindowRateLimiter({ windowMs: 1000, max: 2 });
        for (let i = 0; i < 10; i++) assert.equal(limiter.peek("k", T0).allowed, true);
        assert.equal(limiter.size, 0);
    });

    test("แบบตัวนับความล้มเหลว: พลาดครบ max แล้ว peek บล็อก (ครั้งที่ max+1 ถูกปฏิเสธก่อนตรวจ)", () => {
        const limiter = new FixedWindowRateLimiter({ windowMs: 1000, max: 3 });
        for (let i = 0; i < 3; i++) {
            assert.equal(limiter.peek("ip", T0).allowed, true, `ครั้งที่ ${i + 1} ต้องได้ตรวจ`);
            limiter.hit("ip", T0);
        }
        assert.equal(limiter.peek("ip", T0).allowed, false);
        assert.equal(limiter.peek("ip", T0 + 1000).allowed, true); // หมดหน้าต่างแล้วปลดบล็อก
    });
});

describe("FixedWindowRateLimiter: ล้าง/จำกัดหน่วยความจำ", () => {
    test("reset และ clear", () => {
        const limiter = new FixedWindowRateLimiter({ windowMs: 1000, max: 1 });
        limiter.hit("a", T0);
        limiter.hit("b", T0);
        limiter.reset("a");
        assert.equal(limiter.hit("a", T0).allowed, true);
        limiter.clear();
        assert.equal(limiter.size, 0);
    });

    test("เกิน maxKeys: ล้างตัวที่หมดอายุก่อน แล้วทิ้งตัวที่เก่าสุด ไม่โตไม่จำกัด", () => {
        const limiter = new FixedWindowRateLimiter({ windowMs: 1000, max: 5, maxKeys: 3 });
        limiter.hit("old1", T0);
        limiter.hit("old2", T0);
        limiter.hit("fresh", T0 + 900);
        limiter.hit("new", T0 + 1500); // old1/old2 หมดอายุแล้วถูกล้าง
        assert.equal(limiter.size, 2);
        for (let i = 0; i < 20; i++) limiter.hit(`flood${i}`, T0 + 1500);
        assert.ok(limiter.size <= 3);
    });
});
