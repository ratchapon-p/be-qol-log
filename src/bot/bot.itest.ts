import test, { after, before, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { Category, Entry } from "../models";
import { bootstrapOwner } from "../services/auth.service";
import { buttonByPrefix, buttonData, createBotHarness, IBotHarness } from "../test/bot.helper";
import { ITestDb, setupTestDb } from "../test/db.helper";
import { decodeCallback } from "./callbackData";
import { GENERIC_ERROR_TEXT, HELP_TEXT, REFUSAL_TEXT } from "./format";

// ส่ง update จำลองเข้าบอทจริงกับ MongoDB จริง (ฐานชั่วคราว): allowlist → parser → service → ข้อความ/ปุ่มที่ตอบ
const OWNER = 810000001;
const STRANGER = 810000999;

let db: ITestDb;
let h: IBotHarness;
let ownerId: Types.ObjectId;

const liveEntries = () => Entry.find({ userId: ownerId, deletedAt: null }).sort({ createdAt: 1 }).lean();
const categoryName = async (id?: Types.ObjectId) => (id ? (await Category.findById(id).lean())?.name : undefined);

before(async () => {
    db = await setupTestDb();
    ownerId = (await bootstrapOwner({ telegramUserId: OWNER })).userId;
    h = createBotHarness(OWNER);
});
after(async () => {
    await db.teardown();
});
beforeEach(async () => {
    await Entry.deleteMany({});
    h.resetCalls();
});

describe("allowlist (FR-SEC-01)", () => {
    test("คนนอกได้ข้อความปฏิเสธ ไม่มีข้อมูลถูกสร้าง และตอบซ้ำถี่ๆ ไม่ได้", async () => {
        const first = await h.sendText("กาแฟ 65", { fromId: STRANGER });
        assert.equal(first.length, 1);
        assert.equal(first[0].text, REFUSAL_TEXT);
        assert.equal(await Entry.countDocuments({}), 0);

        const second = await h.sendText("กาแฟ 65", { fromId: STRANGER });
        assert.equal(second.length, 0, "ภายใน 1 นาทีไม่ตอบซ้ำ");
        assert.equal(await Entry.countDocuments({}), 0);
    });

    test("คนนอกใช้คำสั่งและกดปุ่มไม่ได้ (ปุ่มของรายการเจ้าของก็ด้วย)", async () => {
        const [saved] = await h.sendText("กาแฟ 65");
        const [entry] = await liveEntries();

        h.resetCalls();
        await h.sendText("/today", { fromId: STRANGER + 1 });
        await h.sendText("/undo", { fromId: STRANGER + 1 });
        assert.equal((await liveEntries()).length, 1);

        const calls = await h.press(buttonByPrefix(saved, "d:"), saved, { fromId: STRANGER + 2 });
        assert.equal((await liveEntries()).length, 1, "ลบไม่ได้");
        const answer = calls.find((c) => c.method === "answerCallbackQuery");
        assert.equal(answer?.payload.text, REFUSAL_TEXT);
        assert.equal(answer?.payload.show_alert, true);
        assert.equal(entry.deletedAt, undefined);
    });

    test("เจ้าของที่ถูกปิดบัญชีหมดสิทธิ์ทันที", async () => {
        const { User } = await import("../models");
        await User.updateOne({ _id: ownerId }, { isActive: false });
        try {
            const out = await h.sendText("กาแฟ 65");
            assert.equal(out[0].text, REFUSAL_TEXT);
            assert.equal(await Entry.countDocuments({}), 0);
        } finally {
            await User.updateOne({ _id: ownerId }, { isActive: true });
        }
    });

    test("แชตกลุ่มถูกเมินทั้งหมด (ไม่ตอบ ไม่บันทึก แม้เป็นเจ้าของ)", async () => {
        const out = await h.sendText("กาแฟ 65", { chatType: "group" });
        assert.equal(out.length, 0);
        assert.equal(await Entry.countDocuments({}), 0);
    });
});

describe("บันทึกรายการ (FR-CAP-01/03/10)", () => {
    test("กาแฟ 65 → บันทึก จัดหมวดอัตโนมัติ ตอบยืนยันพร้อมปุ่ม แก้หมวด/แก้ยอด/ลบ", async () => {
        const [reply, ...rest] = await h.sendText("กาแฟ 65", { updateId: 7001 });
        assert.equal(rest.length, 0);
        assert.equal(reply.text, "✅ บันทึกรายจ่ายแล้ว\nกาแฟ · 65 บาท\n🍜 อาหารและเครื่องดื่ม");

        const [entry] = await liveEntries();
        assert.equal(entry.amountMinor, 6500);
        assert.equal(entry.type, "expense");
        assert.equal(entry.currency, "THB");
        assert.equal(entry.source, "telegram");
        assert.equal(entry.externalId, "tg:7001:0");
        assert.equal(await categoryName(entry.categoryId), "อาหารและเครื่องดื่ม");
        assert.equal(entry.userId.toString(), ownerId.toString());

        const kinds = buttonData(reply).map((d) => decodeCallback(d)?.kind);
        assert.deepEqual(kinds, ["chooseCategory", "editAmount", "delete"]);
        assert.ok(
            buttonData(reply).every((d) => {
                const action = decodeCallback(d);
                return action !== null && "entryId" in action && action.entryId === entry._id.toString();
            }),
        );
    });

    test("update เดิมถูกส่งซ้ำ → ไม่เกิดรายการซ้ำ (ตอบยืนยันเดิมอีกครั้ง)", async () => {
        const first = await h.sendText("กาแฟ 65", { updateId: 7100 });
        const again = await h.sendText("กาแฟ 65", { updateId: 7100 });
        assert.equal(await Entry.countDocuments({}), 1);
        assert.equal(again.length, 1);
        assert.equal(again[0].text, first[0].text);
        assert.deepEqual(buttonData(again[0]), buttonData(first[0]));

        await h.sendText("กาแฟ 65", { updateId: 7101 });
        assert.equal(await Entry.countDocuments({}), 2, "update_id ใหม่ = รายการใหม่");
    });

    test("ส่งซ้ำหลังลบไปแล้ว: ไม่ฟื้นรายการกลับมาเอง", async () => {
        const [first] = await h.sendText("กาแฟ 65", { updateId: 7200 });
        await h.press(buttonByPrefix(first, "d:"), first);
        assert.equal((await liveEntries()).length, 0);
        await h.sendText("กาแฟ 65", { updateId: 7200 });
        assert.equal((await liveEntries()).length, 0);
        assert.equal(await Entry.countDocuments({}), 1);
    });

    test("รายรับด้วย + และวันที่ย้อนหลัง 12:00 ตามเวลาไทย แสดงวันที่ในคำตอบ", async () => {
        const [income] = await h.sendText("+ เงินเดือน 30000");
        assert.match(income.text, /^✅ บันทึกรายรับแล้ว\nเงินเดือน · \+30,000 บาท\n💼 เงินเดือน$/);

        const [back] = await h.sendText("เมื่อวาน ข้าว 80");
        assert.match(back.text, /📅 \d+ \S+/);
        const entry = (await liveEntries()).find((e) => e.title === "ข้าว");
        assert.ok(entry);
        assert.equal(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hour12: false }).format(entry.occurredAt), "12:00");
    });

    test("วันที่ของข้อความมาจากเวลา Telegram ไม่ใช่เวลาที่ประมวลผล", async () => {
        // ข้อความที่ส่งตอนตี 0:30 วันที่ 10 ธ.ค. (เวลาไทย) → "เมื่อวาน" = 9 ธ.ค.
        const date = Date.parse("2026-12-09T17:30:00.000Z") / 1000;
        await h.sendText("เมื่อวาน ข้าว 80", { date });
        const [entry] = await liveEntries();
        assert.equal(entry.occurredAt.toISOString(), "2026-12-09T05:00:00.000Z");
    });

    test("เดาหมวดไม่ออก → บันทึกที่ อื่นๆ ก่อน แล้วขึ้นปุ่มเลือกหมวดแทน (FR-CAP-04) เลือกแล้วข้อความถูกแก้", async () => {
        const [reply] = await h.sendText("สมุด 30");
        assert.match(reply.text, /❓ เดาหมวดไม่ออก/);
        const [entry] = await liveEntries();
        assert.equal(await categoryName(entry.categoryId), "อื่นๆ");

        const kinds = buttonData(reply).map((d) => decodeCallback(d)?.kind);
        assert.ok(kinds.filter((k) => k === "setCategory").length >= 6, "ต้องมีปุ่มหมวดรายจ่ายทั้งหมด");
        assert.ok(kinds.includes("editAmount") && kinds.includes("delete"));
        assert.ok(!kinds.includes("cancel"));

        const shopping = await Category.findOne({ userId: ownerId, name: "ช้อปปิ้ง" }).lean();
        const pick = buttonData(reply).find((d) => {
            const a = decodeCallback(d);
            return a?.kind === "setCategory" && a.categoryId === shopping?._id.toString();
        });
        assert.ok(pick);
        h.resetCalls();
        await h.press(pick, reply);

        const updated = (await liveEntries())[0];
        assert.equal(await categoryName(updated.categoryId), "ช้อปปิ้ง");
        const edit = h.callsOf("editMessageText")[0];
        assert.match(String(edit.payload.text), /🛍️ ช้อปปิ้ง/);
        assert.doesNotMatch(String(edit.payload.text), /เดาหมวดไม่ออก/);
        assert.deepEqual((edit.payload.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0].map((b) => decodeCallback(b.callback_data)?.kind), ["chooseCategory", "editAmount", "delete"]);
    });

    test("หลายบรรทัด: บันทึกทุกรายการ externalId ตามลำดับ ปุ่มลบรายการละปุ่ม และลบทีละรายการได้", async () => {
        const [reply] = await h.sendText("ข้าว 80\nกาแฟ 65\n+ ขายของ 500", { updateId: 7300 });
        assert.match(reply.text, /^✅ บันทึก 3 รายการแล้ว\n1\. ข้าว · 80 บาท/);
        assert.match(reply.text, /3\. ขายของ · \+500 บาท/);

        const entries = await liveEntries();
        assert.deepEqual(entries.map((e) => e.externalId), ["tg:7300:0", "tg:7300:1", "tg:7300:2"]);
        assert.deepEqual(entries.map((e) => e.type), ["expense", "expense", "income"]);
        assert.deepEqual(buttonData(reply).map((d) => decodeCallback(d)?.kind), ["deleteFromBatch", "deleteFromBatch", "deleteFromBatch"]);

        // ส่งซ้ำ → ไม่เพิ่ม
        await h.sendText("ข้าว 80\nกาแฟ 65\n+ ขายของ 500", { updateId: 7300 });
        assert.equal(await Entry.countDocuments({}), 3);

        h.resetCalls();
        const calls = await h.press(buttonData(reply)[1], reply);
        assert.deepEqual((await liveEntries()).map((e) => e.title), ["ข้าว", "ขายของ"]);
        const markup = calls.find((c) => c.method === "editMessageReplyMarkup")?.payload.reply_markup as { inline_keyboard: unknown[][] };
        assert.equal(markup.inline_keyboard.length, 2);
        assert.equal(calls.find((c) => c.method === "answerCallbackQuery")?.payload.text, "ลบแล้ว: กาแฟ");
    });
});

