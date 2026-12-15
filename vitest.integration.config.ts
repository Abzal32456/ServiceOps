import { defineConfig } from "vitest/config";
import base from "./vitest.config";

// The tests that start other processes (a real `next dev` server, the ops scripts). Same database, same setup, sequential.
// Not mergeConfig: that would concatenate `include` and run the fast tests again.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ["src/**/*.integration.test.ts", "tests/**/*.integration.test.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 60_000,
  },
});
