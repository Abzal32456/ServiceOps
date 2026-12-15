import { z } from "zod";
import { ValidationError } from "./errors";

// Kept apart from http.ts on purpose: the domain services and the ops scripts validate input with it, and http.ts
// imports Next.js. Business logic must not depend on the web framework (and the ops image does not carry it).

/** Validates input with a Zod schema; throws ValidationError with per-field codes. */
export function parseWith<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const fields: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "_body";
      (fields[key] ??= []).push(issue.message);
    }
    throw new ValidationError(fields);
  }
  return result.data;
}
