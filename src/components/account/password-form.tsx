"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage, ru } from "@/i18n/ru";
import { postJson, type ApiError } from "@/lib/api";

/** Changing one's own password (the current one is asked for); after it, other devices are signed out. */
export function PasswordForm({ forced }: { forced: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<ApiError | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [formKey, setFormKey] = useState(0);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = String(form.get("newPassword") ?? "");
    setError(null);
    setDone(false);
    if (next !== String(form.get("repeatPassword") ?? "")) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setPending(true);
    const result = await postJson("/api/account/password", {
      currentPassword: String(form.get("currentPassword") ?? ""),
      newPassword: next,
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (forced) {
      router.replace("/dashboard");
      router.refresh();
      return;
    }
    setDone(true);
    setFormKey((key) => key + 1);
    router.refresh();
  }

  const fields = error?.fields ?? {};
  const fieldError = (name: string) =>
    fields[name] ? <p className="text-destructive text-sm">{errorMessage(fields[name][0])}</p> : null;
  const inline = Object.keys(fields).some((name) => name === "currentPassword" || name === "newPassword");

  return (
    <form key={formKey} onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="currentPassword">{ru.account.currentPassword}</Label>
        <Input
          id="currentPassword"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          aria-invalid={fields["currentPassword"] ? true : undefined}
        />
        {fieldError("currentPassword")}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="newPassword">{ru.account.newPassword}</Label>
        <Input
          id="newPassword"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          aria-invalid={fields["newPassword"] ? true : undefined}
        />
        {fieldError("newPassword") ?? <p className="text-muted-foreground text-sm">{ru.account.hint}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="repeatPassword">{ru.account.repeatPassword}</Label>
        <Input
          id="repeatPassword"
          name="repeatPassword"
          type="password"
          autoComplete="new-password"
          aria-invalid={mismatch ? true : undefined}
        />
        {mismatch ? <p className="text-destructive text-sm">{ru.account.mismatch}</p> : null}
      </div>
      {error && !inline ? (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(error.code)}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="text-sm text-green-700">
          {ru.account.done}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? ru.auth.submitting : ru.account.submit}
        </Button>
      </div>
    </form>
  );
}
