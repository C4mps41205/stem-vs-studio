import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";

const mocks = vi.hoisted(() => ({
  register: vi.fn(),
  verifyEmail: vi.fn(),
  login: vi.fn(),
  refresh: vi.fn(),
  logout: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  getMe: vi.fn(),
  setupTotp: vi.fn(),
  confirmTotp: vi.fn(),
  disableTotp: vi.fn(),
  startDeviceAuthorization: vi.fn(),
  decideDeviceAuthorization: vi.fn(),
  pollDeviceToken: vi.fn(),
  deleteAccount: vi.fn(),
}));

vi.mock("../../config.js", () => ({
  loadEnv: () => ({
    JWT_ACCESS_SECRET: "test-access-secret-long-enough",
    JWT_REFRESH_SECRET: "test-refresh-secret-long-enough",
    ACCESS_TOKEN_TTL_MINUTES: 15,
    REFRESH_TOKEN_TTL_DAYS: 30,
  }),
}));

// Rate limiting is not part of this route contract test.
vi.mock("express-rate-limit", () => ({
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock("./auth.service.js", () => ({
  AuthError: class AuthError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
  register: mocks.register,
  verifyEmail: mocks.verifyEmail,
  login: mocks.login,
  refresh: mocks.refresh,
  logout: mocks.logout,
  forgotPassword: mocks.forgotPassword,
  resetPassword: mocks.resetPassword,
  getMe: mocks.getMe,
  setupTotp: mocks.setupTotp,
  confirmTotp: mocks.confirmTotp,
  disableTotp: mocks.disableTotp,
  startDeviceAuthorization: mocks.startDeviceAuthorization,
  decideDeviceAuthorization: mocks.decideDeviceAuthorization,
  pollDeviceToken: mocks.pollDeviceToken,
  deleteAccount: mocks.deleteAccount,
}));

import { authRouter } from "./auth.routes.js";

const userId = "00000000-0000-4000-8000-000000000001";
const accessToken = jwt.sign(
  { sub: userId, email: "user@example.com", type: "access" },
  // Test-only fixture secret; no real credential.
  // nosemgrep: javascript.jsonwebtoken.security.jwt-hardcode.hardcoded-jwt-secret
  "test-access-secret-long-enough"
);

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/auth", authRouter);

beforeEach(() => {
  mocks.register.mockReset();
  mocks.verifyEmail.mockReset();
  mocks.login.mockReset();
  mocks.refresh.mockReset();
  mocks.logout.mockReset();
  mocks.forgotPassword.mockReset();
  mocks.resetPassword.mockReset();
  mocks.getMe.mockReset();
  mocks.setupTotp.mockReset();
  mocks.confirmTotp.mockReset();
  mocks.disableTotp.mockReset();
  mocks.startDeviceAuthorization.mockReset();
  mocks.decideDeviceAuthorization.mockReset();
  mocks.pollDeviceToken.mockReset();
  mocks.deleteAccount.mockReset();
});

describe("POST /api/auth/register", () => {
  it("returns 201 with the generic message", async () => {
    mocks.register.mockResolvedValue({
      ok: true,
      message: "If the email is valid, a verification link will be sent.",
    });

    const res = await request(app)
      .post("/api/auth/register")
      .set("User-Agent", "vitest")
      .send({ email: "user@example.com", password: "Password123!" });

    expect(res.status).toBe(201);
    expect(mocks.register).toHaveBeenCalledWith(
      { email: "user@example.com", password: "Password123!" },
      expect.objectContaining({ userAgent: expect.any(String) })
    );
  });

  it("returns 400 for an invalid body", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: "nope", password: "short" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("validation_error");
    expect(mocks.register).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/login", () => {
  it("sets the httpOnly refresh cookie and strips the refresh token from the body", async () => {
    mocks.login.mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
      user: { id: userId, email: "user@example.com" },
    });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "user@example.com", password: "Password123!" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      accessToken: "access",
      user: { id: userId, email: "user@example.com" },
    });
    expect(res.headers["set-cookie"]?.[0]).toContain("refresh_token=refresh");
    expect(res.headers["set-cookie"]?.[0]).toContain("HttpOnly");
    expect(res.headers["set-cookie"]?.[0]).toContain("SameSite=Lax");
  });

  it("returns requiresTwoFactor without a refresh cookie", async () => {
    mocks.login.mockResolvedValue({ requiresTwoFactor: true });

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "user@example.com", password: "Password123!" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ requiresTwoFactor: true });
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("maps AuthError to its status and code", async () => {
    const { AuthError } = await import("./auth.service.js");
    mocks.login.mockRejectedValue(
      new AuthError(401, "invalid_credentials", "Invalid email or password.")
    );

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "user@example.com", password: "Password123!" });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: "invalid_credentials",
      message: "Invalid email or password.",
    });
  });
});

