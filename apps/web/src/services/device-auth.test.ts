import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, apiRequest: mocks.request };
});

import { ApiError } from "./api";
import { pollDeviceAuthorization, startDeviceAuthorization } from "./device-auth";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("device auth service", () => {
  it("parses a device authorization", async () => {
    mocks.request.mockResolvedValueOnce({
      deviceCode: "device-code",
      userCode: "ABCD-EFGH",
      verificationUri: "https://app.test/activate",
      expiresIn: 600,
      interval: 5,
    });

    await expect(startDeviceAuthorization()).resolves.toMatchObject({
      deviceCode: "device-code",
      userCode: "ABCD-EFGH",
    });
    expect(mocks.request).toHaveBeenCalledWith("/api/auth/device/start", {
      method: "POST",
      body: {},
      signal: undefined,
    });
  });

  it("maps pending and slow-down responses", async () => {
    mocks.request
      .mockRejectedValueOnce(new ApiError(400, "authorization_pending", "pending"))
      .mockRejectedValueOnce(new ApiError(429, "slow_down", "slow down"));

    await expect(pollDeviceAuthorization("device-code")).resolves.toEqual({
      status: "pending",
    });
    await expect(pollDeviceAuthorization("device-code")).resolves.toEqual({
      status: "slow_down",
    });
  });

  it("returns the approved app session", async () => {
    mocks.request.mockResolvedValueOnce({
      status: "approved",
      accessToken: "access",
      refreshToken: "refresh",
      user: { id: "user-1", email: "user@example.com" },
    });

    await expect(pollDeviceAuthorization("device-code")).resolves.toEqual({
      status: "approved",
      accessToken: "access",
      refreshToken: "refresh",
      user: { id: "user-1", email: "user@example.com" },
    });
  });

  it("rejects malformed approval payloads", async () => {
    mocks.request.mockResolvedValueOnce({ status: "approved", accessToken: "access" });
    await expect(pollDeviceAuthorization("device-code")).rejects.toMatchObject({
      code: "invalid_device_response",
    });
  });
});
