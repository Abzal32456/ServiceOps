import { EmptyState } from "@/components/empty-state";
import Link from "next/link";
import { ActionButton } from "@/components/forms/action-button";
import { DetailList } from "@/components/detail-list";
import { buttonVariants } from "@/components/ui/button";
import { ru } from "@/i18n/ru";
import { qrDataUrl } from "@/lib/qr";
import { getAsset } from "@/modules/assets";
import { listWorkOrders } from "@/modules/work-orders";
import { PriorityBadge, StatusBadge } from "@/components/work-orders/badges";
import { workOrdersHref } from "@/components/work-orders/list-params";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { getEnv } from "@/platform/env";
import { requireAuthPage } from "@/platform/session-cookie";

const HISTORY_SIZE = 10;

export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  const { id } = await params;
  const asset = await orNotFound(getAsset(auth, id));
  const canWrite = can(auth, "asset:write");
  // Work orders are not visible to every role yet (technicians get their own list in a later slice).
  const history = can(auth, "work_order:read")
    ? await listWorkOrders(auth, { assetId: asset.id, pageSize: HISTORY_SIZE })
    : null;
  const qrUrl = `${getEnv().APP_URL}/a/${asset.qrToken}`;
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
            {
              label: ru.assets.installedAt,
              value: asset.installedAt && asset.installedAt.split("-").reverse().join("."),
            },
            {
              label: ru.assets.notes,
              value: asset.notes && <span className="whitespace-pre-line">{asset.notes}</span>,
            },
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
                {can(auth, "work_order:write") ? (
                  <Link href={`/work-orders/new?assetId=${asset.id}`} className={buttonVariants({ size: "sm" })}>
                    {ru.assets.createOrder}
                  </Link>
                ) : null}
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

      {history ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{ru.assets.historyTitle}</h2>
          {history.items.length === 0 ? (
            <EmptyState title={ru.assets.historyEmpty} hint={ru.assets.historyEmptyHint} />
          ) : (
            <ul className="divide-y rounded-lg border">
              {history.items.map((order) => (
                <li key={order.id}>
                  <Link href={`/work-orders/${order.id}`} className="hover:bg-muted flex flex-col gap-1 px-3 py-3">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm">{order.number}</span>
                      <StatusBadge status={order.status} />
                      <PriorityBadge priority={order.priority} />
                    </span>
                    <span className="font-medium break-words">{order.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {history.total > HISTORY_SIZE ? (
            <Link href={workOrdersHref({ assetId: asset.id })} className="text-sm underline underline-offset-4">
              {ru.workOrders.allOrders} ({history.total})
            </Link>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
