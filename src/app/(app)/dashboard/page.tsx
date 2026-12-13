import { ru } from "@/i18n/ru";
import { getCurrentOrganization } from "@/modules/organizations";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function DashboardPage() {
  const auth = await requireAuthPage();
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
