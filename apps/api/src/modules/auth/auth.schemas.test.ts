import { describe, expect, it } from "vitest";
import {
  emailSchema,
  loginSchema,
  passwordSchema,
  totpConfirmSchema,
  totpDisableSchema,
} from "./auth.schemas.js";

describe("auth schemas", () => {
  it("normalizes email", () => {
    expect(emailSchema.parse("  USER@Example.COM ")).toBe("user@example.com");
  });

  it("rejects weak passwords", () => {
    expect(() => passwordSchema.parse("short1")).toThrow();
    expect(() => passwordSchema.parse("LongButNoSymbol1")).toThrow();
  });

  it("accepts a strong password", () => {
    expect(passwordSchema.parse("StrongPassw0rd!")).toBe("StrongPassw0rd!");
  });

  it("accepts two-factor login factors", () => {
    expect(
      loginSchema.parse({
        email: "user@example.com",
        password: "anything",
        totpCode: "123456",
      }).totpCode
    ).toBe("123456");
    expect(
      loginSchema.parse({
        email: "user@example.com",
        password: "anything",
        recoveryCode: "ABCDEFGH",
      }).recoveryCode
    ).toBe("ABCDEFGH");
  });

  it("validates totp codes", () => {
    expect(totpConfirmSchema.parse({ code: "123456" }).code).toBe("123456");
    expect(() => totpConfirmSchema.parse({ code: "12345" })).toThrow();
    expect(() => totpDisableSchema.parse({ code: "abcdef" })).toThrow();
  });
});
