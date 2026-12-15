import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isValidStorageKey, LocalDiskStorage, newStorageKey, StorageKeyNotFoundError } from "./storage";

const ORG = "0198a2f0-1111-7222-8333-444455556666";
let root: string;
let storage: LocalDiskStorage;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "serviceops-storage-"));
  storage = new LocalDiskStorage(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const files = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);

describe("storage keys", () => {
  it("are {organizationId}/{yyyy}/{uuid} and nothing else", () => {
    const key = newStorageKey(ORG, new Date("2026-12-14T10:00:00Z"));
    expect(key).toMatch(new RegExp(`^${ORG}/2026/[0-9a-f-]{36}$`));
    expect(newStorageKey(ORG)).not.toBe(newStorageKey(ORG));
    expect(() => newStorageKey("../../etc")).toThrow();
  });

  it("refuse every other shape", () => {
    for (const bad of [
      "",
      "../x",
      "/etc/passwd",
      `${ORG}/2026/../../x`,
      `${ORG}/2026/photo.jpg`,
      `${ORG}/26/${ORG}`,
      `${ORG}/2026/${ORG}/extra`,
      `${ORG}\\2026\\${ORG}`,
      `${ORG}/2026/${ORG}\n`,
    ]) {
      expect(isValidStorageKey(bad), bad).toBe(false);
    }
  });
});

describe("LocalDiskStorage", () => {
  it("stores, returns and deletes bytes under the key", async () => {
    const key = newStorageKey(ORG);
    await storage.put(key, Uint8Array.from([1, 2, 3]));
    expect([...(await storage.get(key))]).toEqual([1, 2, 3]);
    expect(await files(root)).toEqual([key.split("/")[2]]); // no temporary file is left
    await storage.delete(key);
    await expect(storage.get(key)).rejects.toBeInstanceOf(StorageKeyNotFoundError);
    await expect(storage.delete(key)).resolves.toBeUndefined(); // deleting a missing file is fine
  });

  it("never touches anything outside its root, whatever key it is given", async () => {
    for (const bad of ["../escape", `${ORG}/2026/../../escape`, "/tmp/escape", "C:\\escape"]) {
      await expect(storage.put(bad, Uint8Array.from([1]))).rejects.toThrow("invalid storage key");
      await expect(storage.get(bad)).rejects.toThrow("invalid storage key");
      await expect(storage.delete(bad)).rejects.toThrow("invalid storage key");
    }
    // Look at the places an escape would have written to, not at the whole parent directory: on a shared machine (CI)
    // /tmp holds directories this user may not read, and scanning them fails the test for the wrong reason.
    for (const outside of [path.join(path.dirname(root), "escape"), path.join(root, "..", "escape"), "/tmp/escape"]) {
      await expect(access(outside), outside).rejects.toThrow();
    }
  });
});
