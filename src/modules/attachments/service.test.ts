import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/platform/auth-context";
import { db } from "@/platform/db";
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/platform/errors";
import { photoNotFoundResponse, photoResponse } from "@/platform/photo-response";
import { LocalDiskStorage, setStorage, type Storage } from "@/platform/storage";
import { GET as publicPhotoRoute } from "@/app/r/[token]/photos/[id]/route";
import { createCustomer } from "@/modules/customers";
import { createLocation } from "@/modules/locations";
import { getPublicReport, getPublicReportPhoto, listReports, revokeReport } from "@/modules/reports";
import { assignWorkOrder, completeWorkOrder, createWorkOrder, startWorkOrder } from "@/modules/work-orders";
import { saveChecklistAnswers } from "@/modules/checklists";
import { collide, contextFor, dropFailureTriggers, installFailureTrigger, seedDemoWorld } from "../../../tests/helpers";
import { MAX_ATTACHMENTS_PER_ORGANIZATION, MAX_PHOTO_BYTES, MAX_PHOTOS_PER_WORK_ORDER } from "./schema";
import {
  countPhotos,
  deletePhoto,
  getPhotoFile,
  listPhotos,
  readPhotoFile,
  reportPhotos,
  uploadPhoto,
} from "./service";

let adminA: AuthContext;
let dispatcherA: AuthContext;
let tech1: AuthContext;
let tech2: AuthContext;
let adminB: AuthContext;
let dispatcherB: AuthContext;
let techB: AuthContext;
let locationA: string;
let locationB: string;
let root: string;
let storage: LocalDiskStorage;

const JPEG = (extra = 16) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(extra, 7)]);
const PNG = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 9)]);
const TEXT = () => Buffer.from("this is plain text pretending to be a photo");

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "serviceops-photos-"));
  storage = new LocalDiskStorage(root);
  setStorage(storage);
  const world = await seedDemoWorld();
  adminA = await contextFor(world.email(world.orgA, "admin"));
  dispatcherA = await contextFor(world.email(world.orgA, "dispatcher"));
  const [t1, t2] = world.orgA.users.filter((u) => u.role === "technician");
  tech1 = await contextFor(t1!.email);
  tech2 = await contextFor(t2!.email);
  adminB = await contextFor(world.email(world.orgB, "admin"));
  dispatcherB = await contextFor(world.email(world.orgB, "dispatcher"));
  techB = await contextFor(world.orgB.users.find((u) => u.role === "technician")!.email);
  const customerA = (await createCustomer(adminA, { name: "Сеть A" })).id;
  const customerB = (await createCustomer(adminB, { name: "Сеть B" })).id;
  locationA = (await createLocation(adminA, { customerId: customerA, name: "Магазин A1", address: "г. Алматы, 1" })).id;
  locationB = (await createLocation(adminB, { customerId: customerB, name: "Магазин B1", address: "г. Астана, 5" })).id;
});

afterEach(async () => {
  await dropFailureTriggers();
  setStorage(null);
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const toAssigned = async (tech: AuthContext = tech1, checklistTemplateId: string | null = null) => {
  const order = await createWorkOrder(adminA, {
    locationId: locationA,
    title: "Не держит температуру",
    checklistTemplateId,
  });
  await assignWorkOrder(dispatcherA, order.id, { assigneeId: tech.userId });
  return order;
};
const toStarted = async (tech: AuthContext = tech1, checklistTemplateId: string | null = null) => {
  const order = await toAssigned(tech, checklistTemplateId);
  await startWorkOrder(tech, order.id);
  return order;
};
const upload = (orderId: string, ctx: AuthContext = tech1, bytes: Uint8Array = JPEG(), extra = {}) =>
  uploadPhoto(ctx, orderId, { bytes, ...extra });
const rejection = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );
const storedFiles = async () =>
  (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
const auditOf = (id: string) => db.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } });
const tokenOf = async (orderId: string) => (await listReports(dispatcherA, orderId))[0]!.url!.split("/r/")[1]!;
const complete = (orderId: string, ctx: AuthContext = tech1) =>
  completeWorkOrder(ctx, orderId, { summary: "Работа выполнена полностью" });

