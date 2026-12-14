import Link from "next/link";
import { redirect } from "next/navigation";
import { DetailList } from "@/components/detail-list";
import { EntityForm } from "@/components/forms/entity-form";
import { PriorityBadge, StatusBadge } from "@/components/work-orders/badges";
import { ru } from "@/i18n/ru";
import { formatDateTime } from "@/lib/format";
import { getCurrentOrganization } from "@/modules/organizations";
import { canAssign, canTransition, getWorkOrder } from "@/modules/work-orders";
import { listTechnicians } from "@/modules/users";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function WorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  // Admin and dispatcher read all work orders; a technician only their own (anyone else's is a 404).
  const readsAll = can(auth, "work_order:read");
  if (!readsAll && !can(auth, "work_order:read_assigned")) redirect("/dashboard");
  const { id } = await params;
  const order = await orNotFound(getWorkOrder(auth, id));
  const { timezone } = await getCurrentOrganization(auth);
  const canAssignNow = can(auth, "work_order:assign") && canAssign(order.status);
  const technicians = canAssignNow ? await listTechnicians(auth) : [];
  const canCancel = can(auth, "work_order:write") && canTransition(order.status, "cancelled");

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Link
            href={readsAll ? "/work-orders" : "/my-work-orders"}
            className="text-muted-foreground text-sm underline underline-offset-4"
          >
            {readsAll ? ru.workOrders.title : ru.workOrders.myTitle}
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-lg font-semibold">{order.number}</span>
            <StatusBadge status={order.status} />
            <PriorityBadge priority={order.priority} />
          </div>
          <h1 className="text-xl font-semibold break-words">{order.title}</h1>
        </div>

        {order.status === "cancelled" && !readsAll ? (
          <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 font-medium">
            {ru.workOrders.cancelledBanner}
          </p>
        ) : null}

        <DetailList
          items={[
            {
              label: ru.workOrders.customer,
              value: (
                <Link href={`/customers/${order.customerId}`} className="underline underline-offset-4">
                  {order.customerName}
                </Link>
              ),
            },
            {
              label: ru.workOrders.location,
              value: (
                <Link href={`/locations/${order.locationId}`} className="underline underline-offset-4">
                  {order.locationName}
                </Link>
              ),
            },
            {
              label: ru.workOrders.asset,
              value: order.assetId && (
                <Link href={`/assets/${order.assetId}`} className="underline underline-offset-4">
                  {order.assetName}
                </Link>
              ),
            },
            { label: ru.workOrders.address, value: order.locationAddress },
            { label: ru.workOrders.assignee, value: order.assigneeName ?? ru.workOrders.unassigned },
            { label: ru.workOrders.created, value: formatDateTime(order.createdAt, timezone) },
            {
              label: ru.workOrders.description,
              value: order.description && <span className="whitespace-pre-line">{order.description}</span>,
            },
          ]}
        />

        {order.status === "cancelled" ? (
          <div role="status" className="rounded-lg border p-3 text-sm">
            <p className="font-medium">
              {ru.workOrders.cancelledAt}
              {order.cancelledAt ? `: ${formatDateTime(order.cancelledAt, timezone)}` : ""}
            </p>
            <p className="text-muted-foreground mt-1">{ru.workOrders.cancelReason}:</p>
            <p className="break-words whitespace-pre-line">{order.cancelReason}</p>
          </div>
        ) : null}
      </section>

      {canAssignNow ? (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {order.assigneeId ? ru.workOrders.reassignAction : ru.workOrders.assignAction}
          </summary>
          <div className="mt-3">
            {technicians.length === 0 ? (
              <p className="text-muted-foreground text-sm">{ru.workOrders.noTechnicians}</p>
            ) : (
              <EntityForm
                endpoint={`/api/work-orders/${order.id}/assign`}
                fields={[
                  {
                    name: "assigneeId",
                    label: ru.workOrders.assignee,
                    type: "select",
                    options: technicians.map((t) => ({ value: t.id, label: t.name })),
                    defaultValue: order.assigneeId ?? technicians[0]?.id,
                  },
                ]}
                submitLabel={ru.workOrders.assignSubmit}
                redirectTo="/work-orders/{id}"
              />
            )}
          </div>
        </details>
      ) : null}

      {canCancel ? (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">{ru.workOrders.cancelAction}</summary>
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-muted-foreground text-sm">{ru.workOrders.cancelHint}</p>
            <EntityForm
              endpoint={`/api/work-orders/${order.id}/cancel`}
              fields={[{ name: "reason", label: ru.workOrders.cancelReason, type: "textarea" }]}
              submitLabel={ru.workOrders.cancelSubmit}
              redirectTo="/work-orders/{id}"
            />
          </div>
        </details>
      ) : null}
    </div>
  );
}
