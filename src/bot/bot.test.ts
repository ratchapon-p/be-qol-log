import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { PARSE_ASK_REASONS } from "../interfaces/parser.interface";
import { ICategoryDto } from "../services/category.service";
import { IEntryDto } from "../services/entry.service";
import { ISummaryRange } from "../services/summary.service";
import { parseAmountReply } from "./amountReply";
import { redactSecrets } from "./bot";
import { decodeCallback, encodeCallback } from "./callbackData";
import {
    askReasonText,
    formatAmountReplyAsk,
    formatAsk,
    formatBatchConfirmation,
    formatEntryConfirmation,
    formatMoney,
    formatSummary,
    isUncertainCategory,
    summaryTitle,
    truncate,
} from "./format";
import { PendingEdits } from "./pendingEdits";
import { parseTelegramSettings } from "./settings";

const ID = "6b191edbd55c8e48f46434e4";
const CAT = "6b191edbd55c8e48f46434ea";

describe("callback data", () => {
    test("encode/decode ครบทุกชนิดและไม่เกิน 64 ไบต์", () => {
        for (const kind of ["delete", "restore", "chooseCategory", "editAmount", "cancel", "deleteFromBatch"] as const) {
            const data = encodeCallback({ kind, entryId: ID });
            assert.deepEqual(decodeCallback(data), { kind, entryId: ID });
            assert.ok(Buffer.byteLength(data) <= 64);
        }
        const set = encodeCallback({ kind: "setCategory", entryId: ID, categoryId: CAT });
        assert.deepEqual(decodeCallback(set), { kind: "setCategory", entryId: ID, categoryId: CAT });
        assert.ok(Buffer.byteLength(set) <= 64, set);
    });

    test("รูปแบบผิดทุกแบบ = null", () => {
        for (const bad of [
            "",
            "d",
            "d:",
            "d:xyz",
            `d:${ID.toUpperCase()}`,
            `q:${ID}`,
            `d:${ID}:extra`,
            `s:${ID}`,
            `s:${ID}:nothex`,
            `s:${ID}:${CAT}:more`,
            `d:${ID}0`,
            `d:${ID.slice(1)}`,
        ]) {
            assert.equal(decodeCallback(bad), null, bad);
        }
    });
});

describe("formatMoney", () => {
    test("หน่วยสตางค์ → บาท มีคอมมาและทศนิยมเมื่อจำเป็น", () => {
        assert.equal(formatMoney(6500), "65");
        assert.equal(formatMoney(6550), "65.50");
        assert.equal(formatMoney(5), "0.05");
        assert.equal(formatMoney(100), "1");
        assert.equal(formatMoney(125000), "1,250");
        assert.equal(formatMoney(100_000_000_00), "100,000,000");
        assert.equal(formatMoney(-125050), "-1,250.50");
        assert.equal(formatMoney(0), "0");
    });
});

describe("formatAsk", () => {
    test("มีข้อความไทยครบทุกรหัสเหตุผลของ parser", () => {
        for (const reason of PARSE_ASK_REASONS) {
            assert.ok(askReasonText(reason).length > 0, reason);
        }
    });

    test("บอกเลขบรรทัด เหตุผล และว่ายังไม่ได้บันทึกอะไร", () => {
        const text = formatAsk("no_amount", 2);
        assert.match(text, /บรรทัดที่ 2/);
        assert.match(text, /ไม่เจอจำนวนเงิน/);
        assert.match(text, /ยังไม่ได้บันทึกอะไรเลย/);
        assert.match(text, /กาแฟ 65/);
    });

    test("คำสั่งที่ไม่รู้จักชี้ไป /help ไม่ต้องมีตัวอย่าง", () => {
        const text = formatAsk("command");
        assert.match(text, /\/help/);
        assert.doesNotMatch(text, /ตัวอย่าง/);
    });

    test("ถามยอดตอนแก้ยอด", () => {
        assert.match(formatAmountReplyAsk("not_just_amount"), /จำนวนเงินอย่างเดียว/);
        assert.match(formatAmountReplyAsk("no_title"), /ไม่เจอจำนวนเงิน/);
        assert.match(formatAmountReplyAsk("looks_like_phone"), /เบอร์โทร/);
    });
});

