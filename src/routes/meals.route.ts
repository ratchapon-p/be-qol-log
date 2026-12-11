import express from "express";
import { getAuth, requireScope } from "../middlewares/auth.middleware";
import { getValidated, validateBody, validateParams, validateQuery } from "../middlewares/validate.middleware";
import { idParamsSchema } from "../schemas/common.schema";
import { ListMealsQuery, UpdateMealBody, listMealsQuerySchema, updateMealSchema } from "../schemas/meal.schema";
import { deleteMeal, listMeals, restoreMeal, updateMeal } from "../services/meal.service";
import { resolveOptionalRange } from "../utils/dateRange.util";

// ดูและแก้มื้ออาหารบนเว็บ (FR-CAL-08) การบันทึกใหม่ทำผ่านบอท
const router = express.Router();

router.get("/", requireScope("meals:read"), validateQuery(listMealsQuerySchema), async (_req, res) => {
    const auth = getAuth(res);
    const { from, to, page, limit } = getValidated<ListMealsQuery>(res, "query");
    const range = resolveOptionalRange({ from, to }, auth.timezone);
    const { items, total } = await listMeals(auth.userId, { ...range, page, limit });
    res.json({ data: items, pagination: { page, limit, total } });
});

router.patch("/:id", requireScope("meals:write"), validateParams(idParamsSchema), validateBody(updateMealSchema), async (req, res) => {
    const { id } = getValidated<{ id: string }>(res, "params");
    res.json({ data: await updateMeal(getAuth(res).userId, id, req.body as UpdateMealBody) });
});

router.delete("/:id", requireScope("meals:write"), validateParams(idParamsSchema), async (_req, res) => {
    const { id } = getValidated<{ id: string }>(res, "params");
    res.json({ data: await deleteMeal(getAuth(res).userId, id) });
});

router.post("/:id/restore", requireScope("meals:write"), validateParams(idParamsSchema), async (_req, res) => {
    const { id } = getValidated<{ id: string }>(res, "params");
    res.json({ data: await restoreMeal(getAuth(res).userId, id) });
});

export default router;
