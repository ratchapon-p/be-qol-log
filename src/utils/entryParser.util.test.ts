import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { MAX_AMOUNT_MINOR } from "../interfaces/entry.interface";
import { IParsedEntry, ParseAskReason, ParseResult } from "../interfaces/parser.interface";
import { MAX_ITEMS_PER_MESSAGE, MAX_TITLE_LENGTH, parseMessage } from "./entryParser.util";

const NOW = new Date("2026-12-09T05:00:00.000Z");
const OPTIONS = { now: NOW, timezone: "Asia/Bangkok" };

function parse(text: string): ParseResult {
    return parseMessage(text, OPTIONS);
}

function expectItems(text: string): IParsedEntry[] {
    const result = parse(text);
    assert.equal(result.status, "ok", `"${text}" ควร parse ได้ แต่ได้ ${JSON.stringify(result)}`);
    return result.status === "ok" ? result.items : [];
}

// line ไม่ระบุ = บรรทัดที่ 1 (ยกเว้น empty/too_many_items ที่เป็นเรื่องของทั้งข้อความ จึงไม่มี line)
function expectAsk(text: string, reason: ParseAskReason, line?: number): void {
    const wholeText = reason === "empty" || reason === "too_many_items";
    const expectedLine = line ?? (wholeText ? undefined : 1);
    const expected = expectedLine === undefined ? { status: "ask", reason } : { status: "ask", reason, line: expectedLine };
    assert.deepEqual(parse(text), expected, `ข้อความ: ${JSON.stringify(text)}`);
}

describe("parseMessage: รูปแบบ <ชื่อ> <ยอด> (FR-CAP-01)", () => {
    // [ข้อความ, ชื่อ, สตางค์]
    const cases: [string, string, number][] = [
        ["กาแฟ 65", "กาแฟ", 6500],
        ["กาแฟ65", "กาแฟ", 6500],
        ["  กาแฟ    65  ", "กาแฟ", 6500],
        ["กาแฟ 65 บาท", "กาแฟ", 6500],
        ["กาแฟ 65บาท", "กาแฟ", 6500],
        ["กาแฟ 65฿", "กาแฟ", 6500],
        ["฿65 กาแฟ", "กาแฟ", 6500],
        ["กาแฟ 65 บ.", "กาแฟ", 6500],
        ["กาแฟ 65บ", "กาแฟ", 6500],
        // "บ" ต้องตัดเฉพาะเมื่อเป็นหน่วยบาท ไม่ตัดต้นคำ "บ้าน"
        ["ค่า 65 บ้าน", "ค่า บ้าน", 6500],
        ["กาแฟ 65 THB", "กาแฟ", 6500],
        ["กาแฟ 65 baht", "กาแฟ", 6500],
        ["65 กาแฟ", "กาแฟ", 6500],
        ["กาแฟ: 65", "กาแฟ", 6500],
        ["ข้าว - 80", "ข้าว", 8000],
        ["กาแฟ ๖๕", "กาแฟ", 6500],
        ["กาแฟ ６５", "กาแฟ", 6500],
        ["กาแฟ 65.50", "กาแฟ", 6550],
        ["กาแฟ 65.5", "กาแฟ", 6550],
        ["กาแฟ 65.05", "กาแฟ", 6505],
        ["กาแฟ 65.0", "กาแฟ", 6500],
        ["ข้าว 1,200", "ข้าว", 120000],
        ["ข้าว 1,200.75", "ข้าว", 120075],
        ["ข้าว 0.01", "ข้าว", 1],
        ["ข้าว 0.5", "ข้าว", 50],
        // float: 1.15 * 100 = 114.99999999999999 ถ้าคำนวณผิดวิธี
        ["ข้าว 1.15", "ข้าว", 115],
        ["ข้าว 0.1", "ข้าว", 10],
        ["ข้าว 12345678", "ข้าว", 1234567800],
        // ชื่อที่มีตัวเลข/ขีดต้องไม่ถูกตีเป็นยอด
        ["7-11 ข้าว 50", "7-11 ข้าว", 5000],
        ["ข้าว 7-11 50", "ข้าว 7-11", 5000],
        ["7-11 50", "7-11", 5000],
        ["☕ 65", "☕", 6500],
        ["coffee 65", "coffee", 6500],
    ];
    for (const [text, title, amountMinor] of cases) {
        test(`"${text}" → ${title} ${amountMinor}`, () => {
            const items = expectItems(text);
            assert.equal(items.length, 1);
            assert.equal(items[0].type, "expense");
            assert.equal(items[0].title, title);
            assert.equal(items[0].amountMinor, amountMinor);
        });
    }

    test("ไม่แตกสระอำ (ไม่ normalize แบบ NFKC) เพื่อให้ตรงกับ keyword ของหมวด", () => {
        const [item] = expectItems("ค่าน้ำ 300");
        assert.equal(item.title, "ค่าน้ำ");
        assert.ok(!item.title.includes("ํ"));
    });

    test("occurredAt = now (UTC) และเป็น Date คนละอ็อบเจ็กต์กับ now", () => {
        const [item] = expectItems("กาแฟ 65");
        assert.equal(item.occurredAt.getTime(), NOW.getTime());
        assert.notEqual(item.occurredAt, NOW);
    });

    test("ขอบเพดาน: เท่ากับ MAX_AMOUNT_MINOR ผ่าน เกินแม้ 1 สตางค์ต้อง ask", () => {
        assert.equal(expectItems("ข้าว 99999999.99")[0].amountMinor, MAX_AMOUNT_MINOR - 1);
        assert.equal(expectItems("ข้าว 100000000")[0].amountMinor, MAX_AMOUNT_MINOR);
        expectAsk("ข้าว 100000000.01", "amount_too_large");
        expectAsk("ข้าว 99999999999999999999", "amount_too_large");
    });

    test("ชื่อยาว: 200 ตัวอักษรผ่าน 201 ต้อง ask", () => {
        assert.equal(expectItems(`${"ก".repeat(MAX_TITLE_LENGTH)} 50`)[0].title.length, MAX_TITLE_LENGTH);
        expectAsk(`${"ก".repeat(MAX_TITLE_LENGTH + 1)} 50`, "title_too_long");
    });
});

