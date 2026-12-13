import { redirect } from "next/navigation";
import { customerFields } from "@/components/customers/customer-fields";
import { EntityForm } from "@/components/forms/entity-form";
import { ru } from "@/i18n/ru";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function NewCustomerPage() {
  const auth = await requireAuthPage();
  if (!can(auth, "customer:write")) redirect("/customers");

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{ru.customers.newTitle}</h1>
      <EntityForm
        endpoint="/api/customers"
        fields={customerFields()}
        submitLabel={ru.common.save}
        redirectTo="/customers/{id}"
        cancelHref="/customers"
      />
    </section>
  );
}
