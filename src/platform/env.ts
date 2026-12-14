import { z } from "zod";

/**
 * Settings the application cannot run without. Validated once at server start (src/instrumentation.ts), so a
 * misconfigured deployment fails immediately instead of printing wrong QR codes.
 *
 * APP_URL is the public address of this application, e.g. https://serviceops.example.com. Links printed on
 * QR stickers are built from it and from nothing else (never from request headers, which a client or a
 * misconfigured proxy can influence). Changing it later invalidates stickers printed with the old address.
 */
const appUrl = z
  .string({ error: "is required" })
  .trim()
  .min(1, "is required")
  .transform((value, ctx) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      ctx.addIssue({ code: "custom", message: "must be an absolute URL such as https://app.example.com" });
      return z.NEVER;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "must start with http:// or https://" });
      return z.NEVER;
    }
    if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
      ctx.addIssue({ code: "custom", message: "must be an origin only: no path, query, fragment or credentials" });
      return z.NEVER;
    }
    return url.origin;
  });

export const envSchema = z.object({
  APP_URL: appUrl,
  NODE_ENV: z.string().optional(),
});

export type Env = { APP_URL: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Pure parser (testable): throws one Error listing every problem. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  const problems = result.success
    ? []
    : result.error.issues.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`);

  if (result.success && result.data.NODE_ENV === "production") {
    const url = new URL(result.data.APP_URL);
    // QR stickers are printed once; an http address on a real host would be a permanent downgrade.
    if (url.protocol !== "https:" && !LOCAL_HOSTS.has(url.hostname)) {
      problems.push("APP_URL: must use https:// in production");
    }
  }
  if (problems.length > 0 || !result.success) {
    throw new Error(`Invalid environment configuration:\n- ${problems.join("\n- ")}`);
  }
  return { APP_URL: result.data.APP_URL };
}

let cached: Env | undefined;

/** The validated settings of the running process. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/**
 * Startup check (src/instrumentation.ts). In production the process exits, because a server that is up but
 * answers every request with a 500 hides the problem from process supervisors; in development the error is
 * thrown so it shows up in the terminal and the browser.
 */
export function checkEnvAtStartup(): void {
  try {
    getEnv();
  } catch (error) {
    if (process.env.NODE_ENV !== "production") throw error;
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
