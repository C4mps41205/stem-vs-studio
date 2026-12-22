import { beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "../../lib/crypto.js";
import { signRefreshToken } from "../../lib/tokens.js";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  connect: vi.fn(),
  release: vi.fn(),
  sendMail: vi.fn(),
  verifySync: vi.fn(),
  deleteObjects: vi.fn(),
}));

vi.mock("../../db/pool.js", () => ({
  pool: { query: mocks.query, connect: mocks.connect },
}));

vi.mock("../../config.js", () => ({
  loadEnv: () => ({
    JWT_ACCESS_SECRET: "test-access-secret-long-enough",
    JWT_REFRESH_SECRET: "test-refresh-secret-long-enough",
    TOTP_ENCRYPTION_SECRET: "test-totp-encryption-secret-long-enough",
    REFRESH_TOKEN_TTL_DAYS: 30,
    ACCESS_TOKEN_TTL_MINUTES: 15,
    EMAIL_VERIFICATION_TTL_HOURS: 24,
    PASSWORD_RESET_TTL_MINUTES: 60,
    APP_NAME: "Stem VS Studio",
  }),
}));

vi.mock("../../lib/password.js", () => ({
  hashPassword: async (password: string) => `hash:${password}`,
  verifyPassword: async (hash: string, password: string) => hash === `hash:${password}`,
}));

vi.mock("../../lib/mailer.js", () => ({
  sendMail: mocks.sendMail,
  buildVerificationEmail: ({ token }: { token: string }) => ({ subject: "verify", token }),
  buildPasswordResetEmail: ({ token }: { token: string }) => ({ subject: "reset", token }),
}));

vi.mock("../../lib/s3.js", () => ({
  deleteObjectsByPrefix: mocks.deleteObjects,
}));

vi.mock("otplib", () => ({
  generateSecret: () => "TOTP_SECRET",
  generateURI: () => "otpauth://totp/Stem%20VS%20Studio:user@example.com",
  verifySync: mocks.verifySync,
}));

import {
  AuthError,
  confirmTotp,
  decideDeviceAuthorization,
  deleteAccount,
  disableTotp,
  forgotPassword,
  getMe,
  login,
  logout,
  pollDeviceToken,
  refresh,
  register,
  resetPassword,
  setupTotp,
  startDeviceAuthorization,
  verifyEmail,
} from "./auth.service.js";

const userId = "00000000-0000-4000-8000-000000000001";
const meta = { ip: "127.0.0.1", userAgent: "vitest" };
const totpSecretEncrypted = encryptSecret("TOTP_SECRET", "test-totp-encryption-secret-long-enough");

const dbUser = {
  id: userId,
  email: "user@example.com",
  password_hash: "hash:correct-password",
  email_verified_at: new Date("2026-01-01T00:00:00Z"),
  is_active: true,
};

function client() {
  return { query: mocks.query, release: mocks.release };
}

beforeEach(() => {
  mocks.query.mockReset();
  mocks.connect.mockReset();
  mocks.release.mockReset();
  mocks.sendMail.mockReset();
  mocks.verifySync.mockReset();
  mocks.deleteObjects.mockReset();
  mocks.connect.mockResolvedValue(client());
  mocks.verifySync.mockReturnValue({ valid: true });
});

describe("register", () => {
  it("returns a generic message and audits when the email already exists", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [dbUser] }).mockResolvedValueOnce({ rows: [] });

    await expect(
      register({ email: dbUser.email, password: "Password123!" }, meta)
    ).resolves.toEqual({
      ok: true,
      message: "If the email is valid, a verification link will be sent.",
    });
    expect(mocks.query).toHaveBeenLastCalledWith(
      expect.stringContaining("INSERT INTO audit_logs"),
      [userId, "auth.register.duplicate", "user", userId, expect.any(String), expect.any(String)]
    );
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("creates the user, stores a hashed verification token and sends the email", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: userId, email: dbUser.email }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      register({ email: dbUser.email, password: "Password123!" }, meta)
    ).resolves.toMatchObject({ ok: true });

    expect(mocks.query).toHaveBeenNthCalledWith(2, expect.stringContaining("INSERT INTO users"), [
      dbUser.email,
      "hash:Password123!",
    ]);
    const tokenInsert = mocks.query.mock.calls[2];
    expect(tokenInsert[0]).toContain("INSERT INTO email_verification_tokens");
    expect(tokenInsert[1][1]).toMatch(/^[a-f0-9]{64}$/);
    expect(mocks.sendMail).toHaveBeenCalledWith({ subject: "verify", token: expect.any(String) });
  });
});

