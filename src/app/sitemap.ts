import type { MetadataRoute } from "next";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = process.env["APP_URL"]?.replace(/\/+$/, "");
  if (!base) return [];
  return [{ url: `${base}/` }, { url: `${base}/privacy` }];
}
