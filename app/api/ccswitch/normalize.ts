/**
 * 出站请求体整流：把「用户选的思考档位」翻译成当前平台 × 模型真正认的参数形态。
 *
 * 组合自 cc-switch（farion1231/cc-switch）的：
 * - proxy/providers/codex.rs          → 平台 / 模型族 reasoning 形态判定
 * - proxy/providers/transform_codex_chat.rs → 档位取值映射与钳制
 * - proxy/thinking_optimizer.rs       → Anthropic adaptive / legacy thinking 分流
 *
 * 相对 cc-switch 的改动（用户口径）：cc-switch 的 thinking_optimizer 把 effort 恒定
 * 拉满成 "max"（它面向 CLI 编码场景），这里改为**尊重用户在界面上选的档位**。
 */

import {
  resolveReasoningConfig,
  mapReasoningEffort,
  usesAdaptiveThinking,
  thinkingCannotBeDisabled,
  appendBeta,
} from "./reasoning";
import { deepSeekEffort, isOfficialDeepSeekModel } from "../../../public/assets/model-info.mjs";

export interface ProviderIdentity {
  /** 供应商显示名（参与平台判定） */
  name: string;
  /** 供应商 baseURL（参与平台判定） */
  baseUrl: string;
}

const OFF_VALUES = new Set(["none", "off", "disabled"]);

/** 从请求体里读出「用户请求的档位」，顺带把原始字段清掉 */
function takeRequestedEffort(body: any): string | null {
  let effort: string | null = null;

  if (typeof body?.reasoning_effort === "string") {
    effort = body.reasoning_effort;
  } else if (typeof body?.reasoning?.effort === "string") {
    effort = body.reasoning.effort;
  } else if (typeof body?.output_config?.effort === "string") {
    effort = body.output_config.effort;
  }

  return effort ? effort.trim().toLowerCase() : null;
}

/** 按平台约定写「思考开关」 */
function applyThinkingToggle(body: any, param: string, on: boolean): void {
  switch (param) {
    case "thinking":
      body.thinking = on ? { type: "enabled" } : { type: "disabled" };
      break;
    case "enable_thinking":
      body.enable_thinking = on;
      break;
    case "reasoning_split":
      body.reasoning_split = on;
      break;
    default:
      break; // "none"：该平台没有思考开关，什么都不发
  }
}

/**
 * OpenAI 兼容请求体整流。
 *
 * 关键点：`reasoning_effort` **不是通用参数**。千问走 enable_thinking、Kimi/GLM 走
 * thinking、OpenRouter 走 reasoning.effort、OpenCode Zen 走逐模型钳制的
 * reasoning_effort。发错字段得到的 400 与「档位不可用」毫无关系。
 */
export function normalizeOpenAIBody(body: any, provider: ProviderIdentity): any {
  if (!body || typeof body !== "object") return body;

  const model = typeof body.model === "string" ? body.model : "";
  const requested = takeRequestedEffort(body);

  // 先把所有档位字段清空，再按该平台的形态重写，避免两种形态并存触发 400
  delete body.reasoning_effort;
  delete body.reasoning;

  if (!requested) return body;

  const cfg = resolveReasoningConfig(provider.name, provider.baseUrl, model);
  const wantsThinking = !OFF_VALUES.has(requested);

  if (cfg.supportsThinking) {
    applyThinkingToggle(body, cfg.thinkingParam, wantsThinking);
  }

  if (!wantsThinking || !cfg.supportsEffort) return body;

  const mapped = mapReasoningEffort(requested, cfg.effortValueMode, cfg.effortLevels);
  if (!mapped) return body; // 该平台没有对应合法档位 → 干脆不发这个字段

  if (cfg.effortParam === "reasoning.effort") {
    body.reasoning = { effort: mapped };
  } else if (cfg.effortParam === "reasoning_effort") {
    body.reasoning_effort = mapped;
  }

  return body;
}

/**
 * Anthropic 请求体整流：thinking 形态按模型族分流。
 *
 * 新一代模型（opus-5 / sonnet-5 / fable-5 …）走 `thinking:{type:"adaptive"}` +
 * `output_config.effort`；老模型只认 `thinking:{type:"enabled", budget_tokens}`。
 * 把新写法发给老模型、或把老写法发给新模型，都是 400。
 */
