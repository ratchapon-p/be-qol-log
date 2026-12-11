import express from "express";
import { createApiKeyAuth } from "../middlewares/apiKeyAuth.middleware";
import { requireAuth } from "../middlewares/auth.middleware";
import { defaultLimiters, rateLimit } from "../middlewares/rateLimit.middleware";
import { createSessionAuth } from "../middlewares/sessionAuth.middleware";
import { config } from "../static/config";
import { parseWebSettings } from "../utils/webSettings.util";
import categoriesRouter from "./categories.route";
import entriesRouter from "./entries.route";
import mealsRouter from "./meals.route";
import meRouter from "./me.route";
import summaryRouter from "./summary.route";

const router = express.Router();

// ลำดับสำคัญ: จำกัดอัตราต่อ IP ก่อน (รวม request ที่ไม่ผ่าน auth) → ยืนยันตัวตน → ค่อยถึง route
// ผู้ยืนยันตัวตนมีสองทาง: API key (Bearer) และ session ของเว็บ (cookie จากลิงก์ login ของบอท, FR-SEC-03)
// requireAuth ยัง fail closed: ไม่มี res.locals.auth = 401
router.use(rateLimit(defaultLimiters.ip));
const web = parseWebSettings(config.webSetting.baseUrl, config.serverSetting.port);
router.use("/v1", createApiKeyAuth(defaultLimiters.authFailure), createSessionAuth(web.origin), requireAuth);
router.use("/v1/me", meRouter);
router.use("/v1/entries", entriesRouter);
router.use("/v1/categories", categoriesRouter);
router.use("/v1/summary", summaryRouter);
router.use("/v1/meals", mealsRouter);

export default router;
