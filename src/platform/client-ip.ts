/** The header used when CLIENT_IP_HEADER is not set: the chain every standard reverse proxy appends to. */
export const DEFAULT_CLIENT_IP_HEADER = "x-forwarded-for";

/**
 * The address of the client, for the login rate limit, or null when it cannot be known.
 *
 * Route handlers do not see the socket address, only headers, and a client can write any header it likes. So headers
 * are believed only when `trustProxy` is set (TRUST_PROXY=true), which the operator may set only when every request
 * passes through a reverse proxy that writes the header below itself. Which header depends on the proxy:
 *
 * - `x-forwarded-for` (the default; nginx with `proxy_add_x_forwarded_for`, Caddy, Railway...): the proxy appends the
 *   peer address on the right, so the LAST entry is the one it vouches for; entries to its left were written by the
 *   client or earlier hops and are ignored. Right only with exactly one proxy hop.
 * - Fly.io: its proxy appends the address of the APP's own IP to X-Forwarded-For, not the client's (checked on the live
 *   deployment: with the default every client got the same key), and puts the client's address into `Fly-Client-IP`,
 *   which it overwrites on every request. Set CLIENT_IP_HEADER=fly-client-ip there. Any header other than
 *   x-forwarded-for is read as one single address.
 */
export function clientIp(
  headers: Pick<Headers, "get">,
  trustProxy: boolean,
  headerName: string = DEFAULT_CLIENT_IP_HEADER,
): string | null {
  if (!trustProxy) return null;
  const raw = headers.get(headerName);
  if (!raw) return null;
  const candidate = headerName.toLowerCase() === DEFAULT_CLIENT_IP_HEADER ? raw.split(",").at(-1)?.trim() : raw.trim();
  // Only something that looks like an address: this value ends up in a hash key, never in a query, but be strict anyway.
  return candidate && /^[0-9a-fA-F:.]{2,45}$/.test(candidate) ? candidate.toLowerCase() : null;
}