describe("ถามกลับเมื่ออ่านไม่ได้ (FR-CAP-04)", () => {
    test("ไม่บันทึกอะไร บอกเหตุผล และไม่ไล่เดา", async () => {
        const cases: [string, RegExp][] = [
            ["กาแฟ", /ไม่เจอจำนวนเงิน/],
            ["65", /ไม่เจอชื่อรายการ/],
            ["กาแฟ 5k", /ไม่รองรับหน่วย/],
            ["ข้าว $5", /เฉพาะเงินบาท/],
            ["โทร 0812345678", /เบอร์โทร/],
            ["กาแฟ 65 ข้าว 80", /ตัวเลขหลายตัว/],
            ["พรุ่งนี้ ข้าว 80", /อนาคต/],
            ["กาแฟ -50", /มากกว่า 0|เครื่องหมาย/],
            ["", /ว่างเปล่า/],
        ];
        for (const [text, expected] of cases) {
            const out = await h.sendText(text || " ");
            assert.equal(out.length, 1, text);
            assert.match(out[0].text, expected, text);
            assert.match(out[0].text, /ยังไม่ได้บันทึกอะไรเลย/);
        }
        assert.equal(await Entry.countDocuments({}), 0);
    });

    test("หลายบรรทัดพังบรรทัดเดียว = ไม่บันทึกทั้งข้อความ และบอกเลขบรรทัด", async () => {
        const out = await h.sendText("ข้าว 80\nกาแฟ\nน้ำ 10");
        assert.match(out[0].text, /บรรทัดที่ 2/);
        assert.equal(await Entry.countDocuments({}), 0);
    });

    test("เกิน 20 รายการ", async () => {
        const out = await h.sendText(Array.from({ length: 21 }, (_, i) => `ข้าว ${i + 1}0`).join("\n"));
        assert.match(out[0].text, /ไม่เกิน 20 รายการ/);
        assert.equal(await Entry.countDocuments({}), 0);
    });

    test("คำสั่งที่ไม่รู้จัก ชี้ไป /help และไม่บันทึก", async () => {
        const out = await h.sendText("/foo 65");
        assert.match(out[0].text, /ไม่รู้จักคำสั่ง/);
        assert.equal(await Entry.countDocuments({}), 0);
    });

    test("เสียง/ไฟล์แนบยังไม่รองรับ (รูปเป็นของส่วนแคลอรี่ ดู meals.itest.ts)", async () => {
        const out = await h.sendRaw({ voice: { file_id: "x", file_unique_id: "y", duration: 1 } });
        assert.match(out[0].text, /เสียงและไฟล์แนบยังไม่รองรับ/);
        assert.equal(await Entry.countDocuments({}), 0);
    });
});

