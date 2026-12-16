import { randomBytes } from "node:crypto";
import type { PrismaClient, Role } from "@/generated/prisma/client";
import { hashPassword } from "@/modules/auth";
import { checklistTemplateInput, type ChecklistTemplateInput } from "@/modules/checklists";

export type SeedUserSpec = { role: Role; name: string; email: string };
export type SeedOrganizationSpec = {
  name: string;
  users: SeedUserSpec[];
  /** Checklist templates the organization starts with (an admin or dispatcher can edit them afterwards). */
  templates?: ChecklistTemplateInput[];
};

// Invented content. HYPOTHESIS, verify via interviews: which items, units and "required" flags real HVAC and
// refrigeration technicians actually need (the two templates below are a guess made at a desk).
export const DEMO_CHECKLIST_TEMPLATES: ChecklistTemplateInput[] = [
  {
    name: "Плановое ТО холодильной установки",
    minPhotos: 2,
    items: [
      { id: "visual_inspection", label: "Внешний осмотр установки, следов утечки нет", type: "check", required: true },
      { id: "condenser_cleaned", label: "Конденсатор очищен", type: "check", required: true },
      { id: "fans_checked", label: "Вентиляторы вращаются без шума и вибрации", type: "check", required: true },
      { id: "suction_pressure", label: "Давление всасывания", type: "number", required: true, unit: "бар" },
      { id: "discharge_pressure", label: "Давление нагнетания", type: "number", required: true, unit: "бар" },
      { id: "compressor_current", label: "Ток компрессора", type: "number", required: false, unit: "А" },
      { id: "chamber_temperature", label: "Температура в камере", type: "number", required: true, unit: "°C" },
      { id: "defrost_checked", label: "Оттайка отработала штатно", type: "check", required: false },
      { id: "remarks", label: "Замечания и рекомендации", type: "text", required: false },
    ],
  },
  {
    name: "Диагностика кондиционера",
    minPhotos: 1,
    items: [
      { id: "complaint", label: "Жалоба клиента (со слов)", type: "text", required: true },
      { id: "indoor_unit_checked", label: "Внутренний блок осмотрен, фильтры чистые", type: "check", required: true },
      { id: "outdoor_unit_checked", label: "Наружный блок осмотрен", type: "check", required: true },
      { id: "drain_clear", label: "Дренаж свободен", type: "check", required: false },
      {
        id: "supply_air_temperature",
        label: "Температура воздуха на выходе",
        type: "number",
        required: true,
        unit: "°C",
      },
      {
        id: "return_air_temperature",
        label: "Температура воздуха на входе",
        type: "number",
        required: false,
        unit: "°C",
      },
      { id: "error_code", label: "Код ошибки на дисплее", type: "text", required: false },
      { id: "finding", label: "Результат диагностики", type: "text", required: true },
    ],
  },
];

// Fictional demo data. Emails use the reserved .test TLD. There are no passwords here on purpose:
// they come from a PasswordSource (SEED_PASSWORD from the environment, or generated at seed time).
export const DEMO_ORGANIZATIONS: SeedOrganizationSpec[] = [
  {
    name: "Север Климат",
    users: [
      { role: "admin", name: "Айгерим Нурланова", email: "admin@sever-klimat.test" },
      { role: "dispatcher", name: "Марат Сейтов", email: "dispatcher@sever-klimat.test" },
      { role: "technician", name: "Данияр Ахметов", email: "technician@sever-klimat.test" },
      { role: "technician", name: "Руслан Омаров", email: "technician2@sever-klimat.test" },
    ],
    templates: DEMO_CHECKLIST_TEMPLATES,
  },
  {
    name: "Алтын Холод",
    users: [
      { role: "admin", name: "Ольга Ким", email: "admin@altyn-holod.test" },
      { role: "dispatcher", name: "Асель Жумабаева", email: "dispatcher@altyn-holod.test" },
      { role: "technician", name: "Ерлан Бекетов", email: "technician@altyn-holod.test" },
      { role: "technician", name: "Динара Касымова", email: "technician2@altyn-holod.test" },
    ],
    templates: DEMO_CHECKLIST_TEMPLATES,
  },
];

