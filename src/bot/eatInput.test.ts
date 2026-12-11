import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { decodeCallback, encodeCallback } from "./callbackData";
import { parseEatText, parseKcalReply } from "./eatInput";

describe("parseEatText", () => {
    const manual = (text: string, items: { name: string; kcal: number }[]) =>
        assert.deepEqual(parseEatText(text), { kind: "manual", items }, text);

    test("กรอกเอง: เลขท้าย มีหรือไม่มีหน่วย มีจุลภาค ติดกับชื่อ", () => {
        manual("ข้าวมันไก่ 600", [{ name: "ข้าวมันไก่", kcal: 600 }]);
        manual("ข้าวมันไก่ 600 kcal", [{ name: "ข้าวมันไก่", kcal: 600 }]);
        manual("ข้าวมันไก่600แคลอรี่", [{ name: "ข้าวมันไก่", kcal: 600 }]);
        manual("บุฟเฟต์ 1,200 แคล", [{ name: "บุฟเฟต์", kcal: 1200 }]);
        manual("7-11 แซนวิช 300", [{ name: "7-11 แซนวิช", kcal: 300 }]);
        manual("น้ำเปล่า 0 kcal", [{ name: "น้ำเปล่า", kcal: 0 }]);
        manual("ชาเขียว 99.5 kcal", [{ name: "ชาเขียว", kcal: 99 }]);
        manual("ข้าว 300\n  ไข่ดาว 90  ", [
            { name: "ข้าว", kcal: 300 },
            { name: "ไข่ดาว", kcal: 90 },
        ]);
    });

    test("ไม่มีตัวเลขท้าย = ให้ AI ประเมิน", () => {
        for (const text of ["ข้าวมันไก่ครึ่งจาน", "ไข่ต้ม 2 ฟอง", "ข้าว 2 ทัพพี กับแกง"]) {
            assert.deepEqual(parseEatText(text), { kind: "estimate", description: text }, text);
        }
    });

    test("ไม่แน่ใจ = ถามกลับ", () => {
        const ask = (text: string, reason: string) => assert.deepEqual(parseEatText(text), { kind: "ask", reason }, text);
        ask("ไข่ต้ม 2", "small_number");
        ask("600", "no_name");
        ask("600 kcal", "no_name");
        ask("ข้าว 99999", "too_large");
        ask("ข้าว 300\nแกงเขียวหวาน", "mixed");
        ask(Array(21).fill("ข้าว 100").join("\n"), "too_many_items");
        ask("ก".repeat(501), "name_too_long");
    });

    test("ว่าง = วิธีใช้", () => {
        assert.deepEqual(parseEatText("  \n "), { kind: "help" });
    });
});

describe("parseKcalReply", () => {
    test("รับเฉพาะยอดล้วน", () => {
        assert.equal(parseKcalReply("450"), 450);
        assert.equal(parseKcalReply(" 1,200 kcal "), 1200);
        assert.equal(parseKcalReply("0"), 0);
        for (const bad of ["ข้าว 450", "-5", "450 บาท", "99999", ""]) assert.equal(parseKcalReply(bad), null, bad);
    });
});

describe("callback ของมื้ออาหาร", () => {
    test("encode/decode ไปกลับได้และไม่ชนกับของรายการเงิน", () => {
        const mealId = "0123456789abcdef01234567";
        for (const kind of ["mealConfirm", "mealEdit", "mealDelete", "mealRestore"] as const) {
            const data = encodeCallback({ kind, mealId });
            assert.ok(Buffer.byteLength(data) <= 64);
            assert.deepEqual(decodeCallback(data), { kind, mealId });
        }
        assert.deepEqual(decodeCallback(`d:${mealId}`), { kind: "delete", entryId: mealId });
        assert.equal(decodeCallback(`k:${mealId}:${mealId}`), null);
        assert.equal(decodeCallback("k:nope"), null);
    });
});