const category = (over: Partial<ICategoryDto>): ICategoryDto => ({
    id: CAT,
    type: "expense",
    name: "อาหารและเครื่องดื่ม",
    keywords: [],
    icon: "🍜",
    sortOrder: 0,
    ...over,
});

const entry = (over: Partial<IEntryDto> = {}): IEntryDto => ({
    id: ID,
    type: "expense",
    amountMinor: 6500,
    currency: "THB",
    categoryId: CAT,
    title: "กาแฟ",
    tags: [],
    occurredAt: "2026-12-09T03:00:00.000Z",
    source: "telegram",
    attachments: [],
    createdAt: "2026-12-09T03:00:00.000Z",
    updatedAt: "2026-12-09T03:00:00.000Z",
    ...over,
});

const NOW = new Date("2026-12-09T03:00:00.000Z"); // 10:00 ที่กรุงเทพ
const opts = (categories: ICategoryDto[], uncertain = false) => ({ categories, timezone: "Asia/Bangkok", now: NOW, uncertain });

describe("formatEntryConfirmation", () => {
    test("รายจ่ายวันนี้: ไม่แสดงวันที่", () => {
        const text = formatEntryConfirmation(entry(), opts([category({})]));
        assert.equal(text, "✅ บันทึกรายจ่ายแล้ว\nกาแฟ · 65 บาท\n🍜 อาหารและเครื่องดื่ม");
    });

    test("รายรับมี + นำหน้ายอด", () => {
        const text = formatEntryConfirmation(entry({ type: "income", amountMinor: 3000000, title: "เงินเดือน" }), opts([category({ type: "income", name: "เงินเดือน" })]));
        assert.match(text, /^✅ บันทึกรายรับแล้ว\nเงินเดือน · \+30,000 บาท/);
    });

    test("ย้อนหลังแสดงวันที่ (ข้ามปีแสดง พ.ศ.)", () => {
        const yesterday = formatEntryConfirmation(entry({ occurredAt: "2026-12-08T05:00:00.000Z" }), opts([category({})]));
        assert.match(yesterday, /📅 8 ธ\.ค\.$/);
        const lastYear = formatEntryConfirmation(entry({ occurredAt: "2025-12-31T05:00:00.000Z" }), opts([category({})]));
        assert.match(lastYear, /📅 31 ธ\.ค\. 2568$/);
    });

    test("วันที่ตัดตามเขตเวลาผู้ใช้ (17:30 UTC = ตี 0:30 วันถัดไปที่กรุงเทพ)", () => {
        const text = formatEntryConfirmation(entry({ occurredAt: "2026-12-08T17:30:00.000Z" }), opts([category({})]));
        assert.doesNotMatch(text, /📅/);
    });

    test("ไม่แน่ใจหมวด: มีคำอธิบาย; ไม่มีหมวด: บอกว่ายังไม่มี", () => {
        assert.match(formatEntryConfirmation(entry(), opts([category({})], true)), /เดาหมวดไม่ออก/);
        assert.match(formatEntryConfirmation(entry({ categoryId: undefined }), opts([])), /ยังไม่มีหมวด/);
    });

    test("ชื่อยาวถูกตัด ไม่ล้นข้อความ", () => {
        const text = formatEntryConfirmation(entry({ title: "ก".repeat(200) }), opts([category({})]));
        assert.ok(text.length < 200);
        assert.match(text, /…/);
    });

    test("อักขระพิเศษของ markdown/html ผ่านไปตรงๆ (ส่งแบบข้อความธรรมดา)", () => {
        assert.match(formatEntryConfirmation(entry({ title: "<b>*_[x]" }), opts([category({})])), /<b>\*_\[x\] · 65/);
    });
});

