import { z } from "zod";

type RawParams = Record<string, string | string[] | undefined>;

export type WorkOrderListParams = {
  q?: string | undefined;
  status?: string | undefined;
  priority?: string | undefined;
  customerId?: string | undefined;
  locationId?: string | undefined;
  assetId?: string | undefined;
  /** "inactive": only work orders whose assignee is switched off. */
  assignee?: string | undefined;
  page: number;
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const uuid = (value: string | undefined) => (z.uuid().safeParse(value).success ? value : undefined);

/**
 * Reads the list filters from the address bar for the page's own links and form. Lenient on purpose (junk is
 * dropped, a malformed id would otherwise be a validation error); the service stays the authority.
 */
export function readWorkOrderListParams(raw: RawParams): WorkOrderListParams {
  const page = Number.parseInt(first(raw["page"]) ?? "1", 10);
  return {
    q: first(raw["q"])?.trim() || undefined,
    status: first(raw["status"]) || undefined,
    priority: first(raw["priority"]) || undefined,
    customerId: uuid(first(raw["customerId"])),
    locationId: uuid(first(raw["locationId"])),
    assetId: uuid(first(raw["assetId"])),
    assignee: first(raw["assignee"]) === "inactive" ? "inactive" : undefined,
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

export function workOrdersHref(params: Partial<WorkOrderListParams>): string {
  const search = new URLSearchParams();
  for (const key of ["q", "status", "priority", "customerId", "locationId", "assetId", "assignee"] as const) {
    const value = params[key];
    if (value) search.set(key, value);
  }
  if (params.page && params.page > 1) search.set("page", String(params.page));
  const query = search.toString();
  return query ? `/work-orders?${query}` : "/work-orders";
}
