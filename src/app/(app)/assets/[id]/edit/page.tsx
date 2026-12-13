import { redirect } from "next/navigation";
import { assetFields } from "@/components/assets/asset-fields";
import { EntityForm } from "@/components/forms/entity-form";
import { ru } from "@/i18n/ru";
import { getAsset } from "@/modules/assets";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function EditAssetPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  const { id } = await params;
  const asset = await orNotFound(getAsset(auth, id));
  if (!can(auth, "asset:write") || asset.archivedAt) redirect(`/assets/${asset.id}`);

  return (
    <section className="flex flex-col gap-4">
      <div>
        <p className="text-muted-foreground text-sm">
          {asset.customerName} · {asset.locationName}
        </p>
        <h1 className="text-xl font-semibold">{ru.assets.editTitle}</h1>
      </div>
      <EntityForm
        endpoint={`/api/assets/${asset.id}`}
        method="PUT"
        fields={assetFields(asset)}
        submitLabel={ru.common.save}
        redirectTo="/assets/{id}"
        cancelHref={`/assets/${asset.id}`}
      />
    </section>
  );
}
