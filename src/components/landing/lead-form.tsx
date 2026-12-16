"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { landing } from "@/i18n/landing";
import { errorMessage } from "@/i18n/ru";
import { sendJson, type ApiError } from "@/lib/api";

const RANGES = ["1-5", "6-20", "21-50", "50+"] as const;

/**
 * The pilot request form. Sends JSON to /api/leads (no cookies, no session). `website` is the honeypot: a field that is
 * moved off screen and hidden from assistive technology, so a person never fills it and a script usually does.
 */
export function LeadForm({ src = null }: { src?: string | null }) {
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const t = landing.form;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const result = await sendJson("POST", "/api/leads", {
      name: String(form.get("name") ?? ""),
      company: String(form.get("company") ?? ""),
      phone: String(form.get("phone") ?? ""),
      technicians: String(form.get("technicians") ?? ""),
      comment: String(form.get("comment") ?? ""),
      consent: form.get("consent") === "on",
      website: String(form.get("website") ?? ""),
      src: String(form.get("src") ?? ""),
    });
    setPending(false);
    if (result.ok) setDone(true);
    else setError(result.error);
  }

  if (done) {
    return (
      <div role="status" className="rounded-lg border bg-emerald-50 p-4">
        <p className="font-medium">{t.thanksTitle}</p>
        <p className="text-muted-foreground text-sm">{t.thanksText}</p>
      </div>
    );
  }

  const fields = error?.fields ?? {};
  const fieldError = (name: string) => fields[name]?.[0];
  const known = ["name", "company", "phone", "technicians", "comment", "consent"];
  const general = error && !Object.keys(fields).some((name) => known.includes(name)) ? error.code : undefined;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lead-name">{t.name}</Label>
        <Input id="lead-name" name="name" autoComplete="name" aria-invalid={fieldError("name") ? true : undefined} />
        {fieldError("name") ? <p className="text-destructive text-sm">{errorMessage(fieldError("name"))}</p> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lead-company">{t.company}</Label>
        <Input
          id="lead-company"
          name="company"
          autoComplete="organization"
          aria-invalid={fieldError("company") ? true : undefined}
        />
        {fieldError("company") ? (
          <p className="text-destructive text-sm">{errorMessage(fieldError("company"))}</p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lead-phone">{t.phone}</Label>
        <Input
          id="lead-phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          aria-invalid={fieldError("phone") ? true : undefined}
        />
        {fieldError("phone") ? (
          <p className="text-destructive text-sm">{errorMessage(fieldError("phone"))}</p>
        ) : (
          <p className="text-muted-foreground text-sm">{t.phoneHint}</p>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lead-technicians">{t.technicians}</Label>
        <NativeSelect
          id="lead-technicians"
          name="technicians"
          defaultValue=""
          aria-invalid={fieldError("technicians") ? true : undefined}
        >
          <option value="" disabled>
            {t.techniciansPlaceholder}
          </option>
          {RANGES.map((range) => (
            <option key={range} value={range}>
              {t.ranges[range]}
            </option>
          ))}
        </NativeSelect>
        {fieldError("technicians") ? (
          <p className="text-destructive text-sm">{errorMessage(fieldError("technicians"))}</p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lead-comment">{t.comment}</Label>
        <Textarea id="lead-comment" name="comment" rows={3} />
        {fieldError("comment") ? (
          <p className="text-destructive text-sm">{errorMessage(fieldError("comment"))}</p>
        ) : (
          <p className="text-muted-foreground text-sm">{t.commentHint}</p>
        )}
      </div>
      {/* The label of the link the visitor came through: a field of the form, not a cookie. */}
      {src ? <input type="hidden" name="src" value={src} /> : null}
      {/* The honeypot: off screen, out of the tab order and hidden from screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="consent" className="mt-0.5 size-4 shrink-0" />
          <span>{t.consent}</span>
        </label>
        <Link href="/privacy" className="text-muted-foreground text-sm underline underline-offset-4">
          {t.privacyLink}
        </Link>
        {fieldError("consent") ? (
          <p className="text-destructive text-sm">{errorMessage(fieldError("consent"))}</p>
        ) : null}
      </div>
      {general ? (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(general)}
        </p>
      ) : null}
      <Button type="submit" disabled={pending} className="sm:self-start">
        {pending ? t.sending : t.submit}
      </Button>
    </form>
  );
}
