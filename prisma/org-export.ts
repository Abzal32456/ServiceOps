// Exports ONE organization's data to a directory: CSV files (UTF-8 with a BOM, ";" as the separator, so Russian Excel opens them
// as they are), the photos and manifest.json (counts and SHA-256 checksums). Run inside the deployment:
//   ORGANIZATION='My Company' OUT_DIR=/tmp/export pnpm org:export
//   (in the image: env ORGANIZATION=... OUT_DIR=... ops-script prisma/org-export.ts)
//   ORGANIZATION   the exact name of the organization (required; two organizations with one name are refused)
//   OUT_DIR        an empty or new directory (required; a directory that holds anything is refused)
// Passwords, hashes, session tokens, QR tokens and report-link tokens are never written. See docs/operations.md.

export {};

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment.
}

const { db } = await import("@/platform/db");
const { AppError } = await import("@/platform/errors");
const { exportOrganization } = await import("@/modules/org-export");

try {
  const manifest = await exportOrganization({
    organization: process.env["ORGANIZATION"] ?? "",
    outDir: process.env["OUT_DIR"] ?? "",
  });
  console.log(`Exported "${manifest.organization.name}" to ${process.env["OUT_DIR"]}:`);
  for (const [name, count] of Object.entries(manifest.counts)) console.log(`  ${name}: ${count}`);
  console.log(`  files: ${manifest.files.length} (checksums in manifest.json)`);
  if (manifest.missingPhotos.length > 0) {
    console.error(
      `WARNING: ${manifest.missingPhotos.length} photo file(s) are listed in the database but missing from storage:`,
    );
    for (const file of manifest.missingPhotos) console.error(`  ${file}`);
    process.exitCode = 1;
  }
} catch (error) {
  if (error instanceof AppError) {
    console.error(`Not exported: ${error.code}${error.fields ? ` ${JSON.stringify(error.fields)}` : ""}`);
  } else {
    console.error("Export failed:", error);
  }
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
