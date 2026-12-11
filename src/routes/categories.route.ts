import express from "express";
import { getAuth, requireScope } from "../middlewares/auth.middleware";
import { getValidated, validateBody, validateParams, validateQuery } from "../middlewares/validate.middleware";
import {
    CreateCategoryBody,
    ListCategoriesQuery,
    UpdateCategoryBody,
    createCategorySchema,
    listCategoriesQuerySchema,
    updateCategorySchema,
} from "../schemas/category.schema";
import { idParamsSchema } from "../schemas/common.schema";
import { createCategory, listCategories, updateCategory } from "../services/category.service";

const router = express.Router();

router.get("/", requireScope("categories:read"), validateQuery(listCategoriesQuerySchema), async (_req, res) => {
    const query = getValidated<ListCategoriesQuery>(res, "query");
    res.json({ data: await listCategories(getAuth(res).userId, query) });
});

router.post("/", requireScope("categories:write"), validateBody(createCategorySchema), async (req, res) => {
    res.status(201).json({ data: await createCategory(getAuth(res).userId, req.body as CreateCategoryBody) });
});

// ไม่มี DELETE: หมวดเลิกใช้ด้วย PATCH { archived: true } เพื่อไม่ให้ entry เก่าชี้ไปหาหมวดที่หายไป
router.patch("/:id", requireScope("categories:write"), validateParams(idParamsSchema), validateBody(updateCategorySchema), async (req, res) => {
    const { id } = getValidated<{ id: string }>(res, "params");
    res.json({ data: await updateCategory(getAuth(res).userId, id, req.body as UpdateCategoryBody) });
});

export default router;
