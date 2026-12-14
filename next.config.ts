import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pg is a native-ish Node driver; keep it out of the bundler.
  serverExternalPackages: ["pg"],
  // The HTTP-level tests start their own server next to a possible `pnpm dev`; they need a build directory of their own.
  distDir: process.env["NEXT_DIST_DIR"] ?? ".next",
  // Next rewrites tsconfig.json when distDir changes; the test server gets a throwaway copy that extends the real one.
  typescript: { tsconfigPath: process.env["NEXT_TSCONFIG"] ?? "tsconfig.json" },
  // Open the dev server to a phone on the local network: DEV_ORIGINS=192.168.0.* (comma-separated; see README).
  // Without it Next blocks the dev assets for any host but localhost. Only affects `next dev`.
  allowedDevOrigins: (process.env["DEV_ORIGINS"] ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  // Keep `next dev` from generating AGENTS.md into the repo (project rules live in CLAUDE.md).
  agentRules: false,
  experimental: { agentUpgrade: false },
  async headers() {
    return [
      {
        // The public report: the link is a bearer secret, so it must not be indexed, cached, or leaked
        // through the Referer header to anything the page links to.
        source: "/r/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
};

export default nextConfig;