describe("verifyEmail", () => {
  it("rejects unknown, used or expired tokens", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });
    await expect(verifyEmail("token", meta)).rejects.toMatchObject({
      status: 400,
      code: "invalid_or_expired_token",
    });

    mocks.query.mockResolvedValueOnce({
      rows: [
        { id: "t1", user_id: userId, expires_at: new Date(Date.now() + 1000), used_at: new Date() },
      ],
    });
    await expect(verifyEmail("token", meta)).rejects.toMatchObject({
      status: 400,
      code: "invalid_or_expired_token",
    });

    mocks.query.mockResolvedValueOnce({
      rows: [{ id: "t1", user_id: userId, expires_at: new Date(Date.now() - 1000), used_at: null }],
    });
    await expect(verifyEmail("token", meta)).rejects.toMatchObject({
      status: 400,
      code: "invalid_or_expired_token",
    });
  });

  it("marks the token used and the email verified in one transaction", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          { id: "t1", user_id: userId, expires_at: new Date(Date.now() + 1000), used_at: null },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(verifyEmail("token", meta)).resolves.toEqual({ ok: true });

    expect(mocks.query).toHaveBeenCalledWith("BEGIN");
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("SET used_at=NOW()"), ["t1"]);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("email_verified_at"), [
      userId,
    ]);
    expect(mocks.query).toHaveBeenCalledWith("COMMIT");
    expect(mocks.release).toHaveBeenCalled();
  });
});

describe("login", () => {
  it("rejects unknown users and inactive accounts", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });
    await expect(login({ email: "x@example.com", password: "p" }, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_credentials",
    });

    mocks.query.mockResolvedValueOnce({ rows: [{ ...dbUser, is_active: false }] });
    await expect(login({ email: dbUser.email, password: "p" }, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_credentials",
    });
  });

  it("rejects a bad password and audits the attempt", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [dbUser] }).mockResolvedValueOnce({ rows: [] });

    await expect(login({ email: dbUser.email, password: "wrong" }, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_credentials",
    });
    expect(mocks.query).toHaveBeenLastCalledWith(
      expect.stringContaining("INSERT INTO audit_logs"),
      [
        userId,
        "auth.login.failed",
        "user",
        userId,
        expect.stringContaining("bad_password"),
        expect.any(String),
      ]
    );
  });

  it("requires email verification", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ ...dbUser, email_verified_at: null }] });

    await expect(
      login({ email: dbUser.email, password: "correct-password" }, meta)
    ).rejects.toMatchObject({
      status: 403,
      code: "email_not_verified",
    });
  });

  it("returns requiresTwoFactor when TOTP is enabled and no code is provided", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [dbUser] }).mockResolvedValueOnce({
      rows: [
        {
          id: "m1",
          secret_encrypted: totpSecretEncrypted,
          is_enabled: true,
          confirmed_at: new Date(),
        },
      ],
    });

    await expect(
      login({ email: dbUser.email, password: "correct-password" }, meta)
    ).resolves.toEqual({
      requiresTwoFactor: true,
    });
  });

  it("rejects an invalid TOTP code and audits it", async () => {
    mocks.verifySync.mockReturnValueOnce({ valid: false });
    mocks.query
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "m1",
            secret_encrypted: totpSecretEncrypted,
            is_enabled: true,
            confirmed_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      login({ email: dbUser.email, password: "correct-password", totpCode: "000000" }, meta)
    ).rejects.toMatchObject({ status: 401, code: "invalid_two_factor_code" });
  });

  it("issues tokens on a valid password for a verified user without 2FA", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await login({ email: dbUser.email, password: "correct-password" }, meta);

    expect(result).toMatchObject({
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
    });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO refresh_tokens"),
      [
        expect.any(String),
        userId,
        expect.any(String),
        expect.stringMatching(/^[a-f0-9]{64}$/),
        expect.any(Date),
        "vitest",
        expect.any(String),
        "web",
      ]
    );
  });

  it("accepts a valid TOTP code", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "m1",
            secret_encrypted: totpSecretEncrypted,
            is_enabled: true,
            confirmed_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      login({ email: dbUser.email, password: "correct-password", totpCode: "123456" }, meta)
    ).resolves.toMatchObject({ accessToken: expect.any(String) });
  });

  it("accepts a single-use recovery code and rejects a reused one", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "m1",
            secret_encrypted: totpSecretEncrypted,
            is_enabled: true,
            confirmed_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ id: "rc1" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      login({ email: dbUser.email, password: "correct-password", recoveryCode: "abcd1234" }, meta)
    ).resolves.toMatchObject({ accessToken: expect.any(String) });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("two_factor_recovery_codes SET used_at=NOW()"),
      [userId, expect.stringMatching(/^[a-f0-9]{64}$/)]
    );

    mocks.query
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "m1",
            secret_encrypted: totpSecretEncrypted,
            is_enabled: true,
            confirmed_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      login({ email: dbUser.email, password: "correct-password", recoveryCode: "abcd1234" }, meta)
    ).rejects.toMatchObject({ status: 401, code: "invalid_two_factor_code" });
  });
});

