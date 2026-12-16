import Link from "next/link";
import { redirect } from "next/navigation";
import { ChecklistAnswers } from "@/components/checklists/checklist-answers";
import { ExecutionForm } from "@/components/checklists/execution-form";
import { DetailList } from "@/components/detail-list";
import { EntityForm } from "@/components/forms/entity-form";
import { buttonVariants } from "@/components/ui/button";
import { CopyLinkButton } from "@/components/work-orders/copy-link-button";
import { PriorityBadge, StatusBadge } from "@/components/work-orders/badges";
import { ru } from "@/i18n/ru";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { listPhotos } from "@/modules/attachments";
import { PhotoGallery } from "@/components/photos/photo-gallery";
import { canChangeChecklist, getChecklist, listChecklistTemplates } from "@/modules/checklists";
import { getCurrentOrganization } from "@/modules/organizations";
import { canAssign, canTransition, getWorkOrder } from "@/modules/work-orders";
import { listReports } from "@/modules/reports";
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
  const canExecute = can(auth, "work_order:execute");
  const reports = order.status === "completed" && can(auth, "report:manage") ? await listReports(auth, order.id) : null;
  const activeReport = reports?.find((version) => version.revokedAt === null) ?? null;
  const here = `/work-orders/${order.id}`;
  const checklist = await getChecklist(auth, order.id);
  const photos = await listPhotos(auth, order.id);
  const canEditChecklist = can(auth, "work_order:write") && canChangeChecklist(order.status);
  const templates = canEditChecklist ? await listChecklistTemplates(auth) : [];
  // The technician fills the checklist inside the completion form; everyone else (and the technician before and
  // after the work) sees it read-only.
  const executing = canExecute && order.status === "in_progress";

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
            {
              label: ru.workOrders.assignee,
              value: order.assigneeName ? (
                <>
                  {order.assigneeName}
                  {order.assigneeUnavailable ? (
                    <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800">
                      {ru.workOrders.assigneeInactive}
                    </span>
                  ) : null}
                </>
              ) : (
                ru.workOrders.unassigned
              ),
            },
            { label: ru.workOrders.created, value: formatDateTime(order.createdAt, timezone) },
            ...(order.startedAt
              ? [{ label: ru.workOrders.startedAt, value: formatDateTime(order.startedAt, timezone) }]
              : []),
            ...(order.completedAt
              ? [{ label: ru.workOrders.completedAt, value: formatDateTime(order.completedAt, timezone) }]
              : []),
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
            {readsAll ? (
              <>
                <p className="text-muted-foreground mt-1">{ru.workOrders.cancelReason}:</p>
                <p className="break-words whitespace-pre-line">{order.cancelReason}</p>
              </>
            ) : null}
          </div>
        ) : null}

        {order.status === "completed" ? (
          <div className="rounded-lg border p-3 text-sm">
            <p className="text-muted-foreground">{ru.workOrders.summary}:</p>
            <p className="break-words whitespace-pre-line">{order.completionSummary}</p>
          </div>
        ) : null}
      </section>

      {canExecute && order.status === "assigned" ? (
        <section className="flex flex-col gap-3 rounded-lg border p-3">
          <h2 className="font-medium">{ru.workOrders.startAction}</h2>
          <p className="text-muted-foreground text-sm">{ru.workOrders.startHint}</p>
          <EntityForm
            endpoint={`/api/work-orders/${order.id}/start`}
            fields={[]}
            submitLabel={ru.workOrders.startSubmit}
            redirectTo={here}
          />
        </section>
      ) : null}

      {executing ? (
        <section className="flex flex-col gap-3 rounded-lg border p-3">
          <h2 className="font-medium">{ru.workOrders.completeAction}</h2>
          <p className="text-muted-foreground text-sm">{ru.workOrders.completeHint}</p>
          <ExecutionForm
            workOrderId={order.id}
            photos={photos.map((photo) => ({ id: photo.id, caption: photo.caption }))}
            minPhotos={checklist?.minPhotos ?? 0}
            checklist={
              checklist
                ? { templateName: checklist.templateName, items: checklist.items, answers: checklist.answers }
                : null
            }
          />
        </section>
      ) : null}

      {checklist && !executing ? (
        <section className="flex flex-col gap-2 rounded-lg border p-3">
          <h2 className="font-medium">{ru.checklist.title}</h2>
          <p className="text-muted-foreground text-sm break-words">
            {checklist.templateName}
            {checklist.submittedAt ? ` · ${ru.checklist.submitted}` : ""}
          </p>
          <ChecklistAnswers
            rows={checklist.items.map((item) => ({
              label: item.label,
              type: item.type,
              unit: item.unit ?? null,
              required: item.required,
              answer: checklist.answers[item.id] ?? null,
            }))}
          />
        </section>
      ) : null}

      {!executing && (photos.length > 0 || order.status === "completed") ? (
        <section className="flex flex-col gap-2 rounded-lg border p-3">
          <h2 className="font-medium">{ru.photos.title}</h2>
          <PhotoGallery
            photos={photos.map((photo) => ({ id: photo.id, caption: photo.caption }))}
            basePath={`/api/work-orders/${order.id}/photos`}
          />
        </section>
      ) : null}

      {canEditChecklist && templates.length > 0 ? (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {checklist ? ru.checklist.replace : ru.checklist.attach}
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-muted-foreground text-sm">{ru.checklist.attachHint}</p>
            <EntityForm
              endpoint={`/api/work-orders/${order.id}/checklist`}
              method="PUT"
              fields={[
                {
                  name: "templateId",
                  label: ru.checklist.template,
                  type: "select",
                  options: templates.map((t) => ({ value: t.id, label: t.name })),
                  defaultValue: checklist?.templateId ?? templates[0]?.id,
                },
              ]}
              submitLabel={ru.checklist.attachSubmit}
              redirectTo={here}
            />
          </div>
        </details>
      ) : null}

      {reports ? (
        <section className="flex flex-col gap-3 rounded-lg border p-3">
          <h2 className="font-medium">{ru.report.panelTitle}</h2>
          {activeReport?.url ? (
            <>
              <p className="text-sm">
                {ru.report.active} · {ru.report.version(activeReport.version)}
              </p>
              <p className="text-muted-foreground text-sm break-all">{activeReport.url}</p>
              <div className="flex flex-wrap gap-2">
                <CopyLinkButton value={activeReport.url} />
                <a
                  className={cn(buttonVariants({ variant: "outline" }))}
                  href={`mailto:?subject=${encodeURIComponent(ru.report.mailSubject(order.number))}&body=${encodeURIComponent(ru.report.mailBody(activeReport.url))}`}
                >
                  {ru.report.mail}
                </a>
              </div>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">{ru.report.noActive}</p>
          )}
          {activeReport ? (
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-medium">{ru.report.revoke}</summary>
              <div className="mt-3 flex flex-col gap-3">
                <p className="text-muted-foreground text-sm">{ru.report.revokeHint}</p>
                <EntityForm
                  endpoint={`/api/work-orders/${order.id}/report/revoke`}
                  fields={[]}
                  submitLabel={ru.report.revokeSubmit}
                  redirectTo={here}
                />
              </div>
            </details>
          ) : null}
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">{ru.report.regenerate}</summary>
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-muted-foreground text-sm">{ru.report.regenerateHint}</p>
              <EntityForm
                endpoint={`/api/work-orders/${order.id}/report/regenerate`}
                fields={[]}
                submitLabel={ru.report.regenerateSubmit}
                redirectTo={here}
              />
            </div>
          </details>
          {reports.some((version) => version.revokedAt) ? (
            <div className="text-muted-foreground text-sm">
              <p>{ru.report.earlier}:</p>
              <ul>
                {reports
                  .filter((version) => version.revokedAt)
                  .map((version) => (
                    <li key={version.id}>
                      {ru.report.version(version.version)} · {ru.report.revoked}:{" "}
                      {formatDateTime(version.revokedAt!, timezone)}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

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
