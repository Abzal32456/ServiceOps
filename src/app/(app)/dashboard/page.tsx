import Link from "next/link";
import { DemoTour } from "@/components/demo/demo-tour";
import { StatusBadge } from "@/components/work-orders/badges";
import { workOrdersHref } from "@/components/work-orders/list-params";
import { ru } from "@/i18n/ru";
import { getCurrentOrganization } from "@/modules/organizations";
import { listWorkOrders, WORK_ORDER_STATUSES } from "@/modules/work-orders";
import { redirect } from "next/navigation";
import { getDemoLogin } from "@/platform/env";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function DashboardPage() {
  const auth = await requireAuthPage();
  // A technician's home is the list of their work orders.
  if (can(auth, "work_order:read_assigned")) redirect("/my-work-orders");
  const organization = await getCurrentOrganization(auth);
  // The totals come from the same list service as the list itself, so the numbers can never disagree with it.
  const counts = can(auth, "work_order:read")
    ? await Promise.all(
        WORK_ORDER_STATUSES.map(async (status) => ({
          status,
          total: (await listWorkOrders(auth, { status, pageSize: 1 })).total,
        })),
      )
    : [];

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{ru.dashboard.title}</h1>
        <p className="text-muted-foreground text-sm">
          {ru.dashboard.organization}: <strong>{organization.name}</strong> · {ru.dashboard.role}:{" "}
          <strong>{ru.roles[auth.role]}</strong>
        </p>
      </div>

      {getDemoLogin() ? <DemoTour /> : null}

      {counts.length > 0 ? (
        <section className="flex flex-col gap-2" aria-labelledby="status-title">
          <h2 id="status-title" className="text-lg font-semibold">
            {ru.dashboard.statusTitle}
          </h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {counts.map(({ status, total }) => (
              <li key={status}>
                <Link
                  href={workOrdersHref({ status })}
                  className="hover:bg-muted flex flex-col items-start gap-1 rounded-lg border px-3 py-3"
                >
                  <span className="text-2xl font-semibold tabular-nums">{total}</span>
                  <StatusBadge status={status} />
                </Link>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-sm">{ru.dashboard.statusHint}</p>
        </section>
      ) : null}
    </section>
  );
}
