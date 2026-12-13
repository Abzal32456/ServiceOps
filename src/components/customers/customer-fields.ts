import type { FieldDef } from "@/components/forms/entity-form";
import { ru } from "@/i18n/ru";
import type { CustomerView } from "@/modules/customers";

export function customerFields(values?: Partial<CustomerView>): FieldDef[] {
  return [
    { name: "name", label: ru.customers.name, defaultValue: values?.name },
    { name: "contactName", label: ru.customers.contactName, defaultValue: values?.contactName },
    { name: "phone", label: ru.customers.phone, type: "tel", autoComplete: "off", defaultValue: values?.phone },
    { name: "email", label: ru.customers.email, type: "email", autoComplete: "off", defaultValue: values?.email },
    { name: "notes", label: ru.customers.notes, type: "textarea", defaultValue: values?.notes },
  ];
}
