import type { Response } from "express";
import { ZodError } from "zod";
import { getLogger } from "./logger.js";

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function fail(status: number, code: string, message: string): never {
  throw new HttpError(status, code, message);
}

export function handleRouteError(err: unknown, res: Response): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "validation_error",
      issues: err.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
    return;
  }
  const dbError = err as { code?: string };
  if (dbError.code === "23505") {
    res
      .status(409)
      .json({ error: "conflict", message: "Resource already exists or limit reached." });
    return;
  }
  getLogger().error({ err }, "unhandled route error");
  res.status(500).json({ error: "internal_error" });
}
