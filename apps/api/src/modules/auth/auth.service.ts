import { pool } from "../../db/pool.js";
import { hashIp, randomTokenPair, sha256 } from "../../lib/crypto.js";
import { hashPassword, verifyPassword } from "../../lib/password.js";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "../../lib/tokens.js";
import { buildPasswordResetEmail, buildVerificationEmail, sendMail } from "../../lib/mailer.js";
import { loadEnv } from "../../config.js";
import { generateSecret, verifySync } from "otplib";
import crypto from "node:crypto";

const env = loadEnv();

export class AuthError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type DbUser = {
  id: string;
  email: string;
  password_hash: string;
  email_verified_at: Date | null;
  is_active: boolean;
};

type RequestMeta = { ip?: string; userAgent?: string };

function nowPlusHours(hours: number): Date { return new Date(Date.now() + hours * 3600_000); }
function nowPlusMinutes(minutes: number): Date { return new Date(Date.now() + minutes * 60_000); }
function nowPlusDays(days: number): Date { return new Date(Date.now() + days * 86_400_000); }

async function audit(userId: string | null, action: string, entityType: string, entityId: string | null, metadata: Record<string, unknown>, meta: RequestMeta) {
  await pool.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, metadata_json, ip_hash)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
    [userId, action, entityType, entityId, JSON.stringify(metadata), hashIp(meta.ip)]
  );
}

async function findUserByEmail(email: string): Promise<DbUser | null> {
  const r = await pool.query<DbUser>(`SELECT id,email,password_hash,email_verified_at,is_active FROM users WHERE email=$1 LIMIT 1`, [email]);
  return r.rows[0] ?? null;
}
async function findUserById(id: string): Promise<DbUser | null> {
  const r = await pool.query<DbUser>(`SELECT id,email,password_hash,email_verified_at,is_active FROM users WHERE id=$1 LIMIT 1`, [id]);
  return r.rows[0] ?? null;
}

async function issueTokens(user: DbUser, meta: RequestMeta, familyId?: string) {
  const fid = familyId ?? crypto.randomUUID();
  const refreshRowId = crypto.randomUUID();
  const accessToken = signAccessToken({ sub: user.id, email: user.email });
  const refreshToken = signRefreshToken({ sub: user.id, familyId: fid, tokenId: refreshRowId });
  await pool.query(
    `INSERT INTO refresh_tokens (id, user_id, token_family_id, token_hash, expires_at, user_agent, ip_hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [refreshRowId, user.id, fid, sha256(refreshToken), nowPlusDays(env.REFRESH_TOKEN_TTL_DAYS), meta.userAgent ?? null, hashIp(meta.ip)]
  );
  return { accessToken, refreshToken };
}

async function createEmailVerification(userId: string, email: string) {
  const { token, tokenHash } = randomTokenPair(32);
  await pool.query(
    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,$3)`,
    [userId, tokenHash, nowPlusHours(env.EMAIL_VERIFICATION_TTL_HOURS)]
  );
  await sendMail(buildVerificationEmail({ email, token }));
}

export async function register(input: { email: string; password: string }, meta: RequestMeta) {
  const existing = await findUserByEmail(input.email);
  if (existing) {
    // Avoid account enumeration: behave as accepted.
    await audit(existing.id, "auth.register.duplicate", "user", existing.id, { email: input.email }, meta);
    return { ok: true, message: "If the email is valid, a verification link will be sent." };
  }
  const passwordHash = await hashPassword(input.password);
  const r = await pool.query<{ id: string; email: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,$2) RETURNING id,email`,
    [input.email, passwordHash]
  );
  const user = r.rows[0];
  await createEmailVerification(user.id, user.email);
  await audit(user.id, "auth.register", "user", user.id, {}, meta);
  return { ok: true, message: "If the email is valid, a verification link will be sent." };
}

export async function verifyEmail(token: string, meta: RequestMeta) {
  const tokenHash = sha256(token);
  const r = await pool.query<{ id: string; user_id: string; expires_at: Date; used_at: Date | null }>(
    `SELECT id, user_id, expires_at, used_at FROM email_verification_tokens WHERE token_hash=$1 LIMIT 1`,
    [tokenHash]
  );
  const row = r.rows[0];
  if (!row || row.used_at || row.expires_at.getTime() < Date.now()) {
    throw new AuthError(400, "invalid_or_expired_token", "Verification token is invalid or expired.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE email_verification_tokens SET used_at=NOW() WHERE id=$1 AND used_at IS NULL`, [row.id]);
    await client.query(`UPDATE users SET email_verified_at=COALESCE(email_verified_at, NOW()) WHERE id=$1`, [row.user_id]);
    await client.query("COMMIT");
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
  await audit(row.user_id, "auth.email_verified", "user", row.user_id, {}, meta);
  return { ok: true };
}

