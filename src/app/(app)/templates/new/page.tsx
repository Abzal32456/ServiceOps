import Link from "next/link";
import { redirect } from "next/navigation";
import { TemplateEditor } from "@/components/checklists/template-editor";
import { ru } from "@/i18n/ru";
import { can } from "@/platform/rbac";
import { requireAuthPage } from "@/platform/session-cookie";

export default async function NewTemplatePage() {
  const auth = await requireAuthPage();
  if (!can(auth, "checklist_template:manage")) redirect("/dashboard");
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href="/templates" className="text-muted-foreground text-sm underline underline-offset-4">
          {ru.templates.title}
        </Link>
        <h1 className="text-xl font-semibold">{ru.templates.newTitle}</h1>
      </div>
      <TemplateEditor
        template={{ name: "", minPhotos: 0, items: [{ id: "", label: "", type: "check", required: false }] }}
        cancelHref="/templates"
      />
    </section>
  );
}