describe("refresh", () => {
  it("rejects a malformed token without touching the database", async () => {
    await expect(refresh("not-a-jwt", meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_refresh_token",
    });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("revokes the whole family when a revoked token is presented (reuse detection)", async () => {
    const token = signRefreshToken({ sub: userId, familyId: "family-1", tokenId: "token-1" });
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "token-1",
            user_id: userId,
            token_family_id: "family-1",
            revoked_at: new Date(),
            expires_at: new Date(Date.now() + 1000),
            client_type: "web",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    await expect(refresh(token, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_refresh_token",
    });
    expect(mocks.query).toHaveBeenLastCalledWith(
      expect.stringContaining("SET revoked_at=NOW() WHERE token_family_id=$1"),
      ["family-1"]
    );
  });

  it("rotates the token inside a transaction", async () => {
    const token = signRefreshToken({ sub: userId, familyId: "family-1", tokenId: "token-1" });
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "token-1",
            user_id: userId,
            token_family_id: "family-1",
            revoked_at: null,
            expires_at: new Date(Date.now() + 1000),
            client_type: "web",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "token-1" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await refresh(token, meta);

    expect(result.refreshToken).not.toBe(token);
    expect(mocks.query).toHaveBeenCalledWith("BEGIN");
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE refresh_tokens SET revoked_at=NOW() WHERE id=$1"),
      ["token-1"]
    );
    expect(mocks.query).toHaveBeenCalledWith("COMMIT");
  });

  it("rejects a web refresh token on the app refresh path", async () => {
    const token = signRefreshToken({ sub: userId, familyId: "family-1", tokenId: "token-1" });
    mocks.query.mockResolvedValueOnce({
      rows: [
        {
          id: "token-1",
          user_id: userId,
          token_family_id: "family-1",
          revoked_at: null,
          expires_at: new Date(Date.now() + 1000),
          client_type: "web",
        },
      ],
    });

    await expect(refresh(token, meta, "app")).rejects.toMatchObject({
      code: "invalid_refresh_token",
    });
  });

  it("rolls back when the token was rotated concurrently", async () => {
    const token = signRefreshToken({ sub: userId, familyId: "family-1", tokenId: "token-1" });
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "token-1",
            user_id: userId,
            token_family_id: "family-1",
            revoked_at: null,
            expires_at: new Date(Date.now() + 1000),
            client_type: "web",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(refresh(token, meta)).rejects.toThrow("Refresh token already used");
    expect(mocks.query).toHaveBeenCalledWith("ROLLBACK");
    expect(mocks.release).toHaveBeenCalled();
  });
});

describe("logout", () => {
  it("is a no-op without a refresh token", async () => {
    await expect(logout(undefined, meta)).resolves.toEqual({ ok: true });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("revokes the presented token and audits it", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "token-1", user_id: userId }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(logout("token", meta)).resolves.toEqual({ ok: true });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE refresh_tokens SET revoked_at=NOW()"),
      [expect.stringMatching(/^[a-f0-9]{64}$/)]
    );
    expect(mocks.query).toHaveBeenLastCalledWith(
      expect.stringContaining("INSERT INTO audit_logs"),
      [userId, "auth.logout", "user", userId, "{}", expect.any(String)]
    );
  });
});

