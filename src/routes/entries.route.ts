import express from "express";
import { getAuth, requireScope } from "../middlewares/auth.middleware";
import { getValidated, validateBody, validateParams, validateQuery } from "../middlewares/validate.middleware";
import { idParamsSchema } from "../schemas/common.schema";
import {
    CreateEntryBody,
    ListEntriesQuery,
    UpdateEntryBody,
    createEntrySchema,
    listEntriesQuerySchema,
    updateEntrySchema,
} from "../schemas/entry.schema";
import { createEntry, deleteEntry, getEntry, listEntries, restoreEntry, updateEntry } from "../services/entry.service";
import { resolveOptionalRange } from "../utils/dateRange.util";

// route บางๆ: validate → เรียก service → ตอบ (กฎทั้งหมดอยู่ที่ services/)
const router = express.Router();

router.post("/", requireScope("entries:write"), validateBody(createEntrySchema), async (req, res) => {
    const auth = getAuth(res);
    const body = req.body as CreateEntryBody;
    const { entry, created } = await createEntry(auth.userId, {
        ...body,
        currency: body.currency ?? auth.currency,
        // ช่องทางมาจากการยืนยันตัวตน ไม่ให้ client ระบุเอง
        source: auth.source,
    });
    // 200 = externalId นี้เคยบันทึกแล้ว คืนรายการเดิม
    res.status(created ? 201 : 200).json({ data: entry });
});

router.get("/", requireScope("entries:read"), validateQuery(listEntriesQuerySchema), async (_req, res) => {
    const auth = getAuth(res);
    const { from: fromText, to: toText, ...rest } = getValidated<ListEntriesQuery>(res, "query");
    const range = resolveOptionalRange({ from: fromText, to: toText }, auth.timezone);
    const { items, page, limit, total } = await listEntries(auth.userId, { ...rest, ...range });
    res.json({ data: items, pagination: { page, limit, total } });
});

router.get("/:id", requireScope("entries:read"), validateParams(idParamsSchema), async (_req, res) => {
    const { id } = getValidated<{ id: string }>(res, "params");
    res.json({ data: await getEntry(getAuth(res).userId, id) });
});

router.patch("/:id", requireScope("entries:write"), validateParams(idParamsSchema), validateBody(updateEntrySchema), async (req, res) => {
    const { id } = getValidated<{ id: string }>(res, "params");
    res.json({ data: await updateEntry(getAuth(res).userId, id, req.body as UpdateEntryBody) });
});

// soft delete: ตอบรายการที่ลบเพื่อให้ client เสนอปุ่ม "เลิกลบ" ได้
router.delete("/:id", requireScope("entries:write"), validateParams(idParamsSchema), async (_req, res) => {
    const { id } = getValidated<{ id: string }>(res, "params");
    res.json({ data: await deleteEntry(getAuth(res).userId, id) });
});

router.post("/:id/restore", requireScope("entries:write"), validateParams(idParamsSchema), async (_req, res) => {
    const { id } = getValidated<{ id: string }>(res, "params");
    res.json({ data: await restoreEntry(getAuth(res).userId, id) });
});

export default router;
