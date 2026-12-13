import { LogoutButton } from "@/components/auth/logout-button";
import { ru } from "@/i18n/ru";
import { getCurrentOrganization } from "@/modules/organizations";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const auth = await requireAuthPage();
  const organization = await getCurrentOrganization(auth);

  return (
    <div className="min-h-dvh">
      <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{organization.name}</span>
          <span className="text-muted-foreground text-xs">{ru.roles[auth.role]}</span>
        </div>
        <LogoutButton />
      </header>
      <main className="mx-auto max-w-3xl p-4">{children}</main>
    </div>
  );
}
