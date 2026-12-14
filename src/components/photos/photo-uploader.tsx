"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, ru } from "@/i18n/ru";
import { sendForm, sendJson } from "@/lib/api";
import { compressToJpeg } from "@/lib/image-compress";
import { cn } from "@/lib/utils";

type Entry = {
  key: string;
  /** The server's id once the photo is stored. */
  id?: string;
  /** What to show: an object URL of the compressed file while it is ours, the served photo afterwards. */
  src: string;
  caption: string;
  state: "processing" | "uploading" | "failed" | "done";
  error?: string;
  /** False when a retry cannot help (the server refused the file). */
  retryable?: boolean;
};

const RETRY_DELAY_MS = 5000;
const MAX_AUTO_RETRIES = 5;

export type PhotoProgress = { uploaded: number; pending: number };

/**
 * The technician's photo section: pick or take a photo, it is shrunk and stripped of metadata in the browser
 * (compressToJpeg), then uploaded one at a time. A failed upload (no network) is retried by itself every few
 * seconds and when the connection returns, and can be retried or discarded by hand. The previews are the compressed
 * files themselves at a CSS size. `onProgress` tells the form how many photos are stored and how many are still on
 * their way, so completing the work order waits for them.
 */
export function PhotoUploader({
  workOrderId,
  initial,
  onProgress,
}: {
  workOrderId: string;
  initial: { id: string; caption: string | null }[];
  onProgress: (progress: PhotoProgress) => void;
}) {
  const basePath = `/api/work-orders/${workOrderId}/photos`;
  const [entries, setEntries] = useState<Entry[]>(() =>
    initial.map((photo) => ({
      key: photo.id,
      id: photo.id,
      src: `${basePath}/${photo.id}`,
      caption: photo.caption ?? "",
      state: "done" as const,
    })),
  );
  const [caption, setCaption] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const blobs = useRef(new Map<string, { blob: Blob; caption: string }>());
  const attempts = useRef(new Map<string, number>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const alive = useRef(true);
  const nextKey = useRef(0);
  const uploadRef = useRef<(key: string) => void>(() => undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  const patch = useCallback((key: string, change: Partial<Entry>) => {
    if (alive.current)
      setEntries((current) => current.map((entry) => (entry.key === key ? { ...entry, ...change } : entry)));
  }, []);

  const uploadNow = useCallback(
    async (key: string): Promise<void> => {
      const pending = blobs.current.get(key);
      if (!pending || !alive.current) return;
      clearTimeout(timers.current.get(key));
      patch(key, { state: "uploading", error: undefined });
      const form = new FormData();
      form.append("file", new File([pending.blob], "photo.jpg", { type: "image/jpeg" }));
      if (pending.caption) form.append("caption", pending.caption);
      const result = await sendForm<{ id: string }>(basePath, form);
      if (!alive.current) return;
      if (result.ok) {
        blobs.current.delete(key);
        patch(key, { state: "done", id: result.data.id });
        return;
      }
      const retryable = result.error.code === "network" || result.error.code === "internal_error";
      patch(key, {
        state: "failed",
        retryable,
        error: retryable ? ru.photos.offline : errorMessage(result.error.code),
      });
      const tried = (attempts.current.get(key) ?? 0) + 1;
      attempts.current.set(key, tried);
      if (retryable && tried <= MAX_AUTO_RETRIES) {
        timers.current.set(
          key,
          setTimeout(() => uploadRef.current(key), RETRY_DELAY_MS),
        );
      }
    },
    [basePath, patch],
  );

  const upload = useCallback(
    (key: string) => {
      queue.current = queue.current.then(() => uploadNow(key));
    },
    [uploadNow],
  );

  useEffect(() => {
    uploadRef.current = upload;
  }, [upload]);

  useEffect(() => {
    alive.current = true;
    const retryAll = () => {
      for (const key of blobs.current.keys()) upload(key);
    };
    window.addEventListener("online", retryAll);
    const pendingTimers = timers.current;
    return () => {
      alive.current = false;
      window.removeEventListener("online", retryAll);
      for (const timer of pendingTimers.values()) clearTimeout(timer);
    };
  }, [upload]);

  useEffect(() => {
    onProgress({
      uploaded: entries.filter((entry) => entry.state === "done").length,
      pending: entries.filter((entry) => entry.state !== "done").length,
    });
  }, [entries, onProgress]);

  async function onFiles(files: FileList | null) {
    if (!files) return;
    setMessage(null);
    const chosen = Array.from(files);
    const photoCaption = caption.trim();
    for (const file of chosen) {
      // crypto.randomUUID() exists only on https and localhost; a phone testing over http://<LAN address> has none.
      const key = `local-${(nextKey.current += 1)}`;
      setEntries((current) => [...current, { key, src: "", caption: photoCaption, state: "processing" }]);
      try {
        const blob = await compressToJpeg(file);
        blobs.current.set(key, { blob, caption: photoCaption });
        patch(key, { src: URL.createObjectURL(blob), state: "uploading" });
        upload(key);
      } catch {
        setEntries((current) => current.filter((entry) => entry.key !== key));
        setMessage(ru.photos.unreadable);
      }
    }
    setCaption("");
    if (inputRef.current) inputRef.current.value = "";
  }

  function discard(entry: Entry) {
    clearTimeout(timers.current.get(entry.key));
    blobs.current.delete(entry.key);
    if (entry.src.startsWith("blob:")) URL.revokeObjectURL(entry.src);
    setEntries((current) => current.filter((candidate) => candidate.key !== entry.key));
  }

  async function remove(entry: Entry) {
    if (!entry.id || !window.confirm(ru.photos.confirmRemove)) return;
    setMessage(null);
    const result = await sendJson("DELETE", `${basePath}/${entry.id}`);
    if (result.ok) discard(entry);
    else setMessage(result.error.code === "network" ? ru.photos.deleteOffline : errorMessage(result.error.code));
  }

  return (
    <section className="flex flex-col gap-3" aria-label={ru.photos.title}>
      <h2 className="font-medium">{ru.photos.title}</h2>
      <Input
        value={caption}
        maxLength={200}
        placeholder={ru.photos.caption}
        aria-label={ru.photos.caption}
        className="h-12 text-base"
        onChange={(event) => setCaption(event.target.value)}
      />
      <Button
        type="button"
        variant="outline"
        className="h-12 w-full text-base sm:w-auto"
        onClick={() => inputRef.current?.click()}
      >
        {ru.photos.add}
      </Button>
      {/* The camera on a phone ("environment" = the back one); on a computer it is an ordinary file picker. */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void onFiles(event.target.files)}
      />
      {message ? (
        <p role="alert" className="text-destructive text-sm">
          {message}
        </p>
      ) : null}
      {entries.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {entries.map((entry) => (
            <li key={entry.key} className="flex min-w-0 flex-col gap-1">
              <div className="bg-muted relative aspect-[4/3] w-full overflow-hidden rounded-md">
                {entry.src ? (
                  // eslint-disable-next-line @next/next/no-img-element -- an object URL or our own authenticated route
                  <img
                    src={entry.src}
                    alt={entry.caption || ru.photos.alt}
                    className={cn("size-full object-cover", entry.state !== "done" && "opacity-60")}
                  />
                ) : null}
                {entry.state === "processing" || entry.state === "uploading" ? (
                  <span role="status" className="bg-background/80 absolute inset-x-0 bottom-0 px-2 py-1 text-xs">
                    {entry.state === "processing" ? ru.photos.processing : ru.photos.uploading}
                  </span>
                ) : null}
              </div>
              {entry.caption ? <p className="text-sm break-words">{entry.caption}</p> : null}
              {entry.state === "failed" ? (
                <p className="text-destructive text-xs break-words">
                  {ru.photos.failed}: {entry.error}
                </p>
              ) : null}
              <div className="flex gap-2">
                {entry.state === "failed" && entry.retryable ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-12 flex-1"
                    onClick={() => upload(entry.key)}
                  >
                    {ru.photos.retry}
                  </Button>
                ) : null}
                {entry.state === "failed" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-12 flex-1"
                    onClick={() => discard(entry)}
                  >
                    {ru.photos.discard}
                  </Button>
                ) : null}
                {entry.state === "done" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-12 flex-1"
                    onClick={() => void remove(entry)}
                  >
                    {ru.photos.remove}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
