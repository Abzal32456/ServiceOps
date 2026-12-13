import type { FieldDef } from "@/components/forms/entity-form";
import { ru } from "@/i18n/ru";
import type { LocationView } from "@/modules/locations";

export function locationFields(values?: Partial<LocationView>): FieldDef[] {
  return [
    { name: "name", label: ru.locations.name, defaultValue: values?.name },
    { name: "address", label: ru.locations.address, defaultValue: values?.address },
    { name: "contactName", label: ru.locations.contactName, defaultValue: values?.contactName },
    { name: "phone", label: ru.locations.phone, type: "tel", autoComplete: "off", defaultValue: values?.phone },
    { name: "accessNotes", label: ru.locations.accessNotes, type: "textarea", defaultValue: values?.accessNotes },
  ];
}
