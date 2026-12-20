const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  ""
);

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

export type ApiFailureInfo = {
  method: string;
  path: string;
  status: number;
};

type ApiFailureListener = (failure: ApiFailureInfo) => void;

let apiFailureListener: ApiFailureListener | null = null;

/**
 * Registers an observer for failed API requests. The observer receives only
 * request metadata (method, path, status) - never bodies, headers or tokens -
 * and can never change the outcome of the request it observes.
 */
export function setApiFailureListener(listener: ApiFailureListener | null): void {
  apiFailureListener = listener;
}

function reportApiFailure(method: string, path: string, status: number): void {
  try {
    apiFailureListener?.({ method, path, status });
  } catch {
    // Observability must stay best-effort.
  }
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.accessToken) headers.set("Authorization", `Bearer ${options.accessToken}`);

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers,
      credentials: "include",
      signal: options.signal,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    reportApiFailure(method, path, 0);
    throw new ApiError(
      0,
      "network_error",
      "Unable to reach the API. Check your connection and try again."
    );
  }

  const responseText = await response.text();
  let payload: unknown;
  try {
    payload = responseText ? JSON.parse(responseText) : undefined;
  } catch {
    throw new ApiError(
      response.status,
      "invalid_response",
      "The API returned an invalid response."
    );
  }

  if (!response.ok) {
    reportApiFailure(method, path, response.status);
    const errorPayload = payload && typeof payload === "object" ? (payload as ApiErrorPayload) : {};
    const code = typeof errorPayload.error === "string" ? errorPayload.error : "request_failed";
    const firstIssue = errorPayload.issues?.find(
      (issue) => typeof issue.message === "string"
    )?.message;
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
