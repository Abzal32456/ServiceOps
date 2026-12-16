// The funnel of the landing page: visits, requests and conversion per day and per link label (?src=wa1). Read-only (two SELECTs),
// no parameters. Run inside the deployment:
//   pnpm funnel
//   (in the image: ops-script prisma/funnel.ts)
// Visits are anonymous counts (no address, no user agent, no cookie: ADR 0009); requests are the rows of the lead table.

export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

const { db } = await import("@/platform/db");
const { funnel, formatFunnel } = await import("@/modules/leads");

try {
  console.log(formatFunnel(await funnel()));
} catch (error) {
  console.error("Funnel failed:", error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
