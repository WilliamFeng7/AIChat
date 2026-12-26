import { mergeHistoryPins } from "../../../public/assets/conversation-tools.mjs";
import { withManagedProviders } from "../managed-providers";
import { requestJson, DataLimitError, MiB } from "../limits";
import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { mergeMemory, readStoreRaw, readStore, writeStore } from "../workspace-store";
import { resolveWorkspace } from "../accounts";
import {
  listImageIds,
  readImages,
  readAllImages,
  writeImages,
  deleteImages,
} from "../imagemap";
import { withStoreLock } from "../storelock";

/**
 * 全量数据存取（设置 / 服务商 / 会话 / 图片附件）
 * 原工作区保留在 DATA_DIR。个人账号在 DATA_DIR/users/<accountId> 独立存储。
 * 每个工作区的图片和附件文本存入 images/<id>，store.json 只保留文本数据。
 *
 * GET  /api/store           全量读取（含图片，兼容旧客户端）
 * GET  /api/store?light=1   不含图片 dataURL，只带 imageIds 清单（启动同步用）
 * GET  /api/store?images=a,b 按需取指定图片（缺哪张拉哪张）
 * GET  /api/store?conv=ID   只读单个会话（生成完成后回拉用）
 * POST /api/store           两种模式：
 *   - 默认：整存整取、last-write-wins（首次迁移用；图片落独立文件）
 *   - { mode:"merge" }：增量合并 —— 会话按 updatedAt 逐条合并（服务器端生成写回的结果
 *     不被旧快照覆盖）；images 只 upsert 携带的条目；deletedConvs 墓碑防止已删会话复活
 */
const privateResult = (data: any) => NextResponse.json(data, {
  headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization, X-AIChat-Scope" },
});

function personalSettings(settings: any, previous?: any) {
  if (!settings || typeof settings !== "object") return settings;
  const { accessCode, historyPins, ...personal } = settings;
  if (historyPins || previous?.historyPins) personal.historyPins = mergeHistoryPins(previous?.historyPins, historyPins);
  return personal;
}

export async function GET(req: Request) {
  const workspace = await resolveWorkspace(req);
  if (workspace instanceof Response) return workspace;
  const { dir } = workspace;
  const url = new URL(req.url);

  // ?images=a,b：按需取指定图片/附件文本
  const wantImages = url.searchParams.get("images");
  if (wantImages) {
    const ids = wantImages.split(",").slice(0, 50);
    // 先查文件；老数据兼容：文件没有再查 store 内联
    let out: Record<string, string>;
    try { out = await readImages(dir, ids); }
    catch (err) {
      if (err instanceof DataLimitError) return NextResponse.json({ error: err.message }, { status: 413 });
      throw err;
    }
    const missing = ids.filter((id) => out[id] == null);
    if (missing.length) {
      const store = await readStoreRaw(dir);
      for (const id of missing) {
        const v = store?.images?.[id];
        if (v != null) out[id] = v;
      }
    }
    return privateResult({ images: out });
  }

  const store = await withStoreLock(() => readStore(dir), dir);

  // A tab coming back into view only needs chat history. Keep credentials, personal
  // notes and the other tab's current selection out of this response.
  if (url.searchParams.get("history") === "1") {
    const payload = JSON.stringify({
      conversations: Array.isArray(store?.conversations)
        ? store.conversations.filter((c: any) => c && !c.ephemeral)
        : [],
      deleted: store?.deleted || {},
      historyPins: store?.settings?.historyPins || {},
    });
    const etag = '"' + createHash("sha256").update(workspace.scope).update(payload).digest("hex") + '"';
    const headers = {
      ETag: etag, "Cache-Control": "private, no-store", Vary: "Cookie, Authorization, X-AIChat-Scope",
      "Content-Type": "application/json; charset=utf-8",
    };
    if (req.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers });
    return new NextResponse(payload, { headers });
  }

  const convId = url.searchParams.get("conv");
  if (convId) {
    const conv =
      store?.conversations?.find((c: any) => c.id === convId) || null;
    return privateResult({ conv, updatedAt: store?.updatedAt || 0 });
  }

  // ?light=1：不含图片 dataURL，只带 id 清单（启动同步必经，顺手种 cookie 供 EventSource 用）
  if (url.searchParams.get("light")) {
    return privateResult({ ...await withManagedProviders(store || {}, workspace.scope), imageIds: await listImageIds(dir) });
  }

  // 全量（旧客户端兼容）：图片从文件装配
  try { if (store) store.images = await readAllImages(dir); }
  catch (err) {
    if (err instanceof DataLimitError) return NextResponse.json({ error: "附件较多，请分批读取附件" }, { status: 413 });
    throw err;
  }
  return privateResult(await withManagedProviders(store ?? {}, workspace.scope));
}

