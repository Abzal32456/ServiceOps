import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// ADR 0009: the lead table belongs to the platform operator and nothing of the application for organizations may read it.
// The only code that touches it is the leads module itself, the one public route that creates a request, and the two ops
// commands that list and delete. A new importer or a `.lead` access elsewhere must be a deliberate change to this list.
const ALLOWED = new Set([
  "src/app/api/leads/route.ts",
  "prisma/leads-list.ts",
  "prisma/leads-delete.ts",
  "prisma/funnel.ts",
  "src/app/page.tsx",
  "tests/ops-scripts.integration.test.ts",
  "tests/helpers.ts",
  "tests/landing.integration.test.ts",
  "tests/landing-demo.integration.test.ts",
]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (["node_modules", ".next", "generated"].includes(name) || name.startsWith(".next")) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx|mjs)$/.test(name) ? [path] : [];
  });
}

describe("lead table isolation", () => {
  it("is touched only by the leads module, its public route and the ops commands", () => {
    const offenders: string[] = [];
    for (const root of ["src", "prisma", "tests", "scripts"]) {
      for (const file of files(root)) {
        const rel = relative(".", file).split(sep).join("/");
        if (rel.startsWith("src/modules/leads/") || ALLOWED.has(rel) || rel === "tests/leads-isolation.test.ts")
          continue;
        const source = readFileSync(file, "utf8");
        if (
          /modules\/leads|\.lead\.|\bdb\.lead\b|\btx\.lead\b|\blandingVisit\b|FROM\s+"?(lead|landing_visit)"?\b/i.test(
            source,
          )
        )
          offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});