describe("parseMessage: ต้อง ask แทนการเดา (FR-CAP-04)", () => {
    const cases: [string, ParseAskReason][] = [
        ["", "empty"],
        ["   \n \t ", "empty"],
        ["/undo", "command"],
        ["กาแฟ", "no_amount"],
        ["7-11 ข้าว", "no_amount"],
        ["65", "no_title"],
        ["65 บาท", "no_title"],
        ["฿65", "no_title"],
        ["... 65", "no_title"],
        ["ก๋วยเตี๋ยว 2 ชาม 60", "ambiguous_numbers"],
        ["14:30 กาแฟ 65", "ambiguous_numbers"],
        ["ไก่ 1/2 ตัว 120", "ambiguous_numbers"],
        ["กาแฟ 12,34", "invalid_amount"],
        ["1,2,3 กาแฟ", "invalid_amount"],
        ["กาแฟ 05", "invalid_amount"],
        ["กาแฟ 0", "amount_not_positive"],
        ["กาแฟ 0.00", "amount_not_positive"],
        ["กาแฟ -65", "amount_not_positive"],
        ["กาแฟ 1.234", "too_many_decimals"],
        ["- กาแฟ 65", "unsupported_syntax"],
        ["-65 กาแฟ", "unsupported_syntax"],
    ];
    for (const [text, reason] of cases) {
        test(`${JSON.stringify(text)} → ${reason}`, () => expectAsk(text, reason));
    }

});