describe("forgotPassword / resetPassword", () => {
  it("does not reveal whether the email exists", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(forgotPassword("missing@example.com", meta)).resolves.toMatchObject({ ok: true });
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("stores a hashed reset token and sends the email", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(forgotPassword(dbUser.email, meta)).resolves.toMatchObject({ ok: true });
    expect(mocks.sendMail).toHaveBeenCalledWith({ subject: "reset", token: expect.any(String) });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO password_reset_tokens"),
      [userId, expect.stringMatching(/^[a-f0-9]{64}$/), expect.any(Date)]
    );
  });

  it("rejects an invalid or expired reset token", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(resetPassword("token", "NewPassword123!", meta)).rejects.toMatchObject({
      status: 400,
      code: "invalid_or_expired_token",
    });
  });

  it("updates the password, revokes sessions and audits in a transaction", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          { id: "r1", user_id: userId, expires_at: new Date(Date.now() + 1000), used_at: null },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "r1" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(resetPassword("token", "NewPassword123!", meta)).resolves.toEqual({ ok: true });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE users SET password_hash"),
      ["hash:NewPassword123!", userId]
    );
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE refresh_tokens SET revoked_at=NOW() WHERE user_id=$1"),
      [userId]
    );
    expect(mocks.query).toHaveBeenCalledWith("COMMIT");
  });
});

describe("device authorization", () => {
  it("creates a device and user code", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });

    const result = await startDeviceAuthorization({ clientName: "Desktop" }, meta);

    expect(result.deviceCode).toHaveLength(43);
    expect(result.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(result.verificationUri).toContain("/activate");
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO device_authorizations"),
      [
        expect.stringMatching(/^[a-f0-9]{64}$/),
        expect.stringMatching(/^[a-f0-9]{64}$/),
        "Desktop",
        600,
      ]
    );
  });

  it("rejects an unknown user code", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      decideDeviceAuthorization(userId, { userCode: "ABCD-EFGH", decision: "approve" }, meta)
    ).rejects.toMatchObject({ code: "invalid_user_code" });
  });

  it("approves a device code and audits it", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "device-1" }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      decideDeviceAuthorization(userId, { userCode: "ABCD-EFGH", decision: "approve" }, meta)
    ).resolves.toEqual({ status: "approved" });
    expect(mocks.query).toHaveBeenLastCalledWith(
      expect.stringContaining("INSERT INTO audit_logs"),
      [userId, "auth.device.approved", "user", userId, "{}", expect.any(String)]
    );
  });

  it("denies a device code and audits it", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: "device-1" }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      decideDeviceAuthorization(userId, { userCode: "ABCD-EFGH", decision: "deny" }, meta)
    ).resolves.toEqual({ status: "denied" });
    expect(mocks.query).toHaveBeenLastCalledWith(
      expect.stringContaining("INSERT INTO audit_logs"),
      [userId, "auth.device.denied", "user", userId, "{}", expect.any(String)]
    );
  });

  it("consumes an approved code once and issues app tokens", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "device-1",
            user_id: userId,
            approved_at: new Date(),
            denied_at: null,
            consumed_at: null,
            expires_at: new Date(Date.now() + 60_000),
            last_polled_at: null,
            poll_interval_seconds: 5,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ user_id: userId }] })
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(pollDeviceToken("device-code", meta)).resolves.toMatchObject({
      status: "approved",
      refreshToken: expect.any(String),
    });
    expect(mocks.query).toHaveBeenCalledWith("COMMIT");
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO refresh_tokens"),
      expect.arrayContaining(["app"])
    );
  });

  it("reports a pending device code without issuing tokens", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "device-1",
            user_id: null,
            approved_at: null,
            denied_at: null,
            consumed_at: null,
            expires_at: new Date(Date.now() + 60_000),
            last_polled_at: null,
            poll_interval_seconds: 5,
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    await expect(pollDeviceToken("device-code", meta)).rejects.toMatchObject({
      code: "authorization_pending",
    });
  });
});

