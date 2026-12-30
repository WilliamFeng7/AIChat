import { compactHistory, figureGuide, historyIntent } from "./figure-spec.mjs?v=20261230a";

// One unit is roughly a quarter of a token. Keep the estimate and the
// excerpt picker on the same scale. The provider's tokenizer is authoritative.
function units(code) {
  if (code < 128) return code === 10 ? 2 : 1;
  return (code >= 0x2e80 && code < 0xd800) || code >= 0xf900 ? 4 : 2;
}
export function estimateTokens(text = "") {
  let cost = 0;
  for (let i = 0; i < text.length; i++) cost += units(text.charCodeAt(i));
  return Math.ceil(cost / 4);
}

const isLow = (s, i) => s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) <= 0xdfff;

export function rangeOf(file, start = file.range?.start, end = file.range?.end) {
  const text = file.text;
  let a = Number.isSafeInteger(start) ? Math.min(text.length, Math.max(0, start)) : 0;
  let b = Number.isSafeInteger(end) ? Math.min(text.length, Math.max(a, end)) : text.length;
  if (a && isLow(text, a)) a--;
  if (b && isLow(text, b)) b++;
  return { start: a, end: b };
}

export function excerptInfo(file) {
  const { start, end } = rangeOf(file);
  if (!start && end === file.text.length) return "";
  return "节选 " + (start + 1) + "–" + end + " / " + file.text.length + " 字符";
}
export function outgoingText(file) {
  const info = excerptInfo(file);
  if (!info) return file.text;
  const { start, end } = rangeOf(file);
  return "【" + info + "】\n" + file.text.slice(start, end);
}

// The original stays in the local draft until Send. Only the chosen slice
// goes into the message store, attachment cache and upstream model request.
export function outgoingFile(file) {
  const text = outgoingText(file);
  const excerpt = excerptInfo(file);
  return {
    id: file.id,
    name: file.name,
    kind: file.kind,
    size: text.length,
    text,
    tokens: estimateTokens(text),
    ...(excerpt ? { excerpt } : {}),
  };
}

const memo = new WeakMap();
export function fileTokens(file) {
  if (file.pending || file.kind === "pdfimg") return 0;
  const { start, end } = rangeOf(file);
  const previous = memo.get(file);
  if (previous?.source === file.text && previous?.start === start && previous?.end === end)
    return previous.tokens;
  const payload = outgoingText(file);
  let cost = 0;
  // Count encoded bytes without creating a second multi-megabyte copy.
  // A valid surrogate pair is four bytes, a lone surrogate is escaped in JSON.
  let bytes = 0,
    wire = 2;
  for (let i = 0; i < payload.length; i++) {
    const code = payload.codePointAt(i);
    const length = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    bytes += length;
    cost += units(code);
    if (code > 65535) i++;
    if (code < 32) wire += [8, 9, 10, 12, 13].includes(code) ? 2 : 6;
    else if (code === 34 || code === 92) wire += 2;
    else if (code >= 0xd800 && code <= 0xdfff) wire += 6;
    else wire += length;
  }
  const tokens = Math.ceil(cost / 4);
  memo.set(file, { source: file.text, start, end, tokens, bytes, wire });
  return tokens;
}

// If several attachments overflow together, each must still be selectable.
// Smaller documents keep their full allocation. No other file is changed.
export function fileAllowance(docs, active, available) {
  const other = docs
    .filter((f) => f !== active)
    .map(fileTokens)
    .sort((a, b) => a - b);
  let room = available + fileTokens(active) + other.reduce((sum, t) => sum + t, 0);
  let n = docs.length;
  for (const cost of other) {
    if (cost >= room / n) break;
    room -= cost;
    n--;
  }
  return Math.max(0, Math.floor(room / n));
}

