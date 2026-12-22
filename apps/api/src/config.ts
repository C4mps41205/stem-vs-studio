import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(3000),
  API_BASE_URL: z.string().url().default("http://localhost:3000"),
  WEB_ORIGIN: z.string().url().default("http://localhost:5173"),
  APP_ORIGINS: z.string().optional().default(""),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  S3_ENDPOINT: z.string().url().default("http://localhost:9000"),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(1).default("stem-vs-studio"),
  S3_ACCESS_KEY_ID: z.string().min(1).default("minioadmin"),
  S3_SECRET_ACCESS_KEY: z.string().min(1).default("minioadmin"),
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  JWT_ACCESS_SECRET: z.string().min(16, "JWT_ACCESS_SECRET must be set"),
  JWT_REFRESH_SECRET: z.string().min(16, "JWT_REFRESH_SECRET must be set"),
  TOTP_ENCRYPTION_SECRET: z.string().min(32, "TOTP_ENCRYPTION_SECRET must be set"),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().positive().default(24),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(60),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(104857600),
  MAX_RECORDING_BYTES: z.coerce.number().int().positive().default(104857600),
  UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  FILE_URL_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
  AUDIO_QUEUE_NAME: z.string().min(1).default("audio"),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: z.enum(["true", "false"]).optional().default("false"),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
  SMTP_FROM: z.string().optional().default("no-reply@stem-vs-studio.local"),
  APP_NAME: z.string().default("Stem VS Studio"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  LOGS_VIEWER_ENABLED: z.enum(["true", "false"]).optional(),
  LOGS_VIEWER_ALLOWED_EMAILS: z.string().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

/**
 * Comma-separated origins for desktop/mobile app webviews. Kept separate from
 * WEB_ORIGIN, which remains the browser origin used in e-mail links.
 */
export function parseAppOrigins(env: AppEnv): string[] {
  return env.APP_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => {
      if (origin === "*") throw new Error("APP_ORIGINS cannot contain a wildcard origin");
      return origin.replace(/\/+$/, "");
    });
}

export function isAllowedOrigin(origin: string | undefined, env: AppEnv): boolean {
  if (!origin) return true;
  const normalized = origin.replace(/\/+$/, "");
  return (
    normalized === env.WEB_ORIGIN.replace(/\/+$/, "") || parseAppOrigins(env).includes(normalized)
  );
}

/**
 * The system logs viewer is opt-in: it is only served when
 * `LOGS_VIEWER_ENABLED` is explicitly "true". Production must keep it disabled
 * unless the deployment intentionally exposes it.
 */
export function isLogsViewerEnabled(env: AppEnv): boolean {
  return env.LOGS_VIEWER_ENABLED === "true";
}

/**
 * Parses `LOGS_VIEWER_ALLOWED_EMAILS` (comma-separated, case-insensitive).
 * An empty list means no allowlist restriction.
 */
export function parseLogsViewerAllowedEmails(env: AppEnv): string[] {
  return (env.LOGS_VIEWER_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}
