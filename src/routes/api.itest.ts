import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import { Category, Entry } from "../models";
import { seedDefaultCategories } from "../services/category.service";
import { ICategoryDto } from "../services/category.service";
import { IEntryDto } from "../services/entry.service";
import { ISummaryResult } from "../services/summary.service";
import { ITestServer, makeClient, startTestServer } from "../test/app.helper";
import { ITestDb, setupTestDb } from "../test/db.helper";

// ทดสอบ REST ทั้งเส้นทางกับ MongoDB จริง (ฐานชั่วคราว) — auth จำลองด้วย header ดู test/app.helper.ts
let db: ITestDb;
let server: ITestServer;
const userA = new Types.ObjectId();
const userB = new Types.ObjectId();
const asA = () => makeClient(server.baseUrl, { "x-test-user": userA.toString() });
const asB = () => makeClient(server.baseUrl, { "x-test-user": userB.toString() });
const asKey = (scopes: string) => makeClient(server.baseUrl, { "x-test-user": userA.toString(), "x-test-scopes": scopes });

before(async () => {
    db = await setupTestDb();
    server = await startTestServer();
    await seedDefaultCategories(userA);
    await seedDefaultCategories(userB);
});
after(async () => {
    await server.close();
    await db.teardown();
});

const data = <T>(res: { body: { data?: unknown } }): T => res.body.data as T;
const categoryId = async (user: Types.ObjectId, type: "expense" | "income", name: string): Promise<string> => {
    const c = await Category.findOne({ userId: user, type, name }).lean();
    assert.ok(c, `ไม่พบหมวด ${name}`);
    return c._id.toString();
};
const newEntry = (userId: Types.ObjectId, occurredAt: string, extra: Record<string, unknown> = {}) => ({
    userId,
    type: "expense" as const,
    amountMinor: 1000,
    title: "ของ",
    source: "web" as const,
    occurredAt: new Date(occurredAt),
    ...extra,
});

describe("categories", () => {
    test("GET: ชุดเริ่มต้นเรียงตาม sortOrder, กรอง type ได้, เห็นเฉพาะของตัวเอง", async () => {
        const all = data<ICategoryDto[]>(await asA().get("/v1/categories"));
        assert.equal(all.length, 10);
        assert.equal(all[0].name, "อาหารและเครื่องดื่ม");
        assert.ok(all.every((c, i) => i === 0 || c.sortOrder >= all[i - 1].sortOrder));

        const income = data<ICategoryDto[]>(await asA().get("/v1/categories?type=income"));
        assert.deepEqual(income.map((c) => c.name), ["เงินเดือน", "รายได้พิเศษ", "อื่นๆ"]);
    });

    test("POST: สร้างต่อท้าย, keywords normalize, ชื่อซ้ำ → 409", async () => {
        const created = await asA().post("/v1/categories", { type: "expense", name: "กีฬา", keywords: [" Football ", "football", "ฟุตบอล"], icon: "⚽" });
        assert.equal(created.status, 201);
        const c = data<ICategoryDto>(created);
        assert.deepEqual(c.keywords, ["football", "ฟุตบอล"]);
        assert.equal(c.sortOrder, 10);

        const dup = await asA().post("/v1/categories", { type: "expense", name: "กีฬา" });
        assert.equal(dup.status, 409);
        assert.equal(dup.body.code, "CATEGORY_EXISTS");
        // ชื่อเดียวกันแต่คนละประเภทได้ และคนละผู้ใช้ได้
        assert.equal((await asA().post("/v1/categories", { type: "income", name: "กีฬา" })).status, 201);
        assert.equal((await asB().post("/v1/categories", { type: "expense", name: "กีฬา" })).status, 201);
    });

    test("PATCH: แก้ชื่อ/keywords/ลำดับ, ชื่อชนกับหมวดอื่น → 409, archive/unarchive, แก้ของคนอื่น → 404", async () => {
        const id = await categoryId(userA, "expense", "บันเทิง");
        const renamed = await asA().patch(`/v1/categories/${id}`, { name: "ความบันเทิง", keywords: ["หนัง", "Game"], sortOrder: 50 });
        assert.equal(renamed.status, 200);
        assert.deepEqual(data<ICategoryDto>(renamed).keywords, ["หนัง", "game"]);

        const clash = await asA().patch(`/v1/categories/${id}`, { name: "ช้อปปิ้ง" });
        assert.equal(clash.status, 409);

        const archived = data<ICategoryDto>(await asA().patch(`/v1/categories/${id}`, { archived: true }));
        assert.ok(archived.archivedAt);
        const visible = data<ICategoryDto[]>(await asA().get("/v1/categories"));
        assert.ok(!visible.some((c) => c.id === id));
        const withArchived = data<ICategoryDto[]>(await asA().get("/v1/categories?includeArchived=true"));
        assert.ok(withArchived.some((c) => c.id === id));
        assert.equal(data<ICategoryDto>(await asA().patch(`/v1/categories/${id}`, { archived: false })).archivedAt, undefined);

        assert.equal((await asB().patch(`/v1/categories/${id}`, { name: "แอบแก้" })).status, 404);
        assert.equal((await asA().patch(`/v1/categories/${new Types.ObjectId()}`, { name: "x" })).status, 404);
    });

    test("PATCH: เปลี่ยน type ไม่ได้ (400)", async () => {
        const id = await categoryId(userA, "expense", "สุขภาพ");
        assert.equal((await asA().patch(`/v1/categories/${id}`, { type: "income" })).status, 400);
    });
});

