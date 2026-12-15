/**
 * The address of the client, for the login rate limit, or null when it cannot be known.
 *
 * Route handlers do not see the socket address, only headers, and a client can write any header it likes. So headers
 * are believed only when `trustProxy` is set (TRUST_PROXY=true), which the operator may set only when every request
 * passes through exactly one reverse proxy that appends the real peer address to X-Forwarded-For (Fly.io, Railway, nginx
 * with `proxy_add_x_forwarded_for`). The proxy appends on the right, so the LAST entry is the one it vouches for; the
 * entries to its left were written by the client or earlier hops and are ignored.
 */
export function clientIp(headers: Pick<Headers, "get">, trustProxy: boolean): string | null {
  if (!trustProxy) return null;
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const last = forwarded.split(",").at(-1)?.trim();
  // Only something that looks like an address: this value ends up in a hash key, never in a query, but be strict anyway.
  return last && /^[0-9a-fA-F:.]{2,45}$/.test(last) ? last.toLowerCase() : null;
}
