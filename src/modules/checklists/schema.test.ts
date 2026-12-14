import { describe, expect, it } from "vitest";
import { DEMO_CHECKLIST_TEMPLATES } from "@/seed/demo-data";
import {
  MAX_CHECKLIST_ITEMS,
  canChangeChecklist,
  checklistAnswersInput,
  checklistItems,
  checklistTemplateInput,
} from "./schema";

const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  label: `Пункт ${id}`,
  type: "check",
  required: false,
  ...extra,
});

const codes = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((issue) => issue.message) ?? [];

describe("checklist items schema", () => {
  it("accepts check, number (with a unit) and text items", () => {
    const parsed = checklistItems.parse([
      item("a"),
      item("b", { type: "number", unit: "бар", required: true }),
      item("c", { type: "text" }),
    ]);
    expect(parsed).toHaveLength(3);
    expect(parsed[1]?.unit).toBe("бар");
  });

  it("requires unique ids within a template", () => {
    const result = checklistItems.safeParse([item("a"), item("b"), item("a")]);
    expect(result.success).toBe(false);
    expect(codes(result)).toEqual(["duplicate_item_id"]);
    expect(result.error?.issues[0]?.path).toEqual([2, "id"]);
  });

  it("limits the count to 50 and rejects an empty list", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => item(`item_${i}`));
    expect(checklistItems.safeParse(many(MAX_CHECKLIST_ITEMS)).success).toBe(true);
    expect(codes(checklistItems.safeParse(many(MAX_CHECKLIST_ITEMS + 1)))).toEqual(["too_many_items"]);
    expect(checklistItems.safeParse([]).success).toBe(false);
  });

  it("limits the label (200), the unit (20) and the shape of the id", () => {
    expect(checklistItems.safeParse([item("a", { label: "x".repeat(200) })]).success).toBe(true);
    expect(codes(checklistItems.safeParse([item("a", { label: "x".repeat(201) })]))).toEqual(["too_long"]);
    expect(codes(checklistItems.safeParse([item("a", { label: "   " })]))).toEqual(["required"]);
    expect(checklistItems.safeParse([item("a", { type: "number", unit: "u".repeat(20) })]).success).toBe(true);
    expect(codes(checklistItems.safeParse([item("a", { type: "number", unit: "u".repeat(21) })]))).toEqual([
      "too_long",
    ]);
    for (const id of ["", "A", "1a", "a-b", "a b", "x".repeat(41), "__proto__"]) {
      expect(codes(checklistItems.safeParse([item(id)])), id).toEqual(["invalid_item_id"]);
    }
  });

  it("allows a unit only on a number item, and only the three types", () => {
    expect(codes(checklistItems.safeParse([item("a", { unit: "бар" })]))).toEqual(["unit_only_for_number"]);
    expect(checklistItems.safeParse([item("a", { type: "date" })]).success).toBe(false);
    expect(checklistItems.safeParse([{ id: "a", label: "x", type: "check" }]).success).toBe(false); // required missing
  });

  it("the template needs a name", () => {
    expect(checklistTemplateInput.safeParse({ name: "ab", items: [item("a")] }).success).toBe(false);
    expect(checklistTemplateInput.safeParse({ name: "Плановое ТО", items: [item("a")] }).success).toBe(true);
  });

  it("minPhotos defaults to 0 and is a whole number from 0 to 20", () => {
    const base = { name: "Плановое ТО", items: [item("a")] };
    expect(checklistTemplateInput.parse(base).minPhotos).toBe(0);
    for (const ok of [0, 1, 20])
      expect(checklistTemplateInput.safeParse({ ...base, minPhotos: ok }).success).toBe(true);
    for (const bad of [-1, 21, 1.5, "2", null]) {
      expect(checklistTemplateInput.safeParse({ ...base, minPhotos: bad }).success, String(bad)).toBe(false);
    }
  });

  it("the seeded demo templates satisfy the schema, with two templates per organization", () => {
    expect(DEMO_CHECKLIST_TEMPLATES).toHaveLength(2);
    for (const template of DEMO_CHECKLIST_TEMPLATES) {
      expect(checklistTemplateInput.safeParse(template).success, template.name).toBe(true);
      expect(template.items.some((i) => i.required)).toBe(true);
      expect(template.items.some((i) => i.type === "number")).toBe(true);
    }
  });
});

describe("autosave input schema", () => {
  it("takes a map of item id to boolean, number, string or null", () => {
    expect(checklistAnswersInput.safeParse({ a: true, b: 1.5, c: "text", d: null }).success).toBe(true);
  });

  it("rejects an empty map, a non-object and values of other types", () => {
    expect(checklistAnswersInput.safeParse({}).success).toBe(false);
    expect(checklistAnswersInput.safeParse([]).success).toBe(false);
    expect(checklistAnswersInput.safeParse("a").success).toBe(false);
    expect(checklistAnswersInput.safeParse(null).success).toBe(false);
    expect(checklistAnswersInput.safeParse({ a: { nested: 1 } }).success).toBe(false);
    expect(checklistAnswersInput.safeParse({ a: [1] }).success).toBe(false);
  });

  it("caps the number of keys", () => {
    const patch = Object.fromEntries(Array.from({ length: MAX_CHECKLIST_ITEMS + 1 }, (_, i) => [`k${i}`, true]));
    expect(checklistAnswersInput.safeParse(patch).success).toBe(false);
  });
});

describe("canChangeChecklist", () => {
  it("is true only before work starts", () => {
    expect(["new", "assigned"].every(canChangeChecklist)).toBe(true);
    expect(["in_progress", "completed", "cancelled"].some(canChangeChecklist)).toBe(false);
  });
});
