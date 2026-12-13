"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, ru } from "@/i18n/ru";
import { sendJson, type ApiError } from "@/lib/api";

export type FieldDef = {
  name: string;
  label: string;
  type?: "text" | "email" | "tel" | "password" | "date" | "textarea" | "select";
  /** For type "select". */
  options?: { value: string; label: string }[];
  autoComplete?: string;
  hint?: string;
  defaultValue?: string | null;
};

/**
 * One form component for sign-up, login and the customer/location forms: sends JSON, shows per-field
 * errors inline and anything else (e.g. a rejected customerId) as a form-level message.
 * `redirectTo` may contain "{id}", replaced by the `id` of the created or updated entity.
 */
export function EntityForm({
  endpoint,
  method = "POST",
  fields,
  hidden,
  submitLabel,
  redirectTo,
  cancelHref,
}: {
  endpoint: string;
  method?: "POST" | "PUT";
  fields: FieldDef[];
  /** Extra values sent with the form but not editable (e.g. the customerId of a new location). */
  hidden?: Record<string, string>;
  submitLabel: string;
  redirectTo: string;
  cancelHref?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const body: Record<string, string> = { ...hidden };
    for (const field of fields) body[field.name] = String(form.get(field.name) ?? "");

    const result = await sendJson<{ id?: string }>(method, endpoint, body);
    if (result.ok) {
      router.replace(redirectTo.replace("{id}", result.data.id ?? ""));
      router.refresh();
      return;
    }
    setError(result.error);
    setPending(false);
  }

  const fieldErrors = error?.fields ?? {};
  const known = new Set(fields.map((f) => f.name));
  const unmatched = Object.entries(fieldErrors).find(([name]) => !known.has(name));
  const hasInlineErrors = Object.keys(fieldErrors).some((name) => known.has(name));
  const formMessage = unmatched ? unmatched[1][0] : hasInlineErrors ? undefined : error?.code;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {fields.map((field) => {
        const messages = fieldErrors[field.name];
        const common = {
          id: field.name,
          name: field.name,
          defaultValue: field.defaultValue ?? "",
          "aria-invalid": messages ? true : undefined,
        };
        return (
          <div key={field.name} className="flex flex-col gap-1.5">
            <Label htmlFor={field.name}>{field.label}</Label>
            {field.type === "textarea" ? (
              <Textarea {...common} />
            ) : field.type === "select" ? (
              <NativeSelect {...common}>
                {field.options?.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <Input {...common} type={field.type ?? "text"} autoComplete={field.autoComplete} />
            )}
            {messages ? (
              <p className="text-destructive text-sm">{errorMessage(messages[0])}</p>
            ) : field.hint ? (
              <p className="text-muted-foreground text-sm">{field.hint}</p>
            ) : null}
          </div>
        );
      })}
      {error && formMessage ? (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(formMessage)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending} className="flex-1 sm:flex-none">
          {pending ? ru.auth.submitting : submitLabel}
        </Button>
        {cancelHref ? (
          <Link href={cancelHref} className="inline-flex h-8 items-center px-2.5 text-sm underline underline-offset-4">
            {ru.common.cancel}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
