import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";

/**
 * Integration tests against a disposable real Postgres database.
 *
 * Set TEST_DATABASE_URL to a maintenance connection (e.g.
 * postgresql://svs:change_me_dev@localhost:5432/postgres). The suite creates a
 * throwaway database `svs_it_*`, applies every migration to it and drops it at
 * the end. It never touches the development database. Without the variable the
 * suite is skipped with a clear reason.
 */

const adminUrl = process.env.TEST_DATABASE_URL;
const suite = adminUrl ? describe : describe.skip;

const mail = vi.hoisted(() => ({
  sent: [] as { to: string; subject: string; token: string }[],
}));

vi.mock("../../lib/mailer.js", () => ({
  sendMail: async (payload: { to: string; subject: string; token: string }) => {
    mail.sent.push(payload);
  },
  buildVerificationEmail: ({ email, token }: { email: string; token: string }) => ({
    to: email,
    subject: "verify",
    token,
  }),
  buildPasswordResetEmail: ({ email, token }: { email: string; token: string }) => ({
    to: email,
    subject: "reset",
    token,
  }),
}));

const meta = { ip: "127.0.0.1", userAgent: "vitest-integration" };

suite("auth integration against disposable Postgres", () => {
  let admin: Client | undefined;
  let pool: import("pg").Pool;
  let auth: typeof import("./auth.service.js");
  let dbName: string;

  beforeAll(async () => {
    const baseUrl = adminUrl!;
    dbName = `svs_it_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
    admin = new Client({ connectionString: baseUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);

    const url = new URL(baseUrl);
    url.pathname = `/${dbName}`;
    process.env.DATABASE_URL = url.toString();

    const { runMigrations } = await import("../../db/migrate.js");
    await runMigrations();

    ({ pool } = await import("../../db/pool.js"));
    auth = await import("./auth.service.js");
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    if (!admin) return;
    try {
      if (dbName) {
        // No FORCE: it would terminate lingering sockets and surface as unhandled
        // client errors. Retry briefly instead while connections finish closing.
        for (let attempt = 0; attempt < 10; attempt += 1) {
          try {
            await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
            break;
          } catch (caught) {
            if (attempt === 9) throw caught;
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
      }
    } finally {
      await admin.end();
    }
  }, 60_000);

  function lastMailFor(to: string, subject: string): { token: string } {
    const found = [...mail.sent]
      .reverse()
      .find((entry) => entry.to === to && entry.subject === subject);
    if (!found) throw new Error(`No ${subject} mail captured for ${to}`);
    return found;
  }

  async function registerAndVerify(email: string, password = "Password123!"): Promise<void> {
    await auth.register({ email, password }, meta);
    await auth.verifyEmail(lastMailFor(email, "verify").token, meta);
  }

  /** Generates a TOTP code, waiting out a step boundary so the code cannot expire mid-assertion. */
  async function totpFor(secret: string): Promise<string> {
    const { generateSync } = await import("otplib");
    const remaining = 30_000 - (Date.now() % 30_000);
    if (remaining < 3_000) await new Promise((resolve) => setTimeout(resolve, remaining + 50));
    return generateSync({ secret });
  }

  it("registers, verifies, logs in, rotates refresh tokens and detects reuse", async () => {
    const email = `flow-${Date.now()}@example.com`;

    await auth.register({ email, password: "Password123!" }, meta);
    await expect(auth.login({ email, password: "Password123!" }, meta)).rejects.toMatchObject({
      status: 403,
      code: "email_not_verified",
    });

    await auth.verifyEmail(lastMailFor(email, "verify").token, meta);
    const login = (await auth.login({ email, password: "Password123!" }, meta)) as {
      accessToken: string;
      refreshToken: string;
    };
    expect(login.accessToken).toBeTruthy();

    const rotated = await auth.refresh(login.refreshToken, meta);
    expect(rotated.refreshToken).not.toBe(login.refreshToken);

    // Reusing the rotated token must revoke the whole family.
    await expect(auth.refresh(login.refreshToken, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_refresh_token",
    });
    await expect(auth.refresh(rotated.refreshToken, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_refresh_token",
    });

    const second = (await auth.login({ email, password: "Password123!" }, meta)) as {
      refreshToken: string;
    };
    await auth.logout(second.refreshToken, meta);
    await expect(auth.refresh(second.refreshToken, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_refresh_token",
    });
  });

  it("resets the password once, revokes sessions and rotates the password hash", async () => {
    const email = `reset-${Date.now()}@example.com`;
    await registerAndVerify(email, "Password123!");
    const session = (await auth.login({ email, password: "Password123!" }, meta)) as {
      refreshToken: string;
    };

    await auth.forgotPassword(email, meta);
    const token = lastMailFor(email, "reset").token;

    await auth.resetPassword(token, "NewPassword456!", meta);
    await expect(auth.resetPassword(token, "Another789!", meta)).rejects.toMatchObject({
      status: 400,
      code: "invalid_or_expired_token",
    });

    await expect(auth.login({ email, password: "Password123!" }, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_credentials",
    });
    await expect(auth.refresh(session.refreshToken, meta)).rejects.toMatchObject({
      status: 401,
      code: "invalid_refresh_token",
    });
    await expect(auth.login({ email, password: "NewPassword456!" }, meta)).resolves.toMatchObject({
      accessToken: expect.any(String),
    });
  });

  it("completes a real TOTP enrollment, login, recovery code use and disable", async () => {
    const email = `totp-${Date.now()}@example.com`;
    await registerAndVerify(email);
    const user = await pool.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [email]);
    const userId = user.rows[0].id;

    const setup = await auth.setupTotp(userId, meta);
    const confirm = await auth.confirmTotp(userId, await totpFor(setup.secret), meta);
    expect(confirm.recoveryCodes).toHaveLength(10);

    await expect(auth.login({ email, password: "Password123!" }, meta)).resolves.toEqual({
      requiresTwoFactor: true,
    });
    await expect(
      auth.login({ email, password: "Password123!", totpCode: "000000" }, meta)
    ).rejects.toMatchObject({ status: 401, code: "invalid_two_factor_code" });

    await expect(
      auth.login({ email, password: "Password123!", totpCode: await totpFor(setup.secret) }, meta)
    ).resolves.toMatchObject({ accessToken: expect.any(String) });

    const recoveryCode = confirm.recoveryCodes[0];
    await expect(
      auth.login({ email, password: "Password123!", recoveryCode }, meta)
    ).resolves.toMatchObject({
      accessToken: expect.any(String),
    });
    await expect(
      auth.login({ email, password: "Password123!", recoveryCode }, meta)
    ).rejects.toMatchObject({
      status: 401,
      code: "invalid_two_factor_code",
    });

    await auth.disableTotp(userId, await totpFor(setup.secret), meta);
    await expect(auth.login({ email, password: "Password123!" }, meta)).resolves.toMatchObject({
      accessToken: expect.any(String),
    });
    await expect(auth.getMe(userId)).resolves.toMatchObject({
      twoFactorEnabled: false,
      emailVerified: true,
    });
  });

  it("stores only hashes for verification, refresh and recovery secrets", async () => {
    const email = `hash-${Date.now()}@example.com`;
    await auth.register({ email, password: "Password123!" }, meta);
    const plainToken = lastMailFor(email, "verify").token;
    const user = await pool.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [email]);
    const userId = user.rows[0].id;

    const tokens = await pool.query<{ token_hash: string }>(
      "SELECT token_hash FROM email_verification_tokens WHERE user_id=$1",
      [userId]
    );
    expect(tokens.rows).toHaveLength(1);
    expect(tokens.rows[0].token_hash).not.toBe(plainToken);
    expect(tokens.rows[0].token_hash).toMatch(/^[a-f0-9]{64}$/);

    await auth.verifyEmail(plainToken, meta);
    const login = (await auth.login({ email, password: "Password123!" }, meta)) as {
      refreshToken: string;
    };
    const refreshRows = await pool.query<{ token_hash: string; user_agent: string | null }>(
      "SELECT token_hash, user_agent FROM refresh_tokens WHERE user_id=$1",
      [userId]
    );
    expect(refreshRows.rows[0].token_hash).toBe(
      (await import("../../lib/crypto.js")).sha256(login.refreshToken)
    );
    expect(refreshRows.rows[0].user_agent).toBe(meta.userAgent);
  });
});
