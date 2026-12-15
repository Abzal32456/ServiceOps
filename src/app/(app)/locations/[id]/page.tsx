import { EmptyState } from "@/components/empty-state";
import Link from "next/link";
import { ActionButton } from "@/components/forms/action-button";
import { DetailList } from "@/components/detail-list";
import { ListControls, Pager } from "@/components/list/list-controls";
import { readListParams } from "@/components/list/search-params";
import { buttonVariants } from "@/components/ui/button";
import { workOrdersHref } from "@/components/work-orders/list-params";
import { ru } from "@/i18n/ru";
import { listAssets } from "@/modules/assets";
import { getLocation } from "@/modules/locations";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function LocationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  const { id } = await params;
  const location = await orNotFound(getLocation(auth, id));
  const canWrite = can(auth, "location:write");
  const listParams = readListParams(await searchParams);
  const assets = await listAssets(auth, { ...listParams, locationId: location.id });
  const basePath = `/locations/${location.id}`;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <div>
          <Link
            href={`/customers/${location.customerId}`}
            className="text-muted-foreground text-sm underline underline-offset-4"
          >
            {location.customerName}
          </Link>
          <h1 className="text-xl font-semibold break-words">{location.name}</h1>
          {location.archivedAt ? <p className="text-muted-foreground text-sm">{ru.common.archivedBadge}</p> : null}
        </div>
        <DetailList
          items={[
            { label: ru.locations.address, value: location.address },
            { label: ru.locations.contactName, value: location.contactName },
            {
              label: ru.locations.phone,
              value: location.phone && (
                <a className="underline underline-offset-4" href={`tel:${location.phone.replace(/[^\d+]/g, "")}`}>
                  {location.phone}
                </a>
              ),
            },
            {
              label: ru.locations.accessNotes,
              value: location.accessNotes && <span className="whitespace-pre-line">{location.accessNotes}</span>,
            },
          ]}
        />
        {canWrite ? (
          <div className="flex flex-wrap items-start gap-2">
            {location.archivedAt ? (
              <ActionButton endpoint={`/api/locations/${location.id}/restore`} label={ru.common.restore} />
            ) : (
              <>
                <Link
                  href={`/locations/${location.id}/edit`}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {ru.common.edit}
                </Link>
                <ActionButton
                  endpoint={`/api/locations/${location.id}/archive`}
                  label={ru.common.archive}
                  confirm={ru.locations.archiveConfirm}
                />
              </>
            )}
          </div>
        ) : null}
        {can(auth, "work_order:read") ? (
          <div className="flex flex-wrap items-start gap-2">
            {can(auth, "work_order:write") && !location.archivedAt ? (
              <Link href={`/work-orders/new?locationId=${location.id}`} className={buttonVariants({ size: "sm" })}>
                {ru.workOrders.add}
              </Link>
            ) : null}
            <Link
              href={workOrdersHref({ locationId: location.id })}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              {ru.workOrders.forLocation}
            </Link>
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{ru.assets.title}</h2>
          {can(auth, "asset:write") && !location.archivedAt ? (
            <Link href={`/assets/new?locationId=${location.id}`} className={buttonVariants({ size: "sm" })}>
              {ru.assets.add}
            </Link>
          ) : null}
        </div>
        <ListControls basePath={basePath} params={listParams} />
        {assets.items.length === 0 ? (
          <EmptyState
            title={
              listParams.q
                ? ru.common.empty
                : listParams.status === "archived"
                  ? ru.assets.emptyArchived
                  : ru.assets.emptyActive
            }
            hint={
              listParams.q
                ? ru.common.emptyHint
                : listParams.status === "archived"
                  ? undefined
                  : ru.assets.emptyActiveHint
            }
            action={
              !listParams.q && listParams.status !== "archived" && can(auth, "asset:write") && !location.archivedAt
                ? { href: `/assets/new?locationId=${location.id}`, label: ru.assets.add }
                : undefined
            }
          />
        ) : (
          <ul className="divide-y rounded-lg border">
            {assets.items.map((asset) => (
              <li key={asset.id}>
                <Link href={`/assets/${asset.id}`} className="hover:bg-muted flex flex-col gap-0.5 px-3 py-3">
                  <span className="font-medium break-words">{asset.name}</span>
                  <span className="text-muted-foreground text-sm break-words">
                    {[ru.assets.categories[asset.category], asset.serialNumber].filter(Boolean).join(" · ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Pager basePath={basePath} params={listParams} page={assets} />
      </section>
    </div>
  );
}