describe("isUncertainCategory", () => {
    test("หมวดอื่นๆ หรือไม่มีหมวด = ไม่แน่ใจ; หมวดอื่น = แน่ใจ; note ไม่ถาม", () => {
        const other = category({ id: "a".repeat(24), name: "อื่นๆ" });
        assert.equal(isUncertainCategory(entry({ categoryId: other.id }), [other, category({})]), true);
        assert.equal(isUncertainCategory(entry({ categoryId: undefined }), [category({})]), true);
        assert.equal(isUncertainCategory(entry(), [other, category({})]), false);
        assert.equal(isUncertainCategory(entry({ type: "note", categoryId: undefined }), []), false);
    });
});

describe("formatBatchConfirmation", () => {
    test("เรียงเลขรายการ และติด ❓ ที่รายการที่หมวดไม่แน่ใจ", () => {
        const other = category({ id: "b".repeat(24), name: "อื่นๆ", icon: "📦" });
        const text = formatBatchConfirmation(
            [entry({ title: "ข้าว", amountMinor: 8000 }), entry({ id: "c".repeat(24), title: "สมุด", categoryId: other.id, amountMinor: 3000 })],
            opts([category({}), other]),
        );
        assert.equal(
            text,
            "✅ บันทึก 2 รายการแล้ว\n1. ข้าว · 80 บาท · 🍜 อาหารและเครื่องดื่ม\n2. สมุด · 30 บาท · 📦 อื่นๆ ❓",
        );
    });
});

const range = (over: Partial<ISummaryRange["totals"]>, byCategory: ISummaryRange["byCategory"] = []): ISummaryRange => ({
    from: "2026-12-08T17:00:00.000Z",
    to: "2026-12-09T17:00:00.000Z",
    totals: { expenseMinor: 0, incomeMinor: 0, netMinor: 0, expenseCount: 0, incomeCount: 0, ...over },
    byCategory,
    daily: [],
});

describe("formatSummary / summaryTitle", () => {
    const today = { year: 2026, month: 12, day: 9 };

    test("หัวข้อรายวัน/สัปดาห์/เดือน (ปี พ.ศ.)", () => {
        assert.equal(summaryTitle("today", today, { year: 2026, month: 12, day: 7 }), "📊 วันนี้ (9 ธ.ค.)");
        assert.equal(summaryTitle("week", today, { year: 2026, month: 12, day: 7 }), "📊 สัปดาห์นี้ (7 ธ.ค. – 9 ธ.ค.)");
        assert.equal(summaryTitle("month", today, { year: 2026, month: 12, day: 7 }), "📊 เดือนนี้ (ธ.ค. 2569)");
    });

    test("ไม่มีรายการ", () => {
        assert.equal(formatSummary("T", range({}), "THB"), "T\nยังไม่มีรายการ");
    });

    test("ยอดรวม + หมวดเรียงตามยอดมากไปน้อย ตัดที่ 5 อันดับ + เทียบเดือนก่อน", () => {
        const rows = Array.from({ length: 7 }, (_, i) => ({
            categoryId: String(i),
            name: `หมวด${i}`,
            icon: "📂",
            type: "expense" as const,
            totalMinor: (i + 1) * 1000,
            count: 1,
        }));
        const text = formatSummary(
            "T",
            range({ expenseMinor: 28000, expenseCount: 7, incomeMinor: 3000000, incomeCount: 1, netMinor: 2972000 }, [
                ...rows,
                { categoryId: "x", name: "เงินเดือน", icon: "💼", type: "income", totalMinor: 3000000, count: 1 },
            ]),
            "THB",
            150000,
        );
        assert.match(text, /รายจ่าย 280 บาท \(7 รายการ\)/);
        assert.match(text, /รายรับ 30,000 บาท \(1 รายการ\)/);
        assert.match(text, /สุทธิ \+29,720 บาท/);
        const lines = text.split("\n");
        const expenseStart = lines.indexOf("หมวดรายจ่าย");
        assert.equal(lines[expenseStart + 1], "📂 หมวด6  70 (1)");
        assert.equal(lines[expenseStart + 5], "📂 หมวด2  30 (1)");
        assert.ok(!text.includes("หมวด1 "), "ต้องตัดเหลือ 5 อันดับ");
        assert.match(text, /💼 เงินเดือน {2}30,000 \(1\)/);
        assert.match(text, /เดือนก่อนจ่ายไป 1,500 บาท/);
    });

    test("สุทธิติดลบไม่มี + และสกุลเงินอื่นแสดงรหัส", () => {
        const text = formatSummary("T", range({ expenseMinor: 5000, expenseCount: 1, netMinor: -5000 }), "USD");
        assert.match(text, /สุทธิ -50 USD/);
    });
});

