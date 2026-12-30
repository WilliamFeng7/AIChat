import { boundedText } from "./limits";
import { ResponseSummaries, type ReasoningKind } from "./reasoning-display";
import { sendWithRectify } from "./ccswitch/relay";
import {
  declareTools,
  FunctionCalls,
  toolMode,
  ToolMode,
  withInstruction,
  withSearchEvidence,
} from "./search-calls";
import { isDeepSeek, queryWeb, SearchActivity, SearchTrace } from "./web-research";

export class ChatProviderError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
type Usage = { prompt: number; completion: number };
type Options = {
  type: string;
  url: string;
  headers: Record<string, string>;
  body: any;
  signal: AbortSignal;
  onText?: (text: string) => void;
  onReasoning?: (text: string, kind: ReasoningKind) => void;
  onUsage?: (usage: Usage) => void;
  onSearch?: (trace: SearchTrace) => void;
  maxText?: number;
};
// Some gateways supply typed text parts or a user-visible refusal instead of
// a plain content string. Only surface displayable text, never tool arguments.
function visibleText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if ((part?.type === "text" || part?.type === "output_text") && typeof part.text === "string")
        return part.text;
      if (part?.type === "refusal" && typeof part.refusal === "string") return part.refusal;
      return "";
    })
    .join("");
}

function parseStreamJson(type: string, json: any, hasText: boolean) {
  if (type === "anthropic") {
    if (json.type === "content_block_start" && json.content_block?.type === "thinking")
      return { reasoning: json.content_block.thinking };
    if (json.type === "message" && Array.isArray(json.content)) {
      return {
        content: visibleText(json.content),
        reasoning: json.content
          .filter((p: any) => p?.type === "thinking" && typeof p.thinking === "string")
          .map((p: any) => p.thinking)
          .join("\n\n"),
      };
    }
    if (json.type === "content_block_delta") {
      const d = json.delta || {};
      if (d.type === "text_delta") return { content: d.text || "" };
      if (d.type === "thinking_delta") return { reasoning: d.thinking || "" };
      if (d.type === "signature_delta") return {};
    }
    if (json.type === "message_start" && json.message?.usage) {
      return { usage: { prompt: json.message.usage.input_tokens || 0, completion: 0 } };
    }
    if (json.type === "message_delta" && json.usage) {
      return { usage: { completion: json.usage.output_tokens || 0, _merge: true } };
    }
    return {};
  }

  if (type === "google") {
    const parts = json.candidates?.[0]?.content?.parts || [];
    let reasoning = "",
      content = "";
    for (const part of parts) {
      if (part.thought) {
        if (typeof part.text === "string") reasoning += part.text;
      } else content += part.text || "";
    }
    const out: any = {};
    if (reasoning) out.reasoning = reasoning;
    if (content) out.content = content;
    if (json.usageMetadata) {
      out.usage = {
        prompt: json.usageMetadata.promptTokenCount || 0,
        completion: json.usageMetadata.candidatesTokenCount || 0,
      };
    }
    return out;
  }

  if (type === "openai_responses") {
    // Responses SSE 事件名对应 cc-switch codex_responses_sse.rs
    const t = json.type || "";
    if (t === "response.output_text.delta" || t === "response.refusal.delta")
      return { content: json.delta || "" };
    if (t === "response.completed" || t === "response.incomplete" || Array.isArray(json.output)) {
      const response = json.response || json;
      const u = response.usage;
      const content =
        !hasText && Array.isArray(response.output)
          ? response.output
              .filter((part: any) => part?.type === "message" && part.role !== "user")
              .map((part: any) => visibleText(part.content))
              .join("")
          : "";
      return {
        content,
        ...(u ? { usage: { prompt: u.input_tokens || 0, completion: u.output_tokens || 0 } } : {}),
      };
    }
    return {};
  }

  // openai 兼容（Chat Completions）
  const delta = json.choices?.[0]?.delta || json.choices?.[0]?.message || {};
  const out: any = {};
  if (typeof delta.reasoning_content === "string") out.reasoning = delta.reasoning_content;
  else if (typeof delta.reasoning === "string") out.reasoning = delta.reasoning;
  out.content = visibleText(delta.content) || visibleText(delta.refusal);
  if (json.usage) {
    out.usage = {
      prompt: json.usage.prompt_tokens || 0,
      completion: json.usage.completion_tokens || 0,
    };
  }
  return out;
}

function safeMessage(value: unknown, headers: Record<string, string>) {
  let text = String(value || "模型服务未能完成回复").slice(0, 8192);
  for (const v of [
    headers.Authorization?.replace(/^Bearer /, ""),
    headers["x-api-key"],
    headers["x-goog-api-key"],
  ]) {
    if (v) text = text.split(v).join("[已隐藏]");
  }
  return text.slice(0, 600);
}

