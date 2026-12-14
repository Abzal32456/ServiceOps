"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PhotoUploader, type PhotoProgress } from "@/components/photos/photo-uploader";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, ru } from "@/i18n/ru";
import { sendJson, type ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

type Item = { id: string; label: string; type: "check" | "number" | "text"; required: boolean; unit?: string };
type Value = boolean | number | string | null;
type Status = "idle" | "saving" | "saved" | "offline" | "rejected";

const RETRYABLE = new Set(["network", "internal_error"]);
const RETRY_DELAY_MS = 5000;
const DEBOUNCE_MS = { check: 300, number: 800, text: 800 } as const;

/** What the form shows for a stored answer: "yes"/"no" for a check, the text otherwise. */
const toInput = (item: Item, answer: boolean | number | string | undefined): string =>
  answer === undefined ? "" : item.type === "check" ? (answer ? "yes" : "no") : String(answer).replace(".", ",");

/** The number in a field, or undefined when the text is not a number ("" is fine: it clears the answer). */
function parseNumber(raw: string): number | null | undefined {
  const text = raw.trim().replace(",", ".");
  if (text === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * The technician's screen for a started work order: the checklist (if there is one) with autosave, and the
 * completion form. Autosave: each change is queued, sent after a short pause as `{itemId: value}`, one request at
 * a time. If the network fails, what was typed stays in the form and in the queue and is sent again (every few
 * seconds, when the connection returns, on leaving a field, and before completing); nothing is dropped. This is
 * not offline mode: a page reload while offline loses the unsent values (hypothesis: verify via interviews).
 */
export function ExecutionForm({
  workOrderId,
  checklist,
  photos,
  minPhotos,
}: {
  workOrderId: string;
  photos: { id: string; caption: string | null }[];
  /** Photos the checklist's template asks for before completion (0 when there is no checklist). */
  minPhotos: number;
  checklist: { templateName: string; items: Item[]; answers: Record<string, boolean | number | string> } | null;
}) {
  const router = useRouter();
  const items = checklist?.items ?? [];
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(items.map((item) => [item.id, toInput(item, checklist?.answers[item.id])])),
  );
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Status>("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const [summary, setSummary] = useState("");
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<PhotoProgress>({ uploaded: photos.length, pending: 0 });

  // Unsent changes: the latest value per item (a newer change to the same item replaces the older one).
  const unsent = useRef(new Map<string, Value>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const alive = useRef(true);
  // The retry timer calls the current flush through this ref (flush is defined after flushNow, which schedules it).
  const retry = useRef<() => void>(() => undefined);

  const send = useCallback(
    async (batch: Map<string, Value>): Promise<ApiError | null> => {
      const result = await sendJson(
        "PATCH",
        `/api/work-orders/${workOrderId}/checklist/answers`,
        Object.fromEntries(batch),
      );
      return result.ok ? null : result.error;
    },
    [workOrderId],
  );

  /** Sends everything queued, one request at a time; true when nothing is left unsent. */
  const flushNow = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    while (unsent.current.size > 0) {
      const batch = new Map(unsent.current);
      unsent.current.clear();
      if (alive.current) setStatus("saving");
      const error = await send(batch);
      if (error) {
        // Put the values back, unless the user has changed that item again meanwhile (the newer value wins).
        for (const [id, value] of batch) if (!unsent.current.has(id)) unsent.current.set(id, value);
        if (!alive.current) return false;
        if (RETRYABLE.has(error.code)) {
          setStatus("offline");
          timer.current = setTimeout(() => retry.current(), RETRY_DELAY_MS);
        } else {
          // The server refused (the work order changed, or the value is invalid): retrying cannot help.
          setStatus("rejected");
          setStatusMessage(errorMessage(Object.values(error.fields ?? {})[0]?.[0] ?? error.code));
        }
        return false;
      }
    }
    if (alive.current) setStatus("saved");
    return true;
  }, [send]);

  const flush = useCallback((): Promise<boolean> => {
    chain.current = chain.current.then(flushNow);
    return chain.current;
  }, [flushNow]);

  useEffect(() => {
    retry.current = () => void flush();
  }, [flush]);

  useEffect(() => {
    alive.current = true;
    const onOnline = () => void flush();
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (unsent.current.size > 0) event.preventDefault();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [flush]);

  function change(item: Item, raw: string) {
    setValues((current) => ({ ...current, [item.id]: raw }));
    setItemErrors((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== item.id)));
    let value: Value;
    if (item.type === "check") value = raw === "yes" ? true : raw === "no" ? false : null;
    else if (item.type === "number") {
      const parsed = parseNumber(raw);
      if (parsed === undefined) return; // half-typed ("-", "1e"): not sent; checked on blur and on completion
      value = parsed;
    } else value = raw;
    unsent.current.set(item.id, value);
    setStatus("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), DEBOUNCE_MS[item.type]);
  }

  function checkNumber(item: Item): boolean {
    if (item.type !== "number" || parseNumber(values[item.id] ?? "") !== undefined) return true;
    setItemErrors((current) => ({ ...current, [item.id]: ru.checklist.invalidNumber }));
    return false;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setSummaryError(null);
    if (!items.map(checkNumber).every(Boolean)) {
      setSubmitting(false);
      return;
    }
    // A photo that is still on its way (or failed) must not be lost by completing the work order.
    if (photoProgress.pending > 0) {
      setFormError(ru.photos.busy);
      setSubmitting(false);
      return;
    }
    // Everything typed must reach the server before the checklist is judged complete.
    if (!(await flush())) {
      setFormError(ru.checklist.notSavedYet);
      setSubmitting(false);
      return;
    }
    const result = await sendJson("POST", `/api/work-orders/${workOrderId}/complete`, { summary });
    if (result.ok) {
      router.replace(`/work-orders/${workOrderId}`);
      router.refresh();
      return;
    }
    const { code, fields } = result.error;
    if (code === "checklist_incomplete") {
      const missing = fields?.["missing"] ?? [];
      setItemErrors(Object.fromEntries(missing.map((id) => [id, ru.checklist.requiredItem])));
      setFormError(
        fields?.["needed"]
          ? `${ru.checklist.missing}. ${ru.photos.missingOnComplete(fields["needed"][0] ?? "", fields["uploaded"]?.[0] ?? "0")}`
          : ru.checklist.missing,
      );
      document.getElementById(`item-${missing[0] ?? ""}`)?.scrollIntoView({ block: "center" });
    } else if (code === "photos_missing") {
      setFormError(
        ru.photos.missingOnComplete(fields?.["needed"]?.[0] ?? String(minPhotos), fields?.["uploaded"]?.[0] ?? "0"),
      );
    } else if (fields?.["summary"]) {
      setSummaryError(errorMessage(fields["summary"][0]));
    } else {
      setFormError(errorMessage(code));
    }
    setSubmitting(false);
  }

  const statusText =
    status === "saving"
      ? ru.checklist.saving
      : status === "saved"
        ? ru.checklist.saved
        : status === "offline"
          ? ru.checklist.saveError
          : status === "rejected"
            ? `${ru.checklist.saveRejected}: ${statusMessage}`
            : "";

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {checklist ? (
        <section className="flex flex-col gap-4" aria-label={ru.checklist.title}>
          <div className="flex flex-col gap-1">
            <h2 className="font-medium">{ru.checklist.title}</h2>
            <p className="text-muted-foreground text-sm break-words">{checklist.templateName}</p>
            <p
              role="status"
              aria-live="polite"
              className={cn(
                "min-h-5 text-sm",
                status === "offline" || status === "rejected" ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {statusText}
            </p>
          </div>
          {items.map((item) => {
            const error = itemErrors[item.id];
            const raw = values[item.id] ?? "";
            return (
              <div key={item.id} id={`item-${item.id}`} className="flex scroll-mt-20 flex-col gap-2">
                <Label htmlFor={`field-${item.id}`} className="text-base leading-snug">
                  {item.label}
                  {item.required ? (
                    <span aria-label={ru.checklist.requiredMark} className="text-destructive">
                      {" "}
                      *
                    </span>
                  ) : null}
                </Label>
                {item.type === "check" ? (
                  <div role="group" aria-labelledby={`field-${item.id}`} className="flex gap-2">
                    {(["yes", "no"] as const).map((choice) => (
                      <Button
                        key={choice}
                        type="button"
                        id={choice === "yes" ? `field-${item.id}` : undefined}
                        variant={raw === choice ? "default" : "outline"}
                        aria-pressed={raw === choice}
                        className="h-12 flex-1 text-base"
                        onClick={() => change(item, raw === choice ? "" : choice)}
                      >
                        {choice === "yes" ? ru.checklist.yes : ru.checklist.no}
                      </Button>
                    ))}
                  </div>
                ) : item.type === "number" ? (
                  <div className="flex items-center gap-2">
                    <Input
                      id={`field-${item.id}`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={raw}
                      aria-invalid={error ? true : undefined}
                      className="h-12 text-base"
                      onChange={(event) => change(item, event.target.value)}
                      onBlur={() => {
                        checkNumber(item);
                        if (unsent.current.size > 0) void flush();
                      }}
                    />
                    {item.unit ? <span className="text-muted-foreground shrink-0">{item.unit}</span> : null}
                  </div>
                ) : (
                  <Textarea
                    id={`field-${item.id}`}
                    value={raw}
                    rows={2}
                    aria-invalid={error ? true : undefined}
                    className="min-h-16 text-base"
                    onChange={(event) => change(item, event.target.value)}
                    onBlur={() => {
                      if (unsent.current.size > 0) void flush();
                    }}
                  />
                )}
                {error ? <p className="text-destructive text-sm">{error}</p> : null}
              </div>
            );
          })}
        </section>
      ) : null}

      <PhotoUploader workOrderId={workOrderId} initial={photos} onProgress={setPhotoProgress} />
      {minPhotos > 0 ? (
        <p
          className={cn(
            "text-sm",
            photoProgress.uploaded >= minPhotos ? "text-muted-foreground" : "text-foreground font-medium",
          )}
        >
          {ru.photos.required(Math.min(photoProgress.uploaded, minPhotos), minPhotos)}
        </p>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="summary" className="text-base">
          {ru.workOrders.summaryField}
        </Label>
        <Textarea
          id="summary"
          name="summary"
          value={summary}
          aria-invalid={summaryError ? true : undefined}
          className="min-h-24 text-base"
          onChange={(event) => setSummary(event.target.value)}
        />
        {summaryError ? <p className="text-destructive text-sm">{summaryError}</p> : null}
      </div>

      {formError ? (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      ) : null}
      <Button type="submit" disabled={submitting} className="h-12 w-full text-base sm:w-auto">
        {submitting ? ru.auth.submitting : ru.workOrders.completeSubmit}
      </Button>
    </form>
  );
}
