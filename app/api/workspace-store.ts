import { mergePersonalNotes } from "../../public/assets/personal-notes.mjs";
import { promises as fs } from "fs";
import path from "path";
import { migrateStoreImages } from "./imagemap";
import { uniqueTmp } from "./storelock";

export async function readStoreRaw(dir: string) {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, "store.json"), "utf8"));
  } catch (error: any) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function writeStore(dir: string, store: any) {
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, "store.json");
  const tmp = uniqueTmp(file);
  await fs.writeFile(tmp, JSON.stringify(store), { mode: 0o600 });
  await fs.rename(tmp, file);
}

/** May migrate old inline images. Call while holding the workspace's store lock. */
export async function readStore(dir: string) {
  const store = await readStoreRaw(dir);
  if (store && await migrateStoreImages(dir, store)) await writeStore(dir, store);
  return store;
}

/** Automatic extraction uses its document timestamp; manually authored notes have independent timestamps. */
export function mergeMemory(previous: any, incoming: any) {
  const latest = (incoming.updatedAt || 0) >= (previous.updatedAt || 0) ? incoming : previous;
  return { ...latest, ...mergePersonalNotes(previous, incoming) };
}
