// Pin changes have their own clock; editing settings or receiving messages on another device must not undo them.
export function mergeHistoryPins(...maps) {
  const result = Object.create(null);
  for (const map of maps) {
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    for (const [id, record] of Object.entries(map)) {
      if (
        !id ||
        id.length > 256 ||
        typeof record?.pinned !== "boolean" ||
        !Number.isSafeInteger(record.at) ||
        record.at <= 0
      )
        continue;
      const old = result[id];
      if (!old || record.at > old.at || (record.at === old.at && !record.pinned)) {
        result[id] = { pinned: record.pinned, at: record.at };
      }
    }
  }
  return result;
}

function oneLine(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim();
}
function literal(value) {
  return oneLine(value).replace(/([\\[\]*_])/g, "\\$1");
}

export function conversationMarkdown(conversation) {
  const lines = ["# " + literal(conversation.title || "未命名对话")];
  for (const message of Array.isArray(conversation.messages) ? conversation.messages : []) {
    if (!message || (message.role !== "user" && message.role !== "assistant")) continue;
    lines.push("", "## " + (message.role === "user" ? "用户" : "助手"), "");
    if (message.interrupted) lines.push(message.interrupted === "stopped" ? "> 已停止生成" : "> 回复中断，内容未完成", "");
    if (typeof message.content === "string") lines.push(message.content);
    const files = [...(message.images || []), ...(message.attachments || [])];
    if (files.length)
      lines.push("", "附件：" + files.map((f) => literal(f.name || "未命名附件") + (f.excerpt ? "（" + literal(f.excerpt) + "）" : "")).join("、"));
    const search = message.search;
    const sources = [
      ...(search?.results || []),
      ...(search?.steps || []).flatMap((s) => s.sources || []),
      ...(search?.citations || []),
    ];
    const links = new Map();
    for (const s of sources) {
      try {
        const url = new URL(s.url);
        if (
          !["https:", "http:"].includes(url.protocol) ||
          url.username ||
          url.password ||
          links.has(url.href)
        )
          continue;
        links.set(url.href, "- [" + literal(s.title || url.hostname) + "](<" + url.href + ">)");
      } catch {}
    }
    if (links.size) lines.push("", "来源", "", ...links.values());
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function markdownFilename(title) {
  const name = oneLine(title)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .slice(0, 80)
    .replace(/[ .]+$/g, "");
  return (name || "未命名对话") + ".md";
}

// Missing records alone do not imply deletion: an older tab or a partial
// response can omit a conversation. Only honor explicit deletion timestamps.
export function mergeHistorySnapshot(local, snapshot, pendingDeletes, protectedIds) {
  const deleted = new Map(Object.entries(snapshot.deleted || {}));
  for (const { id, ts } of pendingDeletes) deleted.set(id, Math.max(ts, deleted.get(id) || 0));
  const byId = new Map();
  const visible = (c) =>
    c &&
    typeof c.id === "string" &&
    c.id &&
    Array.isArray(c.messages) &&
    (!deleted.has(c.id) || (c.updatedAt || 0) > deleted.get(c.id));
  for (const c of local)
    if (c && (c.ephemeral || protectedIds.has(c.id) || visible(c))) byId.set(c.id, c);
  for (const next of snapshot.conversations) {
    if (next?.ephemeral || !visible(next) || protectedIds.has(next.id)) continue;
    const prior = byId.get(next.id);
    if (prior?.ephemeral) continue;
    if (prior) {
      const diff = (next.updatedAt || 0) - (prior.updatedAt || 0);
      if (diff < 0 || (diff === 0 && prior.messages.length > next.messages.length)) continue;
      if (
        diff === 0 &&
        prior.title === next.title &&
        prior.model === next.model &&
        prior.providerId === next.providerId &&
        prior.titleManual === next.titleManual &&
        prior.memoryCursor === next.memoryCursor &&
        JSON.stringify(prior.messages) === JSON.stringify(next.messages)
      )
        continue;
    }
    byId.set(next.id, next);
  }
  return Array.from(byId.values());
}
