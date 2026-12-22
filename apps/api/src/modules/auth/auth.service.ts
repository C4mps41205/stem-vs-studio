import { pool } from "../../db/pool.js";
import {
  decryptSecret,
  encryptSecret,
  hashIp,
  randomToken,
  randomTokenPair,
  sha256,
} from "../../lib/crypto.js";
import { hashPassword, verifyPassword } from "../../lib/password.js";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "../../lib/tokens.js";
import { buildPasswordResetEmail, buildVerificationEmail, sendMail } from "../../lib/mailer.js";
import { deleteObjectsByPrefix } from "../../lib/s3.js";
import { loadEnv } from "../../config.js";
import { generateSecret, generateURI, verifySync } from "otplib";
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

function nowPlusHours(hours: number): Date {
  return new Date(Date.now() + hours * 3600_000);
}
function nowPlusMinutes(minutes: number): Date {
  return new Date(Date.now() + minutes * 60_000);
}
function nowPlusDays(days: number): Date {
  return new Date(Date.now() + days * 86_400_000);
}

async function audit(
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, unknown>,
  meta: RequestMeta
) {
  await pool.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, metadata_json, ip_hash)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
    [userId, action, entityType, entityId, JSON.stringify(metadata), hashIp(meta.ip)]
  );
}

async function findUserByEmail(email: string): Promise<DbUser | null> {
  const r = await pool.query<DbUser>(
    `SELECT id,email,password_hash,email_verified_at,is_active FROM users WHERE email=$1 LIMIT 1`,
    [email]
  );
  return r.rows[0] ?? null;
}
async function findUserById(
  id: string,
  client: { query: typeof pool.query } = pool
): Promise<DbUser | null> {
  const r = await client.query<DbUser>(
    `SELECT id,email,password_hash,email_verified_at,is_active FROM users WHERE id=$1 LIMIT 1`,
    [id]
  );
  return r.rows[0] ?? null;
}

async function issueTokens(
  user: DbUser,
  meta: RequestMeta,
  clientType: "web" | "app" = "web",
  client: { query: typeof pool.query } = pool
) {
  const fid = crypto.randomUUID();
  const refreshRowId = crypto.randomUUID();
  const accessToken = signAccessToken({ sub: user.id, email: user.email });
  const refreshToken = signRefreshToken({ sub: user.id, familyId: fid, tokenId: refreshRowId });
  await client.query(
    `INSERT INTO refresh_tokens (id, user_id, token_family_id, token_hash, expires_at, user_agent, ip_hash, client_type)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      refreshRowId,
      user.id,
      fid,
      sha256(refreshToken),
      nowPlusDays(env.REFRESH_TOKEN_TTL_DAYS),
      meta.userAgent ?? null,
      hashIp(meta.ip),
      clientType,
    ]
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
    await audit(
      existing.id,
      "auth.register.duplicate",
      "user",
      existing.id,
      { email: input.email },
      meta
    );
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
  const r = await pool.query<{
    id: string;
    user_id: string;
    expires_at: Date;
    used_at: Date | null;
  }>(
    `SELECT id, user_id, expires_at, used_at FROM email_verification_tokens WHERE token_hash=$1 LIMIT 1`,
    [tokenHash]
  );
  const row = r.rows[0];
  if (!row || row.used_at || row.expires_at.getTime() < Date.now()) {
    throw new AuthError(
      400,
      "invalid_or_expired_token",
      "Verification token is invalid or expired."
    );
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE email_verification_tokens SET used_at=NOW() WHERE id=$1 AND used_at IS NULL`,
      [row.id]
    );
    await client.query(
      `UPDATE users SET email_verified_at=COALESCE(email_verified_at, NOW()) WHERE id=$1`,
      [row.user_id]
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  await audit(row.user_id, "auth.email_verified", "user", row.user_id, {}, meta);
  return { ok: true };
}

async function getTotpMethod(userId: string) {
  const r = await pool.query<{
    id: string;
    secret_encrypted: string;
    is_enabled: boolean;
    confirmed_at: Date | null;
  }>(
    `SELECT id, secret_encrypted, is_enabled, confirmed_at FROM user_two_factor_methods WHERE user_id=$1 AND type='totp' LIMIT 1`,
    [userId]
  );
  return r.rows[0] ?? null;
}

async function consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
  const r = await pool.query<{ id: string }>(
    `UPDATE two_factor_recovery_codes SET used_at=NOW()
     WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id`,
    [userId, sha256(code.trim().toUpperCase())]
  );
  return Boolean(r.rows[0]);
}

