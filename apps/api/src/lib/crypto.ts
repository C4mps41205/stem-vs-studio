import crypto from "node:crypto";

export function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function randomTokenPair(bytes = 32): { token: string; tokenHash: string } {
  const token = randomToken(bytes);
  return { token, tokenHash: sha256(token) };
}

export function hashIp(ip: string | undefined): string | null {
  if (!ip) return null;
  // Hash IP for audit/privacy; not reversible.
  return sha256(`ip:${ip}`);
}