describe("parseMessage: รายรับด้วย + (FR-CAP-02)", () => {
    // [ข้อความ, ชื่อ, สตางค์]
    const cases: [string, string, number][] = [
        ["+ เงินเดือน 30000", "เงินเดือน", 3000000],
        ["+เงินเดือน30000", "เงินเดือน", 3000000],
        ["+ 5,000 ขายของ", "ขายของ", 500000],
        ["＋ โบนัส 100.50", "โบนัส", 10050],
        ["  +   ฟรีแลนซ์ 1200 บาท", "ฟรีแลนซ์", 120000],
    ];
    for (const [text, title, amountMinor] of cases) {
        test(`"${text}" → income ${title} ${amountMinor}`, () => {
            const [item] = expectItems(text);
            assert.equal(item.type, "income");
            assert.equal(item.title, title);
            assert.equal(item.amountMinor, amountMinor);
            assert.equal(item.occurredAt.getTime(), NOW.getTime());
        });
    }

    test("+ กลางบรรทัดไม่ใช่รายรับ เป็นส่วนของชื่อ", () => {
        const [item] = expectItems("กาแฟ + ขนม 65");
        assert.equal(item.type, "expense");
        assert.equal(item.title, "กาแฟ + ขนม");
    });

    test("ปนรายจ่ายกับรายรับในข้อความเดียว", () => {
        assert.deepEqual(
            expectItems("กาแฟ 65\n+ เงินเดือน 30000").map((i) => i.type),
            ["expense", "income"],
        );
    });

    test("รายรับที่ผิดรูปแบบต้อง ask", () => {
        expectAsk("+", "no_amount");
        expectAsk("+ 30000", "no_title");
        expectAsk("+ เงินเดือน", "no_amount");
        expectAsk("++ เงินเดือน 30000", "unsupported_syntax");
        expectAsk("+ -50 โบนัส", "unsupported_syntax");
        expectAsk("+ โบนัส $5", "unsupported_currency");
        expectAsk("+ โบนัส 8k", "unsupported_amount_suffix");
        expectAsk("กาแฟ 65\n+ โทร 0812345678", "looks_like_phone", 2);
    });
});

