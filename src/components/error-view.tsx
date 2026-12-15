"use client";

import Link from "next/link";
import { buttonVariants, Button } from "@/components/ui/button";
import { ru } from "@/i18n/ru";

/** The body of the 500 pages. It never shows the error message (it may name internals), only the short code Next assigns. */
export function ErrorView({ digest, reset }: { digest?: string; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
      <h1 className="text-xl font-semibold">{ru.states.errorTitle}</h1>
      <p className="text-muted-foreground">{ru.states.error}</p>
      {digest ? <p className="text-muted-foreground font-mono text-xs">{ru.states.errorCode(digest)}</p> : null}
      <div className="flex gap-2">
        <Button onClick={reset}>{ru.states.retry}</Button>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          {ru.states.home}
        </Link>
      </div>
    </div>
  );
}
