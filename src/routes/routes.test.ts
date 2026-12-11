import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { ITestServer, makeClient, startTestServer } from "../test/app.helper";

// ทดสอบเฉพาะสิ่งที่เกิดก่อนถึง service (auth, scope, validation) จึงไม่ต้องใช้ DB
// เส้นทางที่ผ่านถึง service ทดสอบใน routes/api.itest.ts กับ MongoDB จริง
let server: ITestServer;
before(async () => {
    server = await startTestServer();
});
after(async () => {
    await server.close();
});

const USER = new Types.ObjectId().toString();
const ID = new Types.ObjectId().toString();
const anonymous = () => makeClient(server.baseUrl, {});
const asUser = (scopes?: string) => makeClient(server.baseUrl, { "x-test-user": USER, ...(scopes ? { "x-test-scopes": scopes } : {}) });

const ENDPOINTS: [string, string][] = [
    ["GET", "/v1/entries"],
    ["POST", "/v1/entries"],
    ["GET", `/v1/entries/${ID}`],
    ["PATCH", `/v1/entries/${ID}`],
    ["DELETE", `/v1/entries/${ID}`],
    ["POST", `/v1/entries/${ID}/restore`],
    ["GET", "/v1/categories"],
    ["POST", "/v1/categories"],
    ["PATCH", `/v1/categories/${ID}`],
    ["GET", "/v1/summary"],
    ["GET", "/v1/meals"],
    ["PATCH", `/v1/meals/${ID}`],
    ["GET", "/v1/nothing-here"],
];

describe("auth: fail closed (ยังไม่มี auth จริงจนกว่าจะทำข้อ 4)", () => {
    for (const [method, path] of ENDPOINTS) {
        test(`${method} ${path} ไม่ล็อกอิน → 401`, async () => {
            const call = anonymous();
            const res = method === "GET" ? await call.get(path) : method === "DELETE" ? await call.delete(path) : await call.post(path, {});
            assert.equal(res.status, 401);
            assert.equal(res.body.code, "UNAUTHENTICATED");
        });
    }

    test("Authorization ที่ใช้ไม่ได้ → 401 INVALID_API_KEY (ต่างจากไม่ส่งเลยที่เป็น UNAUTHENTICATED)", async () => {
        const res = await fetch(`${server.baseUrl}/v1/entries`, { headers: { authorization: "Bearer nope" } });
        assert.equal(res.status, 401);
        assert.equal(((await res.json()) as { code: string }).code, "INVALID_API_KEY");
    });

    test("/healthCheck ไม่อยู่ใต้ /api/v1 จึงไม่ถูกบล็อก และ path นอก /v1 ได้ 404 ปกติ", async () => {
        const res = await anonymous().get("/nothing");
        assert.equal(res.status, 404);
    });
});

describe("scope ของ API key", () => {
    test("scope ไม่พอ → 403 FORBIDDEN_SCOPE ก่อนถึง service", async () => {
        const readOnly = asUser("entries:read");
        for (const [res, name] of [
            [await readOnly.post("/v1/entries", { type: "expense", amountMinor: 1, title: "x" }), "POST entries"],
            [await readOnly.delete(`/v1/entries/${ID}`), "DELETE entries"],
            [await readOnly.post(`/v1/entries/${ID}/restore`), "restore"],
            [await readOnly.get("/v1/categories"), "GET categories"],
            [await readOnly.get("/v1/summary"), "GET summary"],
        ] as const) {
            assert.equal(res.status, 403, name);
            assert.equal(res.body.code, "FORBIDDEN_SCOPE", name);
        }
    });
});

describe("validation: ตอบ 400 ก่อนถึง service", () => {
    const user = () => asUser();

    test("body: ฟิลด์เกิน/ผิดชนิด", async () => {
        for (const body of [{}, { type: "expense", amountMinor: "65", title: "x" }, { type: "expense", amountMinor: 1, title: "x", source: "telegram" }]) {
            const res = await user().post("/v1/entries", body);
            assert.equal(res.status, 400, JSON.stringify(body));
            assert.equal(res.body.code, "VALIDATION_ERROR");
            assert.ok(Array.isArray(res.body.details));
        }
    });

    test("query: ค่าผิดของรายการ/สรุป/หมวด", async () => {
        for (const path of ["/v1/entries?limit=0", "/v1/entries?page=x", "/v1/entries?from=2026-02-30", "/v1/entries?minAmountMinor=9&maxAmountMinor=1", "/v1/summary?month=2026-13", "/v1/summary?from=2026-12-01", "/v1/categories?type=note"]) {
            const res = await user().get(path);
            assert.equal(res.status, 400, path);
            assert.equal(res.body.code, "VALIDATION_ERROR", path);
        }
    });

    test("params: id ไม่ใช่ ObjectId", async () => {
        for (const [res, name] of [
            [await user().get("/v1/entries/not-an-id"), "GET"],
            [await user().patch("/v1/entries/not-an-id", { title: "x" }), "PATCH"],
            [await user().delete("/v1/entries/not-an-id"), "DELETE"],
            [await user().post("/v1/entries/not-an-id/restore"), "restore"],
            [await user().patch("/v1/categories/zzz", { archived: true }), "PATCH category"],
        ] as const) {
            assert.equal(res.status, 400, name);
            assert.equal(res.body.code, "VALIDATION_ERROR", name);
        }
    });

    test("ช่วงวันที่ผิดลำดับ → 400 INVALID_RANGE (รู้ตอนแปลงตามเขตเวลา ไม่ถึง DB)", async () => {
        const entries = await user().get("/v1/entries?from=2026-12-10&to=2026-12-09");
        assert.equal(entries.status, 400);
        assert.equal(entries.body.code, "INVALID_RANGE");
        const summary = await user().get("/v1/summary?from=2026-12-10&to=2026-12-09");
        assert.equal(summary.body.code, "INVALID_RANGE");
        const huge = await user().get("/v1/summary?from=2020-01-01&to=2026-12-09");
        assert.equal(huge.body.code, "RANGE_TOO_LARGE");
    });

    test("JSON พัง → 400 ไม่ใช่ 500", async () => {
        const res = await fetch(`${server.baseUrl}/v1/entries`, {
            method: "POST",
            headers: { "x-test-user": USER, "content-type": "application/json" },
            body: "{not json",
        });
        assert.equal(res.status, 400);
    });
});
