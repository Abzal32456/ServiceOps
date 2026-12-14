import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ru } from "@/i18n/ru";
import { cn } from "@/lib/utils";
import type { Page } from "@/platform/pagination";

export type ListParams = { q?: string | undefined; status: "active" | "archived"; page: number };

export function listHref(basePath: string, params: Partial<ListParams>): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.status && params.status !== "active") search.set("status", params.status);
  if (params.page && params.page > 1) search.set("page", String(params.page));
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/** Search box and Active / Archived tabs. Plain GET form: works without client JavaScript. */
export function ListControls({ basePath, params }: { basePath: string; params: ListParams }) {
  return (
    <div className="flex flex-col gap-3">
      <form action={basePath} method="get" className="flex gap-2">
        {params.status !== "active" ? <input type="hidden" name="status" value={params.status} /> : null}
        <Input
          name="q"
          defaultValue={params.q ?? ""}
          placeholder={ru.common.searchPlaceholder}
          aria-label={ru.common.search}
        />
        <Button type="submit" variant="outline">
          {ru.common.search}
        </Button>
      </form>
      <nav className="flex gap-2 text-sm" aria-label="status">
        {(["active", "archived"] as const).map((status) => (
          <Link
            key={status}
            href={listHref(basePath, { q: params.q, status })}
            aria-current={params.status === status ? "page" : undefined}
            className={cn(buttonVariants({ variant: params.status === status ? "default" : "outline", size: "sm" }))}
          >
            {status === "active" ? ru.common.active : ru.common.archived}
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function Pager({ basePath, params, page }: { basePath: string; params: ListParams; page: Page<unknown> }) {
  return <PagerLinks page={page} hrefFor={(target) => listHref(basePath, { ...params, page: target })} />;
}

/** Previous / next links for lists with their own filters (the caller builds the hrefs). */
export function PagerLinks({ page, hrefFor }: { page: Page<unknown>; hrefFor: (page: number) => string }) {
  if (page.total === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground">{ru.common.page(page.page, page.pageCount, page.total)}</span>
      <div className="flex gap-2">
        {page.page > 1 ? (
          <Link href={hrefFor(page.page - 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>
            {ru.common.prev}
          </Link>
        ) : null}
        {page.page < page.pageCount ? (
          <Link href={hrefFor(page.page + 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>
            {ru.common.next}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