describe("entries: สร้าง", () => {
    test("จัดหมวดอัตโนมัติ + ค่าเริ่มต้นจาก auth (source, currency) + occurredAt = ตอนนี้", async () => {
        const startedAt = Date.now();
        const res = await asA().post("/v1/entries", { type: "expense", amountMinor: 6500, title: "กาแฟ" });
        assert.equal(res.status, 201);
        const e = data<IEntryDto>(res);
        assert.equal(e.categoryId, await categoryId(userA, "expense", "อาหารและเครื่องดื่ม"));
        assert.equal(e.source, "web");
        assert.equal(e.currency, "THB");
        assert.equal(e.amountMinor, 6500);
        assert.ok(Date.parse(e.occurredAt) >= startedAt - 1000 && Date.parse(e.occurredAt) <= Date.now() + 1000);
        assert.equal("userId" in e, false);

        const viaKey = data<IEntryDto>(await asKey("entries:write").post("/v1/entries", { type: "expense", amountMinor: 100, title: "grab" }));
        assert.equal(viaKey.source, "n8n");
        assert.equal(viaKey.categoryId, await categoryId(userA, "expense", "เดินทาง"));
    });

    test("ไม่รู้จักคำ → หมวด 'อื่นๆ' ตามประเภท; รายรับ → หมวดรายรับ", async () => {
        const unknown = data<IEntryDto>(await asA().post("/v1/entries", { type: "expense", amountMinor: 100, title: "ของแปลกๆ" }));
        assert.equal(unknown.categoryId, await categoryId(userA, "expense", "อื่นๆ"));
        const salary = data<IEntryDto>(await asA().post("/v1/entries", { type: "income", amountMinor: 3000000, title: "เงินเดือน ธ.ค." }));
        assert.equal(salary.categoryId, await categoryId(userA, "income", "เงินเดือน"));
    });

    test("หมวดที่ระบุเอง: ตรวจประเภท/เจ้าของ/archive (CLAUDE.md ข้อ 7)", async () => {
        const incomeCat = await categoryId(userA, "income", "เงินเดือน");
        const wrongType = await asA().post("/v1/entries", { type: "expense", amountMinor: 1, title: "x", categoryId: incomeCat });
        assert.equal(wrongType.status, 400);
        assert.equal(wrongType.body.code, "INVALID_CATEGORY");

        const othersCat = await categoryId(userB, "expense", "เดินทาง");
        assert.equal((await asA().post("/v1/entries", { type: "expense", amountMinor: 1, title: "x", categoryId: othersCat })).body.code, "INVALID_CATEGORY");
        assert.equal((await asA().post("/v1/entries", { type: "expense", amountMinor: 1, title: "x", categoryId: new Types.ObjectId().toString() })).body.code, "INVALID_CATEGORY");

        const created = data<ICategoryDto>(await asA().post("/v1/categories", { type: "expense", name: "เลิกใช้แล้ว" }));
        await asA().patch(`/v1/categories/${created.id}`, { archived: true });
        assert.equal((await asA().post("/v1/entries", { type: "expense", amountMinor: 1, title: "x", categoryId: created.id })).body.code, "INVALID_CATEGORY");

        const ok = await asA().post("/v1/entries", { type: "expense", amountMinor: 1, title: "x", categoryId: await categoryId(userA, "expense", "ช้อปปิ้ง") });
        assert.equal(ok.status, 201);
    });

    test("กฎข้ามฟิลด์ใน model → 400 VALIDATION_ERROR (ไม่ใช่ 500)", async () => {
        for (const body of [
            { type: "expense", title: "ไม่มียอด" },
            { type: "income", title: "ไม่มียอด" },
            { type: "note", title: "มียอด", amountMinor: 100 },
        ]) {
            const res = await asA().post("/v1/entries", body);
            assert.equal(res.status, 400, JSON.stringify(body));
            assert.equal(res.body.code, "VALIDATION_ERROR");
        }
        const note = await asA().post("/v1/entries", { type: "note", title: "จดไว้", tags: ["Idea"] });
        assert.equal(note.status, 201);
        assert.equal(data<IEntryDto>(note).categoryId, undefined);
        assert.deepEqual(data<IEntryDto>(note).tags, ["idea"]);
    });

    test("กันบันทึกซ้ำ (FR-CAP-10): externalId เดิม → 200 รายการเดิม, ลบแล้วก็ไม่สร้างใหม่, คนละผู้ใช้ซ้ำได้", async () => {
        const body = { type: "expense", amountMinor: 8000, title: "ข้าว", externalId: "app:123e4567-e89b-12d3-a456-426614174000" };
        const first = await asA().post("/v1/entries", body);
        assert.equal(first.status, 201);
        const second = await asA().post("/v1/entries", { ...body, amountMinor: 9999 });
        assert.equal(second.status, 200);
        assert.equal(data<IEntryDto>(second).id, data<IEntryDto>(first).id);
        assert.equal(data<IEntryDto>(second).amountMinor, 8000);
        assert.equal(await Entry.countDocuments({ userId: userA, externalId: body.externalId }), 1);

        await asA().delete(`/v1/entries/${data<IEntryDto>(first).id}`);
        const third = await asA().post("/v1/entries", body);
        assert.equal(third.status, 200);
        assert.equal(data<IEntryDto>(third).id, data<IEntryDto>(first).id);
        assert.ok(data<IEntryDto>(third).deletedAt, "ต้องคืนรายการที่ลบแล้วตามเดิม ไม่ใช่สร้างกลับมา");
        assert.equal(await Entry.countDocuments({ userId: userA, externalId: body.externalId }), 1);

        assert.equal((await asB().post("/v1/entries", body)).status, 201);
    });

    test("ยิงพร้อมกัน externalId เดียวกัน → สร้างได้รายการเดียว", async () => {
        const body = { type: "expense", amountMinor: 100, title: "พร้อมกัน", externalId: "app:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" };
        const results = await Promise.all(Array.from({ length: 8 }, () => asA().post("/v1/entries", body)));
        assert.equal(results.filter((r) => r.status === 201).length, 1);
        assert.equal(results.filter((r) => r.status === 200).length, 7);
        assert.equal(await Entry.countDocuments({ userId: userA, externalId: body.externalId }), 1);
    });
});

