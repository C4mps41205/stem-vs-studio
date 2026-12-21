import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, randomTokenPair, sha256 } from "./crypto.js";

describe("crypto helpers", () => {
  it("round-trips encrypted secrets", () => {
    const secret = "JBSWY3DPEHPK3PXP";
    const encrypted = encryptSecret(secret, "a-development-encryption-secret");
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted, "a-development-encryption-secret")).toBe(secret);
  });

  it("rejects tampered encrypted secrets", () => {
    const encrypted = encryptSecret("JBSWY3DPEHPK3PXP", "a-development-encryption-secret");
    const [iv, tag, value] = encrypted.split(".");
    const flipped = value[0] === "A" ? "B" : "A";
    const tampered = [iv, tag, `${flipped}${value.slice(1)}`].join(".");
    expect(() => decryptSecret(tampered, "a-development-encryption-secret")).toThrow();
  });

  it("creates token/hash pairs", () => {
    const pair = randomTokenPair(32);
    expect(pair.token).not.toBe(pair.tokenHash);
    expect(sha256(pair.token)).toBe(pair.tokenHash);
  });
});
