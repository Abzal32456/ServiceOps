/**
 * Content-Security-Policy of the pages (set per request in src/proxy.ts, because the script nonce is per request).
 *
 * - Scripts: only our own files and the inline scripts Next.js itself emits, which carry the request's nonce
 *   ('strict-dynamic' lets those nonce-carrying scripts load the chunks they need). No 'unsafe-inline' and no
 *   'unsafe-eval' in production; development adds 'unsafe-eval' because React's dev tooling needs it.
 * - Styles: 'unsafe-inline' remains for styles. Tailwind and the components emit style attributes, and style injection is
 *   a far smaller risk than script injection. (A hardening option for later: hash or nonce the styles.)
 * - Images: ourselves, `blob:` (the preview of a photo being uploaded is an object URL) and `data:`.
 * - Connections: ourselves only (every fetch goes to our own API); development adds websockets for hot reload.
 * - frame-ancestors 'none': nobody may embed the app in a frame (clickjacking). object-src, base-uri and form-action are locked too.
 * HSTS is deliberately not set here: it belongs to the platform that terminates TLS (Fly.io adds it when force_https is on;
 * see docs/operations.md).
 */
export function buildCsp(nonce: string, development: boolean): string {
  const scriptSrc = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(development ? ["'unsafe-eval'"] : [])];
  const connectSrc = ["'self'", ...(development ? ["ws:", "wss:"] : [])];
  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    `connect-src ${connectSrc.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** A fresh nonce: 128 random bits, base64. Works in the proxy's runtime (Web Crypto). */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
