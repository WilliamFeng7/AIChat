// Match the stored message metadata so older backups are searchable without an index migration.
export function matchHistory(conv, query, attachmentsOnly) {
  if (!query && !attachmentsOnly) return { index: -1 };
  if (conv.ephemeral) return null;
  const titleMatches = (conv.title || "").toLowerCase().includes(query);
  let fileMatch = null;
  let textMatch = null;
  for (const [index, message] of (conv.messages || []).entries()) {
    const files = [...(message.images || []), ...(message.attachments || [])];
    for (const file of files) {
      const name = file.name || "附件";
      if (!query || name.toLowerCase().includes(query)) return { index, snippet: name };
      fileMatch ??= { index, snippet: name };
    }
    const content = typeof message.content === "string" ? message.content : "";
    const pos = query ? content.toLowerCase().indexOf(query) : -1;
    if (pos >= 0 && !textMatch) textMatch = { index, snippet: content.slice(Math.max(0, pos - 8), pos + 65) };
  }
  if (attachmentsOnly && !fileMatch) return null;
  if (textMatch) return textMatch;
  if (!titleMatches) return null;
  return attachmentsOnly ? fileMatch : { index: -1, snippet: "对话标题" };
}
