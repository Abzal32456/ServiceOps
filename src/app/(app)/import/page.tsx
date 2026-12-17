import { redirect } from "next/navigation";
import { ImportForm } from "@/components/imports/import-form";
import { ru } from "@/i18n/ru";
import { db } from "@/platform/db";
import { isDemoOrganization } from "@/platform/demo-guard";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function ImportPage() {
  const auth = await requireAuthPage();
  // Admin and dispatcher write the directory; a technician has no business here.
  if (!can(auth, "customer:write")) redirect("/dashboard");
  const demo = await isDemoOrganization(db, auth.organizationId);
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{ru.imports.title}</h1>
      <ImportForm canCommit={!demo} />
    </section>
  );
}
