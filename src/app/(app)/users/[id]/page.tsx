import Link from "next/link";
import { redirect } from "next/navigation";
import { DetailList } from "@/components/detail-list";
import { UserActions } from "@/components/users/user-actions";
import { ru } from "@/i18n/ru";
import { accountChangesAllowed, getUser, getUserWorkload } from "@/modules/users";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  if (!can(auth, "user:manage")) redirect("/dashboard");
  const { id } = await params;
  const user = await orNotFound(getUser(auth, id));
  const [workload, changesAllowed] = await Promise.all([getUserWorkload(auth, user.id), accountChangesAllowed(auth)]);
  const isSelf = user.id === auth.userId;

  return (
    <section className="flex flex-col gap-5">
      <div>
        <Link href="/users" className="text-muted-foreground text-sm underline underline-offset-4">
          {ru.users.title}
        </Link>
        <h1 className="text-xl font-semibold break-words">
          {user.name}
          {isSelf ? <span className="text-muted-foreground text-sm font-normal"> · {ru.users.youBadge}</span> : null}
        </h1>
      </div>
      <DetailList
        items={[
          { label: ru.users.email, value: <span className="break-all">{user.email}</span> },
          { label: ru.users.role, value: ru.roles[user.role] },
          { label: ru.users.status, value: user.isActive ? ru.users.active : ru.users.inactive },
          { label: ru.users.mustChange, value: user.mustChangePassword ? ru.users.mustChange : null },
          { label: ru.users.created, value: user.createdAt.toLocaleDateString("ru-RU") },
        ]}
      />
      {user.role === "technician" || workload.assigned + workload.inProgress > 0 ? (
        <p className="text-sm">{ru.users.workload(workload.assigned, workload.inProgress)}</p>
      ) : null}
      {!user.isActive && workload.assigned > 0 ? (
        <p role="note" className="rounded-lg border bg-amber-500/10 px-3 py-2 text-sm">
          {ru.users.assignedLeft(workload.assigned)}{" "}
          <Link href="/work-orders?assignee=inactive" className="underline underline-offset-4">
            {ru.workOrders.title}
          </Link>
        </p>
      ) : null}
      {changesAllowed ? (
        <UserActions userId={user.id} email={user.email} role={user.role} isActive={user.isActive} isSelf={isSelf} />
      ) : (
        <p role="note" className="rounded-lg border bg-amber-500/10 px-3 py-2 text-sm">
          {ru.users.demoNote}
        </p>
      )}
    </section>
  );
}