export async function login(
  input: { email: string; password: string; totpCode?: string; recoveryCode?: string },
  meta: RequestMeta
) {
  const user = await findUserByEmail(input.email);
  if (!user || !user.is_active)
    throw new AuthError(401, "invalid_credentials", "Invalid email or password.");
  const valid = await verifyPassword(user.password_hash, input.password);
  if (!valid) {
    await audit(user.id, "auth.login.failed", "user", user.id, { reason: "bad_password" }, meta);
    throw new AuthError(401, "invalid_credentials", "Invalid email or password.");
  }
  if (!user.email_verified_at) {
    throw new AuthError(403, "email_not_verified", "Email verification is required.");
  }
  const method = await getTotpMethod(user.id);
  if (method?.is_enabled) {
    if (!input.totpCode && !input.recoveryCode) return { requiresTwoFactor: true };
    if (input.recoveryCode) {
      const used = await consumeRecoveryCode(user.id, input.recoveryCode);
      if (!used) {
        await audit(
          user.id,
          "auth.login.failed",
          "user",
          user.id,
          { reason: "bad_recovery_code" },
          meta
        );
        throw new AuthError(401, "invalid_two_factor_code", "Invalid recovery code.");
      }
    } else {
      const secret = decryptSecret(method.secret_encrypted, env.TOTP_ENCRYPTION_SECRET);
      const ok = verifySync({ token: input.totpCode ?? "", secret }).valid;
      if (!ok) {
        await audit(user.id, "auth.login.failed", "user", user.id, { reason: "bad_totp" }, meta);
        throw new AuthError(401, "invalid_two_factor_code", "Invalid two-factor code.");
      }
    }
  }
  const tokens = await issueTokens(user, meta);
  await audit(user.id, "auth.login", "user", user.id, {}, meta);
  return { ...tokens, user: { id: user.id, email: user.email } };
}

