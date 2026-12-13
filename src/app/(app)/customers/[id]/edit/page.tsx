import { redirect } from "next/navigation";
import { customerFields } from "@/components/customers/customer-fields";
import { EntityForm } from "@/components/forms/entity-form";
import { ru } from "@/i18n/ru";
import { getCustomer } from "@/modules/customers";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  const { id } = await params;
  const customer = await orNotFound(getCustomer(auth, id));
  if (!can(auth, "customer:write") || customer.archivedAt) redirect(`/customers/${customer.id}`);

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{ru.customers.editTitle}</h1>
      <EntityForm
        endpoint={`/api/customers/${customer.id}`}
        method="PUT"
        fields={customerFields(customer)}
        submitLabel={ru.common.save}
        redirectTo="/customers/{id}"
        cancelHref={`/customers/${customer.id}`}
      />
    </section>
  );
}
