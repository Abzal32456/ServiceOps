import { ru } from "@/i18n/ru";

type AnswerItem = { type: "check" | "number" | "text"; unit?: string | null };

/** How an answer reads on screen and in the report; null for an item that was not answered. */
export function formatAnswer(item: AnswerItem, answer: boolean | number | string | null | undefined): string | null {
  if (answer === null || answer === undefined) return null;
  if (typeof answer === "boolean") return answer ? ru.checklist.yes : ru.checklist.no;
  if (typeof answer === "number") {
    const text = String(answer).replace(".", ",");
    return item.unit ? `${text} ${item.unit}` : text;
  }
  return answer;
}
