import { db } from "@/platform/db";

export type FunnelRow = { day: string; src: string; visits: number; leads: number };

/**
 * Visits and requests per day (UTC) and label, newest day first. Read-only; used by the ops command `pnpm funnel`. A request
 * made without a label counts under the empty label like a visit without one. Conversion is not computed here.
 */
export async function funnel(): Promise<FunnelRow[]> {
  const rows = await db.$queryRaw<{ day: Date; src: string; visits: number; leads: number }[]>`
    SELECT day, src, sum(visits)::int AS visits, sum(leads)::int AS leads
    FROM (
      SELECT day, src, count AS visits, 0 AS leads FROM landing_visit
      UNION ALL
      SELECT (created_at AT TIME ZONE 'UTC')::date, coalesce(src, ''), 0, 1 FROM lead
    ) t
    GROUP BY day, src
    ORDER BY day DESC, src`;
  return rows.map((row) => ({
    day: row.day.toISOString().slice(0, 10),
    src: row.src,
    visits: Number(row.visits),
    leads: Number(row.leads),
  }));
}

const NO_LABEL = "(none)";

type Totals = { visits: number; leads: number };

/** Requests per visit as a percentage with one decimal; "-" when there were no visits to divide by. */
export function conversion({ visits, leads }: Totals): string {
  return visits > 0 ? `${((100 * leads) / visits).toFixed(1)}%` : "-";
}

function table(header: string[], body: string[][]): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((row) => row[i]!.length)));
  const line = (cells: string[]) =>
    cells
      .map((cell, i) =>
        (i < 2 && header[0] === "day") || (i === 0 && header[0] === "src")
          ? cell.padEnd(widths[i]!)
          : cell.padStart(widths[i]!),
      )
      .join("  ")
      .trimEnd();
  return [line(header), ...body.map(line)];
}

/**
 * The text of `pnpm funnel`: the rows per day and label, then the totals per label and overall. Visits are anonymous views of the
 * landing page (bots, previews and prefetches excluded); a reload counts again, so the numbers are indicative.
 */
export function formatFunnel(rows: FunnelRow[]): string {
  if (rows.length === 0) return "No visits and no requests yet.";
  const label = (src: string) => (src === "" ? NO_LABEL : src);
  const perDay = rows.map((r) => [r.day, label(r.src), String(r.visits), String(r.leads), conversion(r)]);
  const byLabel = new Map<string, Totals>();
  for (const r of rows) {
    const t = byLabel.get(r.src) ?? { visits: 0, leads: 0 };
    byLabel.set(r.src, { visits: t.visits + r.visits, leads: t.leads + r.leads });
  }
  const labels = [...byLabel.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  const all = labels.reduce((sum, [, t]) => ({ visits: sum.visits + t.visits, leads: sum.leads + t.leads }), {
    visits: 0,
    leads: 0,
  });
  return [
    "By day (UTC) and label:",
    ...table(["day", "src", "visits", "requests", "conversion"], perDay),
    "",
    "By label, all days:",
    ...table(
      ["src", "visits", "requests", "conversion"],
      [
        ...labels.map(([src, t]) => [label(src), String(t.visits), String(t.leads), conversion(t)]),
        ["total", String(all.visits), String(all.leads), conversion(all)],
      ],
    ),
    "",
    "Visits are anonymous views of the landing page without bots, previews and prefetches; a reload counts again. Conversion = requests / visits.",
  ].join("\n");
}
