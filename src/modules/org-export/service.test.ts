import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CSV_BOM, parseCsv } from "@/platform/csv";
import { db } from "@/platform/db";
import { LocalDiskStorage, setStorage } from "@/platform/storage";
import { seedDemoWorlds } from "@/seed/demo-world";
import { seedDemoWorld as seedDemoUsers } from "../../../tests/helpers";
import { exportOrganization } from "./service";

let root: string;
let out: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "serviceops-export-"));
  out = path.join(root, "out");
  setStorage(new LocalDiskStorage(path.join(root, "uploads")));
});
afterEach(async () => {
  setStorage(null);
  await rm(root, { recursive: true, force: true });
});

const A = "Север Климат";
const B = "Алтын Холод";

async function seed() {
  const users = await seedDemoUsers();
  await seedDemoWorlds(db);
  return users;
}
const read = (name: string) => readFile(path.join(out, name), "utf8");
const table = async (name: string) => parseCsv((await read(name)).slice(1), ";");

describe("exportOrganization", () => {
  it("writes the organization's records, with the same counts as the database", async () => {
    await seed();
    const org = await db.organization.findFirstOrThrow({ where: { name: A } });
    const manifest = await exportOrganization({ organization: A, outDir: out });
    const where = { organizationId: org.id };
    const expected = {
      customers: await db.customer.count({ where }),
      locations: await db.location.count({ where }),
      assets: await db.asset.count({ where }),
      work_orders: await db.workOrder.count({ where }),
      users: await db.user.count({ where }),
      audit_log: await db.auditLog.count({ where }),
      photos: await db.attachment.count({ where }),
    };
    for (const [name, count] of Object.entries(expected)) {
      expect(count, name).toBeGreaterThan(0);
      expect(manifest.counts[name], name).toBe(count);
      // The file really has that many data rows.
      expect((await table(`${name}.csv`)).length - 1, name).toBe(count);
    }
    expect(manifest.counts["photo_files"]).toBe(expected.photos);
    expect(manifest.organization).toEqual({ id: org.id, name: A });
    expect(manifest.version).toBe(1);
    expect(manifest.missingPhotos).toEqual([]);
    // One checklist row per item of every checklist.
    const results = await db.checklistResult.findMany({ where });
    const items = results.reduce((sum, r) => sum + (r.itemsSnapshot as unknown[]).length, 0);
    expect((await table("checklist_results.csv")).length - 1).toBe(items);
  });

  it("opens in Russian Excel as it is: UTF-8 with a BOM, ';' as the separator, CRLF", async () => {
    await seed();
    await exportOrganization({ organization: A, outDir: out });
    const raw = await readFile(path.join(out, "customers.csv"));
    expect([...raw.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = raw.toString("utf8");
    expect(text.startsWith(CSV_BOM)).toBe(true);
    expect(text.split("\r\n")[0]).toBe(`${CSV_BOM}id;name;contact_name;phone;email;notes;archived_at;created_at`);
    expect(text.endsWith("\r\n")).toBe(true);
    expect(text).toContain("Логистический центр «Степь-Логистик»");
  });

  it("never lets another organization's data into the files", async () => {
    const { orgB } = await seed();
    await exportOrganization({ organization: A, outDir: out });
    const other = await db.organization.findFirstOrThrow({ where: { name: B } });
    const all = (
      await Promise.all((await readdir(out)).filter((f) => /\.(csv|json)$/.test(f)).map((f) => read(f)))
    ).join("\n");
    // Its name, its users, and every id and name of its rows.
    expect(all).not.toContain(B);
    for (const user of orgB.users) expect(all).not.toContain(user.email);
    expect(all).not.toContain(other.id);
    for (const table of [
      await db.customer.findMany({ where: { organizationId: other.id } }),
      await db.location.findMany({ where: { organizationId: other.id } }),
      await db.asset.findMany({ where: { organizationId: other.id } }),
      await db.workOrder.findMany({ where: { organizationId: other.id } }),
      await db.attachment.findMany({ where: { organizationId: other.id } }),
      await db.auditLog.findMany({ where: { organizationId: other.id } }),
    ]) {
      expect(table.length).toBeGreaterThan(0);
      for (const row of table) expect(all).not.toContain(row.id);
    }
    // And no photo file of the other organization.
    const otherPhotos = await db.attachment.findMany({ where: { organizationId: other.id } });
    const files = await readdir(path.join(out, "photos"));
    for (const photo of otherPhotos) expect(files.some((f) => f.startsWith(photo.id))).toBe(false);
  });

  it("exports the other organization on its own, too", async () => {
    await seed();
    const manifest = await exportOrganization({ organization: B, outDir: out });
    const org = await db.organization.findFirstOrThrow({ where: { name: B } });
    expect(manifest.counts["work_orders"]).toBe(await db.workOrder.count({ where: { organizationId: org.id } }));
    expect(await read("users.csv")).not.toContain("sever-klimat.test");
  });

  it("puts every photo file in place, with the checksum of its bytes", async () => {
    await seed();
    const org = await db.organization.findFirstOrThrow({ where: { name: A } });
    const manifest = await exportOrganization({ organization: A, outDir: out });
    const photos = await db.attachment.findMany({ where: { organizationId: org.id } });
    const storage = new LocalDiskStorage(path.join(root, "uploads"));
    const listed = (await table("photos.csv")).slice(1);
    expect(listed).toHaveLength(photos.length);
    for (const photo of photos) {
      const file = (await readdir(path.join(out, "photos"))).find((f) => f.startsWith(photo.id));
      expect(file, photo.id).toBeDefined();
      const bytes = await readFile(path.join(out, "photos", file!));
      expect(Buffer.compare(bytes, Buffer.from(await storage.get(photo.storageKey)))).toBe(0);
      const entry = manifest.files.find((f) => f.path === `photos/${file}`);
      expect(entry).toMatchObject({ bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    }
  });

  it("lists a checksum of every file in the manifest, and they are right", async () => {
    await seed();
    await exportOrganization({ organization: A, outDir: out });
    const manifest = JSON.parse(await read("manifest.json")) as {
      files: { path: string; bytes: number; sha256: string; rows?: number }[];
    };
    expect(manifest.files.length).toBeGreaterThan(8);
    for (const entry of manifest.files) {
      const bytes = await readFile(path.join(out, entry.path));
      expect(bytes.length, entry.path).toBe(entry.bytes);
      expect(createHash("sha256").update(bytes).digest("hex"), entry.path).toBe(entry.sha256);
    }
    const onDisk = [
      ...(await readdir(out)).filter((f) => f !== "photos" && f !== "manifest.json"),
      ...(await readdir(path.join(out, "photos"))).map((f) => `photos/${f}`),
    ];
    expect(manifest.files.map((f) => f.path).sort()).toEqual(onDisk.sort());
  });

  it("writes no password, hash, session token, QR token or report token", async () => {
    await seed();
    const org = await db.organization.findFirstOrThrow({ where: { name: A } });
    await exportOrganization({ organization: A, outDir: out });
    const all = (
      await Promise.all((await readdir(out)).filter((f) => /\.(csv|json)$/.test(f)).map((f) => read(f)))
    ).join("\n");
    for (const user of await db.user.findMany({ where: { organizationId: org.id } }))
      expect(all).not.toContain(user.passwordHash);
    for (const asset of await db.asset.findMany({ where: { organizationId: org.id } }))
      expect(all).not.toContain(asset.qrToken);
    for (const report of await db.report.findMany({ where: { organizationId: org.id } }))
      expect(all).not.toContain(report.publicToken);
    for (const session of await db.session.findMany({ where: { organizationId: org.id } }))
      expect(all).not.toContain(session.id);
    // And no column that could hold one.
    for (const name of await readdir(out)) {
      if (!name.endsWith(".csv")) continue;
      const header = (await table(name))[0]!;
      for (const column of header)
        expect(column, `${name}: ${column}`).not.toMatch(/pass(word)?|hash|token|secret|cookie/i);
    }
  });

  it("neutralizes a formula in a customer's name, so a spreadsheet will not run it", async () => {
    await seed();
    const org = await db.organization.findFirstOrThrow({ where: { name: A } });
    await db.customer.create({
      data: {
        organizationId: org.id,
        name: '=HYPERLINK("http://evil.example";"x")',
        phone: "+7 700 000 00 00",
        notes: "-2+3",
      },
    });
    await exportOrganization({ organization: A, outDir: out });
    const rows = await table("customers.csv");
    const evil = rows.find((r) => r[1]!.includes("evil.example"))!;
    expect(evil[1]).toBe(`'=HYPERLINK("http://evil.example";"x")`);
    expect(evil[3]).toBe("'+7 700 000 00 00");
    expect(evil[5]).toBe("'-2+3");
    expect(rows.every((r) => !/^[=+\-@]/.test(r[1]!))).toBe(true);
  });

  it("reports photos whose file is missing from the storage instead of failing", async () => {
    await seed();
    const org = await db.organization.findFirstOrThrow({ where: { name: A } });
    const [photo] = await db.attachment.findMany({ where: { organizationId: org.id }, take: 1 });
    await new LocalDiskStorage(path.join(root, "uploads")).delete(photo!.storageKey);
    const manifest = await exportOrganization({ organization: A, outDir: out });
    expect(manifest.missingPhotos).toEqual([
      `photos/${photo!.id}.${photo!.contentType === "image/png" ? "png" : "jpg"}`,
    ]);
    expect(manifest.counts["photos"]).toBe(await db.attachment.count({ where: { organizationId: org.id } }));
  });

  it("refuses an unknown name (no fuzzy match), an ambiguous name, empty parameters and a directory that is not empty", async () => {
    await seed();
    for (const name of ["Север", "север климат", "Север Климат ", "Алтын"]) {
      const result = await exportOrganization({ organization: name, outDir: out }).then(
        () => "ok",
        (e: { code?: string }) => e.code,
      );
      // Trailing spaces are trimmed by the schema; everything else must match exactly.
      expect(result, name).toBe(name.trim() === A ? "ok" : "organization_not_found");
      await rm(out, { recursive: true, force: true });
    }
    await expect(exportOrganization({ organization: "", outDir: out })).rejects.toMatchObject({ status: 400 });
    await expect(exportOrganization({ organization: A, outDir: "" })).rejects.toMatchObject({ status: 400 });
    await expect(exportOrganization({ organization: A, outDir: out })).resolves.toBeDefined();
    await expect(exportOrganization({ organization: A, outDir: out })).rejects.toMatchObject({
      code: "out_dir_not_empty",
    });
    await db.organization.create({ data: { name: "Twin" } });
    await db.organization.create({ data: { name: "Twin" } });
    await expect(exportOrganization({ organization: "Twin", outDir: path.join(root, "twin") })).rejects.toMatchObject({
      code: "ambiguous_organization",
    });
  });
});