export async function refresh(
  refreshToken: string,
  meta: RequestMeta,
  expectedClientType: "web" | "app" = "web"
) {
  try {
    verifyRefreshToken(refreshToken);
  } catch {
    throw new AuthError(401, "invalid_refresh_token", "Invalid refresh token.");
  }
  const tokenHash = sha256(refreshToken);
  const r = await pool.query<{
    id: string;
    user_id: string;
    token_family_id: string;
    revoked_at: Date | null;
    expires_at: Date;
    client_type: string;
  }>(
    `SELECT id, user_id, token_family_id, revoked_at, expires_at, client_type FROM refresh_tokens WHERE token_hash=$1 LIMIT 1`,
    [tokenHash]
  );
  const row = r.rows[0];
  if (
    !row ||
    row.revoked_at ||
    row.expires_at.getTime() < Date.now() ||
    row.client_type !== expectedClientType
  ) {
    if (row?.token_family_id) {
      await pool.query(
        `UPDATE refresh_tokens SET revoked_at=NOW() WHERE token_family_id=$1 AND revoked_at IS NULL`,
        [row.token_family_id]
      );
    }
    throw new AuthError(401, "invalid_refresh_token", "Invalid refresh token.");
  }
  const user = await findUserById(row.user_id);
  if (!user || !user.is_active)
    throw new AuthError(401, "invalid_refresh_token", "Invalid refresh token.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const update = await client.query(
      `UPDATE refresh_tokens SET revoked_at=NOW() WHERE id=$1 AND revoked_at IS NULL RETURNING id`,
      [row.id]
    );
    if (!update.rows[0]) throw new Error("Refresh token already used");
    const fid = row.token_family_id;
    const refreshRowId = crypto.randomUUID();
    const accessToken = signAccessToken({ sub: user.id, email: user.email });
    const newRefresh = signRefreshToken({ sub: user.id, familyId: fid, tokenId: refreshRowId });
    await client.query(
      `INSERT INTO refresh_tokens (id, user_id, token_family_id, token_hash, expires_at, user_agent, ip_hash, client_type)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        refreshRowId,
        user.id,
        fid,
        sha256(newRefresh),
        nowPlusDays(env.REFRESH_TOKEN_TTL_DAYS),
        meta.userAgent ?? null,
        hashIp(meta.ip),
        expectedClientType,
      ]
    );
    await client.query("COMMIT");
    await audit(user.id, "auth.refresh", "user", user.id, {}, meta);
    return { accessToken, refreshToken: newRefresh, user: { id: user.id, email: user.email } };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function logout(refreshToken: string | undefined, meta: RequestMeta) {
  if (!refreshToken) return { ok: true };
  const tokenHash = sha256(refreshToken);
  const r = await pool.query<{ id: string; user_id: string }>(
    `UPDATE refresh_tokens SET revoked_at=NOW() WHERE token_hash=$1 AND revoked_at IS NULL RETURNING id,user_id`,
    [tokenHash]
  );
  const row = r.rows[0];
  if (row) await audit(row.user_id, "auth.logout", "user", row.user_id, {}, meta);
  return { ok: true };
}

const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function normalizeUserCode(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

function generateUserCode(): string {
  let raw = "";
  for (let index = 0; index < 8; index += 1) {
    raw += USER_CODE_ALPHABET[crypto.randomInt(USER_CODE_ALPHABET.length)];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export async function startDeviceAuthorization(input: { clientName?: string }, meta: RequestMeta) {
  const expiresIn = 600;
  let deviceCode = "";
  let userCode = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const pair = randomTokenPair(32);
    deviceCode = pair.token;
    userCode = generateUserCode();
    try {
      await pool.query(
        `INSERT INTO device_authorizations
           (device_code_hash,user_code_hash,client_name,expires_at)
         VALUES ($1,$2,$3,NOW() + ($4 * INTERVAL '1 second'))`,
        [pair.tokenHash, sha256(normalizeUserCode(userCode)), input.clientName ?? null, expiresIn]
      );
      break;
    } catch (error) {
      if ((error as { code?: string }).code !== "23505" || attempt === 2) throw error;
    }
  }
  await audit(null, "auth.device.started", "device", null, {}, meta);
  return {
    deviceCode,
    userCode,
    verificationUri: `${env.WEB_ORIGIN}/activate`,
    expiresIn,
    interval: 5,
  };
}

export async function decideDeviceAuthorization(
  userId: string,
  input: { userCode: string; decision: "approve" | "deny" },
  meta: RequestMeta
) {
  const userCodeHash = sha256(normalizeUserCode(input.userCode));
  if (input.decision === "deny") {
    const denied = await pool.query(
      `UPDATE device_authorizations
       SET denied_at=NOW(),updated_at=NOW()
       WHERE user_code_hash=$1 AND approved_at IS NULL AND denied_at IS NULL
         AND consumed_at IS NULL AND expires_at>NOW()
       RETURNING id`,
      [userCodeHash]
    );
    if (!denied.rows[0]) {
      throw new AuthError(400, "invalid_user_code", "This code is invalid or has expired.");
    }
    await audit(userId, "auth.device.denied", "user", userId, {}, meta);
    return { status: "denied" as const };
  }

  const approved = await pool.query(
    `UPDATE device_authorizations
     SET user_id=$2,approved_at=NOW(),updated_at=NOW()
     WHERE user_code_hash=$1 AND approved_at IS NULL AND denied_at IS NULL
       AND consumed_at IS NULL AND expires_at>NOW()
     RETURNING id`,
    [userCodeHash, userId]
  );
  if (!approved.rows[0]) {
    throw new AuthError(400, "invalid_user_code", "This code is invalid or has expired.");
  }
  await audit(userId, "auth.device.approved", "user", userId, {}, meta);
  return { status: "approved" as const };
}

export async function pollDeviceToken(deviceCode: string, meta: RequestMeta) {
  const result = await pool.query<{
    id: string;
    user_id: string | null;
    approved_at: Date | null;
    denied_at: Date | null;
    consumed_at: Date | null;
    expires_at: Date;
    last_polled_at: Date | null;
    poll_interval_seconds: number;
  }>(
    `SELECT id,user_id,approved_at,denied_at,consumed_at,expires_at,last_polled_at,poll_interval_seconds
     FROM device_authorizations WHERE device_code_hash=$1 LIMIT 1`,
    [sha256(deviceCode)]
  );
  const row = result.rows[0];
  if (!row || row.expires_at.getTime() <= Date.now()) {
    throw new AuthError(400, "expired_token", "This device code has expired.");
  }
  if (row.denied_at) {
    throw new AuthError(400, "access_denied", "The device authorization was denied.");
  }
  if (!row.approved_at || !row.user_id) {
    if (
      row.last_polled_at &&
      Date.now() - row.last_polled_at.getTime() < row.poll_interval_seconds * 1000
    ) {
      throw new AuthError(429, "slow_down", "Poll less frequently.");
    }
    await pool.query(`UPDATE device_authorizations SET last_polled_at=NOW() WHERE id=$1`, [row.id]);
    throw new AuthError(400, "authorization_pending", "Authorization is still pending.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const consumed = await client.query<{ user_id: string }>(
      `UPDATE device_authorizations
       SET consumed_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND consumed_at IS NULL
       RETURNING user_id`,
      [row.id]
    );
    if (!consumed.rows[0]) {
      throw new AuthError(400, "expired_token", "This device code was already used.");
    }
    const user = await findUserById(consumed.rows[0].user_id, client);
    if (!user || !user.is_active) {
      throw new AuthError(401, "invalid_refresh_token", "The account is unavailable.");
    }
    const tokens = await issueTokens(user, meta, "app", client);
    await client.query("COMMIT");
    await audit(user.id, "auth.device.login", "user", user.id, {}, meta);
    return { status: "approved" as const, ...tokens, user: { id: user.id, email: user.email } };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteAccount(
  userId: string,
  input: { email: string; password: string; totpCode?: string; recoveryCode?: string },
  meta: RequestMeta
) {
  const user = await findUserById(userId);
  if (!user || !user.is_active) {
    throw new AuthError(401, "unauthorized", "Sign in again to continue.");
  }
  if (user.email.toLowerCase() !== input.email.toLowerCase()) {
    throw new AuthError(400, "email_mismatch", "The e-mail does not match this account.");
  }
  if (!(await verifyPassword(user.password_hash, input.password))) {
    throw new AuthError(401, "invalid_credentials", "Invalid password.");
  }

  const method = await getTotpMethod(user.id);
  if (method?.is_enabled) {
    if (input.recoveryCode) {
      if (!(await consumeRecoveryCode(user.id, input.recoveryCode))) {
        throw new AuthError(401, "invalid_two_factor_code", "Invalid recovery code.");
      }
    } else {
      const secret = decryptSecret(method.secret_encrypted, env.TOTP_ENCRYPTION_SECRET);
      if (!verifySync({ token: input.totpCode ?? "", secret }).valid) {
        throw new AuthError(401, "invalid_two_factor_code", "Invalid two-factor code.");
      }
    }
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const pending = await client.query<{ id: string }>(
      `INSERT INTO pending_storage_deletions (user_id,object_prefix)
       VALUES ($1,$2)
       RETURNING id`,
      [userId, `users/${userId}/`]
    );
    await client.query(
      `INSERT INTO audit_logs (user_id,action,entity_type,entity_id,metadata_json,ip_hash)
       VALUES (NULL,'auth.account.deleted','user',$1,'{}'::jsonb,$2)`,
      [userId, hashIp(meta.ip)]
    );
    await client.query(`DELETE FROM projects WHERE user_id=$1`, [userId]);
    await client.query(`DELETE FROM file_objects WHERE owner_user_id=$1`, [userId]);
    await client.query(`DELETE FROM audit_logs WHERE user_id=$1`, [userId]);
    const deleted = await client.query(`DELETE FROM users WHERE id=$1 RETURNING id`, [userId]);
    if (deleted.rowCount !== 1) throw new Error("Account could not be deleted");
    await client.query("COMMIT");

    try {
      await deleteObjectsByPrefix(`users/${userId}/`);
      await pool.query(`UPDATE pending_storage_deletions SET completed_at=NOW() WHERE id=$1`, [
        pending.rows[0].id,
      ]);
      return { ok: true, storageCleanupPending: false };
    } catch {
      return { ok: true, storageCleanupPending: true };
    }
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function forgotPassword(email: string, meta: RequestMeta) {
  const user = await findUserByEmail(email);
  if (user) {
    const { token, tokenHash } = randomTokenPair(32);
    await pool.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,$3)`,
      [user.id, tokenHash, nowPlusMinutes(env.PASSWORD_RESET_TTL_MINUTES)]
    );
    await sendMail(buildPasswordResetEmail({ email: user.email, token }));
    await audit(user.id, "auth.password_reset.requested", "user", user.id, {}, meta);
  }
  return { ok: true, message: "If the email exists, a reset link will be sent." };
}

