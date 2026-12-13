import { redirect } from "next/navigation";
import { EntityForm } from "@/components/forms/entity-form";
import { locationFields } from "@/components/locations/location-fields";
import { ru } from "@/i18n/ru";
import { getLocation } from "@/modules/locations";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function EditLocationPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  const { id } = await params;
  const location = await orNotFound(getLocation(auth, id));
  if (!can(auth, "location:write") || location.archivedAt) redirect(`/locations/${location.id}`);

  return (
    <section className="flex flex-col gap-4">
      <div>
        <p className="text-muted-foreground text-sm">{location.customerName}</p>
        <h1 className="text-xl font-semibold">{ru.locations.editTitle}</h1>
      </div>
      <EntityForm
        endpoint={`/api/locations/${location.id}`}
        method="PUT"
        fields={locationFields(location)}
        submitLabel={ru.common.save}
        redirectTo="/locations/{id}"
        cancelHref={`/locations/${location.id}`}
      />
    </section>
  );
}