export function normalizeAnthropicBody(body: any, provider: ProviderIdentity): any {
  if (!body || typeof body !== "object") return body;

  const model = typeof body.model === "string" ? body.model : "";
  if (!model) return body;

  const lower = model.toLowerCase();
  const requested = takeRequestedEffort(body);

  if (isOfficialDeepSeekModel(provider.baseUrl, lower) && requested) {
    const level = deepSeekEffort(requested);
    if (level === "default") return body;
    delete body.reasoning_effort;
    delete body.reasoning;
    body.thinking = { type: level === "none" ? "disabled" : "enabled" };
    if (level === "none") delete body.output_config;
    else body.output_config = { ...body.output_config, effort: level };
    return body;
  }

  // haiku 系不走思考优化，原样放行
  if (lower.includes("haiku")) return body;

  // 明确要求关思考
  if (requested && OFF_VALUES.has(requested)) {
    delete body.output_config;
    if (thinkingCannotBeDisabled(model)) {
      // 这些模型拒绝 thinking:{"type":"disabled"}：直接不发 thinking 字段
      delete body.thinking;
    } else {
      body.thinking = { type: "disabled" };
    }
    return body;
  }

  // 未选档位：不主动改写（模型自己决定）
  if (!requested) return body;

  if (usesAdaptiveThinking(model)) {
    body.thinking = { type: "adaptive" };
    body.output_config = { ...(body.output_config || {}), effort: requested };
    appendBeta(body, "context-1m-2025-08-07");
    return body;
  }

  // legacy 路径：老模型不认 adaptive / output_config
  delete body.output_config;

  const maxTokens = typeof body.max_tokens === "number" ? body.max_tokens : 16384;
  const budgetTarget = Math.max(1024, maxTokens - 1);

  const thinkingType = body?.thinking?.type;
  if (thinkingType == null || thinkingType === "disabled" || thinkingType === "adaptive") {
    body.thinking = { type: "enabled", budget_tokens: budgetTarget };
  } else if (thinkingType === "enabled") {
    const current = Number(body.thinking.budget_tokens) || 0;
    if (current < budgetTarget) body.thinking.budget_tokens = budgetTarget;
  }
  appendBeta(body, "interleaved-thinking-2025-05-14");

  return body;
}

/* ---------------- OpenAI Responses API（/v1/responses） ---------------- */

/** Responses API 拒绝小于 16 的 max_output_tokens（cc-switch RESPONSES_MIN_MAX_OUTPUT_TOKENS） */
export const RESPONSES_MIN_MAX_OUTPUT_TOKENS = 16;

/**
 * Responses 请求体整流。
 *
 * 形态与 Chat Completions 完全不同（`input` 而非 `messages`、`instructions` 而非
 * system 消息、`max_output_tokens` 而非 `max_tokens`、`reasoning:{effort}` 而非
 * 顶层 `reasoning_effort`），对应 cc-switch `proxy/providers/transform_responses.rs`。
 */
export function normalizeResponsesBody(body: any, provider: ProviderIdentity): any {
  if (!body || typeof body !== "object") return body;

  const model = typeof body.model === "string" ? body.model : "";
  const requested = takeRequestedEffort(body);

  // 清掉 Chat 形态的档位字段，避免两种形态并存
  delete body.reasoning_effort;
  delete body.reasoning;
  delete body.output_config;

  if (typeof body.max_output_tokens === "number" &&
      body.max_output_tokens > 0 &&
      body.max_output_tokens < RESPONSES_MIN_MAX_OUTPUT_TOKENS) {
    body.max_output_tokens = RESPONSES_MIN_MAX_OUTPUT_TOKENS;
  }

  if (!requested) return body;
  if (isOfficialDeepSeekModel(provider.baseUrl, model)) {
    const level = deepSeekEffort(requested);
    if (level !== "default") body.reasoning = { effort: level };
    return body;
  }
  if (OFF_VALUES.has(requested)) return body;

  // 档位仍按「平台 × 模型」映射 / 钳制，只是写到 reasoning.effort 上
  const cfg = resolveReasoningConfig(provider.name, provider.baseUrl, model);
  const mapped = cfg.supportsEffort
    ? mapReasoningEffort(requested, cfg.effortValueMode, cfg.effortLevels)
    : mapReasoningEffort(requested, "passthrough", cfg.effortLevels);

  if (mapped) body.reasoning = { effort: mapped, summary: "auto" };
  return body;
}