describe("entries: อ่าน/แก้/ลบ/กู้คืน", () => {
    const create = async (extra: Record<string, unknown> = {}) =>
        data<IEntryDto>(await asA().post("/v1/entries", { type: "expense", amountMinor: 5000, title: "ทดสอบ", ...extra }));

    test("GET /:id — ของคนอื่นหรือไม่มีจริง → 404", async () => {
        const e = await create();
        assert.equal(data<IEntryDto>(await asA().get(`/v1/entries/${e.id}`)).title, "ทดสอบ");
        assert.equal((await asB().get(`/v1/entries/${e.id}`)).status, 404);
        const missing = await asA().get(`/v1/entries/${new Types.ObjectId()}`);
        assert.equal(missing.status, 404);
        assert.equal(missing.body.code, "ENTRY_NOT_FOUND");
    });

    test("PATCH: แก้ยอด/ชื่อ/โน้ต/tags/เวลา/หมวด และล้างด้วย null", async () => {
        const e = await create({ note: "โน้ตเดิม" });
        const shopping = await categoryId(userA, "expense", "ช้อปปิ้ง");
        const res = await asA().patch(`/v1/entries/${e.id}`, {
            amountMinor: 7000,
            title: "ชื่อใหม่",
            tags: ["A", "a", "b"],
            categoryId: shopping,
            occurredAt: "2026-12-01T05:00:00Z",
        });
        assert.equal(res.status, 200);
        const updated = data<IEntryDto>(res);
        assert.equal(updated.amountMinor, 7000);
        assert.equal(updated.title, "ชื่อใหม่");
        assert.deepEqual(updated.tags, ["a", "b"]);
        assert.equal(updated.categoryId, shopping);
        assert.equal(updated.occurredAt, "2026-12-01T05:00:00.000Z");

        const cleared = data<IEntryDto>(await asA().patch(`/v1/entries/${e.id}`, { note: null, categoryId: null }));
        assert.equal(cleared.note, undefined);
        assert.equal(cleared.categoryId, undefined);
        assert.ok(Date.parse(cleared.updatedAt) >= Date.parse(e.updatedAt));
    });

    test("PATCH: หมวดผิดประเภท → 400, note ห้ามมียอด → 400, ของคนอื่น/ลบแล้ว → 404", async () => {
        const e = await create();
        const income = await categoryId(userA, "income", "เงินเดือน");
        assert.equal((await asA().patch(`/v1/entries/${e.id}`, { categoryId: income })).body.code, "INVALID_CATEGORY");

        const note = data<IEntryDto>(await asA().post("/v1/entries", { type: "note", title: "จด" }));
        const bad = await asA().patch(`/v1/entries/${note.id}`, { amountMinor: 100 });
        assert.equal(bad.status, 400);
        assert.equal(bad.body.code, "VALIDATION_ERROR");

        assert.equal((await asB().patch(`/v1/entries/${e.id}`, { title: "แอบแก้" })).status, 404);
        await asA().delete(`/v1/entries/${e.id}`);
        assert.equal((await asA().patch(`/v1/entries/${e.id}`, { title: "แก้ของที่ลบแล้ว" })).status, 404);
        // ไม่มีผลข้างเคียงจากคำขอที่พัง
        assert.equal((await Entry.findById(e.id).lean())?.title, "ทดสอบ");
    });

    test("DELETE → soft delete, หายจาก GET/list, อยู่ในถังขยะ, ลบซ้ำ 404, RESTORE กลับมาได้", async () => {
        const e = await create({ title: "จะลบ" });
        const deleted = await asA().delete(`/v1/entries/${e.id}`);
        assert.equal(deleted.status, 200);
        assert.ok(data<IEntryDto>(deleted).deletedAt);

        assert.equal((await asA().get(`/v1/entries/${e.id}`)).status, 404);
        assert.equal((await asA().delete(`/v1/entries/${e.id}`)).status, 404);
        assert.ok(await Entry.findById(e.id), "ต้องยังอยู่ใน DB (soft delete)");

        const list = data<IEntryDto[]>(await asA().get("/v1/entries?q=จะลบ"));
        assert.equal(list.length, 0);
        const trash = data<IEntryDto[]>(await asA().get("/v1/entries?q=จะลบ&trashed=true"));
        assert.deepEqual(trash.map((x) => x.id), [e.id]);

        assert.equal((await asB().post(`/v1/entries/${e.id}/restore`)).status, 404);
        const restored = await asA().post(`/v1/entries/${e.id}/restore`);
        assert.equal(restored.status, 200);
        assert.equal(data<IEntryDto>(restored).deletedAt, undefined);
        assert.equal((await asA().get(`/v1/entries/${e.id}`)).status, 200);
        assert.equal((await asA().post(`/v1/entries/${e.id}/restore`)).status, 404);
    });
});