describe("POST /api/auth/refresh", () => {
  it("returns 401 when no refresh token is present", async () => {
    const res = await request(app).post("/api/auth/refresh").send({});

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "missing_refresh_token" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("accepts the refresh token from the cookie and rotates the cookie", async () => {
    mocks.refresh.mockResolvedValue({
      accessToken: "new-access",
      refreshToken: "new-refresh",
      user: { id: userId, email: "user@example.com" },
    });

    const res = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", ["refresh_token=old-refresh"]);

    expect(res.status).toBe(200);
    expect(mocks.refresh).toHaveBeenCalledWith("old-refresh", expect.any(Object));
    expect(res.body).toEqual({
      accessToken: "new-access",
      user: { id: userId, email: "user@example.com" },
    });
    expect(res.headers["set-cookie"]?.[0]).toContain("refresh_token=new-refresh");
  });
});

describe("POST /api/auth/logout", () => {
  it("revokes the token, clears the cookie and returns ok", async () => {
    mocks.logout.mockResolvedValue({ ok: true });

    const res = await request(app)
      .post("/api/auth/logout")
      .set("Cookie", ["refresh_token=refresh"]);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mocks.logout).toHaveBeenCalledWith("refresh", expect.any(Object));
    expect(res.headers["set-cookie"]?.[0]).toContain("refresh_token=;");
  });
});

describe("password recovery routes", () => {
  it("POST /forgot-password validates the email and calls the service", async () => {
    mocks.forgotPassword.mockResolvedValue({
      ok: true,
      message: "If the email exists, a reset link will be sent.",
    });

    const res = await request(app)
      .post("/api/auth/forgot-password")
      .send({ email: "user@example.com" });

    expect(res.status).toBe(200);
    expect(mocks.forgotPassword).toHaveBeenCalledWith("user@example.com", expect.any(Object));
  });

  it("POST /forgot-password rejects an invalid email", async () => {
    const res = await request(app).post("/api/auth/forgot-password").send({ email: "nope" });

    expect(res.status).toBe(400);
    expect(mocks.forgotPassword).not.toHaveBeenCalled();
  });

  it("POST /reset-password resets the password and clears the refresh cookie", async () => {
    mocks.resetPassword.mockResolvedValue({ ok: true });

    const res = await request(app)
      .post("/api/auth/reset-password")
      .send({ token: "a".repeat(20), newPassword: "NewPassword123!" });

    expect(res.status).toBe(200);
    expect(res.headers["set-cookie"]?.[0]).toContain("refresh_token=;");
    expect(mocks.resetPassword).toHaveBeenCalledWith(
      "a".repeat(20),
      "NewPassword123!",
      expect.any(Object)
    );
  });
});

describe("POST /api/auth/verify-email", () => {
  it("verifies the token", async () => {
    mocks.verifyEmail.mockResolvedValue({ ok: true });

    const res = await request(app)
      .post("/api/auth/verify-email")
      .send({ token: "a".repeat(32) });

    expect(res.status).toBe(200);
    expect(mocks.verifyEmail).toHaveBeenCalledWith("a".repeat(32), expect.any(Object));
  });
});

describe("GET /api/auth/me", () => {
  it("requires authentication", async () => {
    const res = await request(app).get("/api/auth/me");

    expect(res.status).toBe(401);
    expect(mocks.getMe).not.toHaveBeenCalled();
  });

  it("returns the current user profile", async () => {
    mocks.getMe.mockResolvedValue({
      id: userId,
      email: "user@example.com",
      twoFactorEnabled: false,
    });

    const res = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user: { id: userId, email: "user@example.com", twoFactorEnabled: false },
    });
    expect(mocks.getMe).toHaveBeenCalledWith(userId);
  });
});

