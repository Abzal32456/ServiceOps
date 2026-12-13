"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage, ru } from "@/i18n/ru";
import { postJson, type ApiError } from "@/lib/api";

type Field = {
  name: string;
  label: string;
  type?: "text" | "email" | "password";
  autoComplete: string;
  hint?: string;
};

/** Shared form for sign-up and login: posts JSON, shows per-field and form-level errors. */
export function AuthForm({
  endpoint,
  fields,
  submitLabel,
}: {
  endpoint: string;
  fields: Field[];
  submitLabel: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(fields.map((f) => [f.name, String(form.get(f.name) ?? "")]));
    const result = await postJson(endpoint, body);
    if (result.ok) {
      router.replace("/dashboard");
      router.refresh();
      return;
    }
    setError(result.error);
    setPending(false);
  }

  const fieldErrors = error?.fields ?? {};
  const hasFieldErrors = Object.keys(fieldErrors).length > 0;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {fields.map((field) => {
        const messages = fieldErrors[field.name];
        return (
          <div key={field.name} className="flex flex-col gap-1.5">
            <Label htmlFor={field.name}>{field.label}</Label>
            <Input
              id={field.name}
              name={field.name}
              type={field.type ?? "text"}
              autoComplete={field.autoComplete}
              aria-invalid={messages ? true : undefined}
              required
            />
            {messages ? (
              <p className="text-destructive text-sm">{errorMessage(messages[0])}</p>
            ) : field.hint ? (
              <p className="text-muted-foreground text-sm">{field.hint}</p>
            ) : null}
          </div>
        );
      })}
      {error && !hasFieldErrors ? (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(error.code)}
        </p>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? ru.auth.submitting : submitLabel}
      </Button>
    </form>
  );
}
