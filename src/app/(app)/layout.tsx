import Link from "next/link";
import { LogoutButton } from "@/components/auth/logout-button";
import { DemoBanner } from "@/components/demo/demo-banner";
import { ru } from "@/i18n/ru";
import { getCurrentOrganization } from "@/modules/organizations";
import { getDemoLogin } from "@/platform/env";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const auth = await requireAuthPage();
  const organization = await getCurrentOrganization(auth);

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="bg-background sr-only rounded-md border px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
      >
        {ru.states.skipToContent}
      </a>
      {getDemoLogin() ? <DemoBanner /> : null}
      {/* The borders span the screen; the content of the header and the menu sits in the same column as <main>, so on a wide screen they line up. */}
      <header className="border-b">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{organization.name}</span>
            <span className="text-muted-foreground text-xs">{ru.roles[auth.role]}</span>
          </div>
          <LogoutButton />
        </div>
      </header>
      {auth.mustChangePassword ? null : (
        <nav aria-label={ru.states.mainNav} className="border-b text-sm">
          <div className="mx-auto flex max-w-3xl flex-wrap gap-x-4 gap-y-1 px-4 py-2">
            <Link href="/dashboard" className="underline-offset-4 hover:underline">
              {ru.dashboard.title}
            </Link>
            <Link href="/customers" className="underline-offset-4 hover:underline">
              {ru.customers.nav}
            </Link>
            {can(auth, "work_order:read_assigned") ? (
              <Link href="/my-work-orders" className="underline-offset-4 hover:underline">
                {ru.workOrders.myNav}
              </Link>
            ) : null}
            {can(auth, "work_order:read") ? (
              <Link href="/work-orders" className="underline-offset-4 hover:underline">
                {ru.workOrders.nav}
              </Link>
            ) : null}
            {can(auth, "checklist_template:manage") ? (
              <Link href="/templates" className="underline-offset-4 hover:underline">
                {ru.templates.nav}
              </Link>
            ) : null}
            {can(auth, "customer:write") ? (
              <Link href="/import" className="underline-offset-4 hover:underline">
                {ru.imports.nav}
              </Link>
            ) : null}
            {can(auth, "user:manage") ? (
              <Link href="/users" className="underline-offset-4 hover:underline">
                {ru.users.nav}
              </Link>
            ) : null}
            <Link href="/account" className="underline-offset-4 hover:underline">
              {ru.account.nav}
            </Link>
          </div>
        </nav>
      )}
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl p-4 outline-none">
        {children}
      </main>
    </div>
  );
}