export async function login(input: { email: string; password: string; totpCode?: string }, meta: RequestMeta) {
  const user = await findUserByEmail(input.email);
  if (!user || !user.is_active) throw new AuthError(401, "invalid_credentials", "Invalid email or password.");
  const valid = await verifyPassword(user.password_hash, input.password);
  if (!valid) {
    await audit(user.id, "auth.login.failed", "user", user.id, { reason: "bad_password" }, meta);
    throw new AuthError(401, "invalid_credentials", "Invalid email or password.");
  }
  if (!user.email_verified_at) {
    throw new AuthError(403, "email_not_verified", "Email verification is required.");
  }
  const tfa = await pool.query<{ secret_encrypted: string; is_enabled: boolean }>(
    `SELECT secret_encrypted, is_enabled FROM user_two_factor_methods WHERE user_id=$1 AND type='totp' LIMIT 1`,
    [user.id]
  );
  const method = tfa.rows[0];
  if (method?.is_enabled) {
    if (!input.totpCode) {
      return { requiresTwoFactor: true };
    }
    const ok = verifySync({ token: input.totpCode, secret: method.secret_encrypted }).valid; // NOTE: secret should be encrypted at rest in production hardening
    if (!ok) {
      await audit(user.id, "auth.login.failed", "user", user.id, { reason: "bad_totp" }, meta);
      throw new AuthError(401, "invalid_two_factor_code", "Invalid two-factor code.");
    }
  }
  const tokens = await issueTokens(user, meta);
  await audit(user.id, "auth.login", "user", user.id, {}, meta);
  return { ...tokens, user: { id: user.id, email: user.email } };
}

