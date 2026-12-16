import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ru } from "@/i18n/ru";
import { listTemplates } from "@/modules/checklists";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function TemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireAuthPage();
  if (!can(auth, "checklist_template:manage")) redirect("/dashboard");
  const raw = (await searchParams)["status"];
  const status = raw === "archived" ? "archived" : "active";
  const templates = await listTemplates(auth, { status });

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{ru.templates.title}</h1>
        <Link href="/templates/new" className={buttonVariants({ size: "sm" })}>
          {ru.templates.add}
        </Link>
      </div>
      <div className="flex gap-4 text-sm">
        <Link
          href="/templates"
          className={cn(
            "underline-offset-4",
            status === "active" ? "font-medium underline" : "text-muted-foreground hover:underline",
          )}
        >
          {ru.common.active}
        </Link>
        <Link
          href="/templates?status=archived"
          className={cn(
            "underline-offset-4",
            status === "archived" ? "font-medium underline" : "text-muted-foreground hover:underline",
          )}
        >
          {ru.common.archived}
        </Link>
      </div>
      {templates.length === 0 ? (
        <EmptyState
          title={status === "archived" ? ru.templates.emptyArchived : ru.templates.emptyActive}
          hint={status === "archived" ? undefined : ru.templates.emptyActiveHint}
          action={status === "archived" ? undefined : { href: "/templates/new", label: ru.templates.add }}
        />
      ) : (
        <ul className="divide-y rounded-lg border">
          {templates.map((template) => (
            <li key={template.id}>
              <Link href={`/templates/${template.id}`} className="hover:bg-muted flex flex-col gap-0.5 px-3 py-3">
                <span className="font-medium break-words">{template.name}</span>
                <span className="text-muted-foreground text-sm">
                  {ru.templates.itemsCount(template.itemCount)} · {ru.templates.minPhotos}: {template.minPhotos}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
