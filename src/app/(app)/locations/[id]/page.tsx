import Link from "next/link";
import { ActionButton } from "@/components/forms/action-button";
import { DetailList } from "@/components/detail-list";
import { buttonVariants } from "@/components/ui/button";
import { ru } from "@/i18n/ru";
import { getLocation } from "@/modules/locations";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function LocationPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  const { id } = await params;
  const location = await orNotFound(getLocation(auth, id));
  const canWrite = can(auth, "location:write");

  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href={`/customers/${location.customerId}`} className="text-muted-foreground text-sm underline underline-offset-4">
          {location.customerName}
        </Link>
        <h1 className="text-xl font-semibold break-words">{location.name}</h1>
        {location.archivedAt ? <p className="text-muted-foreground text-sm">{ru.common.archivedBadge}</p> : null}
      </div>
      <DetailList
        items={[
          { label: ru.locations.address, value: location.address },
          { label: ru.locations.contactName, value: location.contactName },
          { label: ru.locations.phone, value: location.phone && <a className="underline underline-offset-4" href={`tel:${location.phone.replace(/[^\d+]/g, "")}`}>{location.phone}</a> },
          { label: ru.locations.accessNotes, value: location.accessNotes && <span className="whitespace-pre-line">{location.accessNotes}</span> },
        ]}
      />
      {canWrite ? (
        <div className="flex flex-wrap items-start gap-2">
          {location.archivedAt ? (
            <ActionButton endpoint={`/api/locations/${location.id}/restore`} label={ru.common.restore} />
          ) : (
            <>
              <Link href={`/locations/${location.id}/edit`} className={buttonVariants({ variant: "outline", size: "sm" })}>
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
    </section>
  );
}
