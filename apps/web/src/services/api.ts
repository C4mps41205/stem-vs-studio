const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");

type ApiErrorPayload = {
  error?: unknown;
  message?: unknown;
  issues?: Array<{ message?: unknown }>;
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type ApiRequestOptions = {
  method?: string;
  body?: unknown;
  accessToken?: string;
  signal?: AbortSignal;
};

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.accessToken) headers.set("Authorization", `Bearer ${options.accessToken}`);

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      credentials: "include",
      signal: options.signal,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  } catch {
    throw new ApiError(0, "network_error", "Unable to reach the API. Check your connection and try again.");
  }

  const responseText = await response.text();
  let payload: unknown;
  try {
    payload = responseText ? JSON.parse(responseText) : undefined;
  } catch {
    throw new ApiError(response.status, "invalid_response", "The API returned an invalid response.");
  }

  if (!response.ok) {
    const errorPayload = payload && typeof payload === "object" ? (payload as ApiErrorPayload) : {};
    const code = typeof errorPayload.error === "string" ? errorPayload.error : "request_failed";
    const firstIssue = errorPayload.issues?.find((issue) => typeof issue.message === "string")?.message;
    const message =
      typeof errorPayload.message === "string"
        ? errorPayload.message
        : typeof firstIssue === "string"
          ? firstIssue
          : "The request could not be completed.";
    throw new ApiError(response.status, code, message);
  }

  return payload as T;
}

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
