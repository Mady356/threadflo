import { mkdir, open, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import type {
  ClassificationStore,
  ClassificationReceipt,
} from "./classification-provider";

/** Private experiment store. Hosted workers use the existing leased-job checkpoint store. */
export class FileClassificationStore implements ClassificationStore {
  constructor(readonly directory: string) {}
  private path(key: string) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw Error("invalid_classification_key");
    return join(this.directory, key + ".json");
  }
  async get(key: string) {
    try {
      return JSON.parse(
        await readFile(this.path(key), "utf8"),
      ) as ClassificationReceipt;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }
  async reserve(record: ClassificationReceipt) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      const file = await open(this.path(record.key), "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify(record, null, 2));
        await file.sync();
      } finally {
        await file.close();
      }
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw e;
    }
  }
  async put(record: ClassificationReceipt) {
    const path = this.path(record.key),
      temp = path + "." + process.pid + ".tmp",
      file = await open(temp, "w", 0o600);
    try {
      await file.writeFile(JSON.stringify(record, null, 2));
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
  }
}
