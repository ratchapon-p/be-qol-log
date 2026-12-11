import { RequestHandler, Response } from "express";
import { ZodType, z } from "zod";

const toDetails = (error: z.ZodError) =>
    error.issues.map((i) => ({
        field: i.path.join("."),
        message: i.message,
    }));

export const validateBody = (schema: ZodType): RequestHandler => (req, res, next) => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
        res.status(400).json({
            code: "VALIDATION_ERROR",
            message: "Invalid request body",
            details: toDetails(result.error),
        });
        return;
    }

    req.body = result.data;
    next();
};

// Express 5: req.query เป็น getter อ่านอย่างเดียว เขียนทับไม่ได้ จึงเก็บผลที่ผ่าน schema ไว้ที่ res.locals
// อ่านกลับด้วย getValidated<T>(res, "query")
export const validateQuery = (schema: ZodType): RequestHandler => (req, res, next) => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
        res.status(400).json({
            code: "VALIDATION_ERROR",
            message: "Invalid query string",
            details: toDetails(result.error),
        });
        return;
    }

    res.locals.query = result.data;
    next();
};

export const validateParams = (schema: ZodType): RequestHandler => (req, res, next) => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
        res.status(400).json({
            code: "VALIDATION_ERROR",
            message: "Invalid path parameter",
            details: toDetails(result.error),
        });
        return;
    }

    res.locals.params = result.data;
    next();
};

// T = z.output<typeof schema> ของ schema ที่ใช้กับ validateQuery/validateParams ใน route เดียวกัน
export const getValidated = <T>(res: Response, key: "query" | "params"): T => res.locals[key] as T;
