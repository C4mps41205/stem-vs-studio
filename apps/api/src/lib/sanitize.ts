/**
 * Sanitization helpers for log context payloads.
 *
 * Log context can originate from untrusted sources (browser clients) or from
 * arbitrary application objects, so it is always:
 * - stripped of secret-looking keys (case-insensitive, `_`/`-` insensitive),
 * - bounded in depth, array length and string length,
 * - bounded in total serialized size.
 */

export const MAX_CONTEXT_DEPTH = 5;
export const MAX_CONTEXT_BYTES = 8 * 1024;
export const MAX_CONTEXT_ARRAY_ITEMS = 100;
export const MAX_CONTEXT_STRING_LENGTH = 2000;

const SECRET_KEY_PATTERNS = [
  "password",
  "passwd",
  "secret",
  "token",
  "authorization",
  "cookie",
  "apikey",
  "credential",
  "privatekey",
  "session",
  "otp",
  "jwt",
  "csrf",
];

export function isSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SECRET_KEY_PATTERNS.some((pattern) => normalized.includes(pattern));
}

function capString(value: string): string {
  return value.length > MAX_CONTEXT_STRING_LENGTH
    ? value.slice(0, MAX_CONTEXT_STRING_LENGTH)
    : value;
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return capString(value);
  if (typeof value === "bigint") return value.toString();
  if (value === undefined || typeof value === "function" || typeof value === "symbol")
    return undefined;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return { name: value.name, message: capString(value.message) };

  if (typeof value === "object") {
    if (seen.has(value)) return "[circular]";
    if (depth >= MAX_CONTEXT_DEPTH) return "[truncated]";
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        return value
          .slice(0, MAX_CONTEXT_ARRAY_ITEMS)
          .map((item) => sanitizeValue(item, depth + 1, seen));
      }
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (isSecretKey(key)) continue;
        const sanitized = sanitizeValue(item, depth + 1, seen);
        if (sanitized !== undefined) result[key] = sanitized;
      }
      return result;
    } finally {
      seen.delete(value);
    }
  }

  return undefined;
}

/**
 * Sanitizes an arbitrary value into a safe log context object.
 * Returns `undefined` when the value is not a plain object, and
 * `{ truncated: true }` when the serialized result exceeds the size cap.
 */
export function sanitizeContext(value: unknown): Record<string, unknown> | undefined {
  const sanitized = sanitizeValue(value, 0, new WeakSet());
  if (sanitized === null || typeof sanitized !== "object" || Array.isArray(sanitized))
    return undefined;
  const serialized = JSON.stringify(sanitized);
  if (serialized === undefined || Buffer.byteLength(serialized, "utf8") > MAX_CONTEXT_BYTES) {
    return { truncated: true };
  }
  return sanitized as Record<string, unknown>;
}