export async function resetPassword(token: string, newPassword: string, meta: RequestMeta) {
  const tokenHash = sha256(token);
  const r = await pool.query<{
    id: string;
    user_id: string;
    expires_at: Date;
    used_at: Date | null;
  }>(
    `SELECT id,user_id,expires_at,used_at FROM password_reset_tokens WHERE token_hash=$1 LIMIT 1`,
    [tokenHash]
  );
  const row = r.rows[0];
  if (!row || row.used_at || row.expires_at.getTime() < Date.now()) {
    throw new AuthError(400, "invalid_or_expired_token", "Reset token is invalid or expired.");
  }
  const passwordHash = await hashPassword(newPassword);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const used = await client.query(
      `UPDATE password_reset_tokens SET used_at=NOW() WHERE id=$1 AND used_at IS NULL RETURNING id`,
      [row.id]
    );
    if (!used.rows[0]) throw new Error("Reset token already used");
    await client.query(`UPDATE users SET password_hash=$1 WHERE id=$2`, [
      passwordHash,
      row.user_id,
    ]);
    await client.query(
      `UPDATE refresh_tokens SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL`,
      [row.user_id]
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  await audit(row.user_id, "auth.password_reset.completed", "user", row.user_id, {}, meta);
  return { ok: true };
}

export async function setupTotp(userId: string, meta: RequestMeta) {
  const existing = await getTotpMethod(userId);
  if (existing?.is_enabled)
    throw new AuthError(
      409,
      "two_factor_already_enabled",
      "Two-factor authentication is already enabled."
    );
  const user = await findUserById(userId);
  if (!user) throw new AuthError(404, "not_found", "User not found.");
  const secret = generateSecret();
  const otpauthUrl = generateURI({ issuer: env.APP_NAME, label: user.email, secret });
  const encrypted = encryptSecret(secret, env.TOTP_ENCRYPTION_SECRET);
  await pool.query(
    `INSERT INTO user_two_factor_methods (user_id, type, secret_encrypted, is_enabled, confirmed_at)
     VALUES ($1,'totp',$2,FALSE,NULL)
     ON CONFLICT (user_id, type)
     DO UPDATE SET secret_encrypted=EXCLUDED.secret_encrypted, is_enabled=FALSE, confirmed_at=NULL, updated_at=NOW()`,
    [userId, encrypted]
  );
  await pool.query(`DELETE FROM two_factor_recovery_codes WHERE user_id=$1`, [userId]);
  await audit(userId, "auth.totp.setup", "user", userId, {}, meta);
  return { secret, otpauthUrl };
}

export async function confirmTotp(userId: string, code: string, meta: RequestMeta) {
  const method = await getTotpMethod(userId);
  if (!method || method.is_enabled)
    throw new AuthError(400, "invalid_two_factor_setup", "No pending two-factor setup found.");
  const secret = decryptSecret(method.secret_encrypted, env.TOTP_ENCRYPTION_SECRET);
  if (!verifySync({ token: code, secret }).valid) {
    throw new AuthError(401, "invalid_two_factor_code", "Invalid two-factor code.");
  }
  const codes = Array.from({ length: 10 }, () => randomToken(9).toUpperCase());
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE user_two_factor_methods SET is_enabled=TRUE, confirmed_at=NOW(), updated_at=NOW()
       WHERE id=$1 AND is_enabled=FALSE`,
      [method.id]
    );
    await client.query(`DELETE FROM two_factor_recovery_codes WHERE user_id=$1`, [userId]);
    for (const codeValue of codes) {
      await client.query(
        `INSERT INTO two_factor_recovery_codes (user_id, code_hash) VALUES ($1,$2)`,
        [userId, sha256(codeValue)]
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  await audit(userId, "auth.totp.confirmed", "user", userId, {}, meta);
  return { enabled: true, recoveryCodes: codes };
}

export async function disableTotp(userId: string, code: string, meta: RequestMeta) {
  const method = await getTotpMethod(userId);
  if (!method?.is_enabled)
    throw new AuthError(400, "two_factor_not_enabled", "Two-factor authentication is not enabled.");
  const secret = decryptSecret(method.secret_encrypted, env.TOTP_ENCRYPTION_SECRET);
  if (!verifySync({ token: code, secret }).valid) {
    throw new AuthError(401, "invalid_two_factor_code", "Invalid two-factor code.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE user_two_factor_methods SET is_enabled=FALSE, confirmed_at=NULL, updated_at=NOW() WHERE id=$1`,
      [method.id]
    );
    await client.query(`DELETE FROM two_factor_recovery_codes WHERE user_id=$1`, [userId]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  await audit(userId, "auth.totp.disabled", "user", userId, {}, meta);
  return { enabled: false };
}

export async function getMe(userId: string) {
  const r = await pool.query<{
    id: string;
    email: string;
    email_verified_at: Date | null;
    created_at: Date;
  }>(`SELECT id,email,email_verified_at,created_at FROM users WHERE id=$1 LIMIT 1`, [userId]);
  const user = r.rows[0];
  if (!user) throw new AuthError(404, "not_found", "User not found.");
  const tfa = await pool.query<{ is_enabled: boolean }>(
    `SELECT is_enabled FROM user_two_factor_methods WHERE user_id=$1 AND type='totp' LIMIT 1`,
    [userId]
  );
  return {
    id: user.id,
    email: user.email,
    emailVerified: Boolean(user.email_verified_at),
    twoFactorEnabled: Boolean(tfa.rows[0]?.is_enabled),
    createdAt: user.created_at,
  };
}
