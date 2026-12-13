import { NextResponse, type NextRequest } from "next/server";

/**
 * Tells Server Components which URL is being rendered (layouts cannot read it otherwise), so that
 * requireAuthPage() can send a signed-out visitor to /login?next=<this page>. The header is always
 * overwritten here, so a client cannot choose its own value.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-app-path", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