describe("ปุ่มใต้ข้อความยืนยัน (FR-CAP-03)", () => {
    test("ลบ → แก้ข้อความเป็น 'ลบแล้ว' พร้อมปุ่มกู้คืน → กู้คืนแล้วกลับมาเหมือนเดิม", async () => {
        const [reply] = await h.sendText("กาแฟ 65");
        const [entry] = await liveEntries();

        h.resetCalls();
        await h.press(buttonByPrefix(reply, "d:"), reply);
        assert.equal((await liveEntries()).length, 0);
        assert.ok((await Entry.findById(entry._id).lean())?.deletedAt);
        const deleted = h.callsOf("editMessageText")[0];
        assert.equal(deleted.payload.text, "🗑 ลบแล้ว\nกาแฟ · 65 บาท");
        const restoreButton = (deleted.payload.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0][0].callback_data;
        assert.equal(decodeCallback(restoreButton)?.kind, "restore");

        h.resetCalls();
        await h.press(restoreButton, { ...reply, text: String(deleted.payload.text) });
        assert.equal((await liveEntries()).length, 1);
        assert.match(String(h.callsOf("editMessageText")[0].payload.text), /^✅ บันทึกรายจ่ายแล้ว\nกาแฟ · 65 บาท/);
    });

    test("เปลี่ยนหมวด: เปิดรายการหมวดของประเภทเดียวกัน → ยกเลิกกลับปุ่มเดิม → เลือกหมวดใหม่", async () => {
        const [reply] = await h.sendText("กาแฟ 65");
        h.resetCalls();
        await h.press(buttonByPrefix(reply, "c:"), reply);
        const chooser = h.callsOf("editMessageReplyMarkup")[0].payload.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] };
        const data = chooser.inline_keyboard.flat().map((b) => b.callback_data);
        const kinds = data.map((d) => decodeCallback(d)?.kind);
        assert.equal(kinds.filter((k) => k === "setCategory").length, 7, "หมวดรายจ่ายเริ่มต้น 7 หมวด ไม่มีหมวดรายรับ");
        assert.equal(kinds.at(-1), "cancel");
        assert.ok(chooser.inline_keyboard.flat().some((b) => b.text.includes("เดินทาง")));
        assert.ok(!chooser.inline_keyboard.flat().some((b) => b.text.includes("เงินเดือน")));

        h.resetCalls();
        await h.press(data.at(-1) as string, reply);
        const back = h.callsOf("editMessageReplyMarkup")[0].payload.reply_markup as { inline_keyboard: { callback_data: string }[][] };
        assert.deepEqual(back.inline_keyboard[0].map((b) => decodeCallback(b.callback_data)?.kind), ["chooseCategory", "editAmount", "delete"]);

        const travel = data.find((d) => {
            const a = decodeCallback(d);
            return a?.kind === "setCategory";
        });
        assert.ok(travel);
        const target = decodeCallback(travel);
        assert.equal(target?.kind, "setCategory");
        await h.press(travel, reply);
        const [entry] = await liveEntries();
        assert.equal(entry.categoryId?.toString(), target?.kind === "setCategory" ? target.categoryId : "");
    });

    test("เลือกหมวดที่ถูก archive ไปแล้ว หรือไม่ใช่ประเภทเดียวกัน → แจ้งเตือน ไม่เปลี่ยน", async () => {
        const [reply] = await h.sendText("กาแฟ 65");
        const [entry] = await liveEntries();
        const income = await Category.findOne({ userId: ownerId, type: "income" }).lean();
        h.resetCalls();
        const calls = await h.press(`s:${entry._id}:${income?._id}`, reply);
        const answer = calls.find((c) => c.method === "answerCallbackQuery");
        assert.equal(answer?.payload.show_alert, true);
        assert.match(String(answer?.payload.text), /หมวดนี้ใช้ไม่ได้/);
        assert.equal((await liveEntries())[0].categoryId?.toString(), entry.categoryId?.toString());
    });

    test("แก้ยอด: บอทถามแบบ force reply → ตอบยอดใหม่ → ยอดและข้อความเดิมถูกแก้", async () => {
        const [reply] = await h.sendText("กาแฟ 65");
        h.resetCalls();
        await h.press(buttonByPrefix(reply, "a:"), reply);
        const [prompt] = h.callsOf("sendMessage").map((c) => ({ messageId: c.messageId as number, payload: c.payload }));
        assert.deepEqual((prompt.payload.reply_markup as { force_reply: boolean }).force_reply, true);
        assert.match(String(prompt.payload.text), /กาแฟ/);

        // ตอบผิดรูปแบบ: ถามซ้ำ ยอดไม่เปลี่ยน
        const bad = await h.sendText("แปดสิบ", { replyToMessageId: prompt.messageId });
        assert.match(bad[0].text, /ไม่เจอจำนวนเงิน/);
        const mixed = await h.sendText("เมื่อวาน 80", { replyToMessageId: prompt.messageId });
        assert.match(mixed[0].text, /จำนวนเงินอย่างเดียว/);
        assert.equal((await liveEntries())[0].amountMinor, 6500);

        h.resetCalls();
        const ok = await h.sendText("80 บาท", { replyToMessageId: prompt.messageId });
        assert.equal(ok[0].text, "✏️ แก้ยอดเป็น 80 บาท แล้ว");
        assert.equal((await liveEntries())[0].amountMinor, 8000);
        const edit = h.callsOf("editMessageText")[0];
        assert.equal(edit.payload.message_id, reply.messageId);
        assert.match(String(edit.payload.text), /กาแฟ · 80 บาท/);
        assert.equal(await Entry.countDocuments({}), 1, "แก้ของเดิม ไม่สร้างรายการใหม่");

        // ตอบซ้ำอีกครั้ง = ไม่ใช่การแก้ยอดแล้ว (ใช้แล้วหมดสิทธิ์) จึงถูกอ่านเป็นข้อความใหม่ที่ไม่มีชื่อ
        const again = await h.sendText("90", { replyToMessageId: prompt.messageId });
        assert.match(again[0].text, /ไม่เจอชื่อรายการ/);
        assert.equal((await liveEntries())[0].amountMinor, 8000);
    });

    test("ข้อความธรรมดาที่ไม่ได้ตอบข้อความถาม ยังเป็นการบันทึกใหม่ แม้กำลังรอยอดอยู่", async () => {
        const [reply] = await h.sendText("กาแฟ 65");
        await h.press(buttonByPrefix(reply, "a:"), reply);
        const out = await h.sendText("ข้าว 80");
        assert.match(out[0].text, /ข้าว · 80 บาท/);
        assert.equal(await Entry.countDocuments({}), 2);
        assert.equal((await liveEntries())[0].amountMinor, 6500);
    });

    test("แก้ยอดของรายการที่ถูกลบไปแล้ว → แจ้งว่าไม่พบ", async () => {
        const [reply] = await h.sendText("กาแฟ 65");
        h.resetCalls();
        await h.press(buttonByPrefix(reply, "a:"), reply);
        const prompt = h.callsOf("sendMessage").at(-1);
        await h.sendText("/undo");
        const out = await h.sendText("80", { replyToMessageId: prompt?.messageId });
        assert.match(out[0].text, /ไม่พบรายการนี้แล้ว/);
    });

    test("กดปุ่มของรายการที่ไม่มีอยู่ → แจ้งเตือน ไม่พัง; callback_data เสีย → เงียบ", async () => {
        const [reply] = await h.sendText("กาแฟ 65");
        h.resetCalls();
        const ghost = new Types.ObjectId().toString();
        for (const data of [`d:${ghost}`, `c:${ghost}`, `a:${ghost}`, `r:${ghost}`, `m:${ghost}`]) {
            h.resetCalls();
            const calls = await h.press(data, reply);
            const answer = calls.find((c) => c.method === "answerCallbackQuery");
            assert.equal(answer?.payload.show_alert, true, data);
            assert.match(String(answer?.payload.text), /ไม่พบรายการนี้แล้ว/);
        }
        h.resetCalls();
        const calls = await h.press("garbage", reply);
        assert.deepEqual(calls.map((c) => c.method), ["answerCallbackQuery"]);
        assert.equal((await liveEntries()).length, 1);
    });
});

