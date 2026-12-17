import cors from "cors";
import express from "express";
import helmet from "helmet";
import { loadEnv } from "./config.js";

const env = loadEnv();

const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(
  cors({
    origin: env.WEB_ORIGIN,
    credentials: true
  })
);
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "stem-vs-studio-api",
    env: env.NODE_ENV,
    timestamp: new Date().toISOString()
  });
});

app.use((_req, res) => {
  res.status(404).json({ error: "not_found" });
});

app.listen(env.API_PORT, () => {
  console.log(`[api] listening on ${env.API_BASE_URL} (port ${env.API_PORT})`);
});
