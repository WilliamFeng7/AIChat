import { promises as fs } from "fs";
import path from "path";
import { uniqueTmp } from "./storelock";

/**
 * 图片/附件文本的文件化存储：每个 id 一个文件（DATA_DIR/images/<id>）。
 * 避免 store.json 因 base64 图片膨胀——文本数据读写保持小体量，
 * 图片只在需要时按 id 读取（生成解析消息、客户端按需补拉）。
 */

function fileOf(dir: string, id: string) {
  if (!id || id === "." || id === "..") throw new Error("无效附件 ID");
  return path.join(dir, "images", encodeURIComponent(id));
}

export async function listImageIds(dir: string): Promise<string[]> {
  try {
    const files = await fs.readdir(path.join(dir, "images"));
    return files
      .filter((f) => !f.endsWith(".tmp"))
      .map((f) => decodeURIComponent(f));
  } catch {
    return [];
  }
}

export async function readImages(dir: string, ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = Object.create(null);
  await Promise.all(
    ids.map(async (id) => {
      try {
        out[id] = await fs.readFile(fileOf(dir, id), "utf8");
      } catch {}
    }),
  );
  return out;
}

export async function readAllImages(dir: string): Promise<Record<string, string>> {
  return readImages(dir, await listImageIds(dir));
}

export async function writeImages(dir: string, map: Record<string, string>) {
  await fs.mkdir(path.join(dir, "images"), { recursive: true });
  for (const [id, data] of Object.entries(map)) {
    if (typeof data !== "string") continue;
    const f = fileOf(dir, id);
    const tmp = uniqueTmp(f);
    await fs.writeFile(tmp, data, { mode: 0o600 });
    await fs.rename(tmp, f); // All files must succeed before removing historical inline data.
  }
}

export async function deleteImages(dir: string, ids: string[]) {
  for (const id of ids) {
    try {
      await fs.unlink(fileOf(dir, id));
    } catch {}
  }
}

/**
 * 一次性迁移：store.json 内联的 images map 拆成独立文件。
 * 返回 true 表示发生了迁移（调用方需要重写 store 文件）。
 * 崩溃安全：文件先写完才删字段；中途失败下次重跑幂等。
 */
export async function migrateStoreImages(dir: string, store: any): Promise<boolean> {
  if (!store || !store.images || typeof store.images !== "object" || Array.isArray(store.images)) {
    return false;
  }
  if (Object.keys(store.images).length) {
    await writeImages(dir, store.images);
  }
  delete store.images;
  return true;
}
