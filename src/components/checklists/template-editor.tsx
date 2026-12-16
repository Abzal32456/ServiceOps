"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage, ru } from "@/i18n/ru";
import { sendJson, type ApiError } from "@/lib/api";

type ItemType = "check" | "number" | "text";
type Row = { key: number; id?: string; label: string; type: ItemType; required: boolean; unit: string };
export type EditorTemplate = {
  id?: string;
  name: string;
  minPhotos: number;
  items: { id: string; label: string; type: ItemType; required: boolean; unit?: string | undefined }[];
};

const MAX_ITEMS = 50; // the same limit the service enforces (MAX_CHECKLIST_ITEMS); the service is the authority

/**
 * The template editor: name, minimum of photos and a list of items (add, delete, move up or down, type, required, unit
 * for numbers). It sends the whole template as JSON; existing items keep their ids, new ones get theirs from the server.
 */
export function TemplateEditor({ template, cancelHref }: { template: EditorTemplate; cancelHref: string }) {
  const router = useRouter();
  const nextKey = useRef(template.items.length);
  const [rows, setRows] = useState<Row[]>(() =>
    template.items.map((item, index) => ({
      key: index,
      id: item.id,
      label: item.label,
      type: item.type,
      required: item.required,
      unit: item.unit ?? "",
    })),
  );
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  const update = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const remove = (key: number) => setRows((all) => all.filter((row) => row.key !== key));
  const move = (index: number, by: -1 | 1) =>
    setRows((all) => {
      const target = index + by;
      if (target < 0 || target >= all.length) return all;
      const next = [...all];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  const add = () => {
    nextKey.current += 1;
    setRows((all) => [...all, { key: nextKey.current, label: "", type: "check", required: false, unit: "" }]);
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const body = {
      name: String(form.get("name") ?? ""),
      minPhotos: Number(String(form.get("minPhotos") ?? "0")),
      items: rows.map((row) => ({
        ...(row.id ? { id: row.id } : {}),
        label: row.label,
        type: row.type,
        required: row.required,
        ...(row.type === "number" && row.unit.trim() ? { unit: row.unit } : {}),
      })),
    };
    const result = await sendJson<{ id: string }>(
      template.id ? "PUT" : "POST",
      template.id ? `/api/checklist-templates/${template.id}` : "/api/checklist-templates",
      body,
    );
    if (result.ok) {
      router.replace("/templates");
      router.refresh();
      return;
    }
    setError(result.error);
    setPending(false);
  }

  const fields = error?.fields ?? {};
  const known = (name: string) => name === "name" || name === "minPhotos" || name.startsWith("items");
  const other = Object.entries(fields).find(([name]) => !known(name));
  const itemProblem = Object.keys(fields).some((name) => name.startsWith("items"));
  const message = other ? other[1][0] : !Object.keys(fields).some(known) ? error?.code : undefined;
  const itemError = (index: number, part: string) => fields[`items.${index}.${part}`]?.[0];
  const listError = fields["items"]?.[0];

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="name">{ru.templates.name}</Label>
        <Input id="name" name="name" defaultValue={template.name} aria-invalid={fields["name"] ? true : undefined} />
        {fields["name"] ? <p className="text-destructive text-sm">{errorMessage(fields["name"][0])}</p> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="minPhotos">{ru.templates.minPhotos}</Label>
        <Input
          id="minPhotos"
          name="minPhotos"
          type="number"
          inputMode="numeric"
          min={0}
          max={20}
          defaultValue={template.minPhotos}
          className="w-28"
        />
        {fields["minPhotos"] ? (
          <p className="text-destructive text-sm">{errorMessage(fields["minPhotos"][0])}</p>
        ) : (
          <p className="text-muted-foreground text-sm">{ru.templates.minPhotosHint}</p>
        )}
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-medium">
          {ru.templates.items}{" "}
          <span className="text-muted-foreground text-sm font-normal">({ru.templates.itemsCount(rows.length)})</span>
        </legend>
        {rows.length === 0 ? <p className="text-muted-foreground text-sm">{ru.templates.noItems}</p> : null}
        <ol className="flex flex-col gap-3">
          {rows.map((row, index) => (
            <li key={row.key} className="flex flex-col gap-2 rounded-lg border p-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`label-${row.key}`}>
                  {index + 1}. {ru.templates.itemLabel}
                </Label>
                <Input
                  id={`label-${row.key}`}
                  value={row.label}
                  onChange={(event) => update(row.key, { label: event.target.value })}
                  aria-invalid={itemError(index, "label") ? true : undefined}
                />
                {itemError(index, "label") ? (
                  <p className="text-destructive text-sm">{errorMessage(itemError(index, "label"))}</p>
                ) : null}
              </div>
              <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`type-${row.key}`}>{ru.templates.itemType}</Label>
                  <NativeSelect
                    id={`type-${row.key}`}
                    value={row.type}
                    onChange={(event) => update(row.key, { type: event.target.value as ItemType })}
                  >
                    {(["check", "number", "text"] as const).map((type) => (
                      <option key={type} value={type}>
                        {ru.templates.types[type]}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                {row.type === "number" ? (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`unit-${row.key}`}>{ru.templates.unit}</Label>
                    <Input
                      id={`unit-${row.key}`}
                      value={row.unit}
                      placeholder={ru.templates.unitPlaceholder}
                      onChange={(event) => update(row.key, { unit: event.target.value })}
                      aria-invalid={itemError(index, "unit") ? true : undefined}
                    />
                    {itemError(index, "unit") ? (
                      <p className="text-destructive text-sm">{errorMessage(itemError(index, "unit"))}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={row.required}
                  onChange={(event) => update(row.key, { required: event.target.checked })}
                />
                {ru.templates.required}
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                >
                  {ru.templates.moveUp}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => move(index, 1)}
                  disabled={index === rows.length - 1}
                >
                  {ru.templates.moveDown}
                </Button>
                <Button type="button" variant="destructive" size="sm" onClick={() => remove(row.key)}>
                  {ru.templates.removeItem}
                </Button>
              </div>
            </li>
          ))}
        </ol>
        {listError ? <p className="text-destructive text-sm">{errorMessage(listError)}</p> : null}
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" onClick={add} disabled={rows.length >= MAX_ITEMS}>
            {ru.templates.addItem}
          </Button>
          {rows.length >= MAX_ITEMS ? (
            <span className="text-muted-foreground text-sm">{ru.templates.itemLimit(MAX_ITEMS)}</span>
          ) : null}
        </div>
      </fieldset>

      <p className="text-muted-foreground text-sm">{ru.templates.snapshotHint}</p>
      {itemProblem && !listError ? (
        <p role="alert" className="text-destructive text-sm">
          {ru.templates.itemErrors}
        </p>
      ) : null}
      {error && message ? (
        <p role="alert" className="text-destructive text-sm">
          {errorMessage(message)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending} className="flex-1 sm:flex-none">
          {pending ? ru.auth.submitting : template.id ? ru.templates.submitSave : ru.templates.submitCreate}
        </Button>
        <Link href={cancelHref} className="inline-flex h-8 items-center px-2.5 text-sm underline underline-offset-4">
          {ru.common.cancel}
        </Link>
      </div>
    </form>
  );
}
