import { answerParts, compactAnswer, figureTitle } from "./figure-spec.mjs?v=20261230a";

// Do not parse the same diagram on every search keystroke, or expose its drawing commands.
const previews = new WeakMap();
function messagePreview(message) {
  const raw = typeof message.content === "string" ? message.content : "";
  if (message.role !== "assistant" || !/<svg\b|\x60{3}|~~~|[\[【]图[：:]|图示\s*[·•]/iu.test(raw)) return raw;
  const cached = previews.get(message);
  if (cached?.raw === raw) return cached.text;
  // Local search should find the last leaf of a large tree too. Only model history
  // uses the abbreviated version.
  const text = compactAnswer(raw, 4096);
  previews.set(message, { raw, text });
  return text;
}

export function conversationTurns(conv) {
  const entries = [];
  for (const [index, message] of conv.messages.entries()) {
    const content = typeof message.content === "string" ? message.content : "";
    if (message.role === "user") {
      const files = [...(message.images || []), ...(message.attachments || [])].map(
        (f) => f.name || "附件",
      );
      entries.push({
        index,
        id: message.id,
        number: entries.length + 1,
        question: compactAnswer(content).trim() || files.join("、") || "附件",
        searchable: content + "\n" + files.join(" "),
        figures: [],
        answer: "",
      });
    } else if (message.role === "assistant" && entries.length) {
      const entry = entries.at(-1);
      const preview = messagePreview(message);
      entry.searchable += "\n" + preview;
      entry.answer = preview
        .replace(/[*#`>]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 145);
      for (const p of answerParts(content)) if (p.figure) entry.figures.push(figureTitle(p.figure));
    }
  }
  return entries;
}

// Match the stored message metadata so older backups are searchable without an index migration.
export function matchHistory(conv, query, attachmentsOnly) {
  if (conv.ephemeral) return null;
  if (!query && !attachmentsOnly) return { index: -1 };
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
    if (!query || textMatch) continue;
    const content = messagePreview(message);
    const pos = content.toLowerCase().indexOf(query);
    if (pos >= 0) {
      const start = Math.max(content.lastIndexOf("\n", pos) + 1, pos - 8);
      const end = content.indexOf("\n", pos);
      textMatch = {
        index,
        snippet: content
          .slice(start, end < 0 ? pos + 65 : Math.min(end, pos + 65))
          .replace(/\s+/g, " ")
          .trim(),
      };
    }
  }
  if (attachmentsOnly && !fileMatch) return null;
  if (textMatch) return textMatch;
  if (!titleMatches) return null;
  return attachmentsOnly ? fileMatch : { index: -1, snippet: "对话标题" };
}
