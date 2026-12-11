import test, { after, before, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { Meal } from "../models";
import { createMeal, IMealDto } from "../services/meal.service";
import { ITestServer, makeClient, startTestServer } from "../test/app.helper";
import { ITestDb, setupTestDb } from "../test/db.helper";

// REST ของมื้ออาหารกับ MongoDB จริง
let db: ITestDb;
let server: ITestServer;
const owner = new Types.ObjectId();
const other = new Types.ObjectId();

const as = (userId: Types.ObjectId, scopes?: string) =>
    makeClient(server.baseUrl, { "x-test-user": userId.toString(), ...(scopes ? { "x-test-scopes": scopes } : {}) });

const meal = (source: "ai" | "manual", name: string, kcal: number, at: string, userId = owner) =>
    createMeal(userId, { source, items: [{ name, kcal }], eatenAt: new Date(at) });

const dataOf = <T = IMealDto>(res: { body: { data?: unknown } }): T => res.body.data as T;

before(async () => {
    db = await setupTestDb();
    server = await startTestServer();
});
after(async () => {
    await server.close();
    await db.teardown();
});
beforeEach(async () => {
    await Meal.deleteMany({});
});

describe("GET /meals", () => {
    test("รวม draft, กรองตามวันของผู้ใช้, ใหม่สุดก่อน, ไม่เห็นของคนอื่นและที่ลบแล้ว", async () => {
        // 30 พ.ย. 17:30 UTC = 1 ธ.ค. 00:30 ที่กรุงเทพ
        await meal("manual", "ข้าว", 600, "2026-11-30T17:30:00Z");
        await meal("ai", "ส้มตำ", 200, "2026-12-05T05:00:00Z");
        await meal("manual", "เดือนก่อน", 100, "2026-11-30T16:59:00Z");
        await meal("manual", "ของคนอื่น", 100, "2026-12-05T05:00:00Z", other);
        const gone = await meal("manual", "ลบแล้ว", 100, "2026-12-05T05:00:00Z");
        await as(owner).delete(`/v1/meals/${gone.id}`);

        const res = await as(owner).get("/v1/meals?from=2026-12-01&to=2026-12-31");
        assert.equal(res.status, 200);
        const rows = dataOf<IMealDto[]>(res);
        assert.deepEqual(rows.map((m) => [m.items[0].name, m.status]), [["ส้มตำ", "draft"], ["ข้าว", "confirmed"]]);
        assert.deepEqual(res.body.pagination, { page: 1, limit: 20, total: 2 });
    });
});

describe("แก้ / ลบ / กู้คืน", () => {
    test("แก้แคล = ยืนยัน, aiKcal คงเดิม, ชื่อแก้ได้เมื่อมีรายการเดียว", async () => {
        const draft = await meal("ai", "ส้มตำ", 200, "2026-12-05T05:00:00Z");
        const res = await as(owner).patch(`/v1/meals/${draft.id}`, { totalKcal: 350, name: "ส้มตำปูปลาร้า" });
        assert.equal(res.status, 200);
        const updated = dataOf(res);
        assert.equal(updated.status, "confirmed");
        assert.equal(updated.totalKcal, 350);
        assert.equal(updated.aiKcal, 200);
        assert.deepEqual(updated.items, [{ name: "ส้มตำปูปลาร้า", kcal: 350 }]);
    });

    test("ยืนยันอย่างเดียว; ย้ายเวลาอย่างเดียวไม่ยืนยัน", async () => {
        const draft = await meal("ai", "ส้มตำ", 200, "2026-12-05T05:00:00Z");
        const moved = dataOf(await as(owner).patch(`/v1/meals/${draft.id}`, { eatenAt: "2026-12-04T05:00:00Z" }));
        assert.equal(moved.status, "draft");
        assert.equal(moved.eatenAt, "2026-12-04T05:00:00.000Z");
        assert.equal(dataOf(await as(owner).patch(`/v1/meals/${draft.id}`, { status: "confirmed" })).status, "confirmed");
    });

    test("หลายรายการ: แก้ชื่อไม่ได้ แต่แก้ยอดรวมได้โดย items คงเดิม", async () => {
        const two = await createMeal(owner, {
            source: "ai",
            items: [{ name: "ข้าว", kcal: 300 }, { name: "ไข่", kcal: 80 }],
            eatenAt: new Date(),
        });
        const bad = await as(owner).patch(`/v1/meals/${two.id}`, { name: "x" });
        assert.equal(bad.status, 400);
        assert.equal(bad.body.code, "MEAL_NAME_NOT_EDITABLE");
        const ok = dataOf(await as(owner).patch(`/v1/meals/${two.id}`, { totalKcal: 500 }));
        assert.equal(ok.totalKcal, 500);
        assert.deepEqual(ok.items.map((i) => i.kcal), [300, 80]);
    });

    test("ค่าผิด 400, ของคนอื่น 404, scope ไม่พอ 403", async () => {
        const m = await meal("manual", "ข้าว", 600, "2026-12-05T05:00:00Z");
        for (const body of [{}, { totalKcal: -1 }, { totalKcal: 20001 }, { totalKcal: 1.5 }, { status: "draft" }, { x: 1 }]) {
            assert.equal((await as(owner).patch(`/v1/meals/${m.id}`, body)).status, 400, JSON.stringify(body));
        }
        assert.equal((await as(other).patch(`/v1/meals/${m.id}`, { totalKcal: 1 })).status, 404);
        assert.equal((await as(other).delete(`/v1/meals/${m.id}`)).status, 404);
        assert.equal((await as(owner, "meals:read").delete(`/v1/meals/${m.id}`)).status, 403);
        assert.equal((await as(owner, "entries:read").get("/v1/meals")).status, 403);
        assert.equal((await as(owner, "meals:read").get("/v1/meals")).status, 200);
    });

    test("ลบแล้วกู้คืนได้", async () => {
        const m = await meal("manual", "ข้าว", 600, "2026-12-05T05:00:00Z");
        assert.equal((await as(owner).delete(`/v1/meals/${m.id}`)).status, 200);
        assert.equal((await as(owner).patch(`/v1/meals/${m.id}`, { totalKcal: 1 })).status, 404);
        assert.equal((await as(owner).post(`/v1/meals/${m.id}/restore`)).status, 200);
        assert.equal(dataOf<IMealDto[]>(await as(owner).get("/v1/meals")).length, 1);
    });
});
