// The only way to read the requests for a pilot (no screen in the application, ADR 0009). Run inside the deployment:
//   pnpm leads:list
//   (in the image: ops-script prisma/leads-list.ts)
// Newest first, one block per request; requests older than the retention period (12 months by default) are marked, to be
// deleted with `pnpm leads:delete <id>`. The output holds personal data: do not paste it into chats or tickets.

export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

const { db } = await import("@/platform/db");
const { listLeads, LEAD_RETENTION_MONTHS } = await import("@/modules/leads");

try {
  const leads = await listLeads();
  const limit = new Date();
  limit.setMonth(limit.getMonth() - LEAD_RETENTION_MONTHS);
  console.log(`Requests: ${leads.length}`);
  for (const lead of leads) {
    const expired = lead.createdAt < limit ? `  [older than ${LEAD_RETENTION_MONTHS} months: delete]` : "";
    console.log("");
    console.log(`${lead.id}  ${lead.createdAt.toISOString()}${expired}`);
    console.log(
      `  ${lead.name}, ${lead.company}, ${lead.phone}, technicians: ${lead.technicians}${lead.src ? `, src: ${lead.src}` : ""}`,
    );
    if (lead.comment) console.log(`  ${lead.comment.replace(/\s+/g, " ")}`);
  }
} catch (error) {
  console.error("Listing failed:", error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
