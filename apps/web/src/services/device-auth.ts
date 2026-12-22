import { ApiError, apiRequest } from "./api";

export type DeviceAuthorizationStart = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
};

export type DeviceAuthorizationResult =
  | { status: "pending" }
  | { status: "slow_down" }
  | {
      status: "approved";
      accessToken: string;
      refreshToken: string;
      user: { id: string; email: string };
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function startDeviceAuthorization(
  signal?: AbortSignal
): Promise<DeviceAuthorizationStart> {
  const response = await apiRequest<unknown>("/api/auth/device/start", {
    method: "POST",
    body: {},
    signal,
  });
  if (
    !isRecord(response) ||
    typeof response.deviceCode !== "string" ||
    typeof response.userCode !== "string" ||
    typeof response.verificationUri !== "string" ||
    typeof response.expiresIn !== "number" ||
    typeof response.interval !== "number"
  ) {
    throw new ApiError(502, "invalid_device_response", "The API returned an invalid device code.");
  }
  return {
    deviceCode: response.deviceCode,
    userCode: response.userCode,
    verificationUri: response.verificationUri,
    expiresIn: response.expiresIn,
    interval: response.interval,
  };
}

export async function pollDeviceAuthorization(
  deviceCode: string,
  signal?: AbortSignal
): Promise<DeviceAuthorizationResult> {
  try {
    const response = await apiRequest<unknown>("/api/auth/device/token", {
      method: "POST",
      body: { deviceCode },
      signal,
    });
    if (
      !isRecord(response) ||
      response.status !== "approved" ||
      typeof response.accessToken !== "string" ||
      typeof response.refreshToken !== "string" ||
      !isRecord(response.user) ||
      typeof response.user.id !== "string" ||
      typeof response.user.email !== "string"
    ) {
      throw new ApiError(
        502,
        "invalid_device_response",
        "The API returned an invalid device session."
      );
    }
    return {
      status: "approved",
      accessToken: response.accessToken,
      refreshToken: response.refreshToken,
      user: { id: response.user.id, email: response.user.email },
    };
  } catch (error) {
    if (error instanceof ApiError && error.code === "authorization_pending") {
      return { status: "pending" };
    }
    if (error instanceof ApiError && error.code === "slow_down") {
      return { status: "slow_down" };
    }
    throw error;
  }
}
