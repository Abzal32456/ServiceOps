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

/** "true" or "false" (any case, surrounding spaces ignored); empty or unset means "not set". Anything else is a mistake. */
const flag = z
  .string()
  .trim()
  .toLowerCase()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined || value === "") return undefined;
    if (value === "true") return true;
    if (value === "false") return false;
    ctx.addIssue({ code: "custom", message: 'must be "true" or "false"' });
    return z.NEVER;
  });

export const envSchema = z.object({
  APP_URL: appUrl,
  NODE_ENV: z.string().optional(),
  /** Whether /signup and POST /api/auth/signup exist. Default: off in production, on everywhere else. */
  SIGNUP_ENABLED: flag,
  /**
   * Whether the headers a reverse proxy adds (X-Forwarded-For) may be believed for the client address (login rate
   * limit). Default off: a client can write those headers itself, so they are ignored unless the deployment
   * guarantees that every request passes through a proxy that overwrites them (Fly.io, Railway, nginx...).
   */
  TRUST_PROXY: flag,
  /**
   * Demo deployment: the login page offers one-click "sign in as" buttons that fill in the public demo password, and
   * the app shows a "demo data" banner. Default off. The password is DEMO_PASSWORD, public by design (it is in the
   * README), at least 12 characters; DEMO_MODE=true without it is a configuration error.
   */
  DEMO_MODE: flag,
  DEMO_PASSWORD: z.string().optional(),
});

export type Env = { APP_URL: string; SIGNUP_ENABLED: boolean; TRUST_PROXY: boolean; DEMO_MODE: boolean };

export const MIN_DEMO_PASSWORD_LENGTH = 12;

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
  if (
    result.success &&
    result.data.DEMO_MODE === true &&
    (result.data.DEMO_PASSWORD ?? "").length < MIN_DEMO_PASSWORD_LENGTH
  ) {
    problems.push(`DEMO_PASSWORD: is required (at least ${MIN_DEMO_PASSWORD_LENGTH} characters) when DEMO_MODE=true`);
  }
  if (problems.length > 0 || !result.success) {
    throw new Error(`Invalid environment configuration:\n- ${problems.join("\n- ")}`);
  }
  return {
    APP_URL: result.data.APP_URL,
    SIGNUP_ENABLED: result.data.SIGNUP_ENABLED ?? result.data.NODE_ENV !== "production",
    TRUST_PROXY: result.data.TRUST_PROXY ?? false,
    DEMO_MODE: result.data.DEMO_MODE ?? false,
  };
}

/**
 * Whether self-service sign-up exists. Read from the environment on every call (it is a one-line switch that tests
 * flip), and strict: a value that is not "true" or "false" counts as off, so a typo can never open registration.
 */
export function isSignupEnabled(source: Record<string, string | undefined> = process.env): boolean {
  const parsed = flag.safeParse(source["SIGNUP_ENABLED"]);
  if (!parsed.success) return false;
  return parsed.data ?? source["NODE_ENV"] !== "production";
}

/**
 * The demo login settings, or null (the normal case). Strict like the other switches: only an explicit "true" together
 * with a long enough DEMO_PASSWORD turns demo mode on, so nothing of it can appear by accident or by a typo.
 */
export function getDemoLogin(source: Record<string, string | undefined> = process.env): { password: string } | null {
  const parsed = flag.safeParse(source["DEMO_MODE"]);
  const password = source["DEMO_PASSWORD"];
  if (!parsed.success || parsed.data !== true) return null;
  if (!password || password.length < MIN_DEMO_PASSWORD_LENGTH) return null;
  return { password };
}

/**
 * Whether this deployment is the public demo (DEMO_MODE=true). Only the switch, without the password: services use it to
 * refuse changes to accounts and passwords, and a service must not depend on the rest of the environment (tests call
 * them without APP_URL). Strict like the others: anything but an exact "true" is off.
 */
export function isDemoMode(source: Record<string, string | undefined> = process.env): boolean {
  const parsed = flag.safeParse(source["DEMO_MODE"]);
  return parsed.success && parsed.data === true;
}

/** Whether X-Forwarded-For may be believed (see TRUST_PROXY above). Only an explicit "true" turns it on. */
export function isProxyTrusted(source: Record<string, string | undefined> = process.env): boolean {
  const parsed = flag.safeParse(source["TRUST_PROXY"]);
  return parsed.success && parsed.data === true;
}

/**
 * Which request header carries the client address when TRUST_PROXY=true (CLIENT_IP_HEADER). Default x-forwarded-for;
 * Fly.io needs fly-client-ip (see src/platform/client-ip.ts). A value that is not a plain header name is ignored.
 */
export function clientIpHeader(source: Record<string, string | undefined> = process.env): string {
  const value = source["CLIENT_IP_HEADER"]?.trim().toLowerCase();
  return value && /^[a-z0-9-]{1,64}$/.test(value) ? value : "x-forwarded-for";
}

/** The contacts shown on the public landing page; every one is optional and appears only when its variable is valid. */
export type LandingContacts = {
  /** Digits only, with the country code, as wa.me wants them. */
  whatsapp: string | null;
  /** The text to show, e.g. "+7 701 000 00 00". */
  whatsappLabel: string | null;
  /** The username without "@". */
  telegram: string | null;
  email: string | null;
};

/**
 * LANDING_WHATSAPP (a phone number, "+7..."), LANDING_TELEGRAM (a username, with or without "@") and LANDING_EMAIL. Each is
 * checked on its own and ignored when empty or malformed: a typo must not put a broken link on the public page.
 */
export function getLandingContacts(source: Record<string, string | undefined> = process.env): LandingContacts {
  const phone = source["LANDING_WHATSAPP"]?.trim() ?? "";
  const digits = phone.replace(/\D/g, "");
  const validPhone = /^\+?[\d\s().-]+$/.test(phone) && digits.length >= 10 && digits.length <= 15;
  const telegram = (source["LANDING_TELEGRAM"]?.trim() ?? "").replace(/^@/, "");
  const email = source["LANDING_EMAIL"]?.trim() ?? "";
  return {
    whatsapp: validPhone ? digits : null,
    whatsappLabel: validPhone ? phone : null,
    telegram: /^[A-Za-z0-9_]{5,32}$/.test(telegram) ? telegram : null,
    email: /^[^\s@<>"']{1,64}@[^\s@<>"']{1,255}\.[^\s@<>"']{2,}$/.test(email) ? email : null,
  };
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
