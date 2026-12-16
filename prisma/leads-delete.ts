// Deletes ONE request for a pilot by id (how a person's data is removed on their request, docs/operations.md). The id is
// required: there is no "delete all". Run inside the deployment:
//   pnpm leads:delete <id>            (or LEAD_ID=<id> pnpm leads:delete)
//   (in the image: ops-script prisma/leads-delete.ts <id>)

export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

const { db } = await import("@/platform/db");
const { AppError } = await import("@/platform/errors");
const { deleteLead } = await import("@/modules/leads");

const id = (process.argv[2] ?? process.env["LEAD_ID"] ?? "").trim();
if (!id) {
  console.error("The id of the request is required: pnpm leads:delete <id> (ids are shown by pnpm leads:list).");
  process.exit(1);
}

try {
  await deleteLead(id);
  console.log(`Deleted request ${id}.`);
} catch (error) {
  if (error instanceof AppError) console.error(`Not deleted: ${error.code}`);
  else console.error("Delete failed:", error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