describe("truncate", () => {
    test("นับเป็นตัวอักษรไม่ใช่ code unit (อีโมจิไม่ถูกตัดครึ่ง)", () => {
        assert.equal(truncate("😀😀😀😀", 3), "😀😀…");
        assert.equal(truncate("abc", 3), "abc");
    });
});

describe("PendingEdits", () => {
    test("เก็บ/อ่าน/ลบ แยกตาม chat และ message", () => {
        const p = new PendingEdits(1000, 10);
        p.set(1, 10, { entryId: ID, confirmMessageId: 5 }, 0);
        assert.deepEqual(p.get(1, 10, 1), { entryId: ID, confirmMessageId: 5 });
        assert.equal(p.get(2, 10, 1), undefined);
        assert.equal(p.get(1, 11, 1), undefined);
        p.delete(1, 10);
        assert.equal(p.get(1, 10, 1), undefined);
    });

    test("หมดอายุแล้วหายไป", () => {
        const p = new PendingEdits(1000, 10);
        p.set(1, 10, { entryId: ID }, 0);
        assert.ok(p.get(1, 10, 999));
        assert.equal(p.get(1, 10, 1000), undefined);
        assert.equal(p.size, 0);
    });

    test("เกินจำนวนสูงสุด ทิ้งตัวเก่าสุด", () => {
        const p = new PendingEdits(10_000, 3);
        for (let i = 0; i < 5; i++) p.set(1, i, { entryId: ID }, 0);
        assert.equal(p.size, 3);
        assert.equal(p.get(1, 0, 1), undefined);
        assert.ok(p.get(1, 4, 1));
    });
});

describe("parseAmountReply", () => {
    const now = new Date("2026-12-09T03:00:00.000Z");
    const parse = (text: string) => parseAmountReply(text, now, "Asia/Bangkok");

    test("ยอดล้วนๆ ในรูปแบบต่างๆ", () => {
        assert.deepEqual(parse("80"), { ok: true, amountMinor: 8000 });
        assert.deepEqual(parse("80 บาท"), { ok: true, amountMinor: 8000 });
        assert.deepEqual(parse("1,250.50"), { ok: true, amountMinor: 125050 });
        assert.deepEqual(parse("๘๐"), { ok: true, amountMinor: 8000 });
        assert.deepEqual(parse("  65  "), { ok: true, amountMinor: 6500 });
    });

    test("ใช้กฎเดียวกับ parser: ยอดไม่ถูกต้องถามกลับด้วยเหตุผลเดิม", () => {
        assert.deepEqual(parse("0"), { ok: false, reason: "amount_not_positive" });
        assert.deepEqual(parse("0812345678"), { ok: false, reason: "looks_like_phone" });
        assert.deepEqual(parse("5k"), { ok: false, reason: "unsupported_amount_suffix" });
        assert.deepEqual(parse("$5"), { ok: false, reason: "unsupported_currency" });
        assert.deepEqual(parse("1.234"), { ok: false, reason: "too_many_decimals" });
        assert.deepEqual(parse("99999999999"), { ok: false, reason: "amount_too_large" });
    });

    test("ไม่มียอด/มีอย่างอื่นปนมา ไม่ถูกกลืนเงียบๆ", () => {
        assert.equal(parse("กาแฟ").ok, false);
        assert.deepEqual(parse("เมื่อวาน 80"), { ok: false, reason: "not_just_amount" });
        assert.deepEqual(parse("ซอย 5"), { ok: false, reason: "not_just_amount" });
        assert.deepEqual(parse("80\n90"), { ok: false, reason: "not_just_amount" });
        assert.equal(parse("").ok, false);
    });
});

