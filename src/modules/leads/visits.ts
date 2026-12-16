import { db } from "@/platform/db";

// An anonymous visit counter for the landing page (ADR 0009). A visit is a number in a row of (day, label): no address, no user
// agent, no cookie, no identifier of any kind is stored, and nothing leaves the server. The counts are indicative: a reload counts
// again, and a script that does not announce itself is counted too.

/** The label of the link a visitor came through (`/?src=wa1`): letters, digits and hyphens, 1-20 characters. */
export const SRC_PATTERN = /^[A-Za-z0-9-]{1,20}$/;

/** The stored label of a visit that came without one (the primary key cannot hold NULL). */
export const NO_SRC = "";
/** Where the visits of labels beyond the daily limit are counted. */
export const OTHER_SRC = "other";
/** At most this many different labels per day get a row of their own: a flood of invented labels cannot grow the table without end. */
export const MAX_LABELS_PER_DAY = 50;

/**
 * A usable label or null. Only a single plain string of letters, digits and hyphens up to 20 characters is kept (lower-cased, so
 * `WA1` and `wa1` are one label); anything else, including a repeated parameter (`?src=a&src=b`), is ignored.
 */
export function parseSrc(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return SRC_PATTERN.test(value) ? value.toLowerCase() : null;
}

/**
 * Parts of a User-Agent (compared lower-cased) that mark a program, not a person: search engines and other crawlers, link
 * previews of messengers and social networks. `bot` also covers Googlebot, bingbot, TelegramBot, Slackbot and the like; the
 * messenger names are listed on their own because their preview fetchers do not always say "bot".
 */
export const BOT_USER_AGENT_MARKERS = [
  "bot",
  "crawler",
  "spider",
  "preview",
  "facebookexternalhit",
  "whatsapp",
  "telegrambot",
] as const;

type HeaderReader = { get(name: string): string | null };

/** Whether the User-Agent belongs to a program from BOT_USER_AGENT_MARKERS. */
export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  const value = (userAgent ?? "").toLowerCase();
  return BOT_USER_AGENT_MARKERS.some((marker) => value.includes(marker));
}

/** Whether the request only asks the server to warm a page up (the browser or the framework will not show it to anybody yet). */
export function isPrefetchRequest(headers: HeaderReader): boolean {
  if (headers.get("next-router-prefetch")) return true;
  return ["sec-purpose", "purpose", "x-purpose", "x-moz"].some((name) =>
    /prefetch|preview/i.test(headers.get(name) ?? ""),
  );
}

/** A visit is counted unless it comes from a bot, a link preview or a prefetch. */
export function shouldCountVisit(headers: HeaderReader): boolean {
  return !isBotUserAgent(headers.get("user-agent")) && !isPrefetchRequest(headers);
}

/**
 * Adds one to today's (UTC) row of this label, in one statement (an atomic UPSERT, so concurrent visits cannot lose a count).
 * A label that has no row today while the day already holds MAX_LABELS_PER_DAY labels is counted under "other".
 */
export async function incrementVisit(src: string | null): Promise<void> {
  const label = src ?? NO_SRC;
  await db.$executeRaw`
    INSERT INTO landing_visit (day, src, count)
    SELECT t.d,
           CASE WHEN EXISTS (SELECT 1 FROM landing_visit v WHERE v.day = t.d AND v.src = ${label}::text)
                  OR (SELECT count(*) FROM landing_visit v WHERE v.day = t.d) < ${MAX_LABELS_PER_DAY}::int
                THEN ${label}::text ELSE ${OTHER_SRC}::text END,
           1
    FROM (SELECT (now() AT TIME ZONE 'UTC')::date AS d) t
    ON CONFLICT (day, src) DO UPDATE SET count = landing_visit.count + 1`;
}

/**
 * Called when the landing page is rendered for a visitor. Counts the visit unless the request is a bot, a preview or a prefetch;
 * a counting failure never breaks the page. Returns whether a visit was counted.
 */
export async function countLandingVisit(headers: HeaderReader, rawSrc: unknown): Promise<boolean> {
  if (!shouldCountVisit(headers)) return false;
  try {
    await incrementVisit(parseSrc(rawSrc));
    return true;
  } catch (error) {
    console.error("Landing visit not counted:", error instanceof Error ? error.message : "unknown error");
    return false;
  }
}
