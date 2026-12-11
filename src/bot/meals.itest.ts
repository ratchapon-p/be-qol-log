import test, { after, before, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { AiUsage, Entry, Meal } from "../models";
import { bootstrapOwner } from "../services/auth.service";
import { EstimateError, IFoodEstimate, IFoodEstimateInput } from "../services/calorieEstimator.service";
import { buttonByPrefix, buttonData, createBotHarness, IBotHarness, ISentMessage } from "../test/bot.helper";
import { ITestDb, setupTestDb } from "../test/db.helper";
import { AI_DISABLED_TEXT, AI_FAILURE_TEXT, AI_QUOTA_TEXT, NOT_FOOD_TEXT } from "./mealFormat";

// บอทจริง + Mongo ชั่วคราว ตัว AI และการดาวน์โหลดรูปเป็นของปลอม (ไม่ออกเน็ต ไม่มีค่าใช้จ่าย)
const OWNER = 820000001;
const STRANGER = 820000999;
const DAILY_LIMIT = 5;

let db: ITestDb;
let h: IBotHarness;
let ownerId: Types.ObjectId;

const aiCalls: IFoodEstimateInput[] = [];
const downloads: string[] = [];
let nextResult: IFoodEstimate | EstimateError;
const twoDishes: IFoodEstimate = {
    items: [
        { name: "ข้าวมันไก่", portion: "1 จาน", kcal: 600 },
        { name: "ชาเย็น", portion: "1 แก้ว", kcal: 250 },
    ],
    model: "fake-model",
};

const calorie = {
    estimator: {
        estimate: async (input: IFoodEstimateInput) => {
            aiCalls.push(input);
            if (nextResult instanceof EstimateError) throw nextResult;
            return nextResult;
        },
    },
    dailyLimit: DAILY_LIMIT,
    downloadPhoto: async (_api: unknown, fileId: string) => {
        downloads.push(fileId);
        return Buffer.from(`photo:${fileId}`);
    },
};

const sendPhoto = (caption?: string, opts: { updateId?: number; fromId?: number } = {}) =>
    h.sendRaw(
        {
            photo: [
                { file_id: "small", file_unique_id: "s", width: 90, height: 90 },
                { file_id: "large", file_unique_id: "l", width: 1280, height: 960 },
            ],
            ...(caption === undefined ? {} : { caption }),
        },
        opts,
    );

const lastEdit = (): string => String(h.callsOf("editMessageText").at(-1)?.payload.text);

before(async () => {
    db = await setupTestDb();
    ownerId = (await bootstrapOwner({ telegramUserId: OWNER })).userId;
    h = createBotHarness(OWNER, { calorie });
});
after(async () => {
    await db.teardown();
});
beforeEach(async () => {
    await Promise.all([Meal.deleteMany({}), AiUsage.deleteMany({}), Entry.deleteMany({})]);
    aiCalls.length = 0;
    downloads.length = 0;
    nextResult = twoDishes;
    h.resetCalls();
});

const total = async (): Promise<string> => (await h.sendText("/cal"))[0].text.split("\n")[0];

describe("กรอกเอง (FR-CAL-01)", () => {
    test("/eat มีตัวเลข = นับทันที ไม่เรียก AI และไม่สร้างรายการเงิน", async () => {
        const [reply] = await h.sendText("/eat ข้าวมันไก่ 600");
        assert.match(reply.text, /บันทึกมื้ออาหารแล้ว/);
        assert.match(reply.text, /รวม 600 kcal/);
        assert.match(reply.text, /วันนั้นรวม 600 kcal/);
        assert.equal(buttonData(reply).length, 2);
        assert.equal(aiCalls.length, 0);
        assert.equal(await Entry.countDocuments({}), 0);
        assert.match(await total(), /600 kcal/);
    });

    test("update เดิมส่งซ้ำไม่เกิดมื้อซ้ำ", async () => {
        await h.sendText("/eat ข้าว 300", { updateId: 7001 });
        const again = await h.sendText("/eat ข้าว 300", { updateId: 7001 });
        assert.match(again[0].text, /300 kcal/);
        assert.equal(await Meal.countDocuments({}), 1);
    });

    test("ไม่แน่ใจ/ว่าง = ไม่บันทึก", async () => {
        assert.match((await h.sendText("/eat ไข่ต้ม 2"))[0].text, /ยังไม่ได้บันทึก/);
        assert.match((await h.sendText("/eat"))[0].text, /บันทึกสิ่งที่กิน/);
        assert.equal(await Meal.countDocuments({}), 0);
    });
});

describe("AI ประเมิน (FR-CAL-02, 03, 04)", () => {
    test("รูป → draft ที่ยังไม่นับ → ยืนยันแล้วนับ; ส่งรูปใหญ่สุดและคำบรรยายให้ AI", async () => {
        const [reply] = await sendPhoto("กินหมด");
        assert.deepEqual(downloads, ["large"]);
        assert.equal(aiCalls[0].description, "กินหมด");
        assert.equal(aiCalls[0].image?.data.toString(), "photo:large");
        assert.match(reply.text, /ยังไม่นับ/);
        assert.match(reply.text, /รวม ~850 kcal/);
        assert.equal(buttonData(reply).length, 3);
        assert.match(await total(), /: 0 kcal/);

        await h.press(buttonByPrefix(reply, "k:"), reply);
        assert.match(lastEdit(), /บันทึกมื้ออาหารแล้ว/);
        assert.match(await total(), /850 kcal/);

        const stored = await Meal.findOne({}).lean();
        assert.equal(stored?.source, "ai");
        assert.equal(stored?.aiModel, "fake-model");
        assert.equal(stored?.aiKcal, 850);
    });

    test("/eat ไม่มีตัวเลข → ประเมินจากข้อความ ไม่ดาวน์โหลดรูป", async () => {
        const [reply] = await h.sendText("/eat ข้าวมันไก่ครึ่งจาน");
        assert.equal(aiCalls[0].description, "ข้าวมันไก่ครึ่งจาน");
        assert.equal(aiCalls[0].image, undefined);
        assert.equal(downloads.length, 0);
        assert.match(reply.text, /ยังไม่นับ/);
    });

    test("แก้ตัวเลข = ยืนยันไปในตัว และเก็บค่าที่ AI ประเมินไว้", async () => {
        const [draft] = await sendPhoto();
        h.resetCalls();
        await h.press(buttonByPrefix(draft, "e:"), draft);
        const prompt = h.callsOf("sendMessage")[0];
        const replyTo = { replyToMessageId: prompt.messageId };

        assert.match((await h.sendText("เยอะอยู่", replyTo))[0].text, /อย่างเดียว/);
        const done = await h.sendText("700", replyTo);
        assert.match(done[0].text, /แก้เป็น 700 kcal/);
        assert.match(lastEdit(), /AI ประเมินไว้ ~850/);

        const stored = await Meal.findOne({}).lean();
        assert.equal(stored?.status, "confirmed");
        assert.equal(stored?.totalKcal, 700);
        assert.equal(stored?.aiKcal, 850);
        assert.equal(await Entry.countDocuments({}), 0, "ตัวเลขที่ตอบกลับไม่กลายเป็นรายจ่าย");
    });

    test("ยกเลิก draft แล้วกู้คืนได้ ปุ่มของมื้อที่ลบแล้วแจ้งว่าไม่พบ", async () => {
        const [draft] = await sendPhoto();
        await h.press(buttonByPrefix(draft, "z:"), draft);
        assert.match(lastEdit(), /ลบแล้ว/);

        const calls = await h.press(buttonByPrefix(draft, "k:"), draft);
        assert.equal(calls.find((c) => c.method === "answerCallbackQuery")?.payload.show_alert, true);

        const deleted: ISentMessage = { ...draft, replyMarkup: h.callsOf("editMessageText")[0].payload.reply_markup as never };
        await h.press(buttonByPrefix(deleted, "u:"), deleted);
        assert.match(lastEdit(), /ยังไม่นับ/);
    });

    test("update รูปเดิมส่งซ้ำ ไม่เรียก AI ซ้ำ", async () => {
        await sendPhoto(undefined, { updateId: 7002 });
        await sendPhoto(undefined, { updateId: 7002 });
        assert.equal(aiCalls.length, 1);
        assert.equal(await Meal.countDocuments({}), 1);
    });

    test("ไม่ใช่อาหาร / AI ล้ม = ไม่บันทึก", async () => {
        nextResult = { items: [], model: "fake-model" };
        assert.equal((await sendPhoto())[0].text, NOT_FOOD_TEXT);
        nextResult = new EstimateError("unavailable", "boom");
        assert.equal((await sendPhoto())[0].text, AI_FAILURE_TEXT.unavailable);
        assert.equal(await Meal.countDocuments({}), 0);
    });

    test("ครบโควตาต่อวันแล้วไม่เรียก AI และไม่ดาวน์โหลดรูป (FR-CAL-06) กรอกเองยังได้", async () => {
        for (let i = 0; i < DAILY_LIMIT; i++) await sendPhoto();
        assert.equal((await sendPhoto())[0].text, AI_QUOTA_TEXT);
        assert.equal((await sendPhoto())[0].text, AI_QUOTA_TEXT);
        assert.equal(aiCalls.length, DAILY_LIMIT);
        assert.equal(downloads.length, DAILY_LIMIT);
        assert.equal((await AiUsage.findOne({ userId: ownerId }).lean())?.count, DAILY_LIMIT);
        assert.match((await h.sendText("/eat ข้าว 300"))[0].text, /300 kcal/);
    });

    test("ปิด AI อยู่ = บอกวิธีกรอกเอง ไม่ดาวน์โหลดรูป", async () => {
        const off = createBotHarness(OWNER, { calorie: { downloadPhoto: calorie.downloadPhoto } });
        const out = await off.sendRaw({ photo: [{ file_id: "x", file_unique_id: "x", width: 1, height: 1 }] });
        assert.equal(out[0].text, AI_DISABLED_TEXT);
        assert.equal(downloads.length, 0);
    });

    test("คนนอกส่งรูปไม่ถูกส่งต่อให้ AI", async () => {
        await sendPhoto(undefined, { fromId: STRANGER });
        assert.equal(aiCalls.length, 0);
        assert.equal(downloads.length, 0);
    });
});

describe("ข้อความธรรมดาที่มีแคล (ไม่ใช้คำสั่ง ไม่ใช้ AI)", () => {
    test("ราคา + แคล = รายจ่ายและมื้ออาหาร update ซ้ำไม่เพิ่ม", async () => {
        const out = await h.sendText("ข้าวมันไก่ 50 600แคล", { updateId: 7100 });
        assert.equal(out.length, 2);
        assert.match(out[0].text, /บันทึกรายจ่ายแล้ว/);
        assert.match(out[1].text, /บันทึกมื้ออาหารแล้ว/);
        await h.sendText("ข้าวมันไก่ 50 600แคล", { updateId: 7100 });
        assert.equal(await Entry.countDocuments({}), 1);
        assert.equal(await Meal.countDocuments({}), 1);
        assert.equal((await Entry.findOne({}).lean())?.amountMinor, 5000);
        assert.match(await total(), /600 kcal/);
        assert.equal(aiCalls.length, 0);
    });

    test("แคลอย่างเดียวไม่สร้างรายการเงิน; กำกวมไม่บันทึกอะไร", async () => {
        await h.sendText("ข้าวมันไก่ 600 แคล");
        assert.equal(await Entry.countDocuments({}), 0);
        assert.equal(await Meal.countDocuments({}), 1);

        const [ask] = await h.sendText("ข้าว 50 แคล 600");
        assert.match(ask.text, /ยังไม่ได้บันทึก/);
        assert.equal(await Entry.countDocuments({}), 0);
        assert.equal(await Meal.countDocuments({}), 1);
    });

    test("หลายบรรทัดวันเดียวกันรวมเป็นมื้อเดียว", async () => {
        await h.sendText("ข้าว 50 400แคล\nชาเย็น 25 250แคล");
        assert.equal(await Entry.countDocuments({}), 2);
        const meals = await Meal.find({}).lean();
        assert.equal(meals.length, 1);
        assert.equal(meals[0].totalKcal, 650);
    });
});

describe("บอกเป็นปริมาณ (ไม่ใช้คำสั่ง)", () => {
    test("ไม่มีราคา = AI ประเมินเป็น draft ไม่มีรายการเงิน update ซ้ำไม่เรียก AI ซ้ำ", async () => {
        const out = await h.sendText("ข้าว 2 ถ้วย", { updateId: 7200 });
        assert.match(out[0].text, /ยังไม่นับ/);
        assert.equal(aiCalls[0].description, "ข้าว 2 ถ้วย");
        await h.sendText("ข้าว 2 ถ้วย", { updateId: 7200 });
        assert.equal(aiCalls.length, 1);
        assert.equal(await Entry.countDocuments({}), 0);
        assert.equal(await Meal.countDocuments({}), 1);
    });

    test("มีราคา = จดรายจ่าย + draft โดยไม่ส่งราคาให้ AI", async () => {
        const out = await h.sendText("ข้าว 2 ถ้วย 40\nไข่ต้ม 2 ฟอง 20");
        assert.equal(out.length, 2);
        assert.equal(await Entry.countDocuments({}), 2);
        assert.equal(aiCalls.length, 1);
        assert.equal(aiCalls[0].description, "ข้าว 2 ถ้วย\nไข่ต้ม 2 ฟอง");
    });

    test("ไม่ใช่อาหาร: มีราคา = เงียบ ไม่มีราคา = บอกว่าไม่ได้บันทึก", async () => {
        nextResult = { items: [], model: "fake-model" };
        assert.equal((await h.sendText("สบู่ 3 ก้อน 45")).length, 1);
        assert.equal((await h.sendText("น้ำมัน 10 ลิตร"))[0].text, NOT_FOOD_TEXT);
        assert.equal(await Entry.countDocuments({}), 1);
        assert.equal(await Meal.countDocuments({}), 0);
    });

    test("AI ปิด: มีราคา = จดเงินอย่างเดียวเงียบๆ ไม่มีราคา = บอกว่าปิดอยู่", async () => {
        const off = createBotHarness(OWNER);
        const paid = await off.sendText("ข้าว 2 ถ้วย 40", { updateId: 7300 });
        assert.equal(paid.length, 1);
        assert.match(paid[0].text, /บันทึกรายจ่ายแล้ว/);
        assert.equal((await off.sendText("ข้าว 2 ถ้วย", { updateId: 7301 }))[0].text, AI_DISABLED_TEXT);
        assert.equal(await Entry.countDocuments({}), 1);
    });
});

describe("/cal (FR-CAL-05)", () => {
    test("วันนี้ + รายวันของสัปดาห์ และบอกจำนวนที่รอยืนยัน", async () => {
        await h.sendText("/eat ข้าว 300");
        await h.sendText("/eat ก๋วยเตี๋ยว 450");
        await sendPhoto();
        const [report] = await h.sendText("/cal");
        assert.match(report.text, /แคลอรี่วันนี้.*750 kcal/);
        assert.match(report.text, /สัปดาห์นี้: 750 kcal จาก 1 วันที่บันทึก/);
        assert.match(report.text, /มี 1 มื้อรอยืนยัน/);
    });
});
