import express from "express";
import { getAuth } from "../middlewares/auth.middleware";

// ให้หน้าเว็บถามว่า "ล็อกอินอยู่ไหม" และใช้เขตเวลา/สกุลเงินของผู้ใช้
const router = express.Router();

router.get("/", (_req, res) => {
    const { timezone, currency, source } = getAuth(res);
    res.json({ data: { timezone, currency, source } });
});

export default router;