describe("parseMessage: วันที่ย้อนหลัง (FR-CAP-02)", () => {
    // NOW = 12:00 น. วันที่ 9 ธ.ค. 2026 เวลาไทย; ย้อนหลังต้องได้ 12:00 น. เวลาไทย = 05:00Z
    const cases: [string, string][] = [
        ["เมื่อวาน ข้าว 80", "2026-12-08T05:00:00.000Z"],
        ["ข้าว 80 เมื่อวาน", "2026-12-08T05:00:00.000Z"],
        ["วานนี้ ข้าว 80", "2026-12-08T05:00:00.000Z"],
        ["เมื่อวานนี้ ข้าว 80", "2026-12-08T05:00:00.000Z"],
        ["ข้าว เมื่อวาน 80", "2026-12-08T05:00:00.000Z"],
        ["เมื่อวานซืน ข้าว 80", "2026-12-07T05:00:00.000Z"],
        ["2 วันก่อน ข้าว 80", "2026-12-07T05:00:00.000Z"],
        ["ข้าว 80 เมื่อ 3 วันก่อน", "2026-12-06T05:00:00.000Z"],
        ["ข้าว 80 เมื่อ3วันก่อน", "2026-12-06T05:00:00.000Z"],
        ["ข้าว 80 5 วันที่แล้ว", "2026-12-04T05:00:00.000Z"],
        ["ข้าว 80 ๒ วันก่อน", "2026-12-07T05:00:00.000Z"],
        ["10 วันก่อน ข้าว 80", "2026-11-29T05:00:00.000Z"],
        ["8/12 ข้าว 80", "2026-12-08T05:00:00.000Z"],
        ["ข้าว 80 8/12", "2026-12-08T05:00:00.000Z"],
        ["08/12 ข้าว 80", "2026-12-08T05:00:00.000Z"],
        ["8/12/2026 ข้าว 80", "2026-12-08T05:00:00.000Z"],
        ["8/12/2569 ข้าว 80", "2026-12-08T05:00:00.000Z"], // พ.ศ.
        ["1/1/2026 ข้าว 80", "2026-01-01T05:00:00.000Z"],
        ["29/2/2024 ข้าว 80", "2024-02-29T05:00:00.000Z"],
        ["31/12/2025 ข้าว 80", "2025-12-31T05:00:00.000Z"],
    ];
    for (const [text, iso] of cases) {
        test(`${JSON.stringify(text)} → ${iso}`, () => {
            const items = expectItems(text);
            assert.equal(items.length, 1);
            assert.equal(items[0].title, "ข้าว");
            assert.equal(items[0].amountMinor, 8000);
            assert.equal(items[0].occurredAt.toISOString(), iso);
        });
    }

    test("วันนี้ (พิมพ์ชัดหรือเป็นวันที่ของวันนี้) = เวลา now ไม่ใช่ 12:00", () => {
        for (const text of ["วันนี้ ข้าว 80", "ข้าว 80 วันนี้", "9/12 ข้าว 80", "9/12/2569 ข้าว 80"]) {
            assert.equal(expectItems(text)[0].occurredAt.getTime(), NOW.getTime(), text);
        }
    });

    test("ใช้ได้กับรายรับ และแต่ละบรรทัดมีวันที่ของตัวเอง", () => {
        const items = expectItems("+ เมื่อวาน เงินเดือน 30000\nเมื่อวานซืน ข้าว 80\nกาแฟ 65");
        assert.deepEqual(
            items.map((i) => [i.type, i.title, i.occurredAt.toISOString()]),
            [
                ["income", "เงินเดือน", "2026-12-08T05:00:00.000Z"],
                ["expense", "ข้าว", "2026-12-07T05:00:00.000Z"],
                ["expense", "กาแฟ", NOW.toISOString()],
            ],
        );
    });

    test("ข้ามรอบเที่ยงคืน: 00:30 เวลาไทยของวันที่ 9 (= 17:30Z ของวันที่ 8) 'เมื่อวาน' ต้องเป็นวันที่ 8 ตามเวลาไทย", () => {
        const now = new Date("2026-12-08T17:30:00.000Z");
        const bangkok = parseMessage("เมื่อวาน ข้าว 80", { now, timezone: "Asia/Bangkok" });
        const utc = parseMessage("เมื่อวาน ข้าว 80", { now, timezone: "UTC" });
        assert.equal(bangkok.status === "ok" && bangkok.items[0].occurredAt.toISOString(), "2026-12-08T05:00:00.000Z");
        // ถ้าผู้ใช้อยู่ UTC วันนี้คือวันที่ 8 เมื่อวานจึงเป็นวันที่ 7
        assert.equal(utc.status === "ok" && utc.items[0].occurredAt.toISOString(), "2026-12-07T12:00:00.000Z");
    });

    test("8/12 ตอน 00:30 เวลาไทยวันที่ 9 = เมื่อวาน (12:00) แต่ผู้ใช้ UTC = วันนี้ (now)", () => {
        const now = new Date("2026-12-08T17:30:00.000Z");
        const bangkok = parseMessage("8/12 ข้าว 80", { now, timezone: "Asia/Bangkok" });
        const utc = parseMessage("8/12 ข้าว 80", { now, timezone: "UTC" });
        assert.equal(bangkok.status === "ok" && bangkok.items[0].occurredAt.toISOString(), "2026-12-08T05:00:00.000Z");
        assert.equal(utc.status === "ok" && utc.items[0].occurredAt.toISOString(), now.toISOString());
    });

    test("วันที่ไม่ระบุปีใช้ปีปัจจุบันตามเขตเวลาผู้ใช้", () => {
        // 1 ม.ค. 2027 00:30 เวลาไทย = 31 ธ.ค. 2026 17:30Z
        const now = new Date("2026-12-31T17:30:00.000Z");
        // คนไทย: ปีนี้คือ 2027 → 31/12 เป็นอนาคต ถามกลับ (ไม่เดาว่าหมายถึงปีที่แล้ว)
        assert.deepEqual(parseMessage("31/12 ข้าว 80", { now, timezone: "Asia/Bangkok" }), { status: "ask", reason: "future_date", line: 1 });
        // ระบุปีชัดเจนก็ย้อนหลังได้
        const explicit = parseMessage("31/12/2569 ข้าว 80", { now, timezone: "Asia/Bangkok" });
        assert.equal(explicit.status === "ok" && explicit.items[0].occurredAt.toISOString(), "2026-12-31T05:00:00.000Z");
        // คน UTC: ปีนี้ยังเป็น 2026 และ 31/12 คือวันนี้ → now
        const utc = parseMessage("31/12 ข้าว 80", { now, timezone: "UTC" });
        assert.equal(utc.status === "ok" && utc.items[0].occurredAt.toISOString(), now.toISOString());
    });

    test("ไม่แปลงเศษส่วนกลางข้อความเป็นวันที่ (ต้องอยู่ต้นหรือท้ายบรรทัดเท่านั้น)", () => {
        expectAsk("ไก่ 1/2 ตัว 120", "ambiguous_numbers");
        expectAsk("ไก่ 1/2 120 ตัว", "ambiguous_numbers");
    });

    describe("ต้อง ask", () => {
        const asks: [string, ParseAskReason][] = [
            // อนาคต
            ["พรุ่งนี้ ข้าว 80", "future_date"],
            ["มะรืนนี้ ข้าว 80", "future_date"],
            ["10/12 ข้าว 80", "future_date"],
            ["25/12 ข้าว 80", "future_date"], // ไม่ระบุปี = ปีนี้ จึงเป็นอนาคต ไม่เดาว่าปีที่แล้ว
            ["10/12/2026 ข้าว 80", "future_date"],
            ["1/1/2570 ข้าว 80", "future_date"],
            ["1/1/2600 ข้าว 80", "future_date"],
            // ปีสองหลัก
            ["12/5/69 ข้าว 80", "ambiguous_year"],
            ["12/5/26 ข้าว 80", "ambiguous_year"],
            // วันที่ไม่มีจริง / ปีนอกช่วง
            ["31/2 ข้าว 80", "invalid_date"],
            ["29/2/2026 ข้าว 80", "invalid_date"],
            ["32/1 ข้าว 80", "invalid_date"],
            ["1/13 ข้าว 80", "invalid_date"],
            ["0/5 ข้าว 80", "invalid_date"],
            ["1/1/1999 ข้าว 80", "invalid_date"],
            ["1/1/3000 ข้าว 80", "invalid_date"],
            ["1/1/202 ข้าว 80", "invalid_date"],
            ["1/1/20260 ข้าว 80", "invalid_date"],
            ["0 วันก่อน ข้าว 80", "invalid_date"],
            ["366 วันก่อน ข้าว 80", "invalid_date"],
            // ระบุวันที่หลายแบบ
            ["เมื่อวาน 8/12 ข้าว 80", "conflicting_dates"],
            ["เมื่อวาน วันนี้ ข้าว 80", "conflicting_dates"],
            ["8/12 ข้าว 80 7/12", "conflicting_dates"],
            ["เมื่อวาน 2 วันก่อน ข้าว 80", "conflicting_dates"],
            // วันที่ถูกแต่รายการไม่ครบ ยังต้อง ask ด้วยเหตุผลของรายการ
            ["เมื่อวาน ข้าว", "no_amount"],
            ["ข้าว 12/5", "no_amount"],
            ["เมื่อวาน 80", "no_title"],
            // "+" ที่ไม่ได้อยู่ต้นบรรทัดหลังตัดวันที่ออก ไม่ถือเป็นรายรับ
            ["เมื่อวาน + เงินเดือน 30000", "unsupported_syntax"],
        ];
        for (const [text, reason] of asks) {
            test(`${JSON.stringify(text)} → ${reason}`, () => expectAsk(text, reason));
        }

        test("พังบรรทัดไหนถามทั้งข้อความ พร้อมเลขบรรทัด", () => {
            expectAsk("กาแฟ 65\n10/12 ข้าว 80", "future_date", 2);
            expectAsk("เมื่อวาน ข้าว 80\n\n31/2 กาแฟ 65", "invalid_date", 3);
        });
    });
});