// Cut on a paragraph/line break when it is close to the limit, and keep
// adjacent slices contiguous in either direction. Never split a surrogate pair.
export function fitRange(file, available, from = 0, reverse = false) {
  const text = file.text;
  const cap = Math.floor(available) - 36; // reserve the selection notice
  if (cap < 1 || from < 0 || from > text.length) return null;
  let at = from,
    used = 0,
    boundary = from;
  while (reverse ? at > 0 : at < text.length) {
    const i = reverse ? at - 1 : at;
    const next = used + units(text.charCodeAt(i));
    if (next > cap * 4) break;
    used = next;
    at += reverse ? -1 : 1;
    if (text.charCodeAt(at - 1) === 10 && used >= cap * 3.6) boundary = at;
  }
  if (at > 0 && at < text.length && boundary !== from) at = boundary;
  if (isLow(text, at)) at += reverse ? 1 : -1;
  if (at === from) return null;
  return rangeOf(file, Math.min(from, at), Math.max(from, at));
}

const prior = new WeakMap();
const photoCost = 1100;
const fileHeader = (name) => estimateTokens("\n\n【附件：" + name + "】\n") + 4;

// Cache by transcript and intent, not by keystroke. This prevents rendering
// and parsing every SVG again while the user is typing in a long conversation.
function historySize(messages, question, ignorePhotos) {
  const { edit, sources } = historyIntent(question);
  const cached = prior.get(messages);
  if (
    cached &&
    cached.edit === edit &&
    cached.sources === sources &&
    cached.ignorePhotos === ignorePhotos &&
    messages.length === cached.items.length &&
    messages.every(
      (m, i) =>
        m === cached.items[i].message &&
        m.content === cached.items[i].content &&
        m.search === cached.items[i].search &&
        m.images?.length === cached.items[i].images &&
        m.attachments === cached.items[i].files,
    )
  )
    return cached;
  const history = compactHistory([...messages, { role: "user", content: question }]).slice(0, -1);
  let count = 0;
  for (const m of history) {
    count += estimateTokens(m.content || "") + 4;
    if (!ignorePhotos) count += (m.images?.length || 0) * photoCost;
    for (const f of m.attachments || []) {
      count +=
        fileHeader(f.name) +
        (Number.isSafeInteger(f.tokens) && f.tokens >= 0
          ? f.tokens
          : typeof f.text === "string"
            ? estimateTokens(f.text)
            : Math.ceil((Number(f.size) || 0) / 3));
    }
  }
  const entry = {
    edit,
    sources,
    ignorePhotos,
    count,
    recent: history.slice(-8),
    items: messages.map((m) => ({
      message: m,
      content: m.content,
      search: m.search,
      images: m.images?.length,
      files: m.attachments,
    })),
  };
  prior.set(messages, entry);
  return entry;
}

export function requestBudget({
  messages = [],
  text = "",
  files = [],
  photos = 0,
  memory = "",
  limit,
  ignorePhotos = false,
  ephemeral = false,
}) {
  const total = Number.isSafeInteger(Number(limit)) && Number(limit) > 0 ? Number(limit) : 1048576;
  const reserve = Math.min(4096, Math.ceil(total / 8));
  const question = text.trim();
  const history = historySize(messages, question, ignorePhotos);
  const pending = files.some((f) => f.pending || f.kind === "pdfimg");
  const fresh = files.filter((f) => !f.pending && f.kind !== "pdfimg");
  const documents = fresh.reduce((n, f) => n + fileTokens(f) + fileHeader(f.name), 0);
  // The server enforces both per-file storage and request byte limits. These
  // are hard bounds, independent of the deliberately approximate token count.
  const MiB = 1024 * 1024;
  const tooBig = !ephemeral && fresh.some((f) => memo.get(f).bytes > 40 * MiB);
  const wire = fresh.reduce((sum, f) => sum + memo.get(f).wire, 0);
  const blocked = tooBig
    ? "单个文件超出 40 MiB，请缩小范围。"
    : wire >= 64 * MiB
      ? "附件超过请求大小限制，请缩小范围或分批发送。"
      : "";
  const images = ignorePhotos ? 0 : photos * photoCost;
  const typed = estimateTokens(question) + 4;
  const prompt =
    estimateTokens(memory) +
    estimateTokens(figureGuide([...history.recent, { role: "user", content: question }])) +
    12;
  const used = history.count + typed + images + documents + prompt;
  return {
    total,
    reserve,
    pending,
    blocked,
    history: history.count,
    typed,
    images,
    documents,
    prompt,
    used,
    available: total - used - reserve,
    fraction: Math.min(1, used / total),
  };
}
