import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "node_modules/**", "src/generated/**", "next-env.d.ts"]),
  {
    rules: {
      // CLAUDE.md rule 5: no `any` without an explanatory comment (disable inline with a reason).
      "@typescript-eslint/no-explicit-any": "error",
      // Module boundary: other code may only use a module through its index.ts.
      // Inside a module use relative imports; tests may use relative paths too.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/modules/*/*"],
              message: "Import a module only through its public API: '@/modules/<name>'.",
            },
          ],
        },
      ],
    },
  },
  {
    // The generated UI kit and tests are exempt from the boundary rule.
    files: ["src/components/ui/**", "tests/**"],
    rules: { "no-restricted-imports": "off" },
  },
]);