describe("parseMessage: เบอร์โทรต้องไม่ถูกอ่านเป็นยอดเงิน", () => {
    const phones = [
        "0812345678", // มือถือ 10 หลัก
        "081-234-5678",
        "021234567", // เบอร์บ้าน 9 หลัก (ต่ำกว่าเพดาน จึงหลุดเป็นยอดได้ถ้าไม่มีกฎนี้)
        "02-123-4567",
        "0-2123-4567",
        "053123456", // ต่างจังหวัด 9 หลัก
        "053-123-456",
        "+66812345678",
        "66812345678",
        "+66-81-234-5678",
    ];
    for (const phone of phones) {
        test(`โทร ${phone}`, () => expectAsk(`โทร ${phone}`, "looks_like_phone"));
    }

    test("เบอร์โทรปนกับยอดเงินในบรรทัดเดียวก็ต้อง ask", () => {
        expectAsk("ข้าว 50 โทร 0812345678", "looks_like_phone");
    });

    test("เบอร์โทรที่มีแต่เบอร์ (ไม่มียอดอื่น) ก็ ask", () => {
        expectAsk("0812345678", "looks_like_phone");
    });
});

describe("parseMessage: สกุลเงินอื่นต้องไม่ถูกตีเป็นบาท", () => {
    for (const text of ["กาแฟ $5", "coffee 5 USD", "coffee 5usd", "USD 5 coffee", "€5 กาแฟ", "กาแฟ 5 ดอลลาร์", "ตั๋ว 3000 เยน", "ข้าว 10 หยวน", "กาแฟ £3"]) {
        test(JSON.stringify(text), () => expectAsk(text, "unsupported_currency"));
    }
});

