import { formatAnswer } from "@/lib/checklist-format";

export type AnswerRow = {
  label: string;
  type: "check" | "number" | "text";
  unit: string | null;
  required: boolean;
  answer: boolean | number | string | null;
};

/** A read-only checklist: each item with its answer (a dash for an unanswered one). */
export function ChecklistAnswers({ rows }: { rows: AnswerRow[] }) {
  return (
    <ul className="divide-y rounded-lg border">
      {rows.map((row, index) => {
        const text = formatAnswer(row, row.answer);
        return (
          <li key={index} className="flex break-inside-avoid flex-col gap-0.5 px-3 py-2">
            <span className="text-muted-foreground text-sm break-words">{row.label}</span>
            <span className="break-words whitespace-pre-line">{text ?? "—"}</span>
          </li>
        );
      })}
    </ul>
  );
}
