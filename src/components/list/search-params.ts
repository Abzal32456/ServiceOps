import type { ListParams } from "./list-controls";

type RawParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Reads ?q&status&page for the page's own links and form. Lenient on purpose: the services apply the
 * authoritative validation (and fall back to defaults on junk).
 */
export function readListParams(raw: RawParams): ListParams {
  const page = Number.parseInt(first(raw["page"]) ?? "1", 10);
  return {
    q: first(raw["q"])?.trim() || undefined,
    status: first(raw["status"]) === "archived" ? "archived" : "active",
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}
