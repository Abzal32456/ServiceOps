import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Where the bytes of uploaded files live. Callers hold only opaque keys; nothing in the application hands out a
 * file path or a public URL, files are served through route handlers that check who is asking.
 */
export interface Storage {
  /** Stores the bytes under the key (replacing anything there). */
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** The bytes under the key; rejects with `StorageKeyNotFoundError` when there are none. */
  get(key: string): Promise<Uint8Array>;
  /** Removes the file; removing a missing one is not an error. */
  delete(key: string): Promise<void>;
}

export class StorageKeyNotFoundError extends Error {
  constructor() {
    super("storage key not found");
    this.name = "StorageKeyNotFoundError";
  }
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** {organizationId}/{yyyy}/{uuid}: the only shape of a key. A file name can never be part of one. */
const KEY_PATTERN = new RegExp(`^${UUID}/\\d{4}/${UUID}$`);

export function isValidStorageKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

/** A new key for a file of the organization, dated now (UTC). */
export function newStorageKey(organizationId: string, now = new Date()): string {
  const key = `${organizationId}/${now.getUTCFullYear()}/${randomUUID()}`;
  if (!isValidStorageKey(key)) throw new Error("organization id is not a UUID");
  return key;
}

/**
 * Files on the local disk below `root`. The key shape is checked on every call and the resulting path must stay
 * inside the root, so a bad key cannot reach outside it even if a caller made one up. Writes go to a temporary
 * file first and are renamed into place, so a crash never leaves half a file under a real key.
 */
export class LocalDiskStorage implements Storage {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  private pathFor(key: string): string {
    if (!isValidStorageKey(key)) throw new Error("invalid storage key");
    const full = path.resolve(this.root, ...key.split("/"));
    if (!full.startsWith(this.root + path.sep)) throw new Error("invalid storage key");
    return full;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const target = this.pathFor(key);
    await mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, bytes);
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async get(key: string): Promise<Uint8Array> {
    try {
      return await readFile(this.pathFor(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new StorageKeyNotFoundError();
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}

let current: Storage | undefined;

/**
 * The storage of the running process: the local disk below STORAGE_DIR (default `./data/uploads`, outside `public/`
 * and ignored by git).
 */
export function getStorage(): Storage {
  current ??= new LocalDiskStorage(process.env["STORAGE_DIR"] || "data/uploads");
  return current;
}

/** For tests: replaces the storage of the process (null restores the default). */
export function setStorage(storage: Storage | null): void {
  current = storage ?? undefined;
}