describe("parseMessage: ตัวคูณและ % ต้อง ask (ไม่ทำ k/พัน)", () => {
    for (const text of ["ค่าเช่า 8k", "ค่าเช่า 8K", "ค่าเช่า 8 k", "ค่าเช่า 8 พัน", "เงิน 2 หมื่น", "รถ 3 แสน", "บ้าน 2 ล้าน", "ลด 10%"]) {
        test(JSON.stringify(text), () => expectAsk(text, "unsupported_amount_suffix"));
    }
});

describe("parseMessage: หลายบรรทัด", () => {
    test("แยกตามบรรทัด ข้ามบรรทัดว่าง และรองรับ CRLF", () => {
        const items = expectItems("กาแฟ 65\r\n\r\nข้าว 80\n  น้ำ 10  ");
        assert.deepEqual(
            items.map((i) => [i.title, i.amountMinor]),
            [
                ["กาแฟ", 6500],
                ["ข้าว", 8000],
                ["น้ำ", 1000],
            ],
        );
    });

    test("บรรทัดใดพัง → ask ทั้งข้อความ พร้อมเลขบรรทัด (นับบรรทัดว่าง) ไม่คืนรายการบางส่วน", () => {
        expectAsk("กาแฟ 65\nข้าว\nน้ำ 10", "no_amount", 2);
        expectAsk("กาแฟ 65\n\nข้าว 80\nโทร 0812345678", "looks_like_phone", 4);
        expectAsk("กาแฟ 65\n/undo", "command", 2);
    });

    test("พังหลายบรรทัด รายงานบรรทัดแรกที่พัง", () => {
        expectAsk("กาแฟ\nข้าว 2 3", "no_amount", 1);
    });

    test(`เกิน ${MAX_ITEMS_PER_MESSAGE} บรรทัด → too_many_items`, () => {
        const lines = (n: number) => Array.from({ length: n }, (_, i) => `ของ ${i + 1}`).join("\n");
        assert.equal(expectItems(lines(MAX_ITEMS_PER_MESSAGE)).length, MAX_ITEMS_PER_MESSAGE);
        expectAsk(lines(MAX_ITEMS_PER_MESSAGE + 1), "too_many_items");
    });
});

describe("parseMessage: ความทนทาน", () => {
    test("ข้อความขยะไม่ throw", () => {
        for (const text of ["🙂", "!!!", "...", "\u0000", "💸💸 65", "\u200B\u200B", "٣٤٥ coffee", "1e5 กาแฟ", "NaN", "Infinity 5", "กาแฟ 65 \u0000"]) {
            assert.doesNotThrow(() => parse(text), JSON.stringify(text));
        }
    });

    test("fuzz: ผลที่ ok ต้องรักษา invariant ของ entry เสมอ", () => {
        const pieces = ["กาแฟ", "ข้าว", " ", " ", "65", "1,200", ".", "-", "+", "/", "\n", "฿", "k", "$", "0", "7-11", "081-234-5678", "๕", "99999999999", "x", "เมื่อวาน", "วันนี้", "พรุ่งนี้", "3 วันก่อน", "8/12", "10/12", "8/12/2569", "12/5/69"];
        let seed = 42;
        const next = () => {
            seed = (seed * 1664525 + 1013904223) % 4294967296;
            return seed / 4294967296;
        };
        for (let i = 0; i < 3000; i++) {
            const length = 1 + Math.floor(next() * 8);
            let text = "";
            for (let j = 0; j < length; j++) text += pieces[Math.floor(next() * pieces.length)];
            const result = parse(text);
            if (result.status !== "ok") continue;
            assert.ok(result.items.length >= 1 && result.items.length <= MAX_ITEMS_PER_MESSAGE, JSON.stringify(text));
            for (const item of result.items) {
                assert.ok(Number.isInteger(item.amountMinor), JSON.stringify(text));
                assert.ok(item.amountMinor >= 1 && item.amountMinor <= MAX_AMOUNT_MINOR, JSON.stringify(text));
                assert.ok(item.title.length > 0 && item.title.length <= MAX_TITLE_LENGTH, JSON.stringify(text));
                assert.ok(["expense", "income"].includes(item.type), JSON.stringify(text));
                // ไม่มีทางได้เวลาในอนาคต
                assert.ok(item.occurredAt.getTime() <= NOW.getTime(), JSON.stringify(text));
            }
        }
    });
});