describe("parseTelegramSettings", () => {
    const TOKEN = "123456789:AAH_dev-token-0123456789abcdefghij";
    const SECRET = "s3cret_value-0123456789";

    test("ไม่มี webhook url = long polling", () => {
        assert.deepEqual(parseTelegramSettings({ botToken: TOKEN }), { mode: "polling", token: TOKEN });
        assert.deepEqual(parseTelegramSettings({ botToken: ` ${TOKEN} `, webhookUrl: "  ", webhookSecret: "" }), { mode: "polling", token: TOKEN });
    });

    test("webhook ต้องมี https + path + secret รูปแบบถูก", () => {
        const s = parseTelegramSettings({ botToken: TOKEN, webhookUrl: "https://bot.example.com/telegram/webhook", webhookSecret: SECRET });
        assert.deepEqual(s, {
            mode: "webhook",
            token: TOKEN,
            url: "https://bot.example.com/telegram/webhook",
            path: "/telegram/webhook",
            secret: SECRET,
        });
    });

    test("ค่าผิดทุกแบบ throw และข้อความไม่มี token/secret", () => {
        const bad: [Parameters<typeof parseTelegramSettings>[0], RegExp][] = [
            [{}, /TELEGRAM_BOT_TOKEN/],
            [{ botToken: "nope" }, /TELEGRAM_BOT_TOKEN/],
            [{ botToken: TOKEN, webhookSecret: SECRET }, /WEBHOOK_URL is empty/],
            [{ botToken: TOKEN, webhookUrl: "not a url", webhookSecret: SECRET }, /not a valid URL/],
            [{ botToken: TOKEN, webhookUrl: "http://x.example.com/hook", webhookSecret: SECRET }, /https/],
            [{ botToken: TOKEN, webhookUrl: "https://x.example.com/", webhookSecret: SECRET }, /path/],
            [{ botToken: TOKEN, webhookUrl: "https://x.example.com/hook" }, /SECRET is required/],
            [{ botToken: TOKEN, webhookUrl: "https://x.example.com/hook", webhookSecret: "short" }, /SECRET is required/],
            [{ botToken: TOKEN, webhookUrl: "https://x.example.com/hook", webhookSecret: "has space has space!" }, /SECRET is required/],
        ];
        for (const [env, expected] of bad) {
            assert.throws(
                () => parseTelegramSettings(env),
                (err: unknown) => {
                    assert.ok(err instanceof Error);
                    assert.match(err.message, expected);
                    assert.ok(!err.message.includes(TOKEN) && !err.message.includes(SECRET));
                    return true;
                },
            );
        }
    });
});

describe("redactSecrets", () => {
    test("ปิด token ที่หลุดมาในข้อความ error", () => {
        const text = "request to https://api.telegram.org/bot123456789:AAH_dev-token-0123456789abcdefghij/getMe failed";
        const redacted = redactSecrets(text);
        assert.ok(!redacted.includes("AAH_dev"));
        assert.match(redacted, /bot<bot-token>\/getMe/);
        assert.equal(redactSecrets("ไม่มี token"), "ไม่มี token");
    });
});
