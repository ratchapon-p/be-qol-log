import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { parseKcalCapture } from "./kcalCapture.util";

const opts = { now: new Date("2026-12-10T05:00:00Z"), timezone: "Asia/Bangkok" };

// สรุปผลเป็นข้อความสั้นๆ ให้อ่านตารางง่าย
const summary = (text: string): string => {
    const result = parseKcalCapture(text, opts);
    if (result.kind === "none") return "none";
    if (result.kind === "ask") return `ask ${result.reason}${result.line ? ` L${result.line}` : ""}`;
    const day = (d: Date) => d.toISOString().slice(5, 10);
    return [
        ...result.estimates.map((e) => `ai${e.hasPrice ? "+price" : ""} ${e.description} ${day(e.eatenAt)}`),
        ...result.entries.map((e) => `${e.type} ${e.amountMinor / 100} ${e.title} ${day(e.occurredAt)}`),
        ...result.meals.map((m) => `meal ${m.kcal} ${m.name} ${day(m.eatenAt)}`),
    ].join(" | ");
};

const table = (cases: [string, string][]) => {
    for (const [input, expected] of cases) assert.equal(summary(input), expected, input);
};

describe("parseKcalCapture", () => {
    test("ราคา + แคล สลับลำดับได้", () => {
        table([
            ["ข้าวมันไก่ 50 600แคล", "expense 50 ข้าวมันไก่ 12-10 | meal 600 ข้าวมันไก่ 12-10"],
            ["ข้าวมันไก่ 50 600 kcal", "expense 50 ข้าวมันไก่ 12-10 | meal 600 ข้าวมันไก่ 12-10"],
            ["ข้าวมันไก่ 600แคล 50", "expense 50 ข้าวมันไก่ 12-10 | meal 600 ข้าวมันไก่ 12-10"],
            ["ข้าว 50 บาท 1,200 แคลอรี่", "expense 50 ข้าว 12-10 | meal 1200 ข้าว 12-10"],
        ]);
    });

    test("แคลอย่างเดียว = ไม่มีรายจ่าย (เดิม 600 ถูกบันทึกเป็นเงิน)", () => {
        table([
            ["ข้าวมันไก่ 600 แคล", "meal 600 ข้าวมันไก่ 12-10"],
            ["ข้าวมันไก่600kcal", "meal 600 ข้าวมันไก่ 12-10"],
            ["7-11 แซนวิช 300แคล", "meal 300 7-11 แซนวิช 12-10"],
        ]);
    });

    test("วันที่ย้อนหลังใช้กฎเดียวกับรายการเงิน", () => {
        table([
            ["เมื่อวาน ข้าว 80 500แคล", "expense 80 ข้าว 12-09 | meal 500 ข้าว 12-09"],
            ["เมื่อวาน ข้าว 500แคล", "meal 500 ข้าว 12-09"],
            ["ข้าว 500แคล 8/12", "meal 500 ข้าว 12-08"],
        ]);
    });

    test("เลข+ลักษณนามคือจำนวน ไม่ใช่ราคา", () => {
        table([
            ["ข้าว 2 จาน 1200แคล", "meal 1200 ข้าว 2 จาน 12-10"],
            ["ข้าว 2 จาน 100 1200แคล", "expense 100 ข้าว 2 จาน 12-10 | meal 1200 ข้าว 2 จาน 12-10"],
            ["นม 200 มล 30 120แคล", "expense 30 นม 200 มล 12-10 | meal 120 นม 200 มล 12-10"],
        ]);
    });

    test("บอกเป็นปริมาณ = ให้ประเมิน ไม่ใช่เงิน", () => {
        table([
            ["ข้าว 2 ถ้วย", "ai ข้าว 2 ถ้วย 12-10"],
            ["อกไก่ 150 กรัม", "ai อกไก่ 150 กรัม 12-10"],
            ["ข้าว 2 ถ้วยครึ่ง", "ai ข้าว 2 ถ้วยครึ่ง 12-10"],
            ["ข้าวมันไก่ครึ่งจาน", "ai ข้าวมันไก่ครึ่งจาน 12-10"],
            ["1/2 ถ้วย ข้าวโอ๊ต", "ai 1/2 ถ้วย ข้าวโอ๊ต 12-10"],
            ["เมื่อวาน ลูกชิ้น 3 ไม้", "ai ลูกชิ้น 3 ไม้ 12-09"],
            ["ข้าว 2 ถ้วย 40", "ai+price ข้าว 2 ถ้วย 12-10 | expense 40 ข้าว 2 ถ้วย 12-10"],
            ["ส้มตำ 1 ถุง 35 บาท", "ai+price ส้มตำ 1 ถุง 12-10 | expense 35 ส้มตำ 1 ถุง 12-10"],
            ["+ ขายข้าว 10 กล่อง 500", "income 500 ขายข้าว 10 กล่อง 12-10"],
        ]);
    });

    test("หน่วยที่ไม่จบคำหรืออยู่หน้าตัวเลข ยังเป็นราคาตามเดิม", () => {
        for (const text of ["ข้าว 50 ลูกชิ้น", "ซื้อแก้ว 120", "ถุง 5", "ค่าน้ำ 200"]) {
            assert.equal(summary(text), "none", text);
        }
    });

    test("หลายบรรทัดปนกันได้ พังบรรทัดใดไม่บันทึกเลย", () => {
        table([
            ["กาแฟ 65 120แคล\nแท็กซี่ 90", "expense 65 กาแฟ 12-10 | expense 90 แท็กซี่ 12-10 | meal 120 กาแฟ 12-10"],
            ["กาแฟ 65 120แคล\nแท็กซี่", "ask no_amount L2"],
        ]);
    });

    test("กำกวม = ถามกลับ", () => {
        table([
            ["ข้าว 50 แคล 600", "ask kcal_order"],
            ["ข้าว แคล 600", "ask kcal_order"],
            ["ข้าว 600 แคล 50", "ask kcal_order"],
            ["ข้าว 100แคล 200แคล", "ask kcal_many"],
            ["600แคล", "ask kcal_no_name"],
            ["ข้าว 99999แคล", "ask kcal_too_large"],
            ["+ ขายขนม 100 300แคล", "ask kcal_income"],
            ["ข้าว 50 60 600แคล", "ask ambiguous_numbers"],
        ]);
    });

    test("ข้อความที่ไม่มีหน่วยแคลไม่ถูกแตะ", () => {
        for (const text of ["กาแฟ 65", "แคลเซียม 500", "นมแคลต่ำ 20", "local 5", "ค่าแคลคูลัส 300", "/eat ข้าว 600 kcal"]) {
            assert.equal(summary(text), "none", text);
        }
    });
});
