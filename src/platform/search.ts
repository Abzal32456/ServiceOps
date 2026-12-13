/**
 * Case-insensitive substring filter for a text column. Prisma's `contains` passes `%` and `_` through to
 * LIKE as wildcards, so they (and the escape character) are escaped to make them match literally.
 */
export function containsText(query: string) {
  return { contains: query.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } as const;
}