describe("two-factor routes", () => {
  it("require authentication", async () => {
    for (const path of ["setup", "confirm", "disable"]) {
      const res = await request(app)
        .post(`/api/auth/two-factor/totp/${path}`)
        .send({ code: "123456" });
      expect(res.status).toBe(401);
    }
  });

  it("dispatches setup with the authenticated user", async () => {
    mocks.setupTotp.mockResolvedValue({ secret: "SECRET", otpauthUrl: "otpauth://totp/example" });

    const res = await request(app)
      .post("/api/auth/two-factor/totp/setup")
      .set("Authorization", `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    expect(mocks.setupTotp).toHaveBeenCalledWith(userId, expect.any(Object));
  });

  it("dispatches confirm and disable with the authenticated user", async () => {
    mocks.confirmTotp.mockResolvedValue({ enabled: true, recoveryCodes: ["A"] });
    mocks.disableTotp.mockResolvedValue({ enabled: false });

    const confirm = await request(app)
      .post("/api/auth/two-factor/totp/confirm")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ code: "123456" });
    const disable = await request(app)
      .post("/api/auth/two-factor/totp/disable")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ code: "123456" });

    expect(confirm.status).toBe(200);
    expect(disable.status).toBe(200);
    expect(mocks.confirmTotp).toHaveBeenCalledWith(userId, "123456", expect.any(Object));
    expect(mocks.disableTotp).toHaveBeenCalledWith(userId, "123456", expect.any(Object));
  });
});

describe("app authentication routes", () => {
  it("starts a device authorization", async () => {
    mocks.startDeviceAuthorization.mockResolvedValue({
      deviceCode: "device",
      userCode: "ABCD-EFGH",
      verificationUri: "https://app.test/activate",
      expiresIn: 600,
      interval: 5,
    });

    const res = await request(app).post("/api/auth/device/start").send({ clientName: "Desktop" });

    expect(res.status).toBe(201);
    expect(res.body.userCode).toBe("ABCD-EFGH");
  });

  it("requires authentication to approve a device", async () => {
    const res = await request(app).post("/api/auth/device/approve").send({ userCode: "ABCD-EFGH" });

    expect(res.status).toBe(401);
    expect(mocks.decideDeviceAuthorization).not.toHaveBeenCalled();
  });

  it("returns a pending device code without tokens", async () => {
    const { AuthError } = await import("./auth.service.js");
    mocks.pollDeviceToken.mockRejectedValue(
      new AuthError(400, "authorization_pending", "Authorization is still pending.")
    );

    const res = await request(app)
      .post("/api/auth/device/token")
      .send({ deviceCode: "a".repeat(32) });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("authorization_pending");
    expect(res.body.refreshToken).toBeUndefined();
  });

  it("returns app tokens in the body without setting the web cookie", async () => {
    mocks.refresh.mockResolvedValue({
      accessToken: "access",
      refreshToken: "refresh",
      user: { id: userId, email: "user@example.com" },
    });

    const res = await request(app)
      .post("/api/auth/app/refresh")
      .send({ refreshToken: "r".repeat(30) });

    expect(res.status).toBe(200);
    expect(res.body.refreshToken).toBe("refresh");
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("deletes the account after authentication and clears the cookie", async () => {
    mocks.deleteAccount.mockResolvedValue({ ok: true, storageCleanupPending: false });

    const res = await request(app)
      .delete("/api/auth/account")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ email: "user@example.com", password: "Password123!" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, storageCleanupPending: false });
    expect(mocks.deleteAccount).toHaveBeenCalledWith(
      userId,
      expect.objectContaining({ email: "user@example.com" }),
      expect.any(Object)
    );
    expect(res.headers["set-cookie"]?.[0]).toContain("refresh_token=;");
  });
});
