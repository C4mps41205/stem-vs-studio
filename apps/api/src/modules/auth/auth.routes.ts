import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import {
  registerSchema,
  loginSchema,
  refreshSchema,
  verifyEmailSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  totpConfirmSchema,
  totpDisableSchema,
  deviceStartSchema,
  deviceApproveSchema,
  deviceTokenSchema,
  appRefreshSchema,
  deleteAccountSchema,
} from "./auth.schemas.js";
import * as authService from "./auth.service.js";
import { AuthError } from "./auth.service.js";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { getLogger } from "../../lib/logger.js";

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
});
const strictLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
});
const deviceLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 200,
  standardHeaders: true,
  legacyHeaders: false,
});

authRouter.use(authLimiter);

function meta(req: Request) {
  return { ip: req.ip, userAgent: req.headers["user-agent"] as string | undefined };
}

function getRefreshToken(req: Request): string | undefined {
  const bodyToken = (req.body?.refreshToken as string | undefined) || undefined;
  const cookieToken = req.cookies?.refresh_token as string | undefined;
  return bodyToken || cookieToken;
}

function setRefreshCookie(res: Response, token: string) {
  const secure = process.env.NODE_ENV === "production";
  res.cookie("refresh_token", token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/api/auth",
    maxAge: 30 * 24 * 3600 * 1000,
  });
}

function clearRefreshCookie(res: Response) {
  res.clearCookie("refresh_token", { path: "/api/auth" });
}

function handleError(err: unknown, res: Response) {
  if (err instanceof AuthError)
    return res.status(err.status).json({ error: err.code, message: err.message });
  if (err instanceof z.ZodError)
    return res.status(400).json({
      error: "validation_error",
      issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  getLogger().error({ err }, "unexpected auth error");
  return res.status(500).json({ error: "internal_error" });
}

authRouter.post("/register", strictLimiter, async (req, res) => {
  try {
    const body = registerSchema.parse(req.body);
    res.status(201).json(await authService.register(body, meta(req)));
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post("/verify-email", strictLimiter, async (req, res) => {
  try {
    const body = verifyEmailSchema.parse(req.body);
    res.json(await authService.verifyEmail(body.token, meta(req)));
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post("/login", strictLimiter, async (req, res) => {
  try {
    const body = loginSchema.parse(req.body);
    const result = await authService.login(body, meta(req));
    if ("refreshToken" in result) {
      const { refreshToken, ...safe } = result;
      if (refreshToken) setRefreshCookie(res, refreshToken);
      res.json(safe);
      return;
    }
    res.json(result);
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post("/refresh", async (req, res) => {
  try {
    refreshSchema.parse(req.body ?? {});
    const token = getRefreshToken(req);
    if (!token) return res.status(401).json({ error: "missing_refresh_token" });
    const result = await authService.refresh(token, meta(req));
    const { refreshToken, ...safe } = result;
    setRefreshCookie(res, refreshToken);
    res.json(safe);
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post("/logout", async (req, res) => {
  try {
    await authService.logout(getRefreshToken(req), meta(req));
    clearRefreshCookie(res);
    res.json({ ok: true });
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post("/forgot-password", strictLimiter, async (req, res) => {
  try {
    const body = forgotPasswordSchema.parse(req.body);
    res.json(await authService.forgotPassword(body.email, meta(req)));
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post("/reset-password", strictLimiter, async (req, res) => {
  try {
    const body = resetPasswordSchema.parse(req.body);
    const result = await authService.resetPassword(body.token, body.newPassword, meta(req));
    clearRefreshCookie(res);
    res.json(result);
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post("/device/start", strictLimiter, async (req, res) => {
  try {
    const body = deviceStartSchema.parse(req.body ?? {});
    res.status(201).json(await authService.startDeviceAuthorization(body, meta(req)));
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post(
  "/device/approve",
  requireAuth,
  strictLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = deviceApproveSchema.parse(req.body);
      res.json(await authService.decideDeviceAuthorization(req.user!.id, body, meta(req)));
    } catch (err) {
      handleError(err, res);
    }
  }
);

authRouter.post("/device/token", deviceLimiter, async (req, res) => {
  try {
    const body = deviceTokenSchema.parse(req.body);
    res.json(await authService.pollDeviceToken(body.deviceCode, meta(req)));
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post("/app/refresh", authLimiter, async (req, res) => {
  try {
    const body = appRefreshSchema.parse(req.body);
    res.json(await authService.refresh(body.refreshToken, meta(req), "app"));
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.delete(
  "/account",
  requireAuth,
  strictLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = deleteAccountSchema.parse(req.body);
      const result = await authService.deleteAccount(req.user!.id, body, meta(req));
      clearRefreshCookie(res);
      res.json(result);
    } catch (err) {
      handleError(err, res);
    }
  }
);

authRouter.get("/me", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ user: await authService.getMe(req.user!.id) });
  } catch (err) {
    handleError(err, res);
  }
});

authRouter.post(
  "/two-factor/totp/setup",
  requireAuth,
  strictLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      res.json(await authService.setupTotp(req.user!.id, meta(req)));
    } catch (err) {
      handleError(err, res);
    }
  }
);

authRouter.post(
  "/two-factor/totp/confirm",
  requireAuth,
  strictLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = totpConfirmSchema.parse(req.body);
      res.json(await authService.confirmTotp(req.user!.id, body.code, meta(req)));
    } catch (err) {
      handleError(err, res);
    }
  }
);

authRouter.post(
  "/two-factor/totp/disable",
  requireAuth,
  strictLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const body = totpDisableSchema.parse(req.body);
      res.json(await authService.disableTotp(req.user!.id, body.code, meta(req)));
    } catch (err) {
      handleError(err, res);
    }
  }
);