describe("entries: list / กรอง / แบ่งหน้า", () => {
    // ผู้ใช้แยกต่างหากเพื่อให้นับแม่นยำ ไม่ปนกับ test อื่น
    const lister = new Types.ObjectId();
    const asLister = () => makeClient(server.baseUrl, { "x-test-user": lister.toString() });
    let food: Types.ObjectId;
    let travel: Types.ObjectId;

    before(async () => {
        await seedDefaultCategories(lister);
        food = new Types.ObjectId(await categoryId(lister, "expense", "อาหารและเครื่องดื่ม"));
        travel = new Types.ObjectId(await categoryId(lister, "expense", "เดินทาง"));
        const docs = [
            // 25 รายการเพื่อทดสอบแบ่งหน้า: วันที่ 1..25 ธ.ค. เวลา 05:00Z (12:00 ไทย) ยอด 100*วัน
            ...Array.from({ length: 25 }, (_, i) =>
                newEntry(lister, `2026-12-${String(i + 1).padStart(2, "0")}T05:00:00Z`, { title: `รายการ${i + 1}`, amountMinor: (i + 1) * 100, categoryId: food }),
            ),
            // ขอบเขตวัน (เขตเวลาไทย): 9 ม.ค. 00:00 ไทย พอดี และก่อนหน้า 1 วินาที
            newEntry(lister, "2027-01-08T17:00:00Z", { title: "ขอบต้นวัน" }),
            newEntry(lister, "2027-01-08T16:59:59Z", { title: "ก่อนขอบ" }),
            newEntry(lister, "2027-01-09T16:59:59Z", { title: "ท้ายวัน" }),
            newEntry(lister, "2027-01-09T17:00:00Z", { title: "วันถัดไป" }),
            newEntry(lister, "2026-06-01T05:00:00Z", { title: "Coffee Shop", note: "ร้าน A+B (พิเศษ)", tags: ["work"], categoryId: travel, amountMinor: 99999 }),
            newEntry(lister, "2026-06-02T05:00:00Z", { type: "income", title: "ขายของ", amountMinor: 5000 }),
            newEntry(lister, "2026-06-03T05:00:00Z", { type: "note", title: "โน้ต", amountMinor: undefined }),
            newEntry(lister, "2026-06-04T05:00:00Z", { title: "ลบแล้ว", deletedAt: new Date() }),
        ];
        await Entry.insertMany(docs);
    });

    test("แบ่งหน้า: เรียงใหม่→เก่า, ครบทุกรายการไม่ซ้ำไม่ตก, total ถูก", async () => {
        const seen: string[] = [];
        let total = 0;
        for (const page of [1, 2, 3]) {
            const res = await asLister().get(`/v1/entries?from=2026-12-01&to=2026-12-31&limit=10&page=${page}`);
            assert.equal(res.status, 200);
            const items = data<IEntryDto[]>(res);
            total = (res.body.pagination as { total: number }).total;
            assert.equal(items.length, page === 3 ? 5 : 10);
            seen.push(...items.map((i) => i.id));
        }
        assert.equal(total, 25);
        assert.equal(new Set(seen).size, 25);
        const first = data<IEntryDto[]>(await asLister().get("/v1/entries?from=2026-12-01&to=2026-12-31&limit=3"));
        assert.deepEqual(first.map((i) => i.title), ["รายการ25", "รายการ24", "รายการ23"]);
        assert.deepEqual((await asLister().get("/v1/entries?limit=3&page=2")).body.pagination, { page: 2, limit: 3, total: 25 + 4 + 3 });
        assert.equal(data<IEntryDto[]>(await asLister().get("/v1/entries?page=999")).length, 0);
    });

    test("ช่วงวันที่แบบวันที่ล้วนตามเขตเวลาไทย: รวมวันที่ from และ to", async () => {
        const res = data<IEntryDto[]>(await asLister().get("/v1/entries?from=2027-01-09&to=2027-01-09"));
        assert.deepEqual(res.map((i) => i.title).sort(), ["ขอบต้นวัน", "ท้ายวัน"].sort());
    });

    test("ช่วงเวลาแบบ ISO: from รวม to ไม่รวม", async () => {
        const res = data<IEntryDto[]>(await asLister().get("/v1/entries?from=2027-01-08T17:00:00Z&to=2027-01-09T17:00:00Z"));
        assert.equal(res.length, 2);
        const none = data<IEntryDto[]>(await asLister().get("/v1/entries?from=2027-01-09T16:59:59.500Z&to=2027-01-09T17:00:00Z"));
        assert.equal(none.length, 0);
    });

    test("กรอง type / หมวด / ยอด / tag", async () => {
        assert.deepEqual(data<IEntryDto[]>(await asLister().get("/v1/entries?type=income")).map((i) => i.title), ["ขายของ"]);
        assert.deepEqual(data<IEntryDto[]>(await asLister().get("/v1/entries?type=note")).map((i) => i.title), ["โน้ต"]);
        assert.deepEqual(data<IEntryDto[]>(await asLister().get(`/v1/entries?categoryId=${travel}`)).map((i) => i.title), ["Coffee Shop"]);
        const amounts = data<IEntryDto[]>(await asLister().get("/v1/entries?from=2026-12-01&to=2026-12-31&minAmountMinor=2400&maxAmountMinor=2500&sort=amountMinor"));
        assert.deepEqual(amounts.map((i) => i.amountMinor), [2400, 2500]);
        assert.deepEqual(data<IEntryDto[]>(await asLister().get("/v1/entries?tag=WORK")).map((i) => i.title), ["Coffee Shop"]);
    });

    test("ค้นคำ: ทั้ง title และ note, ไม่สนตัวพิมพ์, อักขระพิเศษเป็นข้อความตรงตัว", async () => {
        const titles = async (q: string) => data<IEntryDto[]>(await asLister().get(`/v1/entries?q=${encodeURIComponent(q)}`)).map((i) => i.title);
        assert.deepEqual(await titles("coffee"), ["Coffee Shop"]);
        assert.deepEqual(await titles("ร้าน a+b"), ["Coffee Shop"]);
        assert.deepEqual(await titles("(พิเศษ)"), ["Coffee Shop"]);
        assert.deepEqual(await titles("รายการ2"), ["รายการ25", "รายการ24", "รายการ23", "รายการ22", "รายการ21", "รายการ20", "รายการ2"]);
        // "(" เดี่ยวๆ จะตรงกับ note ของ Coffee Shop จริง จึงใช้ชุดที่ไม่มีในข้อมูลทดสอบ
        for (const q of [".*", "(a", "[a-", "\\", "a|b", "(x+)+$"]) {
            assert.deepEqual(await titles(q), [], q);
        }
    });

    test("เรียงตามยอด และ default ไม่รวมรายการที่ลบ", async () => {
        const top = data<IEntryDto[]>(await asLister().get("/v1/entries?sort=-amountMinor&limit=1"));
        assert.equal(top[0].amountMinor, 99999);
        assert.equal(data<IEntryDto[]>(await asLister().get("/v1/entries?q=ลบแล้ว")).length, 0);
    });

    test("แยกข้อมูลผู้ใช้: B ไม่เห็นอะไรของ lister", async () => {
        const res = await asB().get("/v1/entries?limit=100");
        assert.equal(res.status, 200);
        assert.ok(data<IEntryDto[]>(res).every((i) => !i.title.startsWith("รายการ")));
    });
});

