import { EmptyState } from "@/components/empty-state";
import Link from "next/link";
import { ActionButton } from "@/components/forms/action-button";
import { DetailList } from "@/components/detail-list";
import { ListControls, Pager } from "@/components/list/list-controls";
import { readListParams } from "@/components/list/search-params";
import { buttonVariants } from "@/components/ui/button";
import { workOrdersHref } from "@/components/work-orders/list-params";
import { ru } from "@/i18n/ru";
import { getCustomer } from "@/modules/customers";
import { listLocations } from "@/modules/locations";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  const { id } = await params;
  const customer = await orNotFound(getCustomer(auth, id));
  const listParams = readListParams(await searchParams);
  const locations = await listLocations(auth, { ...listParams, customerId: customer.id });
  const canWrite = can(auth, "customer:write");
  const basePath = `/customers/${customer.id}`;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <div>
          <Link href="/customers" className="text-muted-foreground text-sm underline underline-offset-4">
            {ru.customers.title}
          </Link>
          <h1 className="text-xl font-semibold break-words">{customer.name}</h1>
          {customer.archivedAt ? <p className="text-muted-foreground text-sm">{ru.common.archivedBadge}</p> : null}
        </div>
        <DetailList
          items={[
            { label: ru.customers.contactName, value: customer.contactName },
            {
              label: ru.customers.phone,
              value: customer.phone && (
                <a className="underline underline-offset-4" href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`}>
                  {customer.phone}
                </a>
              ),
            },
            { label: ru.customers.email, value: customer.email },
            {
              label: ru.customers.notes,
              value: customer.notes && <span className="whitespace-pre-line">{customer.notes}</span>,
            },
          ]}
        />
        {canWrite ? (
          <div className="flex flex-wrap items-start gap-2">
            {customer.archivedAt ? (
              <ActionButton endpoint={`/api/customers/${customer.id}/restore`} label={ru.common.restore} />
            ) : (
              <>
                <Link href={`${basePath}/edit`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  {ru.common.edit}
                </Link>
                <ActionButton
                  endpoint={`/api/customers/${customer.id}/archive`}
                  label={ru.common.archive}
                  confirm={ru.customers.archiveConfirm}
                />
              </>
            )}
          </div>
        ) : null}
        {can(auth, "work_order:read") ? (
          <div>
            <Link
              href={workOrdersHref({ customerId: customer.id })}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              {ru.workOrders.forCustomer}
            </Link>
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{ru.locations.title}</h2>
          {can(auth, "location:write") && !customer.archivedAt ? (
            <Link href={`/locations/new?customerId=${customer.id}`} className={buttonVariants({ size: "sm" })}>
              {ru.locations.add}
            </Link>
          ) : null}
        </div>
        <ListControls basePath={basePath} params={listParams} />
        {locations.items.length === 0 ? (
          <EmptyState
            title={
              listParams.q
                ? ru.common.empty
                : listParams.status === "archived"
                  ? ru.locations.emptyArchived
                  : ru.locations.emptyActive
            }
            hint={
              listParams.q
                ? ru.common.emptyHint
                : listParams.status === "archived"
                  ? undefined
                  : ru.locations.emptyActiveHint
            }
            action={
              !listParams.q && listParams.status !== "archived" && can(auth, "location:write") && !customer.archivedAt
                ? { href: `/locations/new?customerId=${customer.id}`, label: ru.locations.add }
                : undefined
            }
          />
        ) : (
          <ul className="divide-y rounded-lg border">
            {locations.items.map((location) => (
              <li key={location.id}>
                <Link href={`/locations/${location.id}`} className="hover:bg-muted flex flex-col gap-0.5 px-3 py-3">
                  <span className="font-medium break-words">{location.name}</span>
                  <span className="text-muted-foreground text-sm break-words">{location.address}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Pager basePath={basePath} params={listParams} page={locations} />
      </section>
    </div>
  );
}
