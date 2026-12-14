import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pg is a native-ish Node driver; keep it out of the bundler.
  serverExternalPackages: ["pg"],
  // The HTTP-level tests start their own server next to a possible `pnpm dev`; they need a build directory of their own.
  distDir: process.env["NEXT_DIST_DIR"] ?? ".next",
  // Next rewrites tsconfig.json when distDir changes; the test server gets a throwaway copy that extends the real one.
  typescript: { tsconfigPath: process.env["NEXT_TSCONFIG"] ?? "tsconfig.json" },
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
