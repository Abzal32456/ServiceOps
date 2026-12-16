import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionButton } from "@/components/forms/action-button";
import { TemplateEditor } from "@/components/checklists/template-editor";
import { ru } from "@/i18n/ru";
import { getTemplate } from "@/modules/checklists";
import { orNotFound } from "@/platform/pages";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuthPage();
  if (!can(auth, "checklist_template:manage")) redirect("/dashboard");
  const { id } = await params;
  const template = await orNotFound(getTemplate(auth, id));

  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href="/templates" className="text-muted-foreground text-sm underline underline-offset-4">
          {ru.templates.title}
        </Link>
        <h1 className="text-xl font-semibold break-words">{template.name}</h1>
        {template.archivedAt ? <p className="text-muted-foreground text-sm">{ru.common.archivedBadge}</p> : null}
      </div>
      {template.archivedAt ? (
        <div className="flex flex-col items-start gap-3">
          <ActionButton endpoint={`/api/checklist-templates/${template.id}/restore`} label={ru.common.restore} />
          <ol className="list-decimal pl-5 text-sm">
            {template.items.map((item) => (
              <li key={item.id}>{item.label}</li>
            ))}
          </ol>
        </div>
      ) : (
        <>
          <TemplateEditor
            template={{ id: template.id, name: template.name, minPhotos: template.minPhotos, items: template.items }}
            cancelHref="/templates"
          />
          <div className="border-t pt-4">
            <ActionButton
              endpoint={`/api/checklist-templates/${template.id}/archive`}
              label={ru.common.archive}
              confirm={ru.templates.archiveConfirm}
              variant="destructive"
            />
          </div>
        </>
      )}
    </section>
  );
}
