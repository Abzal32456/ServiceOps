import { EmptyState } from "@/components/empty-state";
import Link from "next/link";
import { PagerLinks } from "@/components/list/list-controls";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { PriorityBadge, StatusBadge } from "@/components/work-orders/badges";
import { readWorkOrderListParams, workOrdersHref } from "@/components/work-orders/list-params";
import { ru } from "@/i18n/ru";
import { getAsset } from "@/modules/assets";
import { getCustomer } from "@/modules/customers";
import { getLocation } from "@/modules/locations";
import { listWorkOrders, WORK_ORDER_PRIORITIES, WORK_ORDER_STATUSES } from "@/modules/work-orders";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";
import { redirect } from "next/navigation";

/** The name behind a filter id, or nothing when it does not exist in this organization. */
async function nameOf(load: Promise<{ name: string }>): Promise<string | undefined> {
  return load.then((entity) => entity.name).catch(() => undefined);
}

export default async function WorkOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  if (!can(auth, "work_order:read")) redirect(can(auth, "work_order:read_assigned") ? "/my-work-orders" : "/dashboard");
  const params = readWorkOrderListParams(await searchParams);
  const page = await listWorkOrders(auth, params);

  const chips = (
    await Promise.all([
      params.customerId
        ? nameOf(getCustomer(auth, params.customerId)).then(
            (name) => name && { key: "customerId" as const, label: `${ru.workOrders.customer}: ${name}` },
          )
        : undefined,
      params.locationId
        ? nameOf(getLocation(auth, params.locationId)).then(
            (name) => name && { key: "locationId" as const, label: `${ru.workOrders.location}: ${name}` },
          )
        : undefined,
      params.assetId
        ? nameOf(getAsset(auth, params.assetId)).then(
            (name) => name && { key: "assetId" as const, label: `${ru.workOrders.asset}: ${name}` },
          )
        : undefined,
    ])
  ).filter((chip): chip is { key: "customerId" | "locationId" | "assetId"; label: string } => Boolean(chip));

  const filtered = Boolean(params.q || params.status || params.priority || params.assignee || chips.length > 0);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{ru.workOrders.title}</h1>
        {can(auth, "work_order:write") ? (
          <Link href="/work-orders/new" className={buttonVariants({ size: "sm" })}>
            {ru.workOrders.add}
          </Link>
        ) : null}
      </div>

      <form action="/work-orders" method="get" className="flex flex-col gap-2">
        {(["customerId", "locationId", "assetId"] as const).map((key) =>
          params[key] ? <input key={key} type="hidden" name={key} value={params[key]} /> : null,
        )}
        <div className="flex gap-2">
          <Input
            name="q"
            defaultValue={params.q ?? ""}
            placeholder={ru.workOrders.searchPlaceholder}
            aria-label={ru.common.search}
          />
          <Button type="submit" variant="outline">
            {ru.common.search}
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
          <NativeSelect name="status" defaultValue={params.status ?? ""} aria-label={ru.workOrders.status}>
            <option value="">{ru.workOrders.anyStatus}</option>
            {WORK_ORDER_STATUSES.map((status) => (
              <option key={status} value={status}>
                {ru.workOrders.statuses[status]}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect name="priority" defaultValue={params.priority ?? ""} aria-label={ru.workOrders.priority}>
            <option value="">{ru.workOrders.anyPriority}</option>
            {WORK_ORDER_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {ru.workOrders.priorities[priority]}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect name="assignee" defaultValue={params.assignee ?? ""} aria-label={ru.workOrders.assigneeFilter}>
            <option value="">{ru.workOrders.anyAssignee}</option>
            <option value="inactive">{ru.workOrders.assigneeInactiveFilter}</option>
          </NativeSelect>
        </div>
      </form>

      {chips.length > 0 ? (
        <div className="flex flex-wrap gap-2 text-sm">
          {chips.map((chip) => (
            <span key={chip.key} className="bg-muted inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1">
              <span className="truncate">{chip.label}</span>
              <Link
                href={workOrdersHref({ ...params, [chip.key]: undefined, page: 1 })}
                className="underline underline-offset-4"
              >
                {ru.workOrders.clearFilter}
              </Link>
            </span>
          ))}
        </div>
      ) : null}

      {page.items.length === 0 ? (
        <EmptyState
          title={filtered ? ru.common.empty : ru.workOrders.emptyList}
          hint={filtered ? ru.common.emptyHint : ru.workOrders.emptyListHint}
          action={
            !filtered && can(auth, "work_order:write")
              ? { href: "/work-orders/new", label: ru.workOrders.add }
              : undefined
          }
        />
      ) : (
        <ul className="divide-y rounded-lg border">
          {page.items.map((order) => (
            <li key={order.id}>
              <Link href={`/work-orders/${order.id}`} className="hover:bg-muted flex flex-col gap-1 px-3 py-3">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm">{order.number}</span>
                  <StatusBadge status={order.status} />
                  <PriorityBadge priority={order.priority} />
                </span>
                <span className="font-medium break-words">{order.title}</span>
                <span className="text-muted-foreground text-sm break-words">
                  {[order.customerName, order.locationName, order.assetName].filter(Boolean).join(" · ")}
                  {" · "}
                  {order.assigneeName ?? ru.workOrders.unassigned}
                  {order.assigneeUnavailable ? ` (${ru.workOrders.assigneeInactive})` : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <PagerLinks page={page} hrefFor={(target) => workOrdersHref({ ...params, page: target })} />
    </section>
  );
}
