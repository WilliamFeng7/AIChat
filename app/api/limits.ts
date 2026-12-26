export const MiB = 1024 * 1024;
export class DataLimitError extends Error {}
export async function boundedText(body: { body: ReadableStream<Uint8Array> | null }, limit: number) {
  const reader = body.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0, text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new DataLimitError("数据超过大小限制"); }
      text += decoder.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}
export async function requestJson(req: Request, limit: number) {
  if (Number(req.headers.get("content-length")) > limit) throw new DataLimitError("请求数据过大");
  return JSON.parse(await boundedText(req, limit));
}
