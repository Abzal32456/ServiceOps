import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// `shadcn add` writes `import { cn } from "cn"` and re-adds the package. We use our own helper
// (clsx + tailwind-merge), so the import is an error everywhere, including the generated UI kit.
const restrictedPaths = [
  {
    name: "cn",
    message: "Import { cn } from '@/lib/utils' instead, and remove the 'cn' package (pnpm remove cn). See ADR 0001.",
  },
];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    ".next-*/**",
    "tsconfig.next-test.json",
    "node_modules/**",
    "src/generated/**",
    "next-env.d.ts",
  ]),
  {
    rules: {
      // CLAUDE.md rule 5: no `any` without an explanatory comment (disable inline with a reason).
      "@typescript-eslint/no-explicit-any": "error",
      // Module boundary: other code may only use a module through its index.ts.
      // Inside a module use relative imports; tests may use relative paths too.
      "no-restricted-imports": [
        "error",
        {
          paths: restrictedPaths,
          patterns: [
            {
              group: ["@/modules/*/*"],
              message: "Import a module only through its public API: '@/modules/<name>'.",
            },
          ],
        },
      ],
      // The audit log is append-only in code: only `record()` (create) may touch the table.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[object.property.name='auditLog'][property.name=/^(update|updateMany|delete|deleteMany|upsert)$/]",
          message: "audit_log is write-only: never update or delete audit records.",
        },
      ],
    },
  },
  {
    // The generated UI kit and tests are exempt from the module-boundary rule, but not from the `cn` rule.
    files: ["src/components/ui/**", "tests/**"],
    rules: { "no-restricted-imports": ["error", { paths: restrictedPaths }] },
  },
]);