describe("summary", () => {
    const sUser = new Types.ObjectId();
    const asS = () => makeClient(server.baseUrl, { "x-test-user": sUser.toString() });
    let food: Types.ObjectId;
    let shop: Types.ObjectId;
    let salary: Types.ObjectId;
    let retired: Types.ObjectId;

    before(async () => {
        await seedDefaultCategories(sUser);
        food = new Types.ObjectId(await categoryId(sUser, "expense", "อาหารและเครื่องดื่ม"));
        shop = new Types.ObjectId(await categoryId(sUser, "expense", "ช้อปปิ้ง"));
        salary = new Types.ObjectId(await categoryId(sUser, "income", "เงินเดือน"));
        const old = await Category.create({ userId: sUser, type: "expense", name: "หมวดเก่า", archivedAt: new Date() });
        retired = old._id;

        await Entry.insertMany([
            // ธันวาคม 2026 (ไทย)
            newEntry(sUser, "2026-11-30T17:00:00Z", { amountMinor: 1000, categoryId: food }), // = 1 ธ.ค. 00:00 ไทย → ธันวาคม
            newEntry(sUser, "2026-12-08T17:30:00Z", { amountMinor: 2000, categoryId: food }), // = 9 ธ.ค. 00:30 ไทย
            newEntry(sUser, "2026-12-09T05:00:00Z", { amountMinor: 500, categoryId: shop }),
            newEntry(sUser, "2026-12-10T05:00:00Z", { amountMinor: 700 }), // ไม่มีหมวด
            newEntry(sUser, "2026-12-10T06:00:00Z", { amountMinor: 300, categoryId: retired }),
            newEntry(sUser, "2026-12-05T05:00:00Z", { type: "income", amountMinor: 3000000, categoryId: salary }),
            // ต้องไม่ถูกนับ
            newEntry(sUser, "2026-12-09T05:00:00Z", { amountMinor: 99999, deletedAt: new Date() }),
            newEntry(sUser, "2026-12-09T05:00:00Z", { amountMinor: 88888, currency: "USD" }),
            newEntry(sUser, "2026-12-09T05:00:00Z", { type: "note", amountMinor: undefined }),
            newEntry(userB, "2026-12-09T05:00:00Z", { amountMinor: 77777 }),
            newEntry(sUser, "2026-12-31T17:00:00Z", { amountMinor: 66666 }), // = 1 ม.ค. 2027 00:00 ไทย → ไม่ใช่ธันวาคม
            // พฤศจิกายน 2026 (เดือนก่อน)
            newEntry(sUser, "2026-11-30T16:59:59Z", { amountMinor: 4000, categoryId: food }), // = 30 พ.ย. 23:59:59 ไทย
            newEntry(sUser, "2026-11-15T05:00:00Z", { type: "income", amountMinor: 100000, categoryId: salary }),
        ]);
    });

    test("สรุปเดือนธันวาคม: ยอดรวม, รายหมวด (รวมหมวดที่ archive และไม่มีหมวด), รายวันตามเวลาไทย", async () => {
        const res = await asS().get("/v1/summary?month=2026-12");
        assert.equal(res.status, 200);
        const s = data<ISummaryResult>(res);
        assert.equal(s.currency, "THB");
        assert.equal(s.timezone, "Asia/Bangkok");
        assert.deepEqual(s.current.totals, { expenseMinor: 4500, incomeMinor: 3000000, netMinor: 3000000 - 4500, expenseCount: 5, incomeCount: 1 });
        assert.equal(s.current.from, "2026-11-30T17:00:00.000Z");
        assert.equal(s.current.to, "2026-12-31T17:00:00.000Z");

        const row = (name: string | null, type = "expense") => s.current.byCategory.find((r) => r.name === name && r.type === type);
        assert.equal(row("อาหารและเครื่องดื่ม")?.totalMinor, 3000);
        assert.equal(row("อาหารและเครื่องดื่ม")?.count, 2);
        assert.equal(row("ช้อปปิ้ง")?.totalMinor, 500);
        assert.equal(row("หมวดเก่า")?.totalMinor, 300);
        assert.equal(row(null)?.totalMinor, 700);
        assert.equal(row(null)?.categoryId, null);
        assert.equal(row("เงินเดือน", "income")?.totalMinor, 3000000);
        assert.deepEqual(s.current.byCategory.map((r) => r.totalMinor), [...s.current.byCategory.map((r) => r.totalMinor)].sort((a, b) => b - a));

        assert.deepEqual(s.current.daily, [
            { date: "2026-12-01", expenseMinor: 1000, incomeMinor: 0 },
            { date: "2026-12-05", expenseMinor: 0, incomeMinor: 3000000 },
            { date: "2026-12-09", expenseMinor: 2500, incomeMinor: 0 },
            { date: "2026-12-10", expenseMinor: 1000, incomeMinor: 0 },
        ]);
    });

    test("เทียบกับเดือนก่อน (พฤศจิกายน) — ขอบเขตเดือนตามเวลาไทย", async () => {
        const s = data<ISummaryResult>(await asS().get("/v1/summary?month=2026-12"));
        assert.deepEqual(s.previous.totals, { expenseMinor: 4000, incomeMinor: 100000, netMinor: 96000, expenseCount: 1, incomeCount: 1 });
        assert.equal(s.previous.to, s.current.from);
    });

    test("from/to กำหนดเอง เทียบกับช่วงที่ยาวเท่ากันก่อนหน้า", async () => {
        const s = data<ISummaryResult>(await asS().get("/v1/summary?from=2026-12-09&to=2026-12-10"));
        assert.equal(s.current.totals.expenseMinor, 2000 + 500 + 700 + 300);
        assert.equal(s.previous.from, "2026-12-06T17:00:00.000Z");
        assert.equal(s.previous.to, "2026-12-08T17:00:00.000Z");
    });

    test("ไม่ระบุอะไร = เดือนปัจจุบันตามเวลาไทย (เท่ากับระบุ month เอง) และผู้ใช้ที่ไม่มีข้อมูลได้ศูนย์", async () => {
        const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).format(new Date());
        const implicit = await asS().get("/v1/summary");
        assert.equal(implicit.status, 200);
        const explicit = data<ISummaryResult>(await asS().get(`/v1/summary?month=${month}`));
        assert.equal(data<ISummaryResult>(implicit).current.from, explicit.current.from);
        assert.equal(data<ISummaryResult>(implicit).current.to, explicit.current.to);
        assert.ok(data<ISummaryResult>(implicit).current.from < new Date().toISOString());
        assert.ok(data<ISummaryResult>(implicit).current.to > new Date().toISOString());

        const empty = data<ISummaryResult>(await makeClient(server.baseUrl, { "x-test-user": new Types.ObjectId().toString() }).get("/v1/summary?month=2026-12"));
        assert.deepEqual(empty.current.totals, { expenseMinor: 0, incomeMinor: 0, netMinor: 0, expenseCount: 0, incomeCount: 0 });
        assert.deepEqual(empty.current.byCategory, []);
        assert.deepEqual(empty.current.daily, []);
    });

    test("ลบรายการแล้วยอดลด กู้คืนแล้วยอดกลับ", async () => {
        const e = data<IEntryDto>(await asS().post("/v1/entries", { type: "expense", amountMinor: 123, title: "ชั่วคราว", occurredAt: "2026-12-12T05:00:00Z" }));
        const total = async () => data<ISummaryResult>(await asS().get("/v1/summary?month=2026-12")).current.totals.expenseMinor;
        assert.equal(await total(), 4500 + 123);
        await asS().delete(`/v1/entries/${e.id}`);
        assert.equal(await total(), 4500);
        await asS().post(`/v1/entries/${e.id}/restore`);
        assert.equal(await total(), 4500 + 123);
    });
});

test("ไม่มี database ชั่วคราวอื่นค้างจากการรันนี้ (ตรวจชื่อ)", () => {
    assert.match(db.dbName, /_itest_[0-9a-f]{8}$/);
});
