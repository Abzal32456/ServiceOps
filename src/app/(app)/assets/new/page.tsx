import { redirect } from "next/navigation";
import { assetFields } from "@/components/assets/asset-fields";
import { EntityForm } from "@/components/forms/entity-form";
import { ru } from "@/i18n/ru";
import { getLocation } from "@/modules/locations";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function NewAssetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  const raw = (await searchParams)["locationId"];
  const locationId = Array.isArray(raw) ? raw[0] : raw;
  // An asset is always created from a location's page.
  if (!locationId) redirect("/customers");
  const location = await orNotFound(getLocation(auth, locationId));
  if (!can(auth, "asset:write") || location.archivedAt) redirect(`/locations/${location.id}`);

  return (
    <section className="flex flex-col gap-4">
      <div>
        <p className="text-muted-foreground text-sm">
          {location.customerName} · {location.name}
        </p>
        <h1 className="text-xl font-semibold">{ru.assets.newTitle}</h1>
      </div>
      <EntityForm
        endpoint="/api/assets"
        hidden={{ locationId: location.id }}
        fields={assetFields()}
        submitLabel={ru.common.save}
        redirectTo="/assets/{id}"
        cancelHref={`/locations/${location.id}`}
      />
    </section>
  );
}
