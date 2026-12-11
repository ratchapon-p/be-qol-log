import express from "express";
import { getAuth, requireScope } from "../middlewares/auth.middleware";
import { getValidated, validateQuery } from "../middlewares/validate.middleware";
import { SummaryQuery, summaryQuerySchema } from "../schemas/summary.schema";
import { getSummary } from "../services/summary.service";
import { resolveSummaryPeriod } from "../utils/dateRange.util";

const router = express.Router();

router.get("/", requireScope("summary:read"), validateQuery(summaryQuerySchema), async (_req, res) => {
    const auth = getAuth(res);
    const query = getValidated<SummaryQuery>(res, "query");
    const period = resolveSummaryPeriod(query, auth.timezone, new Date());
    res.json({ data: await getSummary(auth.userId, { currency: auth.currency, timezone: auth.timezone, period }) });
});

export default router;