async function readFrames(res: Response, consume: (data: any) => void) {
  if (!res.headers.get("content-type")?.includes("text/event-stream")) {
    consume(JSON.parse(await boundedText(res, 2_000_000)));
    return;
  }
  const reader = res.body?.getReader();
  if (!reader) throw new ChatProviderError(502, "模型未返回数据");
  const decoder = new TextDecoder();
  let pending = "",
    total = 0;
  function dispatch(frame: string) {
    const payload = frame
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!payload.trim() || payload.trim() === "[DONE]") return;
    let json;
    try {
      json = JSON.parse(payload);
    } catch {
      throw new ChatProviderError(502, "模型服务返回了无效的数据帧");
    }
    consume(json);
  }
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 24_000_000) throw new ChatProviderError(502, "模型回复超过大小限制");
      pending += decoder.decode(value, { stream: true });
      let separator;
      while ((separator = /\r?\n\r?\n/.exec(pending))) {
        dispatch(pending.slice(0, separator.index));
        pending = pending.slice(separator.index + separator[0].length);
      }
      if (pending.length > 2_000_000) throw new ChatProviderError(502, "模型数据帧过大");
    }
    pending += decoder.decode();
    if (pending.trim()) dispatch(pending);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function runRound(
  o: Options,
  body: any,
  mode: ToolMode,
  activity: SearchActivity,
  previous: Usage,
  used: number,
) {
  let res = await sendWithRectify(
    o.url,
    { method: "POST", headers: o.headers, signal: o.signal, redirect: "error" },
    body,
    o.type === "anthropic" ? "anthropic" : "openai",
  );
  // Compatible gateways can support the model while rejecting the optional
  // display parameter. Only retry a validation rejection, never a live stream.
  if (res.status === 400 || res.status === 422) {
    const summary = o.type === "openai_responses" && body.reasoning?.summary === "auto";
    const thoughts = o.type === "google" && body.generationConfig?.thinkingConfig?.includeThoughts;
    if (summary || thoughts) {
      const detail = await boundedText(res.clone(), 16384);
      const rejected =
        /unsupported|not supported|unrecognized|unknown|invalid|not permitted|not allowed|不支持/i.test(
          detail,
        );
      const field = summary
        ? /(?:reasoning[.\s_-]*)?summary\b|(?:parameter|field)\s*:?\s*['"]?reasoning['"]?(?:[\s,]|\.$|$)/i
        : /include_?thoughts/i;
      if (rejected && field.test(detail) && !o.signal.aborted) {
        if (summary) {
          const { summary: _summary, ...rest } = body.reasoning;
          if (Object.keys(rest).length) body.reasoning = rest;
          else delete body.reasoning;
        } else {
          delete body.generationConfig.thinkingConfig.includeThoughts;
          if (!Object.keys(body.generationConfig.thinkingConfig).length)
            delete body.generationConfig.thinkingConfig;
          if (!Object.keys(body.generationConfig).length) delete body.generationConfig;
        }
        res = await sendWithRectify(
          o.url,
          { method: "POST", headers: o.headers, signal: o.signal, redirect: "error" },
          body,
          "openai",
        );
      }
    }
  }
  if (!res.ok) {
    const raw = await boundedText(res, 16384);
    let message = raw;
    try {
      const j = JSON.parse(raw);
      message = j.error?.message || j.message || raw;
    } catch {}
    throw new ChatProviderError(res.status, safeMessage(message, o.headers));
  }
  const prefix = "SEARCH_WEB ";
  let checking = mode === "text";
  const calls = new FunctionCalls(o.type);
  const summaries = o.type === "openai_responses" ? new ResponseSummaries() : null;
  let finishReason = "";
  let text = "",
    reasoning = "",
    usage: Usage | null = null;
  await readFrames(res, (j) => {
    if (j.error || j.type === "response.failed" || j.type === "error")
      throw new ChatProviderError(
        502,
        safeMessage(j.error?.message || j.response?.error?.message, o.headers),
      );
    if (mode === "deepseek") activity.receiveDeepSeek(j);
    if (mode === "responses") activity.receiveResponses(j);
    if (mode === "local") calls.accept(j);
    const reason =
      j.choices?.[0]?.finish_reason ??
      j.response?.incomplete_details?.reason ??
      j.candidates?.[0]?.finishReason ??
      j.delta?.stop_reason;
    if (typeof reason === "string" && reason) finishReason = reason.toLowerCase();
    const delta = parseStreamJson(o.type, j, text.length > 0);
    const display = summaries ? summaries.read(j) : delta.reasoning;
    if (typeof display === "string" && display) {
      reasoning += display;
      o.onReasoning?.(display, summaries || o.type === "google" ? "summary" : "reasoning");
    }
    if (typeof delta.content === "string" && delta.content) {
      text += delta.content;
      if (!checking) o.onText?.(delta.content);
      else if (!prefix.startsWith(text.trimStart()) && !text.trimStart().startsWith(prefix)) {
        checking = false;
        o.onText?.(text);
      }
    }
    if (used + text.length + reasoning.length > (o.maxText || 2_000_000))
      throw new ChatProviderError(502, "回复超过大小限制");
    if (delta.usage) {
      usage = {
        prompt: delta.usage._merge ? usage?.prompt || 0 : delta.usage.prompt || 0,
        completion: delta.usage.completion || 0,
      };
      o.onUsage?.({
        prompt: previous.prompt + usage.prompt,
        completion: previous.completion + usage.completion,
      });
    }
  });
  if (
    !text.trim() &&
    !calls.calls.size &&
    ["content_filter", "safety", "refusal", "blocklist"].includes(finishReason)
  ) {
    throw new ChatProviderError(422, "模型服务已拦截这次回复，没有返回可显示的正文。");
  }
  if (["length", "max_tokens", "max_output_tokens"].includes(finishReason)) {
    throw new ChatProviderError(502, "本次输出达到长度上限，回复未完成。可以将图示和说明分开提问。");
  }
  if (checking) {
    const t = text.trim();
    if (t.startsWith(prefix) && t.length < 2200) {
      calls.calls.set(0, { id: "compat-search", name: "search_web", args: t.slice(prefix.length) });
      text = "";
    } else if (text) o.onText?.(text);
  }
  return { text, reasoning, calls, usage: usage as Usage | null };
}

export async function teachingCompletion(o: Options) {
  const activity = new SearchActivity((trace) => o.onSearch?.(trace));
  let mode = toolMode(o.type, o.url, o.body.model || "");
  let body = declareTools(o.type, mode, o.body),
    text = "",
    reasoning = "",
    used = 0;
  const usage = { prompt: 0, completion: 0 };
  try {
    for (let pass = 0; pass < 2; pass++) {
      let round;
      try {
        round = await runRound(o, body, mode, activity, usage, used);
      } catch (err) {
        // Older compatibility gateways sometimes reject tools at request validation.
        if (
          pass !== 0 ||
          mode === "none" ||
          !(err instanceof ChatProviderError) ||
          ![400, 422].includes(err.status) ||
          !/tool|function.?calling|搜索工具/i.test(err.message) ||
          o.signal.aborted
        )
          throw err;
        mode = process.env.TAVILY_API_KEY || isDeepSeek(o.url) ? "text" : "none";
        body = withInstruction(
          o.type,
          o.body,
          mode === "text"
            ? 'If public web verification is needed, reply ONLY with SEARCH_WEB {"query":"public search terms","reason":"short purpose"}. Otherwise answer normally.'
            : "Web search is unavailable for this response. Do not claim a lookup.",
        );
        round = await runRound(o, body, mode, activity, usage, used);
      }
      text += round.text;
      reasoning += round.reasoning;
      used += round.text.length + round.reasoning.length;
      if (round.usage) {
        usage.prompt += round.usage.prompt;
        usage.completion += round.usage.completion;
      }
      if (!round.calls.calls.size) break;
      if (pass) throw new ChatProviderError(502, "模型在收到搜索结果后未能完成回复");
      const lookedUp = new Map<string, string>();
      for (const [index, call] of round.calls.calls) {
        o.signal.throwIfAborted();
        let args;
        try {
          args = JSON.parse(call.args);
        } catch {}
        const query =
          typeof args?.query === "string" ? Array.from(args.query.trim()).slice(0, 128).join("") : "";
        if (call.name !== "search_web" || !query || /\b(?:sk|tvly)-[\w-]{16,}/i.test(query)) {
          call.result = '{"error":"无效搜索词"}';
          continue;
        }
        if (lookedUp.has(query)) {
          call.result = lookedUp.get(query);
          continue;
        }
        if (lookedUp.size >= 2) {
          call.result = '{"error":"本轮查询已达上限，请基于已有来源作答"}';
          continue;
        }
        const id = "local-" + index,
          why = typeof args.reason === "string" ? args.reason : "";
        activity.step(id, [query], "searching", [], why);
        try {
          const deepKey = isDeepSeek(o.url)
            ? o.headers.Authorization?.replace(/^Bearer /, "")
            : undefined;
          const results = await queryWeb(query, o.signal, deepKey);
          activity.step(id, [query], "done", results, why);
          call.result = JSON.stringify({
            sources: results.map((r) => ({ title: r.title, url: r.url, snippet: r.content })),
          });
        } catch (e) {
          o.signal.throwIfAborted();
          activity.step(id, [query], "failed", [], why);
          call.result = '{"error":"搜索暂时不可用。告知用户本次未取得结果。"}';
        }
        lookedUp.set(query, call.result!);
      }
      if (mode === "text") {
        body = withSearchEvidence(
          o.type,
          o.body,
          [...round.calls.calls.values()].map((c) => c.result).join("\n"),
        );
        mode = "none";
      } else body = round.calls.continue(body, round.text, round.reasoning);
    }
    activity.finish();
    return { text, reasoning, search: activity.trace.steps.length ? activity.trace : undefined, usage };
  } catch (e) {
    activity.finish();
    throw e;
  }
}