export async function POST(req: Request) {
  const workspace = await resolveWorkspace(req);
  if (workspace instanceof Response) return workspace;
  const { dir } = workspace;
  try {
    const body = await requestJson(req, 64 * MiB);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "bad body" }, { status: 400 });
    }

    if (body.mode === "merge") {
      const result = await withStoreLock(async () => {
        const store = (await readStore(dir)) || {};

        // 只有客户端会改的字段：直接以客户端为准
        if (body.settings) store.settings = personalSettings(body.settings, store.settings);
        if (Array.isArray(body.providers)) store.providers = body.providers;
        if (body.memory) store.memory = mergeMemory(store.memory || {}, body.memory);
        if ("currentId" in body) store.currentId = body.currentId;

        // 删除墓碑：被删会话不被本端/其他端的旧推送复活
        store.deleted = store.deleted || {};
        for (const d of Array.isArray(body.deletedConvs) ? body.deletedConvs : []) {
          if (!d?.id) continue;
          store.deleted[d.id] = Math.max(store.deleted[d.id] || 0, d.ts || Date.now());
        }

        // 会话逐条合并：updatedAt 新的赢（服务器 /api/gen 写回的 assistant 消息更新，不会被旧推送冲掉）
        const byId = new Map<string, any>(
          (Array.isArray(store.conversations) ? store.conversations : []).map((c: any) => [c.id, c]),
        );
        for (const c of Array.isArray(body.conversations) ? body.conversations : []) {
          if (!c?.id) continue;
          // Skip the stale incoming item without deleting a newer copy of the same ID.
          if ((store.deleted[c.id] || 0) > (c.updatedAt || 0)) continue;
          const old = byId.get(c.id);
          if (!old || (c.updatedAt || 0) >= (old.updatedAt || 0)) byId.set(c.id, c);
        }
        // 应用墓碑清理现存会话
        for (const [id, ts] of Object.entries(store.deleted as Record<string, number>)) {
          const c = byId.get(id);
          if (c && (c.updatedAt || 0) <= ts) byId.delete(id);
        }
        store.conversations = [...byId.values()];

        // 图片/附件文本：增量 upsert + 删除（文件存储，不进 store.json）
        if (body.images && typeof body.images === "object" && !Array.isArray(body.images)) {
          await writeImages(dir, body.images);
        }
        if (Array.isArray(body.deletedImages) && body.deletedImages.length) {
          // An older tab may not know about a branch that still needs these files.
          const used = new Set<string>();
          for (const conv of store.conversations) {
            for (const m of Array.isArray(conv.messages) ? conv.messages : []) {
              for (const img of Array.isArray(m?.images) ? m.images : []) {
                if (img?.id) { used.add(img.id); used.add(img.id + ":t"); }
              }
              for (const file of Array.isArray(m?.attachments) ? m.attachments : []) {
                if (file?.id) used.add(file.id);
              }
            }
          }
          await deleteImages(dir, body.deletedImages.filter((id: string) => !used.has(id)));
        }

        store.updatedAt = Date.now();
        await writeStore(dir, store);
        return { ok: true, updatedAt: store.updatedAt, ...(body.memory ? { memory: store.memory } : {}) };
      }, dir);
      return privateResult(result);
    }

    // 传统全量写入（服务器为空时的首次迁移）：图片落文件，不进 store.json
    const { images, ...rest } = body;
    await withStoreLock(async () => {
      if (images && typeof images === "object" && !Array.isArray(images)) {
        await writeImages(dir, images);
      }
      if (rest.settings) rest.settings = personalSettings(rest.settings, (await readStoreRaw(dir))?.settings);
      await writeStore(dir, { ...rest, updatedAt: body.updatedAt || Date.now() });
    }, dir);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof DataLimitError ? e.message : "无法保存工作区" }, { status: e instanceof DataLimitError ? 413 : e instanceof SyntaxError ? 400 : 500 });
  }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
