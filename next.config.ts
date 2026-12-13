import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pg is a native-ish Node driver; keep it out of the bundler.
  serverExternalPackages: ["pg"],
  // Keep `next dev` from generating AGENTS.md into the repo (project rules live in CLAUDE.md).
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
