import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, TooManyRequestsError, ValidationError } from "./errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for cookie-authenticated mutations: the browser always sends
 * Origin on cross-site and same-site POSTs, so it must match the host we serve.
 * SameSite=Lax on the session cookie is the second layer.
 */
export function isSameOrigin(headers: Pick<Headers, "get">, method: string): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  const origin = headers.get("origin");
  if (!origin) return false;
  const expectedHost = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!expectedHost) return false;
  try {
    return new URL(origin).host === expectedHost;
  } catch {
    return false;
  }
}

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof AppError) {
    const headers: Record<string, string> = {};
    if (error instanceof TooManyRequestsError) headers["Retry-After"] = String(error.retryAfterSeconds);
    return NextResponse.json({ error: { code: error.code, fields: error.fields } }, { status: error.status, headers });
  }
  console.error("Unhandled error in route handler", error);
  return NextResponse.json({ error: { code: "internal_error" } }, { status: 500 });
}

/** Wraps a route handler: CSRF check + uniform error mapping. `C` is Next's route context (e.g. params). */
export function apiRoute<C = unknown>(
  handler: (request: Request, context: C) => Promise<Response>,
): (request: Request, context: C) => Promise<Response> {
  return async (request, context) => {
    try {
      if (!isSameOrigin(request.headers, request.method)) {
        return NextResponse.json({ error: { code: "bad_origin" } }, { status: 403 });
      }
      return await handler(request, context);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

/** Reads the JSON body as unknown; services validate it with their own Zod schema. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ValidationError({ _body: ["invalid_json"] });
  }
}

/** Validates input with a Zod schema; throws ValidationError with per-field codes. */
export function parseWith<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const fields: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "_body";
      (fields[key] ??= []).push(issue.message);
    }
    throw new ValidationError(fields);
  }
  return result.data;
}
