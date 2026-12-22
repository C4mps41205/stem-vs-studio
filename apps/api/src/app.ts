import cors from "cors";
import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { pinoHttp } from "pino-http";
import { loadEnv, parseAppOrigins } from "./config.js";
import { getLogger, serializeError, serializeRequest, shouldIgnoreRequest } from "./lib/logger.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { projectsRouter } from "./modules/projects/projects.routes.js";
import { systemRouter } from "./modules/system/system.routes.js";

export function createApp() {
  const env = loadEnv();
  const logger = getLogger();
  const app = express();

  app.disable("x-powered-by");
  app.use(
    pinoHttp({
      logger,
      // pino-http installs its own serializers on the child logger, so the
      // safe serializers must be passed here as well as on the base logger.
      serializers: { err: serializeError, req: serializeRequest },
      autoLogging: {
        ignore: (req) => shouldIgnoreRequest(req.url ?? ""),
      },
    })
  );
  app.use(helmet());
  const allowedOrigins = new Set(
    [env.WEB_ORIGIN, ...parseAppOrigins(env)].map((origin) => origin.replace(/\/+$/, ""))
  );
  app.use(
    cors({
      origin: (origin, callback) =>
        callback(null, !origin || allowedOrigins.has(origin.replace(/\/+$/, ""))),
      credentials: true,
    })
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "stem-vs-studio-api",
      env: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/auth", authRouter);
  app.use("/api", projectsRouter);
  app.use("/api/system", systemRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  app.use(
    (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      logger.error({ err }, "unhandled error");
      res.status(500).json({ error: "internal_error" });
    }
  );

  return { app, env };
}
