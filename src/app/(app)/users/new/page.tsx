import Link from "next/link";
import { redirect } from "next/navigation";
import { CreateUserForm } from "@/components/users/create-user-form";
import { ru } from "@/i18n/ru";
import { accountChangesAllowed } from "@/modules/users";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function NewUserPage() {
  const auth = await requireAuthPage();
  if (!can(auth, "user:manage")) redirect("/dashboard");
  const changesAllowed = await accountChangesAllowed(auth);

  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href="/users" className="text-muted-foreground text-sm underline underline-offset-4">
          {ru.users.title}
        </Link>
        <h1 className="text-xl font-semibold">{ru.users.newTitle}</h1>
      </div>
      {changesAllowed ? (
        <CreateUserForm />
      ) : (
        <p role="note" className="rounded-lg border bg-amber-500/10 px-3 py-2 text-sm">
          {ru.users.demoNote}
        </p>
      )}
    </section>
  );
}