describe("deleteAccount", () => {
  it("requires the account e-mail", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [dbUser] });

    await expect(
      deleteAccount(userId, { email: "other@example.com", password: "correct-password" }, meta)
    ).rejects.toMatchObject({ code: "email_mismatch" });
    expect(mocks.deleteObjects).not.toHaveBeenCalled();
  });

  it("deletes stored files and the account after re-authentication", async () => {
    mocks.deleteObjects.mockResolvedValueOnce(3);
    mocks.query
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "pending-1" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: userId }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      deleteAccount(userId, { email: "user@example.com", password: "correct-password" }, meta)
    ).resolves.toEqual({ ok: true, storageCleanupPending: false });
    expect(mocks.deleteObjects).toHaveBeenCalledWith(`users/${userId}/`);
    expect(mocks.query).toHaveBeenCalledWith("COMMIT");
  });

  it("keeps a pending storage cleanup record when S3 deletion fails", async () => {
    mocks.deleteObjects.mockRejectedValueOnce(new Error("S3 unavailable"));
    mocks.query
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "pending-1" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: userId }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      deleteAccount(userId, { email: "user@example.com", password: "correct-password" }, meta)
    ).resolves.toEqual({ ok: true, storageCleanupPending: true });
    expect(mocks.query).not.toHaveBeenCalledWith(
      expect.stringContaining("UPDATE pending_storage_deletions"),
      expect.anything()
    );
  });
});

describe("TOTP lifecycle", () => {
  it("refuses setup when TOTP is already enabled", async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [
        {
          id: "m1",
          secret_encrypted: totpSecretEncrypted,
          is_enabled: true,
          confirmed_at: new Date(),
        },
      ],
    });

    await expect(setupTotp(userId, meta)).rejects.toMatchObject({
      status: 409,
      code: "two_factor_already_enabled",
    });
  });

  it("returns a secret and otpauth URL for a pending setup", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [dbUser] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(setupTotp(userId, meta)).resolves.toEqual({
      secret: "TOTP_SECRET",
      otpauthUrl: expect.stringContaining("otpauth://"),
    });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("ON CONFLICT (user_id, type)"),
      [userId, expect.not.stringContaining("TOTP_SECRET")]
    );
  });

  it("requires a pending setup before confirming", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(confirmTotp(userId, "123456", meta)).rejects.toMatchObject({
      status: 400,
      code: "invalid_two_factor_setup",
    });
  });

  it("rejects an invalid confirmation code", async () => {
    mocks.verifySync.mockReturnValueOnce({ valid: false });
    mocks.query.mockResolvedValueOnce({
      rows: [
        { id: "m1", secret_encrypted: totpSecretEncrypted, is_enabled: false, confirmed_at: null },
      ],
    });

    await expect(confirmTotp(userId, "000000", meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_two_factor_code",
    });
  });

  it("enables TOTP and returns 10 single-use recovery codes", async () => {
    const { encryptSecret } = await import("../../lib/crypto.js");
    const { loadEnv } = await import("../../config.js");
    const encrypted = encryptSecret("TOTP_SECRET", loadEnv().TOTP_ENCRYPTION_SECRET);
    mocks.query
      .mockResolvedValueOnce({
        rows: [{ id: "m1", secret_encrypted: encrypted, is_enabled: false, confirmed_at: null }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await confirmTotp(userId, "123456", meta);

    expect(result.enabled).toBe(true);
    expect(result.recoveryCodes).toHaveLength(10);
    expect(new Set(result.recoveryCodes).size).toBe(10);
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO two_factor_recovery_codes"),
      [userId, expect.stringMatching(/^[a-f0-9]{64}$/)]
    );
  });

  it("refuses to disable when TOTP is not enabled", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(disableTotp(userId, "123456", meta)).rejects.toMatchObject({
      status: 400,
      code: "two_factor_not_enabled",
    });
  });

  it("disables TOTP after validating the code and clears recovery codes", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: "m1",
            secret_encrypted: totpSecretEncrypted,
            is_enabled: true,
            confirmed_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(disableTotp(userId, "123456", meta)).resolves.toEqual({ enabled: false });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM two_factor_recovery_codes"),
      [userId]
    );
  });
});

describe("getMe", () => {
  it("returns 404 for a missing user", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });

    await expect(getMe(userId)).rejects.toMatchObject({ status: 404, code: "not_found" });
  });

  it("returns the profile flags", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: userId,
            email: "user@example.com",
            email_verified_at: new Date(),
            created_at: new Date(),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ is_enabled: true }] });

    await expect(getMe(userId)).resolves.toMatchObject({
      id: userId,
      email: "user@example.com",
      emailVerified: true,
      twoFactorEnabled: true,
    });
  });
});

describe("AuthError", () => {
  it("carries status and code", () => {
    const error = new AuthError(418, "teapot", "short and stout");
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(418);
    expect(error.code).toBe("teapot");
  });
});