describe("คำสั่ง (FR-CAP-05)", () => {
    test("/start และ /help แสดงวิธีใช้", async () => {
        for (const cmd of ["/start", "/help", "/help@qol_test_bot"]) {
            const out = await h.sendText(cmd);
            assert.equal(out[0].text, HELP_TEXT, cmd);
        }
    });

    test("/undo ลบรายการที่สร้างล่าสุดทีละรายการ มีปุ่มกู้คืน; ไม่เหลือแล้วบอกว่าไม่มี", async () => {
        await h.sendText("ข้าว 80");
        await h.sendText("เมื่อวาน กาแฟ 65"); // สร้างทีหลังแม้วันที่เก่ากว่า → ต้องถูกลบก่อน
        const [first] = await h.sendText("/undo");
        assert.equal(first.text, "↩️ ลบรายการล่าสุดแล้ว\nกาแฟ · 65 บาท");
        assert.equal(decodeCallback(buttonData(first)[0])?.kind, "restore");
        assert.deepEqual((await liveEntries()).map((e) => e.title), ["ข้าว"]);

        const [restoreReply] = [first];
        await h.press(buttonData(restoreReply)[0], restoreReply);
        assert.equal((await liveEntries()).length, 2);

        await h.sendText("/undo");
        await h.sendText("/undo");
        assert.equal((await liveEntries()).length, 0);
        const [none] = await h.sendText("/undo");
        assert.equal(none.text, "ไม่มีรายการให้ลบ");
    });

    test("/today /week /month สรุปยอดตามช่วงและเขตเวลา", async () => {
        const [empty] = await h.sendText("/today");
        assert.match(empty.text, /^📊 วันนี้ \(\d+ \S+\)\nยังไม่มีรายการ$/);

        await h.sendText("กาแฟ 65");
        await h.sendText("ข้าว 80");
        await h.sendText("+ เงินเดือน 30000");
        const [today] = await h.sendText("/today");
        assert.match(today.text, /รายจ่าย 145 บาท \(2 รายการ\)/);
        assert.match(today.text, /รายรับ 30,000 บาท \(1 รายการ\)/);
        assert.match(today.text, /สุทธิ \+29,855 บาท/);
        assert.match(today.text, /🍜 อาหารและเครื่องดื่ม {2}145 \(2\)/);
        assert.match(today.text, /💼 เงินเดือน {2}30,000 \(1\)/);

        const [week] = await h.sendText("/week");
        const [month] = await h.sendText("/month");
        assert.match(week.text, /^📊 สัปดาห์นี้/);
        assert.match(week.text, /รายจ่าย 145 บาท/);
        assert.match(month.text, /^📊 เดือนนี้ \(\S+ \d{4}\)/);
        assert.match(month.text, /รายจ่าย 145 บาท/);
        assert.match(month.text, /เดือนก่อนจ่ายไป 0 บาท/);
    });

    test("/today ไม่รวมรายการเมื่อวาน และไม่รวมรายการที่ลบแล้ว", async () => {
        await h.sendText("เมื่อวาน ข้าว 80");
        await h.sendText("กาแฟ 65");
        const [del] = await h.sendText("ชา 20");
        await h.press(buttonByPrefix(del, "d:"), del);
        const [today] = await h.sendText("/today");
        assert.match(today.text, /รายจ่าย 65 บาท \(1 รายการ\)/);
    });

    test("/week เริ่มวันจันทร์: วันอาทิตย์ยังนับรวมรายการของวันจันทร์ที่ผ่านมา", async () => {
        // 2026-12-06 เป็นวันอาทิตย์ → สัปดาห์นี้เริ่มจันทร์ 30 พ.ย.; รายการวันพุธ 2 ธ.ค. ต้องอยู่ใน /week
        const sunday = Date.parse("2026-12-06T05:00:00.000Z") / 1000;
        await Entry.create({ userId: ownerId, type: "expense", amountMinor: 5000, currency: "THB", title: "พุธ", occurredAt: new Date("2026-12-02T05:00:00.000Z"), source: "telegram" });
        await Entry.create({ userId: ownerId, type: "expense", amountMinor: 7000, currency: "THB", title: "อาทิตย์ก่อน", occurredAt: new Date("2026-11-29T05:00:00.000Z"), source: "telegram" });
        const [week] = await h.sendText("/week", { date: sunday });
        assert.match(week.text, /สัปดาห์นี้ \(30 พ\.ย\. – 6 ธ\.ค\.\)/);
        assert.match(week.text, /รายจ่าย 50 บาท \(1 รายการ\)/);
    });
});