describe("uploadPhoto", () => {
  it("stores the file under {orgId}/{yyyy}/{uuid}, writes the row and an audit record without the file", async () => {
    const order = await toStarted();
    const bytes = JPEG(100);
    const photo = await upload(order.id, tech1, bytes, { caption: " Шильдик " });

    expect(photo).toMatchObject({ contentType: "image/jpeg", sizeBytes: bytes.length, caption: "Шильдик" });
    const row = await db.attachment.findUniqueOrThrow({ where: { id: photo.id } });
    expect(row.storageKey).toMatch(new RegExp(`^${tech1.organizationId}/\\d{4}/[0-9a-f-]{36}$`));
    expect(row).toMatchObject({
      organizationId: tech1.organizationId,
      workOrderId: order.id,
      uploadedById: tech1.userId,
    });
    expect(Buffer.from(await storage.get(row.storageKey)).equals(bytes)).toBe(true);

    const audit = (await auditOf(order.id)).filter((entry) => entry.action === "photo_upload");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: tech1.userId, entityType: "work_order", before: null });
    expect(audit[0]!.after).toEqual({
      photoId: photo.id,
      contentType: "image/jpeg",
      sizeBytes: bytes.length,
      photoCount: 1,
    });
    expect(JSON.stringify(audit[0])).not.toContain("IMG_0001");
  });

  it("decides the type from the bytes alone: text pretending to be a photo is refused, a PNG is a PNG", async () => {
    const order = await toStarted();
    const fake = await rejection(upload(order.id, tech1, TEXT()));
    expect(fake).toBeInstanceOf(AppError);
    expect(fake).toMatchObject({ status: 415, code: "unsupported_file_type" });
    expect(await storedFiles()).toEqual([]);
    expect(await db.attachment.count()).toBe(0);

    const png = await upload(order.id, tech1, PNG());
    expect(png.contentType).toBe("image/png");
  });

  it("refuses an empty file and a file over 10 MB (exactly 10 MB is fine), leaving nothing behind", async () => {
    const order = await toStarted();
    expect(await rejection(upload(order.id, tech1, new Uint8Array()))).toBeInstanceOf(ValidationError);
    const tooBig = Buffer.concat([JPEG(), Buffer.alloc(MAX_PHOTO_BYTES)]);
    expect(await rejection(upload(order.id, tech1, tooBig))).toMatchObject({ status: 413, code: "file_too_large" });
    expect(await storedFiles()).toEqual([]);

    const exactly = Buffer.concat([JPEG(0), Buffer.alloc(MAX_PHOTO_BYTES - 4)]);
    expect(exactly.length).toBe(MAX_PHOTO_BYTES);
    await expect(upload(order.id, tech1, exactly)).resolves.toBeDefined();
  });

  it("allows 20 photos per work order and refuses the 21st with 409", async () => {
    const order = await toStarted();
    for (let i = 0; i < MAX_PHOTOS_PER_WORK_ORDER; i++) {
      await db.attachment.create({
        data: {
          organizationId: tech1.organizationId,
          workOrderId: order.id,
          uploadedById: tech1.userId,
          storageKey: `${tech1.organizationId}/2026/00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          contentType: "image/jpeg",
          sizeBytes: 20,
        },
      });
    }
    const error = await rejection(upload(order.id));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ code: "photo_limit_reached" });
    expect(await storedFiles()).toEqual([]);
    expect(await db.attachment.count()).toBe(MAX_PHOTOS_PER_WORK_ORDER);
  });

  it("two uploads racing for the last place: one wins, the other is refused and its file removed", async () => {
    const order = await toStarted();
    for (let i = 0; i < MAX_PHOTOS_PER_WORK_ORDER - 1; i++) {
      await db.attachment.create({
        data: {
          organizationId: tech1.organizationId,
          workOrderId: order.id,
          uploadedById: tech1.userId,
          storageKey: `${tech1.organizationId}/2026/00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          contentType: "image/jpeg",
          sizeBytes: 20,
        },
      });
    }
    const results = await collide(
      order.id,
      () => upload(order.id),
      () => upload(order.id),
    );
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await db.attachment.count()).toBe(MAX_PHOTOS_PER_WORK_ORDER);
    expect(await storedFiles()).toHaveLength(1);
  });

  it("names the stored file by its key alone: {orgId}/{year}/{uuid}, nothing the client sent is in the path", async () => {
    const order = await toStarted();
    const photo = await upload(order.id, tech1, JPEG(), { caption: "../../../../etc/passwd" });
    const row = await db.attachment.findUniqueOrThrow({ where: { id: photo.id } });
    expect(row.storageKey).toMatch(new RegExp(`^${tech1.organizationId}/\\d{4}/[0-9a-f-]{36}$`));
    expect(row.storageKey).not.toContain("passwd");
    // The one file on disk is named by its uuid and sits below {orgId}/{year}.
    expect(await storedFiles()).toEqual([row.storageKey.split("/")[2]]);
  });

  it("cleans the caption and refuses one over 200 characters", async () => {
    const order = await toStarted();
    const photo = await upload(order.id, tech1, JPEG(), { caption: "Утечка‮\n у <b>вентиля</b>" });
    expect(photo.caption).toBe("Утечка у <b>вентиля</b>"); // markup is plain text here, escaped when rendered
    expect(await rejection(upload(order.id, tech1, JPEG(), { caption: "я".repeat(201) }))).toBeInstanceOf(
      ValidationError,
    );
  });

  it("is for the assigned technician only: other roles are forbidden, other technicians and organizations get 404", async () => {
    const order = await toStarted();
    for (const ctx of [adminA, dispatcherA, adminB, dispatcherB]) {
      expect(await rejection(upload(order.id, ctx))).toBeInstanceOf(ForbiddenError);
    }
    const missing = await rejection(upload("0198a2f0-1111-7222-8333-444455556666"));
    for (const ctx of [tech2, techB]) {
      const error = await rejection(upload(order.id, ctx));
      expect(error).toBeInstanceOf(NotFoundError);
      expect(error).toEqual(missing); // indistinguishable from a work order that does not exist
    }
    expect(await storedFiles()).toEqual([]);
    expect(await db.attachment.count()).toBe(0);
  });

  it("only while the work is in progress: not when assigned, not after completion", async () => {
    const assigned = await toAssigned();
    expect(await rejection(upload(assigned.id))).toMatchObject({ code: "invalid_status_transition" });
    await startWorkOrder(tech1, assigned.id);
    await upload(assigned.id);
    await complete(assigned.id);
    expect(await rejection(upload(assigned.id))).toMatchObject({ code: "invalid_status_transition" });
    expect(await storedFiles()).toHaveLength(1);
    expect(await db.attachment.count()).toBe(1);
  });

  it("leaves neither a row nor a file when the database fails at commit", async () => {
    const order = await toStarted();
    await installFailureTrigger("commit", "attachment");
    expect(await rejection(upload(order.id))).not.toBeNull();
    expect(await db.attachment.count()).toBe(0);
    expect(await storedFiles()).toEqual([]);
  });

  it("leaves neither a row nor a file when the audit record cannot be written", async () => {
    const order = await toStarted();
    await installFailureTrigger("audit-insert", "asset", "photo_upload");
    expect(await rejection(upload(order.id))).not.toBeNull();
    expect(await db.attachment.count()).toBe(0);
    expect(await storedFiles()).toEqual([]);
    expect((await auditOf(order.id)).filter((entry) => entry.action === "photo_upload")).toHaveLength(0);
  });

  it("writes no row when the storage itself fails", async () => {
    const order = await toStarted();
    const broken: Storage = {
      put: () => Promise.reject(new Error("disk full")),
      get: () => Promise.reject(new Error("unused")),
      delete: () => Promise.resolve(),
    };
    setStorage(broken);
    await expect(upload(order.id)).rejects.toThrow("disk full");
    expect(await db.attachment.count()).toBe(0);
  });
});

