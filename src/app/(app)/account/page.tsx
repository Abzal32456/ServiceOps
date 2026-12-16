import { PasswordForm } from "@/components/account/password-form";
import { ru } from "@/i18n/ru";
import { accountChangesAllowed } from "@/modules/users";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function AccountPage() {
  const auth = await requireAuthPage();
  const forced = auth.mustChangePassword === true;
  const changesAllowed = await accountChangesAllowed(auth);

  return (
    <section className="flex max-w-md flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{forced ? ru.account.forcedTitle : ru.account.title}</h1>
        {forced ? <p className="text-muted-foreground mt-1 text-sm">{ru.account.forcedHint}</p> : null}
      </div>
      {changesAllowed ? (
        <PasswordForm forced={forced} />
      ) : (
        <p role="note" className="rounded-lg border bg-amber-500/10 px-3 py-2 text-sm">
          {ru.account.demoNote}
        </p>
      )}
    </section>
  );
}
