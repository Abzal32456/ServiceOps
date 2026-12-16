"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { TemporaryPassword } from "@/components/users/temporary-password";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage, ru } from "@/i18n/ru";
import { sendJson, type ApiError } from "@/lib/api";

type Created = { id: string; email: string; temporaryPassword: string };

/** The admin's form for a new account; on success it shows the temporary password once, in place of the form. */
export function CreateUserForm() {
  const router = useRouter();
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [formKey, setFormKey] = useState(0);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const result = await sendJson<Created>("POST", "/api/users", {
      name: String(form.get("name") ?? ""),
      email: String(form.get("email") ?? ""),
      role: String(form.get("role") ?? ""),
    });
    setPending(false);
    if (result.ok) {
      setCreated(result.data);
      router.refresh();
    } else {
      setError(result.error);
    }
  }

  if (created) {
    return (
      <div className="flex flex-col gap-4">
        <TemporaryPassword email={created.email} password={created.temporaryPassword} />
        <div className="flex flex-wrap gap-2">
          <Link href={`/users/${created.id}`} className={buttonVariants({ size: "sm" })}>
            {ru.users.detailsTitle}
          </Link>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setCreated(null);
              setFormKey((key) => key + 1);
            }}
          >
            {ru.users.createAnother}
          </Button>
          <Link href="/users" className={buttonVariants({ variant: "outline", size: "sm" })}>
            {ru.users.backToList}
          </Link>
        </div>
      </div>
    );
  }

  const fields = error?.fields ?? {};
  const known = new Set(["name", "email", "role"]);
  const unmatched = Object.entries(fields).find(([name]) => !known.has(name));
  const hasInline = Object.keys(fields).some((name) => known.has(name));
  const formMessage = unmatched ? unmatched[1][0] : hasInline ? undefined : error?.code;
  const fieldError = (name: string) =>
    fields[name] ? <p className="text-destructive text-sm">{errorMessage(fields[name][0])}</p> : null;

  return (
    <form key={formKey} onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="name">{ru.users.name}</Label>
        <Input id="name" name="name" autoComplete="off" aria-invalid={fields["name"] ? true : undefined} />
        {fieldError("name")}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">{ru.users.email}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="off"
          aria-invalid={fields["email"] ? true : undefined}
        />
        {fieldError("email")}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="role">{ru.users.role}</Label>
        <NativeSelect id="role" name="role" defaultValue="technician">
          {(["technician", "dispatcher", "admin"] as const).map((role) => (
            <option key={role} value={role}>
              {ru.roles[role]}
            </option>
          ))}
        </NativeSelect>
        {fieldError("role")}
      </div>
      <p className="text-muted-foreground text-sm">{ru.users.createHint}</p>
      {error && formMessage ? (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(formMessage)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending} className="flex-1 sm:flex-none">
          {pending ? ru.auth.submitting : ru.users.createSubmit}
        </Button>
        <Link href="/users" className="inline-flex h-8 items-center px-2.5 text-sm underline underline-offset-4">
          {ru.common.cancel}
        </Link>
      </div>
    </form>
  );
}
