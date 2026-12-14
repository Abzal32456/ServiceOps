import { NextResponse, type NextRequest } from "next/server";
import { ru } from "@/i18n/ru";
import { photoNotFoundResponse } from "@/platform/photo-response";

/**
 * Tells Server Components which URL is being rendered (layouts cannot read it otherwise), so that
 * requireAuthPage() can send a signed-out visitor to /login?next=<this page>. The header is always
 * overwritten here, so a client cannot choose its own value.
 */
export function proxy(request: NextRequest) {
  // A report link with broken percent-encoding ("/r/%zz") would make Next answer 500 before any page runs (not
  // even a rewrite helps), which tells a prober "malformed" apart from "unknown". Answer it with a 404 like any
  // other bad token. The security headers of /r/* come from next.config.ts.
  if (request.nextUrl.pathname.startsWith("/r/") && !isDecodable(request.nextUrl.pathname)) {
    // A photo URL gets the same bare 404 as every other failure of the photo route (photoNotFoundResponse).
    if (/^\/r\/[^/]*\/photos\//.test(request.nextUrl.pathname)) return photoNotFoundResponse();
    const page = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="robots" content="noindex"><title>${ru.report.unavailableTitle}</title><body><h1>${ru.report.unavailableTitle}</h1><p>${ru.report.unavailable}</p>`;
    return new NextResponse(page, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
  }
  const headers = new Headers(request.headers);
  headers.set("x-app-path", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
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
