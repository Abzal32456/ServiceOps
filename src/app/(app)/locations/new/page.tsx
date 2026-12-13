import { redirect } from "next/navigation";
import { EntityForm } from "@/components/forms/entity-form";
import { locationFields } from "@/components/locations/location-fields";
import { ru } from "@/i18n/ru";
import { getCustomer } from "@/modules/customers";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function NewLocationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  const raw = (await searchParams)["customerId"];
  const customerId = Array.isArray(raw) ? raw[0] : raw;
  // A location is always created from a customer's page; without one there is nothing to attach it to.
  if (!customerId) redirect("/customers");
  const customer = await orNotFound(getCustomer(auth, customerId));
  if (!can(auth, "location:write") || customer.archivedAt) redirect(`/customers/${customer.id}`);

  return (
    <section className="flex flex-col gap-4">
      <div>
        <p className="text-muted-foreground text-sm">{customer.name}</p>
        <h1 className="text-xl font-semibold">{ru.locations.newTitle}</h1>
      </div>
      <EntityForm
        endpoint="/api/locations"
        hidden={{ customerId: customer.id }}
        fields={locationFields()}
        submitLabel={ru.common.save}
        redirectTo="/locations/{id}"
        cancelHref={`/customers/${customer.id}`}
      />
    </section>
  );
}
