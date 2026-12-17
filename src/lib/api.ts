export type ApiError = { code: string; fields?: Record<string, string[]> };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

/** Sends JSON to our own API and normalizes the response (client-side helper). */
export async function sendJson<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await response.json().catch(() => null)) as { error?: ApiError } | T | null;
    if (!response.ok) {
      const error = (json as { error?: ApiError } | null)?.error;
      return { ok: false, error: error ?? { code: "internal_error" } };
    }
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, error: { code: "network" } };
  }
}

export function postJson<T>(url: string, body?: unknown): Promise<ApiResult<T>> {
  return sendJson<T>("POST", url, body);
}

/** Sends a multipart form or a file (a Blob as the raw body) to our own API and normalizes the response, like `sendJson`. */
export async function sendForm<T>(url: string, form: FormData | Blob): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, { method: "POST", body: form });
    const json = (await response.json().catch(() => null)) as { error?: ApiError } | T | null;
    if (!response.ok) {
      const error = (json as { error?: ApiError } | null)?.error;
      return { ok: false, error: error ?? { code: "internal_error" } };
    }
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, error: { code: "network" } };
  }
}
