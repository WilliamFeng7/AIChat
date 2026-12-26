import { boundedText } from "./limits";

export type WebSource = { url: string; title: string };
type SearchStep = {
  id: string;
  queries: string[];
  status: "searching" | "done" | "failed";
  sources: WebSource[];
  reason?: string;
  action?: "search" | "open_page" | "find_in_page";
};
type Citation = WebSource & { end: number; start: number };
export type SearchTrace = { steps: SearchStep[]; citations: Citation[] };
const short = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
function urlOf(v: unknown) {
  if (typeof v !== "string" || v.length > 1400) return "";
  try {
    const u = new URL(v);
    return ["https:", "http:"].includes(u.protocol) && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
}
function sources(values: any[]): WebSource[] {
  const seen = new Set<string>(),
    out: WebSource[] = [];
  for (const item of values) {
    const url = urlOf(item?.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, title: short(item.title, 140) || new URL(url).hostname });
    if (out.length === 6) break;
  }
  return out;
}
export class SearchActivity {
  readonly trace: SearchTrace = { steps: [], citations: [] };
  constructor(private changed: (v: SearchTrace) => void) {}
  step(
    id: string,
    queries: unknown,
    status: SearchStep["status"],
    found: unknown = [],
    reason = "",
    action?: string,
  ) {
    const list = Array.isArray(queries) ? queries : [queries];
    const cleaned = [...new Set(list.map((q) => short(q, 150)).filter(Boolean))].slice(0, 6);
    let step = this.trace.steps.find((s) => s.id === id);
    const fresh = !step;
    if (!step) {
      if (this.trace.steps.length >= 16) return;
      step = { id, queries: [], status, sources: [] };
      this.trace.steps.push(step);
    }
    const before = JSON.stringify(step);
    if (cleaned.length) step.queries = cleaned;
    step.status = status;
    if (action === "search" || action === "open_page" || action === "find_in_page") step.action = action;
    if (Array.isArray(found) && found.length) step.sources = sources([...step.sources, ...found]);
    if (reason) step.reason = short(reason, 90);
    if (fresh || before !== JSON.stringify(step)) this.changed(this.trace);
  }
  annotations(list: unknown) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const a = item?.url_citation || item,
        url = urlOf(a?.url);
      if (
        !url ||
        !Number.isInteger(a.start_index) ||
        !Number.isInteger(a.end_index) ||
        a.end_index < a.start_index ||
        a.start_index < 0
      )
        continue;
      if (this.trace.citations.length >= 32) break;
      if (!this.trace.citations.some((c) => c.url === url && c.end === a.end_index)) {
        this.trace.citations.push({
          start: a.start_index,
          end: a.end_index,
          url,
          title: short(a.title, 140) || new URL(url).hostname,
        });
        this.changed(this.trace);
      }
    }
  }
  receiveDeepSeek(frame: any) {
    const choice = frame.choices?.[0];
    if (!choice) return;
    const observe = (call: any, step: number, status: SearchStep["status"]) => {
      if (!call) return;
      const action = call.action || {},
        id = short(call.id, 120) || "s" + step + "-" + (call.index ?? 0);
      const query =
        action.queries || action.query || (action.type === "open_page" ? action.url : action.pattern);
      this.step(
        id,
        query,
        call.status === "failed" || call.error ? "failed" : status,
        call.sources || (call.page ? [call.page] : []),
        "",
        action.type,
      );
    };
    const event = choice.server_tool_event;
    if (event?.type === "call_started" || event?.type === "call_completed")
      observe(event.call, event.step, event.type === "call_started" ? "searching" : "done");
    const m = choice.delta || choice.message || {};
    for (const step of Array.isArray(m.server_tool_calls) ? m.server_tool_calls : [])
      for (const c of step.calls || []) observe(c, step.index, "done");
    this.annotations(m.annotations);
  }
  receiveResponses(frame: any) {
    const add = (item: any, status: SearchStep["status"]) => {
      if (item?.type === "web_search_call") {
        const act = item.action || {};
        this.step(
          short(item.id, 120) || "web",
          act.queries || act.query || act.url,
          item.status === "failed" ? "failed" : status,
          act.sources || item.sources || (item.page ? [item.page] : []),
          "",
          act.type,
        );
      }
      if (item?.type === "message") for (const c of item.content || []) this.annotations(c.annotations);
    };
    if (frame.type === "response.output_item.added" || frame.type === "response.output_item.done")
      add(frame.item, frame.type.endsWith("done") ? "done" : "searching");
    if (frame.type === "response.output_text.annotation.added") this.annotations([frame.annotation]);
    if (frame.type === "response.completed" || frame.type === "response.incomplete")
      for (const item of frame.response?.output || []) add(item, "done");
  }
  finish() {
    for (const step of this.trace.steps)
      if (step.status === "searching") this.step(step.id, step.queries, "failed");
    if (this.trace.citations.length && this.trace.steps.length) {
      const last = this.trace.steps.at(-1)!;
      const extra = this.trace.citations.filter(
        (c) => !this.trace.steps.some((s) => s.sources.some((src) => src.url === c.url)),
      );
      if (extra.length) this.step(last.id, last.queries, last.status, extra);
    }
  }
}

export function isDeepSeek(url: string) {
  return new URL(url).origin === "https://api.deepseek.com";
}
export async function queryWeb(query: string, signal: AbortSignal, deepSeekKey?: string) {
  const q = Array.from(query.trim()).slice(0, 128).join("");
  if (!q) throw new Error("搜索词为空");
  const key = deepSeekKey || process.env.TAVILY_API_KEY;
  if (!key) throw new Error("搜索服务尚未配置");
  const url = deepSeekKey
    ? "https://api.deepseek.com/v1/tools/search"
    : process.env.TAVILY_API_URL || "https://api.tavily.com/search";
  const payload = deepSeekKey
    ? { query: q, count: 4, need_content: false }
    : {
        query: q,
        max_results: 4,
        search_depth: "basic",
        include_answer: false,
        include_raw_content: false,
      };
  const controller = new AbortController(),
    abort = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 14000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify(payload),
      signal: controller.signal,
      redirect: "error",
      cache: "no-store",
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error("搜索服务暂时不可用");
    }
    const body = JSON.parse(await boundedText(res, 384 * 1024));
    if (!Array.isArray(body.results)) throw new Error("搜索结果格式无效");
    return body.results
      .flatMap((item: any) => {
        const url = urlOf(item?.url);
        if (!url) return [];
        return [
          {
            url,
            title: short(item.title, 120) || new URL(url).hostname,
            content: short(item.snippet || item.summary || item.content, 260),
          },
        ];
      })
      .slice(0, 4) as (WebSource & { content: string })[];
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}
