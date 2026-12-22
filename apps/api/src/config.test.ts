import { describe, expect, it } from "vitest";
import { isAllowedOrigin, parseAppOrigins, type AppEnv } from "./config.js";

function env(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
    WEB_ORIGIN: "https://app.stemvs.test",
    APP_ORIGINS: "",
    ...overrides,
  } as AppEnv;
}

describe("app origins", () => {
  it("parses a comma-separated allowlist and normalizes trailing slashes", () => {
    expect(
      parseAppOrigins(env({ APP_ORIGINS: " capacitor://localhost , tauri://localhost/ , " }))
    ).toEqual(["capacitor://localhost", "tauri://localhost"]);
  });

  it("rejects wildcard origins", () => {
    expect(() => parseAppOrigins(env({ APP_ORIGINS: "*" }))).toThrow(/wildcard/);
  });

  it("allows the web origin, configured app origins and non-browser requests", () => {
    const current = env({ APP_ORIGINS: "capacitor://localhost,tauri://localhost" });
    expect(isAllowedOrigin(undefined, current)).toBe(true);
    expect(isAllowedOrigin("https://app.stemvs.test", current)).toBe(true);
    expect(isAllowedOrigin("capacitor://localhost", current)).toBe(true);
    expect(isAllowedOrigin("tauri://localhost/", current)).toBe(true);
    expect(isAllowedOrigin("https://evil.example", current)).toBe(false);
  });
});
