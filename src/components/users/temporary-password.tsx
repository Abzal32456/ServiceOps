"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ru } from "@/i18n/ru";

/**
 * A temporary password, shown once. It lives only in this component's props (the response that produced it was
 * not cached) and is never put in a URL or in storage.
 */
export function TemporaryPassword({ email, password }: { email: string; password: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false); // the password stays on screen to be selected by hand
    }
  }

  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
      <p className="font-medium">{ru.users.temporaryTitle}</p>
      <p className="text-muted-foreground text-sm break-all">{email}</p>
      <code className="bg-background rounded-md border px-2 py-2 font-mono text-lg tracking-wide break-all select-all">
        {password}
      </code>
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          {copied ? ru.users.copied : ru.users.copy}
        </Button>
      </div>
      <p className="text-sm">{ru.users.temporaryHint}</p>
    </div>
  );
}
