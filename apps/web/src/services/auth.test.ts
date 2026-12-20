import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("auth session", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("restores a session through the HttpOnly refresh cookie", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        accessToken: "access-token",
        user: { id: "user-1", email: "listener@example.com" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const { authState, initializeSession } = await import("./auth");

    await initializeSession();

    expect(authState.status).toBe("authenticated");
    expect(authState.user).toEqual({ id: "user-1", email: "listener@example.com" });
    expect("accessToken" in authState).toBe(false);
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe("include");
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe("{}");
  });

  it("refreshes an expired access token and retries the authorized request", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: "old-access-token",
          user: { id: "user-1", email: "listener@example.com" },
        })
      )
      .mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401))
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: "new-access-token",
          user: { id: "user-1", email: "listener@example.com" },
        })
      )
      .mockResolvedValueOnce(jsonResponse({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { authenticatedRequest, login } = await import("./auth");

    await login({ email: "listener@example.com", password: "a-strong-password" });
    await expect(authenticatedRequest<{ items: unknown[] }>("/api/projects")).resolves.toEqual({
      items: [],
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer old-access-token"
    );
    expect(fetchMock.mock.calls[2]?.[0]).toBe("http://localhost:3000/api/auth/refresh");
    expect(new Headers(fetchMock.mock.calls[3]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer new-access-token"
    );
  });

  it("surfaces rejected credentials without creating a session", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse({ error: "invalid_credentials", message: "Invalid email or password." }, 401)
      );
    vi.stubGlobal("fetch", fetchMock);
    const { authState, login } = await import("./auth");

    await expect(
      login({ email: "listener@example.com", password: "wrong-password" })
    ).rejects.toMatchObject({
      status: 401,
      code: "invalid_credentials",
      message: "Invalid email or password.",
    });
    expect(authState.user).toBeNull();
  });

  it("clears local credentials and reports a failed server logout", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: "access-token",
          user: { id: "user-1", email: "listener@example.com" },
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({ error: "internal_error", message: "Logout unavailable." }, 500)
      );
    vi.stubGlobal("fetch", fetchMock);
    const { authState, login, logout } = await import("./auth");
    await login({ email: "listener@example.com", password: "a-strong-password" });

    await expect(logout()).rejects.toMatchObject({ status: 500, message: "Logout unavailable." });
    expect(authState.user).toBeNull();
    expect(authState.status).toBe("anonymous");
    expect(authState.sessionError).toBe("Logout unavailable.");
  });
});