export async function refresh(refreshToken: string, meta: RequestMeta) {
  let payload;
  try { payload = verifyRefreshToken(refreshToken); } catch { throw new AuthError(401, "invalid_refresh_token", "Invalid refresh token."); }
  const tokenHash = sha256(refreshToken);
  const r = await pool.query<{ id: string; user_id: string; token_family_id: string; revoked_at: Date | null; expires_at: Date }>(
    `SELECT id, user_id, token_family_id, revoked_at, expires_at FROM refresh_tokens WHERE token_hash=$1 LIMIT 1`,
    [tokenHash]
  );
  const row = r.rows[0];
  if (!row || row.revoked_at || row.expires_at.getTime() < Date.now()) {
    // Reuse detection: revoke family.
    if (row?.token_family_id) {
      await pool.query(`UPDATE refresh_tokens SET revoked_at=NOW() WHERE token_family_id=$1 AND revoked_at IS NULL`, [row.token_family_id]);
    }
    throw new AuthError(401, "invalid_refresh_token", "Invalid refresh token.");
  }
  const user = await findUserById(row.user_id);
  if (!user || !user.is_active) throw new AuthError(401, "invalid_refresh_token", "Invalid refresh token.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE refresh_tokens SET revoked_at=NOW() WHERE id=$1 AND revoked_at IS NULL`, [row.id]);
    const tokens = await (async () => {
      const fid = row.token_family_id;
      const refreshRowId = crypto.randomUUID();
      const accessToken = signAccessToken({ sub: user.id, email: user.email });
      const newRefresh = signRefreshToken({ sub: user.id, familyId: fid, tokenId: refreshRowId });
      await client.query(
        `INSERT INTO refresh_tokens (id, user_id, token_family_id, token_hash, expires_at, user_agent, ip_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [refreshRowId, user.id, fid, sha256(newRefresh), nowPlusDays(env.REFRESH_TOKEN_TTL_DAYS), meta.userAgent ?? null, hashIp(meta.ip)]
      );
      return { accessToken, refreshToken: newRefresh };
    })();
    await client.query("COMMIT");
    await audit(user.id, "auth.refresh", "user", user.id, {}, meta);
    return { ...tokens, user: { id: user.id, email: user.email } };
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
}

export async function logout(refreshToken: string | undefined, meta: RequestMeta) {
  if (!refreshToken) return { ok: true };
  const tokenHash = sha256(refreshToken);
  const r = await pool.query<{ id: string; user_id: string; token_family_id: string }>(
    `UPDATE refresh_tokens SET revoked_at=NOW() WHERE token_hash=$1 AND revoked_at IS NULL RETURNING id,user_id,token_family_id`,
    [tokenHash]
  );
  const row = r.rows[0];
  if (row) await audit(row.user_id, "auth.logout", "user", row.user_id, {}, meta);
  return { ok: true };
}

export async function forgotPassword(email: string, meta: RequestMeta) {
  const user = await findUserByEmail(email);
  if (user) {
    const { token, tokenHash } = randomTokenPair(32);
    await pool.query(`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,$3)`,
      [user.id, tokenHash, nowPlusMinutes(env.PASSWORD_RESET_TTL_MINUTES)]);
    await sendMail(buildPasswordResetEmail({ email: user.email, token }));
    await audit(user.id, "auth.password_reset.requested", "user", user.id, {}, meta);
  }
  return { ok: true, message: "If the email exists, a reset link will be sent." };
}

export async function resetPassword(token: string, newPassword: string, meta: RequestMeta) {
  const tokenHash = sha256(token);
  const r = await pool.query<{ id: string; user_id: string; expires_at: Date; used_at: Date | null }>(
    `SELECT id,user_id,expires_at,used_at FROM password_reset_tokens WHERE token_hash=$1 LIMIT 1`, [tokenHash]
  );
  const row = r.rows[0];
  if (!row || row.used_at || row.expires_at.getTime() < Date.now()) {
    throw new AuthError(400, "invalid_or_expired_token", "Reset token is invalid or expired.");
  }
  const passwordHash = await hashPassword(newPassword);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE password_reset_tokens SET used_at=NOW() WHERE id=$1 AND used_at IS NULL`, [row.id]);
    await client.query(`UPDATE users SET password_hash=$1 WHERE id=$2`, [passwordHash, row.user_id]);
    await client.query(`UPDATE refresh_tokens SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL`, [row.user_id]);
    await client.query("COMMIT");
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
  await audit(row.user_id, "auth.password_reset.completed", "user", row.user_id, {}, meta);
  return { ok: true };
}

export async function getMe(userId: string) {
  const r = await pool.query<{ id: string; email: string; email_verified_at: Date | null; created_at: Date }>(
    `SELECT id,email,email_verified_at,created_at FROM users WHERE id=$1 LIMIT 1`, [userId]
  );
  const user = r.rows[0];
  if (!user) throw new AuthError(404, "not_found", "User not found.");
  const tfa = await pool.query<{ is_enabled: boolean }>(`SELECT is_enabled FROM user_two_factor_methods WHERE user_id=$1 AND type='totp' LIMIT 1`, [userId]);
  return { id: user.id, email: user.email, emailVerified: Boolean(user.email_verified_at), twoFactorEnabled: Boolean(tfa.rows[0]?.is_enabled), createdAt: user.created_at };
}


