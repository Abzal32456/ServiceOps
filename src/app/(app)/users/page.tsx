import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ru } from "@/i18n/ru";
import { accountChangesAllowed, listUsers, MAX_USERS_PER_ORGANIZATION } from "@/modules/users";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

const badge = "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap";

export default async function UsersPage() {
  const auth = await requireAuthPage();
  if (!can(auth, "user:manage")) redirect("/dashboard");
  const [users, changesAllowed] = await Promise.all([listUsers(auth), accountChangesAllowed(auth)]);
  const activeCount = users.filter((user) => user.isActive).length;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{ru.users.title}</h1>
        {changesAllowed ? (
          <Link href="/users/new" className={buttonVariants({ size: "sm" })}>
            {ru.users.add}
          </Link>
        ) : null}
      </div>
      <p className="text-muted-foreground text-sm">{ru.users.activeCount(activeCount, MAX_USERS_PER_ORGANIZATION)}</p>
      {changesAllowed ? null : (
        <p role="note" className="rounded-lg border bg-amber-500/10 px-3 py-2 text-sm">
          {ru.users.demoNote}
        </p>
      )}
      {users.length === 0 ? (
        <EmptyState title={ru.users.title} />
      ) : (
        <ul className="divide-y rounded-lg border">
          {users.map((user) => (
            <li key={user.id}>
              <Link href={`/users/${user.id}`} className="hover:bg-muted flex flex-col gap-1 px-3 py-3">
                <span className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn("font-medium break-words", user.isActive ? "" : "text-muted-foreground line-through")}
                  >
                    {user.name}
                  </span>
                  <span className={cn(badge, "bg-muted")}>{ru.roles[user.role]}</span>
                  {user.isActive ? null : (
                    <span className={cn(badge, "bg-muted text-muted-foreground")}>{ru.users.inactive}</span>
                  )}
                  {user.mustChangePassword ? (
                    <span className={cn(badge, "bg-amber-500/15 text-amber-800")}>{ru.users.mustChange}</span>
                  ) : null}
                  {user.id === auth.userId ? (
                    <span className="text-muted-foreground text-xs">{ru.users.youBadge}</span>
                  ) : null}
                </span>
                <span className="text-muted-foreground text-sm break-all">{user.email}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
