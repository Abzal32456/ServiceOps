import Link from "next/link";
import { ActionButton } from "@/components/forms/action-button";
import { DetailList } from "@/components/detail-list";
import { buttonVariants } from "@/components/ui/button";
import { ru } from "@/i18n/ru";
import { qrDataUrl } from "@/lib/qr";
import { getAsset } from "@/modules/assets";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { getRequestOrigin } from "@/platform/request-url";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  const { id } = await params;
  const asset = await orNotFound(getAsset(auth, id));
  const canWrite = can(auth, "asset:write");
  const qrUrl = `${await getRequestOrigin()}/a/${asset.qrToken}`;
  const qrImage = await qrDataUrl(qrUrl);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <div>
          <p className="text-muted-foreground text-sm">
            <Link href={`/customers/${asset.customerId}`} className="underline underline-offset-4">
              {asset.customerName}
            </Link>
            {" · "}
            <Link href={`/locations/${asset.locationId}`} className="underline underline-offset-4">
              {asset.locationName}
            </Link>
          </p>
          <h1 className="text-xl font-semibold break-words">{asset.name}</h1>
          {asset.archivedAt ? <p className="text-muted-foreground text-sm">{ru.common.archivedBadge}</p> : null}
        </div>

        {asset.serialDuplicates.length > 0 ? (
          <div role="status" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
            <p className="font-medium">{ru.assets.duplicateTitle}</p>
            <ul className="mt-1 list-disc pl-5">
              {asset.serialDuplicates.map((duplicate) => (
                <li key={duplicate.id}>
                  <Link href={`/assets/${duplicate.id}`} className="underline underline-offset-4">
                    {duplicate.name}
                  </Link>{" "}
                  <span className="text-muted-foreground">({duplicate.locationName})</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <DetailList
          items={[
            { label: ru.assets.category, value: ru.assets.categories[asset.category] },
            { label: ru.assets.manufacturer, value: asset.manufacturer },
            { label: ru.assets.model, value: asset.model },
            { label: ru.assets.serialNumber, value: asset.serialNumber },
            { label: ru.assets.installedAt, value: asset.installedAt && asset.installedAt.split("-").reverse().join(".") },
            { label: ru.assets.notes, value: asset.notes && <span className="whitespace-pre-line">{asset.notes}</span> },
          ]}
        />

        {canWrite ? (
          <div className="flex flex-wrap items-start gap-2">
            {asset.archivedAt ? (
              <ActionButton endpoint={`/api/assets/${asset.id}/restore`} label={ru.common.restore} />
            ) : (
              <>
                <Link href={`/assets/${asset.id}/edit`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  {ru.common.edit}
                </Link>
                <ActionButton
                  endpoint={`/api/assets/${asset.id}/archive`}
                  label={ru.common.archive}
                  confirm={ru.assets.archiveConfirm}
                />
              </>
            )}
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{ru.assets.qrTitle}</h2>
        {/* A data URL rendered on the server; next/image adds nothing for an inline image. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qrImage} alt={ru.assets.qrTitle} width={192} height={192} className="rounded-lg border bg-white" />
        <p className="text-muted-foreground text-sm break-all">{qrUrl}</p>
        <p className="text-muted-foreground text-sm">{ru.assets.qrHint}</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{ru.assets.historyTitle}</h2>
        {/* Work orders arrive in the next slice; the list is intentionally empty until then. */}
        <p className="text-muted-foreground rounded-lg border py-6 text-center">{ru.assets.historyEmpty}</p>
      </section>
    </div>
  );
}