export type PasswordSource = {
  /** True when passwords are random and must be shown to the developer once. */
  readonly generated: boolean;
  passwordFor(email: string): string;
};

const MIN_SHARED_PASSWORD_LENGTH = 12;

/**
 * With `sharedPassword` (from SEED_PASSWORD) every seed user gets that password.
 * Without it, each user gets its own random password (16 URL-safe characters).
 */
export function createPasswordSource(sharedPassword: string | undefined): PasswordSource {
  if (sharedPassword !== undefined && sharedPassword !== "") {
    if (sharedPassword.length < MIN_SHARED_PASSWORD_LENGTH) {
      throw new Error(`SEED_PASSWORD must be at least ${MIN_SHARED_PASSWORD_LENGTH} characters long`);
    }
    return { generated: false, passwordFor: () => sharedPassword };
  }
  const issued = new Map<string, string>();
  return {
    generated: true,
    passwordFor(email) {
      let password = issued.get(email);
      if (!password) {
        password = randomBytes(12).toString("base64url");
        issued.set(email, password);
      }
      return password;
    },
  };
}

export type SeedReportRow = {
  organization: string;
  role: Role;
  email: string;
  status: "created" | "exists";
  /** Only set for newly created users when passwords were generated. */
  password?: string;
};

/**
 * Idempotent: an existing user (matched by email) is left untouched, including its password.
 * An organization is matched through its users, so re-running never duplicates it.
 */
export async function seedDemoData(
  db: PrismaClient,
  passwords: PasswordSource,
  specs: SeedOrganizationSpec[] = DEMO_ORGANIZATIONS,
  // Injectable so that test suites that only need users to exist do not pay for scrypt on every test.
  hash: (password: string) => Promise<string> = hashPassword,
): Promise<SeedReportRow[]> {
  const report: SeedReportRow[] = [];

  for (const spec of specs) {
    const existing = await db.user.findMany({
      where: { email: { in: spec.users.map((u) => u.email) } },
      select: { email: true, organization: { select: { id: true, name: true } } },
    });
    // Existing users must all belong to one organization, and it must be the one this spec describes.
    for (const found of existing) {
      if (found.organization.name !== spec.name) {
        throw new Error(
          `${found.email} belongs to a different organization ("${found.organization.name}"), expected "${spec.name}"`,
        );
      }
    }
    const organizationIds = new Set(existing.map((u) => u.organization.id));
    if (organizationIds.size > 1) {
      throw new Error(`Users of "${spec.name}" are spread across different organizations`);
    }
    const organizationId =
      existing[0]?.organization.id ?? (await db.organization.create({ data: { name: spec.name, isDemo: true } })).id;

    // A template is matched by name within the organization; an existing one is left as it is.
    for (const template of spec.templates ?? []) {
      const parsed = checklistTemplateInput.parse(template);
      await db.checklistTemplate.upsert({
        where: { organizationId_name: { organizationId, name: parsed.name } },
        update: {},
        create: { organizationId, name: parsed.name, items: parsed.items, minPhotos: parsed.minPhotos },
      });
    }

    for (const user of spec.users) {
      const found = await db.user.findUnique({ where: { email: user.email } });
      if (found) {
        report.push({ organization: spec.name, role: user.role, email: user.email, status: "exists" });
        continue;
      }
      const password = passwords.passwordFor(user.email);
      await db.user.create({
        data: {
          organizationId,
          email: user.email,
          name: user.name,
          role: user.role,
          passwordHash: await hash(password),
        },
      });
      report.push({
        organization: spec.name,
        role: user.role,
        email: user.email,
        status: "created",
        ...(passwords.generated ? { password } : {}),
      });
    }
  }
  return report;
}
