import { z } from "zod";
import { NotFoundError } from "./errors";

// Validation messages are stable codes; the UI translates them (see src/i18n/ru.ts).

/** A string field. A missing or non-string value reports "required" instead of Zod's English default. */
export const text = () => z.string({ error: "required" });

/**
 * Message for a failed minimum length: an empty value is "required" (nothing was entered), a non-empty
 * value that is too short keeps `tooShort`. Only the message differs; the length rule is the same.
 */
export const shortMessage = (tooShort = "too_short") => ({
  error: (issue: { input?: unknown }) => (issue.input === "" ? "required" : tooShort),
});

/** Required, trimmed text with length bounds. */
export const requiredText = (min: number, max: number) =>
  text().trim().min(min, shortMessage()).max(max, "too_long");

/** Optional text: missing, null and "" all become null, so forms can send empty inputs. */
export const optionalText = (max: number) =>
  text()
    .trim()
    .max(max, "too_long")
    .nullish()
    .transform((value) => value || null);

export const optionalEmail = () =>
  text()
    .trim()
    .toLowerCase()
    .max(254, "too_long")
    .nullish()
    .transform((value) => value || null)
    .pipe(z.email("invalid_email").nullable());

// Deliberately loose: digits, spaces, dashes, parentheses and a leading plus. Real formats are a hypothesis
// (verify via interviews).
export const optionalPhone = () =>
  text()
    .trim()
    .nullish()
    .transform((value) => value || null)
    .pipe(
      z
        .string()
        .regex(/^\+?[0-9()\-\s]{5,30}$/, "invalid_phone")
        .nullable(),
    );

/** A path/URL id. Anything that is not a uuid cannot exist, so it is a plain "not found". */
export function parseId(id: string): string {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) throw new NotFoundError();
  return parsed.data;
}
