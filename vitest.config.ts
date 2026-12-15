import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    // `pnpm test`: everything except the *.integration.test.ts files, which start other processes (a real `next dev`,
    // the TypeScript ops scripts) and are the slow part; `pnpm test:integration` runs those (vitest.integration.config.ts).
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/*.integration.test.ts"],
    globalSetup: ["./tests/global-setup.ts"],
    setupFiles: ["./tests/setup.ts"],
    // Tests share one real Postgres database and truncate it, so files must not run in parallel.
    fileParallelism: false,
    pool: "forks",
    testTimeout: 20_000,
    // server-only throws outside a React Server environment; stub it for unit tests.
    alias: { "server-only": fileURLToPath(new URL("./tests/server-only-stub.ts", import.meta.url)) },
  },
});
