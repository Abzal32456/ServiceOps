import { ru } from "@/i18n/ru";
import { getCurrentOrganization } from "@/modules/organizations";
import { redirect } from "next/navigation";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function DashboardPage() {
  const auth = await requireAuthPage();
  // A technician's home is the list of their work orders.
  if (can(auth, "work_order:read_assigned")) redirect("/my-work-orders");
  const organization = await getCurrentOrganization(auth);

  return (
    <section className="flex flex-col gap-3">
      <h1 className="text-xl font-semibold">{ru.dashboard.title}</h1>
      <p>
        {ru.dashboard.organization}: <strong>{organization.name}</strong> · {ru.dashboard.role}:{" "}
        <strong>{ru.roles[auth.role]}</strong>
      </p>
      <p className="text-muted-foreground">{ru.dashboard.placeholder}</p>
    </section>
  );
}
