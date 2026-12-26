import { providerFetch } from "../outbound";
import { boundedText } from "../limits";
/**
 * 中转发送：整流 → 发送 → 按报错整流 → 重试一次
 *
 * 对应 cc-switch `src-tauri/src/proxy/forwarder.rs` 里「转发失败后按 rectifier 判定
 * 重写请求体并重试」的那条路径（这里只保留与 thinking / effort 相关的部分，
 * 熔断、故障转移、多供应商轮转等桌面端特性不适用于本项目）。
 *
 * 语义要点：只有**上游明确报错**才会触发重试，成功响应原样流式透传，不读 body、
 * 不缓冲，SSE 行为与改造前一致。
 */

import {
  shouldRectifyThinkingSignature,
  rectifyAnthropicRequest,
  shouldRectifyThinkingBudget,
  rectifyThinkingBudget,
  shouldDropReasoningParams,
  dropReasoningParams,
  extractErrorMessage,
} from "./rectifier";

export type RelayKind = "anthropic" | "openai";

/** 上游报错文案 → 该怎么整流；返回是否改动了 body */
function rectifyForError(body: any, message: string, kind: RelayKind): string | null {
  if (kind === "anthropic") {
    if (shouldRectifyThinkingBudget(message) && rectifyThinkingBudget(body)) {
      return "thinking-budget";
    }
    if (shouldRectifyThinkingSignature(message)) {
      const r = rectifyAnthropicRequest(body);
      if (r.applied) return "thinking-signature";
    }
  }
  if (shouldDropReasoningParams(message) && dropReasoningParams(body)) {
    return "drop-reasoning";
  }
  return null;
}

/**
 * 发送请求；上游报错且能整流时，整流后重试一次。
 *
 * @param url       上游地址
 * @param init      fetch 选项（body 会被本函数覆盖）
 * @param body      已整流过的请求体对象
 * @param kind      协议族，决定用哪套整流规则
 */
export async function sendWithRectify(
  url: string,
  init: RequestInit,
  body: any,
  kind: RelayKind,
): Promise<Response> {
  const send = (payload: any) =>
    providerFetch(url, { ...init, body: JSON.stringify(payload) });

  const first = await send(body);
  if (first.ok) return first;

  // 错误响应体一般只有几百字节，读出来判断整流方向是安全的
  const raw = await boundedText(first, 16384);
  const message = extractErrorMessage(raw);
  const action = rectifyForError(body, message, kind);

  if (!action) {
    // 不可整流：把原始错误原样还给客户端（含状态码与响应头）
    return new Response(raw, {
      status: first.status,
      statusText: first.statusText,
      headers: first.headers,
    });
  }

  console.log(`[Relay] rectify(${action}) then retry`);

  const retried = await send(body);
  if (retried.ok) return retried;

  // 重试仍失败：返回重试后的错误（更贴近真实原因），并标注已整流过
  const retriedRaw = await boundedText(retried, 16384);
  const headers = new Headers(retried.headers);
  headers.set("x-relay-rectified", action);
  return new Response(retriedRaw, {
    status: retried.status,
    statusText: retried.statusText,
    headers,
  });
}

/** 从 x-provider-name 头还原供应商名（客户端 encodeURIComponent 编码过，可含中文） */
export function readProviderName(req: Request): string {
  const raw = req.headers.get("x-provider-name") || "";
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