describe("ความผิดพลาดที่ไม่คาดคิด", () => {
    const captureStderr = async <T>(run: () => Promise<T>): Promise<{ result: T; stderr: string }> => {
        const original = process.stderr.write.bind(process.stderr);
        const chunks: string[] = [];
        process.stderr.write = ((chunk: string | Uint8Array) => {
            chunks.push(String(chunk));
            return true;
        }) as typeof process.stderr.write;
        try {
            return { result: await run(), stderr: chunks.join("") };
        } finally {
            process.stderr.write = original;
        }
    };

    test("handler พัง → log (token ถูกปิด) + แจ้งผู้ใช้ ไม่โยนต่อ (webhook จะไม่ตอบ 500 จน Telegram ส่งซ้ำไม่หยุด)", async (t) => {
        t.mock.method(Entry, "create", async () => {
            throw new Error("boom https://api.telegram.org/bot123456789:AAH_test-token-0123456789abcdefghij/x");
        });
        const { result, stderr } = await captureStderr(() => h.sendText("กาแฟ 65"));
        assert.equal(result.length, 1);
        assert.equal(result[0].text, GENERIC_ERROR_TEXT);
        assert.match(stderr, /\[Bot\] update handler failed/);
        assert.ok(!stderr.includes("AAH_test"), "token ต้องไม่หลุดลง log");
        t.mock.restoreAll();
        assert.equal(await Entry.countDocuments({}), 0);
    });

    test("ปุ่มพัง → alert แทนข้อความ", async (t) => {
        const [reply] = await h.sendText("กาแฟ 65");
        t.mock.method(Entry, "findOne", () => {
            throw new Error("boom");
        });
        h.resetCalls();
        const { result: calls } = await captureStderr(() => h.press(buttonByPrefix(reply, "c:"), reply));
        t.mock.restoreAll();
        const answer = calls.find((c) => c.method === "answerCallbackQuery");
        assert.equal(answer?.payload.text, GENERIC_ERROR_TEXT);
        assert.equal(answer?.payload.show_alert, true);
    });
});
