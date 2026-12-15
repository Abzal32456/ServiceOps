import { EmptyState } from "@/components/empty-state";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EntityForm, type FieldDef } from "@/components/forms/entity-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ru } from "@/i18n/ru";
import { getAsset, listAssets } from "@/modules/assets";
import { listChecklistTemplates } from "@/modules/checklists";
import { getLocation, listLocations } from "@/modules/locations";
import { WORK_ORDER_PRIORITIES } from "@/modules/work-orders";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Step 1: choose the location (search by name; arrives pre-chosen from a location or asset page).
 * Step 2: the form. An asset is optional and limited to the chosen location's active assets.
 */
export default async function NewWorkOrderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  if (!can(auth, "work_order:write")) redirect("/dashboard");
  const raw = await searchParams;
  const assetIdParam = first(raw["assetId"]);
  let locationId = first(raw["locationId"]);

  // Coming from an asset page: the asset decides the location.
  let preselectedAsset: string | undefined;
  if (assetIdParam && !locationId) {
    const asset = await orNotFound(getAsset(auth, assetIdParam));
    locationId = asset.locationId;
    preselectedAsset = asset.id;
  } else {
    preselectedAsset = assetIdParam;
  }

  if (!locationId) {
    const q = first(raw["q"])?.trim() || undefined;
    const locations = await listLocations(auth, { q, status: "active", pageSize: 20 });
    return (
      <section className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">{ru.workOrders.pickLocation}</h1>
        <p className="text-muted-foreground text-sm">{ru.workOrders.pickLocationHint}</p>
        <form action="/work-orders/new" method="get" className="flex gap-2">
          <Input
            name="q"
            defaultValue={q ?? ""}
            placeholder={ru.common.searchPlaceholder}
            aria-label={ru.common.search}
          />
          <Button type="submit" variant="outline">
            {ru.common.search}
          </Button>
        </form>
        {locations.items.length === 0 ? (
          <EmptyState
            title={ru.common.empty}
            hint={q ? ru.common.emptyHint : ru.workOrders.noLocationsHint}
            action={q ? undefined : { href: "/customers", label: ru.customers.title }}
          />
        ) : (
          <ul className="divide-y rounded-lg border">
            {locations.items.map((location) => (
              <li key={location.id}>
                <Link
                  href={`/work-orders/new?locationId=${location.id}`}
                  className="hover:bg-muted flex flex-col gap-0.5 px-3 py-3"
                >
                  <span className="font-medium break-words">{location.name}</span>
                  <span className="text-muted-foreground text-sm break-words">
                    {location.customerName} · {location.address}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  const location = await orNotFound(getLocation(auth, locationId));
  if (location.archivedAt) redirect(`/locations/${location.id}`);
  const assets = await listAssets(auth, { locationId: location.id, status: "active", pageSize: 100 });
  const templates = await listChecklistTemplates(auth);

  const fields: FieldDef[] = [
    { name: "title", label: ru.workOrders.titleField },
    {
      name: "assetId",
      label: ru.workOrders.asset,
      type: "select",
      options: [
        { value: "", label: ru.workOrders.noAsset },
        ...assets.items.map((a) => ({ value: a.id, label: a.name })),
      ],
      defaultValue: assets.items.some((a) => a.id === preselectedAsset) ? preselectedAsset : "",
    },
    {
      name: "priority",
      label: ru.workOrders.priority,
      type: "select",
      options: WORK_ORDER_PRIORITIES.map((value) => ({ value, label: ru.workOrders.priorities[value] })),
      defaultValue: "normal",
    },
    // Optional; archived templates are not offered. Attached before work starts (it can be changed until then).
    ...(templates.length > 0
      ? [
          {
            name: "checklistTemplateId",
            label: ru.workOrders.checklistField,
            type: "select" as const,
            options: [
              { value: "", label: ru.checklist.none },
              ...templates.map((t) => ({ value: t.id, label: t.name })),
            ],
            defaultValue: "",
          },
        ]
      : []),
    { name: "description", label: ru.workOrders.description, type: "textarea" },
  ];

  return (
    <section className="flex flex-col gap-4">
      <div>
        <p className="text-muted-foreground text-sm">
          {location.customerName} · {location.name}
        </p>
        <h1 className="text-xl font-semibold">{ru.workOrders.newTitle}</h1>
      </div>
      <EntityForm
        endpoint="/api/work-orders"
        hidden={{ locationId: location.id }}
        fields={fields}
        submitLabel={ru.common.save}
        redirectTo="/work-orders/{id}"
        cancelHref={`/locations/${location.id}`}
      />
    </section>
  );
}
