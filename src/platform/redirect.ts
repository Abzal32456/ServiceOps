const FALLBACK = "/dashboard";
const DUMMY_ORIGIN = "http://app.invalid";

/**
 * Validates a "return to" path taken from a URL (?next=...) so that login can never be used as an open
 * redirect: only absolute paths inside this application are accepted; anything else gives the fallback.
 * The result is a path plus query string, never a full URL.
 */
export function safeNextPath(raw: string | string[] | null | undefined, fallback = FALLBACK): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || value.length === 0 || value.length > 2000) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  // Browsers treat "\" like "/" and strip tabs/newlines, so "/\evil.com" or "/\t/evil.com" would leave the app.
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return fallback;

  let url: URL;
  try {
    url = new URL(value, DUMMY_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== DUMMY_ORIGIN) return fallback;
  const path = url.pathname + url.search;
  // Dot segments are resolved by the URL parser: "/.//evil.com" becomes "//evil.com", which is protocol-relative.
  if (path.startsWith("//")) return fallback;
  // Never bounce back into the auth pages or an API endpoint.
  if (url.pathname === "/login" || url.pathname === "/signup" || url.pathname.startsWith("/api/")) return fallback;
  return path;
}