describe("organization quota", () => {
  /** Fills the organization up to `count` photos on some other work order, straight in the database. */
  const fill = async (orgCtx: AuthContext, orderId: string, count: number) => {
    await db.attachment.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        organizationId: orgCtx.organizationId,
        workOrderId: orderId,
        uploadedById: orgCtx.userId,
        storageKey: `${orgCtx.organizationId}/2026/00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        contentType: "image/jpeg",
        sizeBytes: 20,
      })),
    });
  };

  it("refuses an upload with 409 once the organization holds 500 photos, and leaves no file", async () => {
    const full = await toStarted();
    await fill(tech1, full.id, MAX_ATTACHMENTS_PER_ORGANIZATION);
    const fresh = await toStarted(tech2);
    const error = await rejection(upload(fresh.id, tech2));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ code: "organization_quota_reached" });
    expect(await storedFiles()).toEqual([]);
    expect(await db.attachment.count()).toBe(MAX_ATTACHMENTS_PER_ORGANIZATION);
  });

  it("is per organization: another organization is not affected, and deleting a photo frees a place", async () => {
    const full = await toStarted();
    await fill(tech1, full.id, MAX_ATTACHMENTS_PER_ORGANIZATION - 1);
    const orderB = await createWorkOrder(adminB, { locationId: locationB, title: "Заявка B" });
    await assignWorkOrder(dispatcherB, orderB.id, { assigneeId: techB.userId });
    await startWorkOrder(techB, orderB.id);
    await expect(upload(orderB.id, techB)).resolves.toBeDefined();

    const last = await toStarted(tech2);
    const photo = await upload(last.id, tech2); // the 500th of organization A
    expect(await rejection(upload(last.id, tech2))).toMatchObject({ code: "organization_quota_reached" });
    await deletePhoto(tech2, last.id, photo.id);
    await expect(upload(last.id, tech2)).resolves.toBeDefined();
  });

  it("two uploads of different work orders racing for the last place: exactly one wins", async () => {
    const full = await toStarted();
    await fill(tech1, full.id, MAX_ATTACHMENTS_PER_ORGANIZATION - 1);
    const a = await toStarted(tech1);
    const b = await toStarted(tech2);
    const results = await Promise.allSettled([upload(a.id, tech1), upload(b.id, tech2)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await db.attachment.count({ where: { organizationId: tech1.organizationId } })).toBe(
      MAX_ATTACHMENTS_PER_ORGANIZATION,
    );
    expect(await storedFiles()).toHaveLength(1);
  });
});

describe("listPhotos and getPhotoFile", () => {
  it("admin and dispatcher see the photos of any work order of their organization, a technician only their own", async () => {
    const order = await toStarted();
    const photo = await upload(order.id);
    for (const ctx of [adminA, dispatcherA, tech1]) {
      expect((await listPhotos(ctx, order.id)).map((p) => p.id)).toEqual([photo.id]);
      const file = await getPhotoFile(ctx, order.id, photo.id);
      expect(file.contentType).toBe("image/jpeg");
      expect(Buffer.from(file.bytes).equals(JPEG())).toBe(true);
    }
  });

  it("answers the second technician of the same organization and other organizations with the same 404 as a missing photo", async () => {
    const order = await toStarted();
    const photo = await upload(order.id);
    const nothing = "0198a2f0-1111-7222-8333-444455556666";
    const missing = await rejection(getPhotoFile(adminA, order.id, nothing));
    expect(missing).toBeInstanceOf(NotFoundError);
    for (const ctx of [tech2, techB, adminB, dispatcherB]) {
      expect(await rejection(getPhotoFile(ctx, order.id, photo.id))).toEqual(missing);
      expect(await rejection(listPhotos(ctx, order.id))).toEqual(missing);
    }
  });

  it("does not hand out a photo through another work order's URL", async () => {
    const first = await toStarted();
    const second = await toStarted(tech2);
    const photo = await upload(first.id);
    expect(await rejection(getPhotoFile(adminA, second.id, photo.id))).toBeInstanceOf(NotFoundError);
    expect(await rejection(getPhotoFile(tech2, second.id, photo.id))).toBeInstanceOf(NotFoundError);
  });

  it("is a 404 when the file has vanished from the storage", async () => {
    const order = await toStarted();
    const photo = await upload(order.id);
    await storage.delete((await db.attachment.findUniqueOrThrow({ where: { id: photo.id } })).storageKey);
    expect(await rejection(getPhotoFile(adminA, order.id, photo.id))).toBeInstanceOf(NotFoundError);
  });

  it("rejects ids that are not ids with a 404", async () => {
    const order = await toStarted();
    expect(await rejection(getPhotoFile(adminA, order.id, "../../etc/passwd"))).toBeInstanceOf(NotFoundError);
    expect(await rejection(listPhotos(adminA, "nope"))).toBeInstanceOf(NotFoundError);
  });
});

describe("photo responses", () => {
  it("carry the detected type, nosniff and a private, uncached policy", async () => {
    const response = photoResponse({ bytes: PNG(), contentType: "image/png" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(Buffer.from(await response.arrayBuffer()).equals(PNG())).toBe(true);
  });
});

describe("deletePhoto", () => {
  it("removes the row and the file and writes an audit record without the file", async () => {
    const order = await toStarted();
    const photo = await upload(order.id, tech1, JPEG(), { caption: "secret-caption" });
    await deletePhoto(tech1, order.id, photo.id);
    expect(await db.attachment.count()).toBe(0);
    expect(await storedFiles()).toEqual([]);
    expect(await listPhotos(adminA, order.id)).toEqual([]);
    const audit = (await auditOf(order.id)).filter((entry) => entry.action === "photo_delete");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: tech1.userId, after: null });
    expect(audit[0]!.before).toMatchObject({ photoId: photo.id, photoCount: 1 });
    expect(JSON.stringify(audit[0])).not.toContain("secret-caption");
  });

  it("is for the assigned technician only: roles forbidden, other technician and other organization 404", async () => {
    const order = await toStarted();
    const photo = await upload(order.id);
    for (const ctx of [adminA, dispatcherA, adminB]) {
      expect(await rejection(deletePhoto(ctx, order.id, photo.id))).toBeInstanceOf(ForbiddenError);
    }
    for (const ctx of [tech2, techB]) {
      expect(await rejection(deletePhoto(ctx, order.id, photo.id))).toBeInstanceOf(NotFoundError);
    }
    expect(await db.attachment.count()).toBe(1);
    expect(await storedFiles()).toHaveLength(1);
  });

  it("is a 404 for a photo of another work order or one that does not exist", async () => {
    const first = await toStarted();
    const second = await toStarted(tech1);
    const photo = await upload(first.id);
    expect(await rejection(deletePhoto(tech1, second.id, photo.id))).toBeInstanceOf(NotFoundError);
    await deletePhoto(tech1, first.id, photo.id);
    expect(await rejection(deletePhoto(tech1, first.id, photo.id))).toBeInstanceOf(NotFoundError);
  });

  it("is forbidden after completion: the photo and its file stay", async () => {
    const order = await toStarted();
    const photo = await upload(order.id);
    await complete(order.id);
    expect(await rejection(deletePhoto(tech1, order.id, photo.id))).toMatchObject({
      code: "invalid_status_transition",
    });
    expect(await db.attachment.count()).toBe(1);
    expect(await storedFiles()).toHaveLength(1);
  });

  it("keeps the database deletion when the file cannot be removed: no link is left, an orphan file may remain", async () => {
    const order = await toStarted();
    const photo = await upload(order.id);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setStorage({
      put: (key, bytes) => storage.put(key, bytes),
      get: (key) => storage.get(key),
      delete: () => Promise.reject(new Error("file is locked")),
    });
    await expect(deletePhoto(tech1, order.id, photo.id)).resolves.toBeUndefined();
    expect(await db.attachment.count()).toBe(0);
    expect(await listPhotos(adminA, order.id)).toEqual([]);
    expect(await storedFiles()).toHaveLength(1); // the orphan (recorded as debt)
    expect(log).toHaveBeenCalled();
  });

  it("rolls back when the audit record cannot be written: row and file stay", async () => {
    const order = await toStarted();
    const photo = await upload(order.id);
    await installFailureTrigger("audit-insert", "asset", "photo_delete");
    expect(await rejection(deletePhoto(tech1, order.id, photo.id))).not.toBeNull();
    expect(await db.attachment.count()).toBe(1);
    expect(await storedFiles()).toHaveLength(1);
  });
});

describe("isolation of the module's functions between organizations", () => {
  it("countPhotos, reportPhotos and readPhotoFile see nothing of another organization", async () => {
    const order = await toStarted();
    const photo = await upload(order.id);
    expect(await db.$transaction((tx) => countPhotos(tx, adminA, order.id))).toBe(1);
    expect(await db.$transaction((tx) => countPhotos(tx, adminB, order.id))).toBe(0);
    expect(await db.$transaction((tx) => reportPhotos(tx, adminB, order.id))).toEqual([]);
    expect((await db.$transaction((tx) => reportPhotos(tx, adminA, order.id))).map((p) => p.id)).toEqual([photo.id]);
    expect(await rejection(readPhotoFile(adminB.organizationId, order.id, photo.id))).toBeInstanceOf(NotFoundError);
    await expect(readPhotoFile(adminA.organizationId, order.id, photo.id)).resolves.toBeDefined();
  });

  it("an organization B work order's photos are invisible to organization A and the other way round", async () => {
    const orderB = await createWorkOrder(adminB, { locationId: locationB, title: "Заявка B" });
    await assignWorkOrder(dispatcherB, orderB.id, { assigneeId: techB.userId });
    await startWorkOrder(techB, orderB.id);
    const photoB = await upload(orderB.id, techB);
    expect(await rejection(getPhotoFile(adminA, orderB.id, photoB.id))).toBeInstanceOf(NotFoundError);
    expect(await rejection(listPhotos(dispatcherA, orderB.id))).toBeInstanceOf(NotFoundError);
    expect(await rejection(deletePhoto(tech1, orderB.id, photoB.id))).toBeInstanceOf(NotFoundError);
    expect(await rejection(upload(orderB.id, tech1))).toBeInstanceOf(NotFoundError);
    expect((await getPhotoFile(adminB, orderB.id, photoB.id)).contentType).toBe("image/jpeg");
  });
});

describe("minimum photos of the checklist", () => {
  const template = (minPhotos: number) =>
    db.checklistTemplate
      .create({
        data: {
          organizationId: adminA.organizationId,
          name: `Шаблон с фото ${minPhotos}`,
          minPhotos,
          items: [{ id: "ok", label: "Всё в порядке", type: "check", required: true }],
        },
      })
      .then((row) => row.id);

  it("blocks completion with 409 and the numbers 'needed / uploaded' until enough photos are there", async () => {
    const order = await toStarted(tech1, await template(2));
    await saveChecklistAnswers(tech1, order.id, { ok: true });

    const none = await rejection(complete(order.id));
    expect(none).toBeInstanceOf(ConflictError);
    expect(none).toMatchObject({ code: "photos_missing", fields: { needed: ["2"], uploaded: ["0"] } });
    await upload(order.id);
    expect(await rejection(complete(order.id))).toMatchObject({
      code: "photos_missing",
      fields: { needed: ["2"], uploaded: ["1"] },
    });
    expect((await db.workOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("in_progress");
    expect(await db.report.count({ where: { workOrderId: order.id } })).toBe(0);

    await upload(order.id);
    await expect(complete(order.id)).resolves.toMatchObject({ status: "completed" });
  });

  it("reports missing items and missing photos together", async () => {
    const order = await toStarted(tech1, await template(1));
    expect(await rejection(complete(order.id))).toMatchObject({
      code: "checklist_incomplete",
      fields: { missing: ["ok"], needed: ["1"], uploaded: ["0"] },
    });
  });

  it("counts the photos of this work order only, and a deleted photo no longer counts", async () => {
    const order = await toStarted(tech1, await template(1));
    const other = await toStarted(tech2);
    await upload(other.id, tech2);
    await saveChecklistAnswers(tech1, order.id, { ok: true });
    expect(await rejection(complete(order.id))).toMatchObject({ code: "photos_missing" });
    const photo = await upload(order.id);
    await deletePhoto(tech1, order.id, photo.id);
    expect(await rejection(complete(order.id))).toMatchObject({ code: "photos_missing" });
  });

  it("is frozen with the checklist: changing the template later changes nothing, and 0 requires no photos", async () => {
    const id = await template(2);
    const order = await toStarted(tech1, id);
    await db.checklistTemplate.update({ where: { id }, data: { minPhotos: 0 } });
    expect((await db.checklistResult.findUniqueOrThrow({ where: { workOrderId: order.id } })).minPhotos).toBe(2);
    await saveChecklistAnswers(tech1, order.id, { ok: true });
    expect(await rejection(complete(order.id))).toMatchObject({ code: "photos_missing" });

    const free = await toStarted(tech2, await template(0));
    await saveChecklistAnswers(tech2, free.id, { ok: true });
    await expect(complete(free.id, tech2)).resolves.toMatchObject({ status: "completed" });
  });

  it("a work order without a checklist needs no photos", async () => {
    const order = await toStarted();
    await expect(complete(order.id)).resolves.toMatchObject({ status: "completed" });
  });
});

describe("photos in the report and on the public page", () => {
  const completedWithPhotos = async () => {
    const order = await toStarted();
    const first = await upload(order.id, tech1, JPEG(20), { caption: "Шильдик" });
    const second = await upload(order.id, tech1, PNG());
    await complete(order.id);
    return { order, first, second, token: await tokenOf(order.id) };
  };
  const publicGet = (token: string, id: string) =>
    publicPhotoRoute(new Request(`http://localhost/r/${token}/photos/${id}`), {
      params: Promise.resolve({ token, id }),
    });

  it("the snapshot lists the photo ids and captions in upload order", async () => {
    const { first, second, token } = await completedWithPhotos();
    expect((await getPublicReport(token)).photos).toEqual([
      { id: first.id, caption: "Шильдик" },
      { id: second.id, caption: null },
    ]);
  });

  it("the public route serves a photo of the snapshot with the safe headers, no sign-in", async () => {
    const { first, second, token } = await completedWithPhotos();
    const response = await publicGet(token, first.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await response.arrayBuffer()).equals(JPEG(20))).toBe(true);
    expect((await publicGet(token, second.id)).headers.get("content-type")).toBe("image/png");
    expect((await getPublicReportPhoto(token, first.id)).contentType).toBe("image/jpeg");
  });

  it("a revoked token, an unknown token, a foreign id and a photo outside the snapshot are the same 404", async () => {
    const { order, first, token } = await completedWithPhotos();

    // A photo of the same work order that was added after the snapshot was taken (not listed in it).
    const late = await db.attachment.create({
      data: {
        organizationId: tech1.organizationId,
        workOrderId: order.id,
        uploadedById: tech1.userId,
        storageKey: `${tech1.organizationId}/2026/00000000-0000-4000-8000-000000000099`,
        contentType: "image/jpeg",
        sizeBytes: 20,
      },
    });
    await storage.put(late.storageKey, JPEG());
    // A photo of another work order (and another organization).
    const otherOrder = await toStarted(tech2);
    const otherPhoto = await upload(otherOrder.id, tech2);
    const orderB = await createWorkOrder(adminB, { locationId: locationB, title: "Заявка B" });
    await assignWorkOrder(dispatcherB, orderB.id, { assigneeId: techB.userId });
    await startWorkOrder(techB, orderB.id);
    const photoB = await upload(orderB.id, techB);

    const probes = [
      [token, late.id], // not in the snapshot
      [token, otherPhoto.id], // another work order, same organization
      [token, photoB.id], // another organization
      [token, "0198a2f0-1111-7222-8333-444455556666"], // does not exist
      [token, "../../etc/passwd"],
      [token, "not-an-id"],
      ["A".repeat(43), first.id], // unknown token
      ["short", first.id],
      ["", first.id],
    ] as const;
    const answer = async (token: string, id: string) => {
      const response = await publicGet(token, id);
      return { status: response.status, type: response.headers.get("content-type"), body: await response.text() };
    };
    const expected = { status: 404, type: "text/plain; charset=utf-8", body: "Not found" };
    for (const [probeToken, id] of probes)
      expect(await answer(probeToken, id), `${probeToken}/${id}`).toEqual(expected);

    // A revoked token: the very photo that was served before is now the same 404.
    expect((await publicGet(token, first.id)).status).toBe(200);
    await revokeReport(dispatcherA, order.id);
    expect(await answer(token, first.id)).toEqual(expected);
    expect(await rejection(getPublicReportPhoto(token, first.id))).toBeInstanceOf(NotFoundError);
    expect(photoNotFoundResponse().status).toBe(404);
  });

  it("a report made before photos existed has no photo list and serves no photo", async () => {
    const { order, first, token } = await completedWithPhotos();
    const row = await db.report.findFirstOrThrow({ where: { workOrderId: order.id } });
    const legacy = { ...(row.snapshot as Record<string, unknown>) };
    delete legacy["photos"];
    await db.report.update({ where: { id: row.id }, data: { snapshot: legacy as object } });
    expect((await getPublicReport(token)).photos).toBeUndefined();
    expect(await rejection(getPublicReportPhoto(token, first.id))).toBeInstanceOf(NotFoundError);
  });

  it("the audit trail of a work order shows upload, delete and completion, in order, without any file content", async () => {
    const order = await toStarted();
    const a = await upload(order.id, tech1, JPEG(), { caption: "private-caption" });
    await upload(order.id);
    await deletePhoto(tech1, order.id, a.id);
    await complete(order.id);
    const actions = (await auditOf(order.id)).map((entry) => entry.action);
    expect(actions.filter((action) => action.startsWith("photo_"))).toEqual([
      "photo_upload",
      "photo_upload",
      "photo_delete",
    ]);
    expect(actions.indexOf("complete")).toBeGreaterThan(actions.lastIndexOf("photo_delete"));
    expect(JSON.stringify(await auditOf(order.id))).not.toContain("private-caption");
  });
});
