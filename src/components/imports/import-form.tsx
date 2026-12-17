"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage, ru } from "@/i18n/ru";
import { sendForm, type ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

// Only the shape of what the service answers; every decision (encoding, duplicates, limits) is the service's.
type Kind = "customers" | "locations" | "assets";
type Result = {
  kind: Kind;
  committed: boolean;
  encoding: "utf-8" | "windows-1251";
  delimiter: ";" | ",";
  rows: number;
  created: number;
  skippedCount: number;
  skipped: { row: number; value: string; reason: "exists" | "repeated_in_file" }[];
  errorCount: number;
  errors: { row: number; field: string; reason: string }[];
};

const KINDS: Kind[] = ["customers", "locations", "assets"];
const cell = "px-2 py-1.5 text-left align-top";

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[20rem] text-sm">
        <thead className="bg-muted text-muted-foreground">
          <tr>
            {head.map((title) => (
              <th key={title} scope="col" className={cn(cell, "font-medium")}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </div>
  );
}

/**
 * The import page: pick a kind, download the template, pick a file, check it, and load it after looking at the result.
 * It carries the file to the API and shows the answer; the reading of the file and every rule are in the imports module.
 */
export function ImportForm({ canCommit }: { canCommit: boolean }) {
  const [kind, setKind] = useState<Kind>("customers");
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<"idle" | "checking" | "committing">("idle");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const input = useRef<HTMLInputElement>(null);

  function reset(nextKind: Kind = kind) {
    setKind(nextKind);
    setFile(null);
    setResult(null);
    setError(null);
    if (input.current) input.current.value = "";
  }

  async function send(mode: "check" | "commit") {
    if (!file) return;
    setPhase(mode === "check" ? "checking" : "committing");
    setError(null);
    const response = await sendForm<Result>(`/api/imports/${kind}?mode=${mode}`, file);
    setPhase("idle");
    if (response.ok) setResult(response.data);
    else {
      setResult(null);
      setError(response.error);
    }
  }

  function onCheck(event: FormEvent) {
    event.preventDefault();
    if (!file) setError({ code: "pick_file" });
    else void send("check");
  }

  const t = ru.imports;
  const columns = error?.fields?.["columns"];
  const busy = phase !== "idle";

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">{t.intro}</p>
      <p className="text-muted-foreground text-sm">{t.limits}</p>
      <p className="text-muted-foreground text-sm">{t.order}</p>

      <div role="group" aria-label={t.title} className="flex flex-wrap gap-2">
        {KINDS.map((item) => (
          <Button
            key={item}
            type="button"
            size="sm"
            variant={item === kind ? "default" : "outline"}
            aria-pressed={item === kind}
            onClick={() => reset(item)}
          >
            {t.kinds[item]}
          </Button>
        ))}
      </div>

      <div className="flex flex-col gap-1">
        <a
          href={`/api/imports/${kind}/template`}
          download
          className={cn(buttonVariants({ variant: "outline", size: "sm" }), "self-start")}
        >
          {t.template}
        </a>
        <p className="text-muted-foreground text-xs">{t.templateHint}</p>
      </div>

      {canCommit ? null : (
        <p role="note" className="rounded-lg border bg-amber-500/10 px-3 py-2 text-sm">
          {t.demoNote}
        </p>
      )}

      <form onSubmit={onCheck} className="flex flex-col gap-3" noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="import-file">{t.file}</Label>
          <Input
            ref={input}
            id="import-file"
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setResult(null);
              setError(null);
            }}
          />
        </div>
        <Button type="submit" size="sm" className="self-start" disabled={busy || !file}>
          {phase === "checking" ? t.checking : t.check}
        </Button>
      </form>

      <div aria-live="polite" className="flex flex-col gap-4">
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error.code === "pick_file" ? t.pickFile : errorMessage(error.code)}
            {columns && columns.length > 0 ? `: ${columns.join(", ")}` : ""}
          </p>
        ) : null}

        {result ? (
          <section className="flex flex-col gap-3" aria-label={t.title}>
            <p className="font-medium">
              {result.committed
                ? t.summary.done(result.created, result.skippedCount)
                : t.summary.checked(result.rows, result.created, result.skippedCount, result.errorCount)}
            </p>
            <p className="text-muted-foreground text-xs">
              {t.summary.encoding(t.encodings[result.encoding], result.delimiter)}
              {result.committed ? "" : ` ${t.summary.nothingWritten}`}
            </p>

            {result.errorCount > 0 ? (
              <>
                <p role="note" className="rounded-lg border bg-amber-500/10 px-3 py-2 text-sm">
                  {t.summary.fix}
                </p>
                <h2 className="font-medium">{t.errorsTitle}</h2>
                <Table head={[t.table.row, t.table.field, t.table.reason]}>
                  {result.errors.map((item, index) => (
                    <tr key={index}>
                      <td className={cell}>{item.row}</td>
                      <td className={cell}>{item.field}</td>
                      <td className={cell}>{errorMessage(item.reason)}</td>
                    </tr>
                  ))}
                </Table>
                {result.errorCount > result.errors.length ? (
                  <p className="text-muted-foreground text-xs">
                    {t.summary.more(result.errors.length, result.errorCount)}
                  </p>
                ) : null}
              </>
            ) : null}

            {result.skippedCount > 0 ? (
              <>
                <h2 className="font-medium">{t.skippedTitle}</h2>
                <Table head={[t.table.row, t.table.value, t.table.reason]}>
                  {result.skipped.map((item, index) => (
                    <tr key={index}>
                      <td className={cell}>{item.row}</td>
                      <td className={cn(cell, "break-words")}>{item.value}</td>
                      <td className={cell}>{t.skippedReason[item.reason]}</td>
                    </tr>
                  ))}
                </Table>
                {result.skippedCount > result.skipped.length ? (
                  <p className="text-muted-foreground text-xs">
                    {t.summary.more(result.skipped.length, result.skippedCount)}
                  </p>
                ) : null}
              </>
            ) : null}

            {!result.committed && result.errorCount === 0 && result.created === 0 ? (
              <p className="text-sm">{t.summary.nothingNew}</p>
            ) : null}

            <div className="flex flex-wrap gap-2">
              {!result.committed && canCommit && result.errorCount === 0 && result.created > 0 ? (
                <Button type="button" size="sm" disabled={busy} onClick={() => void send("commit")}>
                  {phase === "committing" ? t.committing : t.commit}
                </Button>
              ) : null}
              {result.committed ? (
                <>
                  <Link href="/customers" className={buttonVariants({ size: "sm" })}>
                    {t.summary.goToCustomers}
                  </Link>
                  <Button type="button" variant="outline" size="sm" onClick={() => reset()}>
                    {t.another}
                  </Button>
                </>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
