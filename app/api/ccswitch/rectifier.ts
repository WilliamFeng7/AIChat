/**
 * 请求整流器（rectify-and-retry）
 *
 * 移植自 cc-switch（farion1231/cc-switch）：
 * - `src-tauri/src/proxy/thinking_rectifier.rs`        → thinking 签名整流
 * - `src-tauri/src/proxy/thinking_budget_rectifier.rs` → thinking budget 整流
 *
 * 中转站/第三方网关对 thinking 相关参数的容忍度参差不齐，同一份请求体在 A 站能跑、
 * 在 B 站 400。cc-switch 的处理不是提前探测「这个站支不支持」，而是**发出去、看
 * 报错、按报错整流、重试一次**——报错文本本身就是最准确的能力声明，比任何探测都可靠。
 *
 * 触发条件刻意写得很窄（必须同时命中多个关键词），避免把限流 / 余额不足之类
 * 与 thinking 无关的错误也拿去整流。
 */

export interface RectifyResult {
  applied: boolean;
  removedThinkingBlocks: number;
  removedRedactedThinkingBlocks: number;
  removedSignatureFields: number;
}

/* ---------------- thinking 签名整流 ---------------- */

/** 检测错误是否属于「thinking 签名 / 块结构」类，需要整流后重试 */
export function shouldRectifyThinkingSignature(errorMessage?: string | null): boolean {
  if (!errorMessage) return false;
  const lower = errorMessage.toLowerCase();

  // 场景1：thinking block 中的签名无效
  if (
    lower.includes("invalid") &&
    lower.includes("signature") &&
    lower.includes("thinking") &&
    lower.includes("block")
  ) return true;

  // 场景1b：Gemini / 第三方渠道返回 "Thought signature is not valid"
  if (
    lower.includes("thought signature") &&
    (lower.includes("not valid") || lower.includes("invalid"))
  ) return true;

  // 场景2：assistant 消息必须以 thinking block 开头
  if (lower.includes("must start with a thinking block")) return true;

  // 场景3：expected thinking or redacted_thinking, found tool_use
  if (
    lower.includes("expected") &&
    (lower.includes("thinking") || lower.includes("redacted_thinking")) &&
    lower.includes("found") &&
    lower.includes("tool_use")
  ) return true;

  // 场景4：signature 字段必需但缺失
  if (lower.includes("signature") && lower.includes("field required")) return true;

  // 场景5：signature 字段不被接受（第三方渠道）
  if (lower.includes("signature") && lower.includes("extra inputs are not permitted"))
    return true;

  // 场景6：thinking/redacted_thinking 块被修改
  if (
    (lower.includes("thinking") || lower.includes("redacted_thinking")) &&
    lower.includes("cannot be modified")
  ) return true;

  // 场景7：非法请求兜底
  if (
    lower.includes("非法请求") ||
    lower.includes("illegal request") ||
    lower.includes("invalid request")
  ) return true;

  return false;
}

/** 判断是否需要删除顶层 thinking 字段 */
function shouldRemoveTopLevelThinking(body: any): boolean {
  // 与 cc-switch 对齐：仅 type=enabled 视为开启
  if (body?.thinking?.type !== "enabled") return false;

  const messages: any[] = Array.isArray(body?.messages) ? body.messages : [];
  const lastAssistant = [...messages].reverse().find((m) => m?.role === "assistant");
  const content = lastAssistant?.content;
  if (!Array.isArray(content) || !content.length) return false;

  const firstType = content[0]?.type;
  const missingThinkingPrefix =
    firstType !== "thinking" && firstType !== "redacted_thinking";
  if (!missingThinkingPrefix) return false;

  return content.some((b: any) => b?.type === "tool_use");
}

/**
 * 对 Anthropic 请求体做最小侵入整流（原地修改）：
 * - 移除 messages[*].content 里的 thinking / redacted_thinking block
 * - 移除非 thinking block 上遗留的 signature 字段
 * - 特定条件下删除顶层 thinking 字段
 */
