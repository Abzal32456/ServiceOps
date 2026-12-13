import type { FieldDef } from "@/components/forms/entity-form";
import { ru } from "@/i18n/ru";
import { ASSET_CATEGORIES, type AssetView } from "@/modules/assets";

export function assetFields(values?: Partial<AssetView>): FieldDef[] {
  return [
    { name: "name", label: ru.assets.name, defaultValue: values?.name },
    {
      name: "category",
      label: ru.assets.category,
      type: "select",
      options: ASSET_CATEGORIES.map((value) => ({ value, label: ru.assets.categories[value] })),
      defaultValue: values?.category,
    },
    { name: "manufacturer", label: ru.assets.manufacturer, defaultValue: values?.manufacturer },
    { name: "model", label: ru.assets.model, defaultValue: values?.model },
    { name: "serialNumber", label: ru.assets.serialNumber, defaultValue: values?.serialNumber },
    { name: "installedAt", label: ru.assets.installedAt, type: "date", defaultValue: values?.installedAt },
    { name: "notes", label: ru.assets.notes, type: "textarea", defaultValue: values?.notes },
  ];
}
