import { randomUUID } from "node:crypto";
import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { z } from "zod";
import { isLogsViewerEnabled, loadEnv, parseLogsViewerAllowedEmails } from "../../config.js";
import { handleRouteError } from "../../lib/http.js";
import { sanitizeContext } from "../../lib/sanitize.js";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { logStore, type LogEntry } from "./logs.store.js";

export const systemRouter = Router();

const clientLogsLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  // The limiter runs after requireAuth, so authenticated requests are keyed
  // per user; the IP fallback is normalized for IPv6 by ipKeyGenerator.
  keyGenerator: (req) => {
    const userId = (req as AuthenticatedRequest).user?.id;
    return userId ? `user:${userId}` : ipKeyGenerator(req.ip ?? "");
  },
});

/** Client clocks further than this from the server are ignored. */
const CLIENT_TIMESTAMP_MAX_SKEW_MS = 5 * 60_000;

const logLevelSchema = z.enum(["error", "warn", "info", "debug"]);
const logSourceSchema = z.enum(["api", "web"]);
const isoDateTimeSchema = z.string().datetime({ offset: true });

const logsQuerySchema = z.object({
  level: logLevelSchema.optional(),
  source: logSourceSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  since: isoDateTimeSchema.optional(),
});

const clientLogsSchema = z.object({
  entries: z
    .array(
      z.object({
        level: logLevelSchema,
        message: z.string().min(1).max(2000),
        timestamp: isoDateTimeSchema.optional(),
        context: z.record(z.string(), z.unknown()).optional(),
      })
    )
    .max(20),
});

systemRouter.use(requireAuth);

function logsViewerEnabled(): boolean {
  return isLogsViewerEnabled(loadEnv());
}

function logsViewerAllowed(req: AuthenticatedRequest): boolean {
  const allowedEmails = parseLogsViewerAllowedEmails(loadEnv());
  if (allowedEmails.length === 0) return true;
  return allowedEmails.includes((req.user?.email ?? "").toLowerCase());
}

function resolveClientTimestamp(timestamp: string | undefined): string {
  const now = Date.now();
  if (!timestamp) return new Date(now).toISOString();
  const parsed = Date.parse(timestamp);
  if (Number.isNaN(parsed) || Math.abs(parsed - now) > CLIENT_TIMESTAMP_MAX_SKEW_MS) {
    return new Date(now).toISOString();
  }
  return new Date(parsed).toISOString();
}

systemRouter.get("/logs", (req: AuthenticatedRequest, res) => {
  try {
    // Hide the feature entirely when disabled; check before validating input.
    if (!logsViewerEnabled()) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (!logsViewerAllowed(req)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const query = logsQuerySchema.parse(req.query);
    res.json({ entries: logStore.query(query) });
  } catch (err) {
    handleRouteError(err, res);
  }
});

systemRouter.post("/logs/client", clientLogsLimiter, (req: AuthenticatedRequest, res) => {
  try {
    if (!logsViewerEnabled()) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (!logsViewerAllowed(req)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const body = clientLogsSchema.parse(req.body);
    for (const entry of body.entries) {
      const context = entry.context ? sanitizeContext(entry.context) : undefined;
      const logEntry: LogEntry = {
        id: randomUUID(),
        timestamp: resolveClientTimestamp(entry.timestamp),
        level: entry.level,
        source: "web",
        message: entry.message,
      };
      if (context) logEntry.context = context;
      logStore.append(logEntry);
    }
    res.status(201).json({ accepted: body.entries.length });
  } catch (err) {
    handleRouteError(err, res);
  }
});
