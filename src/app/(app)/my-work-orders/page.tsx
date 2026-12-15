import { EmptyState } from "@/components/empty-state";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PagerLinks } from "@/components/list/list-controls";
import { PriorityBadge, StatusBadge } from "@/components/work-orders/badges";
import { ru } from "@/i18n/ru";
import { cn } from "@/lib/utils";
import { listMyWorkOrders } from "@/modules/work-orders";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

/** The technician's home: only the work orders assigned to them; active first, cancelled ones marked. */
export default async function MyWorkOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  if (!can(auth, "work_order:read_assigned")) redirect(can(auth, "work_order:read") ? "/work-orders" : "/dashboard");
  const raw = (await searchParams)["page"];
  const page = await listMyWorkOrders(auth, { page: Array.isArray(raw) ? raw[0] : raw });

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{ru.workOrders.myTitle}</h1>
      {page.items.length === 0 ? (
        <EmptyState title={ru.workOrders.myEmpty} hint={ru.workOrders.myEmptyHint} />
      ) : (
        <ul className="flex flex-col gap-3">
          {page.items.map((order) => {
            const cancelled = order.status === "cancelled";
            return (
              <li key={order.id}>
                <Link
                  href={`/work-orders/${order.id}`}
                  className={cn(
                    "hover:bg-muted flex flex-col gap-1 rounded-lg border px-3 py-3",
                    cancelled && "opacity-70",
                  )}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm">{order.number}</span>
                    <StatusBadge status={order.status} />
                    <PriorityBadge priority={order.priority} />
                  </span>
                  {cancelled ? <span className="text-sm font-medium">{ru.workOrders.cancelledBanner}</span> : null}
                  <span className={cn("font-medium break-words", cancelled && "line-through")}>{order.title}</span>
                  <span className="text-muted-foreground text-sm break-words">
                    {order.customerName} · {order.locationName}
                  </span>
                  <span className="text-muted-foreground text-sm break-words">{order.locationAddress}</span>
                  {order.assetName ? <span className="text-sm break-words">{order.assetName}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <PagerLinks page={page} hrefFor={(target) => `/my-work-orders?page=${target}`} />
    </section>
  );
}
