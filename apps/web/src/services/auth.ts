import { reactive } from "vue";
import { platform } from "../platform";
import { isElectronRuntime } from "../platform/electron";
import { ApiError, apiRequest, errorMessage, type ApiRequestOptions } from "./api";

export type AuthUser = {
  id: string;
  email: string;
};

export type AuthStatus = "loading" | "anonymous" | "authenticated" | "unavailable";

type SessionResponse = {
  accessToken: string;
  refreshToken?: string;
  user: AuthUser;
};

type LoginResponse = SessionResponse | { requiresTwoFactor: true };

export type LoginInput = {
  email: string;
  password: string;
  totpCode?: string;
  recoveryCode?: string;
};

export const authState = reactive<{
  user: AuthUser | null;
  status: AuthStatus;
  initialized: boolean;
  sessionError: string | null;
}>({
  user: null,
  status: "loading",
  initialized: false,
  sessionError: null,
});

let accessToken: string | null = null;
let initialization: Promise<void> | null = null;

function setSession(response: SessionResponse) {
  if (!response.accessToken || !response.user?.id || !response.user.email) {
    throw new ApiError(502, "invalid_session", "The API returned an incomplete session.");
  }
  accessToken = response.accessToken;
  authState.user = response.user;
  authState.status = "authenticated";
  authState.initialized = true;
  authState.sessionError = null;
}

function clearSession(status: AuthStatus) {
  accessToken = null;
  authState.user = null;
  authState.status = status;
  authState.initialized = true;
}

async function refreshSession(): Promise<void> {
  if (isElectronRuntime()) {
    const stored = await platform.tokenStorage.getRefreshToken();
    if (!stored) throw new ApiError(401, "no_app_session", "No app session.");
    try {
      const response = await apiRequest<SessionResponse>("/api/auth/app/refresh", {
        method: "POST",
        body: { refreshToken: stored },
      });
      if (response.refreshToken) {
        await platform.tokenStorage.setRefreshToken(response.refreshToken);
      }
      setSession(response);
      return;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await platform.tokenStorage.setRefreshToken(null);
      }
      throw error;
    }
  }
  const response = await apiRequest<SessionResponse>("/api/auth/refresh", {
    method: "POST",
    body: {},
  });
  setSession(response);
}

export async function completeAppLogin(result: {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}): Promise<void> {
  await platform.tokenStorage.setRefreshToken(result.refreshToken);
  setSession(result);
}

export function initializeSession(force = false): Promise<void> {
  if (authState.initialized && !force) return Promise.resolve();
  if (initialization) return initialization;

  authState.status = "loading";
  authState.sessionError = null;
  initialization = (async () => {
    try {
      await refreshSession();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearSession("anonymous");
      } else {
        clearSession("unavailable");
        authState.sessionError = errorMessage(error, "Unable to restore the session.");
      }
    } finally {
      authState.initialized = true;
      initialization = null;
    }
  })();
  return initialization;
}

export async function login(input: LoginInput): Promise<{ requiresTwoFactor: boolean }> {
  const response = await apiRequest<LoginResponse>("/api/auth/login", {
    method: "POST",
    body: input,
  });
  if ("accessToken" in response) {
    setSession(response);
    return { requiresTwoFactor: false };
  }
  return { requiresTwoFactor: true };
}

export async function register(email: string, password: string): Promise<{ message: string }> {
  return apiRequest("/api/auth/register", {
    method: "POST",
    body: { email, password },
  });
}

export async function verifyEmail(token: string): Promise<void> {
  await apiRequest("/api/auth/verify-email", {
    method: "POST",
    body: { token },
  });
}

export async function requestPasswordReset(email: string): Promise<{ message: string }> {
  return apiRequest("/api/auth/forgot-password", {
    method: "POST",
    body: { email },
  });
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await apiRequest("/api/auth/reset-password", {
    method: "POST",
    body: { token, newPassword },
  });
  clearSession("anonymous");
}

export async function logout(): Promise<void> {
  let failure: unknown;
  const stored = isElectronRuntime() ? await platform.tokenStorage.getRefreshToken() : null;
  try {
    await apiRequest("/api/auth/logout", {
      method: "POST",
      body: stored ? { refreshToken: stored } : {},
    });
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (stored) await platform.tokenStorage.setRefreshToken(null);
    clearSession("anonymous");
    authState.sessionError = failure
      ? errorMessage(failure, "The server could not confirm logout.")
      : null;
  }
}

export async function approveDeviceAuthorization(
  userCode: string,
  decision: "approve" | "deny"
): Promise<{ status: "approved" | "denied" }> {
  return authenticatedRequest("/api/auth/device/approve", {
    method: "POST",
    body: { userCode, decision },
  });
}

export async function deleteAccount(input: {
  email: string;
  password: string;
  totpCode?: string;
  recoveryCode?: string;
}): Promise<void> {
  await authenticatedRequest("/api/auth/account", {
    method: "DELETE",
    body: input,
  });
  clearSession("anonymous");
}

export async function authenticatedRequest<T>(
  path: string,
  options: Omit<ApiRequestOptions, "accessToken"> = {}
): Promise<T> {
  if (!accessToken) {
    throw new ApiError(401, "unauthorized", "Sign in to continue.");
  }

  try {
    return await apiRequest<T>(path, { ...options, accessToken });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
  }

  try {
    await refreshSession();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      clearSession("anonymous");
    } else {
      clearSession("unavailable");
      authState.sessionError = errorMessage(error, "Unable to refresh the session.");
    }
    throw error;
  }

  try {
    return await apiRequest<T>(path, { ...options, accessToken });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) clearSession("anonymous");
    throw error;
  }
}
