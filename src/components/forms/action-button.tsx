"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { errorMessage, ru } from "@/i18n/ru";
import { postJson } from "@/lib/api";

/** A button that POSTs to an action endpoint (archive / restore), then refreshes the page. */
export function ActionButton({
  endpoint,
  label,
  confirm,
  variant = "outline",
}: {
  endpoint: string;
  label: string;
  confirm?: string;
  variant?: "outline" | "destructive" | "default";
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    if (confirm && !window.confirm(confirm)) return;
    setPending(true);
    setError(null);
    const result = await postJson(endpoint);
    setPending(false);
    if (result.ok) router.refresh();
    else setError(errorMessage(result.error.code));
  }

  return (
    <div className="flex flex-col gap-1">
      <Button variant={variant} size="sm" onClick={onClick} disabled={pending}>
        {pending ? ru.auth.submitting : label}
      </Button>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
