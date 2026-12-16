import type { MetadataRoute } from "next";

export const dynamic = "force-dynamic";

// Only the landing page and the privacy text are for search engines; every other route is behind a login or marked noindex
// (src/proxy.ts). `$` anchors the path: "/$" is the landing page alone, not everything under "/".
export default function robots(): MetadataRoute.Robots {
  const base = process.env["APP_URL"]?.replace(/\/+$/, "");
  return {
    rules: [{ userAgent: "*", allow: ["/$", "/privacy$"], disallow: ["/"] }],
    ...(base ? { sitemap: `${base}/sitemap.xml` } : {}),
  };
}
