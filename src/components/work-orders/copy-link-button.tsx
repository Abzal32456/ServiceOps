"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ru } from "@/i18n/ru";

/** Copies a link to the clipboard. No sending anywhere: the dispatcher pastes it into their own mail or chat. */
export function CopyLinkButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access can be refused (insecure origin, permissions): the link is also shown as text.
      setCopied(false);
    }
  }

  return (
    <Button type="button" variant="outline" onClick={copy}>
      {copied ? ru.report.copied : ru.report.copy}
    </Button>
  );
}