export function rectifyAnthropicRequest(body: any): RectifyResult {
  const result: RectifyResult = {
    applied: false,
    removedThinkingBlocks: 0,
    removedRedactedThinkingBlocks: 0,
    removedSignatureFields: 0,
  };

  if (!Array.isArray(body?.messages)) return result;

  for (const msg of body.messages) {
    const content = msg?.content;
    if (!Array.isArray(content)) continue;

    const newContent: any[] = [];
    let modified = false;

    for (const block of content) {
      const blockType = block?.type;

      if (blockType === "thinking") {
        result.removedThinkingBlocks += 1;
        modified = true;
        continue;
      }
      if (blockType === "redacted_thinking") {
        result.removedRedactedThinkingBlocks += 1;
        modified = true;
        continue;
      }

      if (block && typeof block === "object" && "signature" in block) {
        const clone = { ...block };
        delete clone.signature;
        result.removedSignatureFields += 1;
        modified = true;
        newContent.push(clone);
        continue;
      }

      newContent.push(block);
    }

    if (modified) {
      result.applied = true;
      msg.content = newContent;
    }
  }

  if (shouldRemoveTopLevelThinking(body)) {
    delete body.thinking;
    result.applied = true;
  }

  return result;
}

/* ---------------- thinking budget 整流 ---------------- */

const MAX_THINKING_BUDGET = 32000;
const MAX_TOKENS_VALUE = 64000;
const MIN_MAX_TOKENS_FOR_BUDGET = MAX_THINKING_BUDGET + 1;

/** 仅在报错同时包含 budget_tokens + thinking + 1024 约束时触发 */
export function shouldRectifyThinkingBudget(errorMessage?: string | null): boolean {
  if (!errorMessage) return false;
  const lower = errorMessage.toLowerCase();

  const hasBudgetRef =
    lower.includes("budget_tokens") || lower.includes("budget tokens");
  const hasThinkingRef = lower.includes("thinking");
  const has1024 =
    lower.includes("greater than or equal to 1024") ||
    lower.includes(">= 1024") ||
    (lower.includes("1024") && lower.includes("input should be"));

  return hasBudgetRef && hasThinkingRef && has1024;
}

/**
 * budget 整流（原地修改）：
 * - thinking.type = "enabled"、thinking.budget_tokens = 32000
 * - max_tokens < 32001 时设为 64000
 * - adaptive 请求不改写
 */
export function rectifyThinkingBudget(body: any): boolean {
  if (body?.thinking?.type === "adaptive") return false;

  const beforeMaxTokens = typeof body?.max_tokens === "number" ? body.max_tokens : null;
  const beforeType = body?.thinking?.type;
  const beforeBudget = body?.thinking?.budget_tokens;

  if (!body.thinking || typeof body.thinking !== "object") body.thinking = {};

  body.thinking.type = "enabled";
  body.thinking.budget_tokens = MAX_THINKING_BUDGET;

  if (beforeMaxTokens == null || beforeMaxTokens < MIN_MAX_TOKENS_FOR_BUDGET) {
    body.max_tokens = MAX_TOKENS_VALUE;
  }

  return (
    beforeType !== body.thinking.type ||
    beforeBudget !== body.thinking.budget_tokens ||
    beforeMaxTokens !== body.max_tokens
  );
}

/* ---------------- effort 类报错：直接撤掉档位重试 ---------------- */

/**
 * 报错明确指向 effort / reasoning / thinking 参数本身不被接受时，
 * 撤掉这些字段原样重试一次——用户要的是拿到回答，不是拿到一个 400。
 */
export function shouldDropReasoningParams(errorMessage?: string | null): boolean {
  if (!errorMessage) return false;
  const lower = errorMessage.toLowerCase();
  const mentionsParam =
    lower.includes("reasoning_effort") ||
    lower.includes("output_config") ||
    lower.includes("enable_thinking") ||
    lower.includes("effort") ||
    lower.includes("thinking");
  if (!mentionsParam) return false;

  return (
    lower.includes("unsupported") ||
    lower.includes("not supported") ||
    lower.includes("unrecognized") ||
    lower.includes("unknown") ||
    lower.includes("invalid") ||
    lower.includes("extra inputs are not permitted") ||
    lower.includes("not allowed") ||
    lower.includes("不支持")
  );
}

/** 撤掉请求体上所有推理档位相关字段（原地修改）；返回是否真的改了 */
export function dropReasoningParams(body: any): boolean {
  let changed = false;
  for (const key of [
    "reasoning_effort",
    "reasoning",
    "output_config",
    "thinking",
    "enable_thinking",
    "reasoning_split",
  ]) {
    if (body && typeof body === "object" && key in body) {
      delete body[key];
      changed = true;
    }
  }
  return changed;
}

/** 从上游错误响应体里提取可读的错误文案 */
export function extractErrorMessage(raw: string): string {
  if (!raw) return "";
  try {
    const j = JSON.parse(raw);
    return (
      j?.error?.message ||
      j?.error?.msg ||
      j?.message ||
      (typeof j?.error === "string" ? j.error : "") ||
      raw
    );
  } catch {
    return raw;
  }
}
