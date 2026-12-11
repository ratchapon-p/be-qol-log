import { ErrorRequestHandler, RequestHandler } from "express";
import { Error as MongooseError } from "mongoose";
import { AppError } from "../utils/appError.util";
import { logger } from "../utils/logger.util";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const globalErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
      ...(err.details === undefined ? {} : { details: err.details }),
    });
    return;
  }

  // กฎใน model (เช่น note ห้ามมียอด) พังที่ชั้น mongoose: เป็นความผิดของ input จึงตอบ 400 ไม่ใช่ 500
  if (err instanceof MongooseError.ValidationError) {
    res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Invalid data",
      details: Object.values(err.errors).map((e) => ({ field: e.path, message: e.message })),
    });
    return;
  }

  const status = Number(err?.statusCode || err?.status);
  const statusCode = status >= 400 && status < 600 ? status : 500;

  const code = statusCode >= 500 ? "SERVER_ERROR" : "BAD_REQUEST";

  if (statusCode >= 500) {
    logger.error("Unhandled error", { errors: err?.stack ?? String(err) });
  }

  res.status(statusCode).json({ code });
};

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ code: "NOT_FOUND" });
};
