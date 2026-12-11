import test, { describe } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { parseCalorieSettings } from "../utils/calorieSettings.util";
import { createClaudeEstimator, EstimateError, toFoodItems } from "./calorieEstimator.service";

// ใช้ SDK จริงแต่ดัก fetch: ตรวจรูปร่าง request/response โดยไม่ออกเน็ตและไม่มีค่าใช้จ่าย
interface ICaptured {
    body: Record<string, unknown>;
    headers: Headers;
}

const fakeClient = (status: number, payload: unknown, captured: ICaptured[] = []): Anthropic =>
    new Anthropic({
        apiKey: "test-key",
        maxRetries: 0,
        fetch: async (_url, init) => {
            captured.push({ body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
            return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
        },
    });

const message = (text: string, extra: Record<string, unknown> = {}) => ({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    usage: { input_tokens: 1, output_tokens: 1 },
    ...extra,
});

const OK = JSON.stringify({ isFood: true, items: [{ name: "ข้าวมันไก่", portion: "1 จาน", kcal: 600 }] });

const reasonOf = (reason: string) => (err: unknown) => err instanceof EstimateError && err.reason === reason;

describe("createClaudeEstimator", () => {
    test("ส่งรูป base64 + คำบรรยาย พร้อม structured output, effort ต่ำ และ fallback", async () => {
        const captured: ICaptured[] = [];
        const estimator = createClaudeEstimator({ model: "claude-opus-5-5", client: fakeClient(200, message(OK), captured) });
        const result = await estimator.estimate({ image: { data: Buffer.from("jpg"), mediaType: "image/jpeg" }, description: " ครึ่งจาน " });

        assert.deepEqual(result, { items: [{ name: "ข้าวมันไก่", portion: "1 จาน", kcal: 600 }], model: "claude-opus-5-5" });
        const [{ body, headers }] = captured;
        assert.equal(body.model, "claude-opus-5-5");
        assert.equal(body.fallbacks, "default");
        assert.match(headers.get("anthropic-beta") ?? "", /server-side-fallback-2026-07-01/);
        const config = body.output_config as { effort: string; format: { type: string; schema: { properties: object } } };
        assert.equal(config.effort, "low");
        assert.equal(config.format.type, "json_schema");
        assert.deepEqual(Object.keys(config.format.schema.properties), ["isFood", "items"]);
        assert.equal(body.thinking, undefined);
        const [{ content }] = body.messages as { content: { type: string; text?: string; source?: { data: string } }[] }[];
        assert.equal(content[0].source?.data, Buffer.from("jpg").toString("base64"));
        assert.equal(content[1].text, "Description from the person: ครึ่งจาน");
    });

    test("รุ่นที่ไม่รองรับ fallback/effort ไม่ถูกส่งพารามิเตอร์นั้น", async () => {
        const captured: ICaptured[] = [];
        const estimator = createClaudeEstimator({ model: "claude-haiku-4-5", client: fakeClient(200, message(OK), captured) });
        await estimator.estimate({ description: "ข้าว" });
        assert.equal(captured[0].body.fallbacks, undefined);
        assert.equal((captured[0].body.output_config as { effort?: string }).effort, undefined);
    });

    test("error ของ API แปลงเป็นเหตุผลที่บอทเข้าใจ", async () => {
        for (const [status, reason] of [[401, "auth"], [403, "auth"], [429, "rate_limit"], [500, "unavailable"], [400, "unavailable"]] as const) {
            const client = fakeClient(status, { type: "error", error: { type: "x", message: "boom" } });
            await assert.rejects(createClaudeEstimator({ model: "claude-opus-5-5", client }).estimate({ description: "ข้าว" }), reasonOf(reason), String(status));
        }
    });

    test("ปฏิเสธ ถูกตัด หรือไม่ใช่ JSON", async () => {
        for (const [payload, reason] of [
            [message("", { stop_reason: "refusal", content: [] }), "refused"],
            [message("{", { stop_reason: "max_tokens" }), "bad_output"],
            [message("ประมาณ 600"), "bad_output"],
        ] as const) {
            const client = fakeClient(200, payload);
            await assert.rejects(createClaudeEstimator({ model: "claude-opus-5-5", client }).estimate({ description: "ข้าว" }), reasonOf(reason));
        }
    });
});

describe("toFoodItems", () => {
    test("ไม่ใช่อาหาร = ว่าง, ปัดทศนิยม, ตัด portion ว่าง", () => {
        assert.deepEqual(toFoodItems({ isFood: false, items: [{ name: "แมว", portion: "", kcal: 5 }] }), []);
        assert.deepEqual(toFoodItems({ isFood: true, items: [{ name: "ไข่", portion: "", kcal: 77.6 }] }), [{ name: "ไข่", kcal: 78 }]);
    });

    test("ค่านอกช่วงหรือรูปทรงผิด = bad_output", () => {
        for (const raw of [
            {},
            { isFood: true, items: [{ name: "x", portion: "", kcal: -1 }] },
            { isFood: true, items: [{ name: "x", portion: "", kcal: 1e9 }] },
            { isFood: true, items: [{ name: " ", portion: "", kcal: 1 }] },
        ]) {
            assert.throws(() => toFoodItems(raw), reasonOf("bad_output"), JSON.stringify(raw));
        }
    });
});

describe("parseCalorieSettings", () => {
    test("AI ปิดเป็นค่าตั้งต้น เปิดเมื่อมี key หรือสั่ง on", () => {
        assert.deepEqual(parseCalorieSettings({}), { aiEnabled: false, model: "claude-opus-5-5", dailyLimit: 20 });
        assert.equal(parseCalorieSettings({ apiKey: "" }).aiEnabled, false);
        assert.equal(parseCalorieSettings({ apiKey: "k" }).aiEnabled, true);
        assert.equal(parseCalorieSettings({ ai: "on" }).aiEnabled, true);
        assert.equal(parseCalorieSettings({ apiKey: "k", ai: "off" }).aiEnabled, false);
    });

    test("ค่าผิด = throw ตั้งแต่ start", () => {
        for (const env of [{ ai: "yes" }, { model: "gpt-x" }, { dailyLimit: "0" }, { dailyLimit: "abc" }, { dailyLimit: "1.5" }]) {
            assert.throws(() => parseCalorieSettings(env), /CALORIE_/, JSON.stringify(env));
        }
    });
});
