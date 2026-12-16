import { NextResponse, type NextRequest } from "next/server";
import { ru } from "@/i18n/ru";
import { buildCsp, newNonce } from "@/platform/csp";
import { photoNotFoundResponse } from "@/platform/photo-response";

/**
 * Tells Server Components which URL is being rendered (layouts cannot read it otherwise), so that
 * requireAuthPage() can send a signed-out visitor to /login?next=<this page>. The header is always
 * overwritten here, so a client cannot choose its own value.
 */
/** The only pages that search engines may index: the landing page and the privacy text. Everything else is noindex. */
// (robots.txt and the sitemap are for the crawlers themselves and carry no such header either.)
const INDEXABLE_PATHS = new Set(["/", "/privacy", "/robots.txt", "/sitemap.xml"]);

function withRobots(response: NextResponse, pathname: string): NextResponse {
  if (!INDEXABLE_PATHS.has(pathname)) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export function proxy(request: NextRequest) {
  // A report link with broken percent-encoding ("/r/%zz") would make Next answer 500 before any page runs (not
  // even a rewrite helps), which tells a prober "malformed" apart from "unknown". Answer it with a 404 like any
  // other bad token. The security headers of /r/* come from next.config.ts.
  if (request.nextUrl.pathname.startsWith("/r/") && !isDecodable(request.nextUrl.pathname)) {
    // A photo URL gets the same bare 404 as every other failure of the photo route (photoNotFoundResponse).
    if (/^\/r\/[^/]*\/photos\//.test(request.nextUrl.pathname)) return photoNotFoundResponse();
    const page = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="robots" content="noindex"><title>${ru.report.unavailableTitle}</title><body><h1>${ru.report.unavailableTitle}</h1><p>${ru.report.unavailable}</p>`;
    return withRobots(
      new NextResponse(page, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } }),
      request.nextUrl.pathname,
    );
  }
  const headers = new Headers(request.headers);
  headers.set("x-app-path", request.nextUrl.pathname + request.nextUrl.search);
  // The policy has a nonce per request. Next.js reads it from the request's own CSP header and puts it on the scripts it
  // emits; the same policy goes on the response.
  // (A photo of a public report is not a page: its own response carries a stricter `sandbox` policy.)
  if (/^\/r\/[^/]*\/photos\//.test(request.nextUrl.pathname)) {
    return withRobots(NextResponse.next({ request: { headers } }), request.nextUrl.pathname);
  }
  const csp = buildCsp(newNonce(), process.env.NODE_ENV !== "production");
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);
  return withRobots(response, request.nextUrl.pathname);
}

function isDecodable(path: string): boolean {
  try {
    decodeURIComponent(path);
    return true;
  } catch {
    return false;
  }
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
