/**
 * 推理 / 思考档位的参数整流
 *
 * 移植自 cc-switch（farion1231/cc-switch）：
 * - `src-tauri/src/proxy/providers/codex.rs`
 *     → infer_aggregator_platform_config / infer_codex_chat_reasoning_config
 * - `src-tauri/src/proxy/providers/transform_codex_chat.rs`
 *     → map_reasoning_effort / zen_effort_rank
 * - `src-tauri/src/proxy/thinking_optimizer.rs`
 *     → uses_adaptive_thinking / thinking_cannot_be_disabled / append_beta
 *
 * ## 为什么这比「逐档位探测」正确
 *
 * 旧实现对每个模型发 5 个真实请求去试 low~max 哪些能用。这个方法本身是错的：
 * 同一个模型在不同平台上的推理参数**完全不同**（千问走 enable_thinking、Kimi 走
 * thinking、OpenRouter 走 reasoning.effort、OpenCode Zen 走逐模型钳制的
 * reasoning_effort），所以「模型支不支持某档位」根本不是模型的属性，而是
 * 平台 × 模型 的属性。拿 reasoning_effort 去问一个只认 enable_thinking 的平台，
 * 得到的 400 只能说明参数名发错了，不能说明该档位不可用。
 *
 * cc-switch 的做法：平台优先（只看 name + baseURL，绝不掺 model 名，否则会把
 * 托管平台误判成模型官方接口），平台没命中再按模型族判定，然后把档位映射 / 钳制
 * 到该平台的合法枚举上；不合法就干脆不发这个字段，而不是拒绝请求。
 */

import { CODEX_CATALOG, type CodexCatalogRow, type CodexCatalogModelRow } from "./codex-catalog";
import { deepSeekEffort, deepSeekLevels, isOfficialDeepSeekModel } from "../../../public/assets/model-info.mjs";

export interface ReasoningConfig {
  /** 该平台/模型是否有「思考开关」 */
  supportsThinking: boolean;
  /** 该平台/模型是否接受 effort 档位 */
  supportsEffort: boolean;
  /** 思考开关的字段名：thinking / enable_thinking / reasoning_split / none */
  thinkingParam: string;
  /** effort 的字段名：reasoning_effort / reasoning.effort / none */
  effortParam: string;
  /** 档位取值映射模式：deepseek / openrouter / low_high / zen / passthrough */
  effortValueMode: string;
  /** zen 模式下该模型声明的合法档位（无表则不发 effort） */
  effortLevels?: string[] | null;
}

const PASSTHROUGH: ReasoningConfig = {
  supportsThinking: true,
  supportsEffort: true,
  thinkingParam: "none",
  effortParam: "reasoning_effort",
  effortValueMode: "passthrough",
  effortLevels: null,
};

/**
 * 聚合 / 托管平台的 reasoning 接口由平台决定：同一个模型在不同平台参数可能完全不同。
 * 仅以平台标识（name / baseURL）判定，绝不掺入 model 名。
 */
function inferAggregatorPlatformConfig(
  name: string,
  baseUrl: string,
): ReasoningConfig | null {
  const platform = `${name} ${baseUrl}`;

  // OpenRouter：用原生归一化对象 reasoning:{effort}，由 OpenRouter 翻译成各底层模型的
  // 正确推理参数。枚举为 xhigh|high|medium|low|minimal（无 max）。
  if (platform.includes("openrouter")) {
    return {
      supportsThinking: false,
      supportsEffort: true,
      thinkingParam: "none",
      effortParam: "reasoning.effort",
      effortValueMode: "openrouter",
      effortLevels: null, // 由 resolveReasoningConfig 查目录填上
    };
  }

  // SiliconFlow：平台级统一 enable_thinking，用 thinking_budget 控制深度，不吃 effort
  if (platform.includes("siliconflow")) {
    return {
      supportsThinking: true,
      supportsEffort: false,
      thinkingParam: "enable_thinking",
      effortParam: "none",
      effortValueMode: "passthrough",
      effortLevels: null, // 由 resolveReasoningConfig 查目录填上
    };
  }

  // ModelScope 魔搭：与 SiliconFlow 同构
  if (platform.includes("modelscope")) {
    return {
      supportsThinking: true,
      supportsEffort: false,
      thinkingParam: "enable_thinking",
      effortParam: "none",
      effortValueMode: "passthrough",
      effortLevels: null, // 由 resolveReasoningConfig 查目录填上
    };
  }

  // OpenCode Zen（opencode.ai 网关）：顶层 reasoning_effort，合法档位逐模型。
  // 匹配域名而非裸 "opencode"，避免误伤名字含 opencode 的无关供应商。
  if (platform.includes("opencode.ai")) {
    return {
      supportsThinking: true,
      supportsEffort: true,
      thinkingParam: "none",
      effortParam: "reasoning_effort",
      effortValueMode: "zen",
      effortLevels: null, // 由 resolveReasoningConfig 按模型查表填上
    };
  }

  return null;
}

/* ---------------- Codex 目录查询 ---------------- */

function hostOf(url: string): string {
  try {
    return new URL(url.includes("://") ? url : `https://${url}`).host.toLowerCase();
  } catch {
    return "";
  }
}

/** 按 baseURL 主机名（优先）或预设名匹配 Codex 目录里的那一条 */
export function findCatalogRow(
  providerName: string,
  baseUrl: string,
): CodexCatalogRow | null {
  const host = hostOf(baseUrl);
  if (host) {
    const byHost = CODEX_CATALOG.find((row) => row.hosts.includes(host));
    if (byHost) return byHost;
  }
  const name = (providerName || "").trim().toLowerCase();
  if (name) {
    const byName = CODEX_CATALOG.find((row) => row.name.toLowerCase() === name);
    if (byName) return byName;
  }
  return null;
}

/** 在目录条目里按模型名找那一行（先精确，再按尾段宽松匹配） */
export function findCatalogModel(
  row: CodexCatalogRow | null,
  model: string,
): CodexCatalogModelRow | null {
  if (!row?.models?.length) return null;
  const n = (model || "").trim().toLowerCase();
  if (!n) return null;
  const tail = n.split("/").pop() || n;
  return (
    row.models.find((m) => m.m.toLowerCase() === n) ||
    row.models.find((m) => (m.m.toLowerCase().split("/").pop() || "") === tail) ||
    null
  );
}

/**
 * 解析某个「供应商 × 模型」组合该怎么发推理参数。
 *
 * 优先级与 cc-switch `resolve_codex_chat_reasoning_config` 一致：
 *   1. 目录里该预设**显式声明**的 codexChatReasoning（人工照官方文档盘点，最准）
 *   2. 按平台标识推断（只看 name + baseURL）
 *   3. 按模型族推断
 *   4. 通用 OpenAI 语义透传
 * 合法档位表则始终从目录的 modelCatalog.reasoningLevels 查。
 */
export function resolveReasoningConfig(
  providerName: string,
  baseUrl: string,
  model: string,
): ReasoningConfig {
  const name = (providerName || "").toLowerCase();
  const base = (baseUrl || "").toLowerCase();
  const mdl = (model || "").toLowerCase();

  if (isOfficialDeepSeekModel(baseUrl, mdl)) {
    return {
      supportsThinking: true, supportsEffort: true, thinkingParam: "thinking",
      effortParam: "reasoning_effort", effortValueMode: "deepseek_official", effortLevels: deepSeekLevels,
    };
  }

  const row = findCatalogRow(providerName, baseUrl);
  // 该模型在目录里声明的合法档位（如 kimi-k3 = low|high|max、glm-5.2 = high|max）
  const levels = findCatalogModel(row, model)?.lv ?? null;

  const withLevels = (cfg: ReasoningConfig): ReasoningConfig => ({
    ...cfg,
    effortLevels: levels ?? cfg.effortLevels ?? null,
  });

  // 0. 原生 Responses 直连：Codex 客户端直接发 reasoning.effort，合法档位就是目录
  //    为该模型声明的那几档。这条必须先于 cr / 模型族推断——后两者描述的是
  //    **Chat Completions 本地路由**下的形态，跟原生 Responses 不是一回事
  //    （同一个 Kimi：走 chat 时不吃 effort 只有 thinking 开关，走 responses 时吃）。
  if (row?.fmt === "openai_responses" && levels?.length) {
    return {
      supportsThinking: true,
      supportsEffort: true,
      thinkingParam: "none",
      effortParam: "reasoning_effort",
      effortValueMode: "zen", // 复用「钳到不小于请求的最近合法档」的语义
      effortLevels: levels,
    };
  }

  // 1. 目录里显式声明的形态最优先——它是照各家官方文档盘点的，比任何推断准。
  //    （例：SiliconFlow 的推断规则说不吃 effort，但预设明确声明它吃 deepseek 映射的
  //     reasoning_effort；显式声明就是用来推翻推断的。）
  if (row?.cr) {
    const cr = row.cr;
    const supportsEffort = cr.supportsEffort ?? false;
    return withLevels({
      // 与 cc-switch normalize_codex_chat_reasoning_config 对齐：
      // 声明了吃 effort 却没说 thinking，视为也支持 thinking
      supportsThinking: cr.supportsThinking ?? (supportsEffort ? true : false),
      supportsEffort,
      thinkingParam: cr.thinkingParam || "none",
      effortParam: cr.effortParam || "none",
      effortValueMode: cr.effortValueMode || "passthrough",
      effortLevels: levels,
    });
  }

  // 2. 平台推断
  const platform = inferAggregatorPlatformConfig(name, base);
  if (platform) return withLevels(platform);

  // 3. 模型族推断
  const haystack = `${name} ${base} ${mdl}`;

  if (haystack.includes("deepseek")) {
    return {
      supportsThinking: true,
      supportsEffort: true,
      thinkingParam: "thinking",
      effortParam: "reasoning_effort",
      effortValueMode: "deepseek",
      effortLevels: levels,
    };
  }

  // StepFun：只有 step-3.5-flash-2603（low/high）与 step-3.7-flash（low/medium/high）
  // 暴露 effort，其余 step 模型不暴露；全系无思考开关。
  if (haystack.includes("stepfun") || haystack.includes("step-3.5-flash-2603")) {
    return {
      supportsThinking: true,
      supportsEffort: mdl.includes("2603") || mdl.includes("step-3.7-flash"),
      thinkingParam: "none",
      effortParam: "reasoning_effort",
      effortValueMode: mdl.includes("2603") ? "low_high" : "passthrough",
      effortLevels: levels,
    };
  }

  if (haystack.includes("kimi") || haystack.includes("moonshot")) {
    return {
      supportsThinking: true,
      supportsEffort: false,
      thinkingParam: "thinking",
      effortParam: "none",
      effortValueMode: "passthrough",
      effortLevels: levels,
    };
  }

  if (
    haystack.includes("glm") ||
    haystack.includes("zhipu") ||
    haystack.includes("z.ai")
  ) {
    return {
      supportsThinking: true,
      supportsEffort: false,
      thinkingParam: "thinking",
      effortParam: "none",
      effortValueMode: "passthrough",
      effortLevels: levels,
    };
  }

  if (
    haystack.includes("qwen") ||
    haystack.includes("dashscope") ||
    haystack.includes("bailian") ||
    haystack.includes("aliyuncs")
  ) {
    return {
      supportsThinking: true,
      supportsEffort: false,
      thinkingParam: "enable_thinking",
      effortParam: "none",
      effortValueMode: "passthrough",
      effortLevels: levels,
    };
  }

  if (haystack.includes("minimax")) {
    return {
      supportsThinking: true,
      supportsEffort: false,
      thinkingParam: "reasoning_split",
      effortParam: "none",
      effortValueMode: "passthrough",
      effortLevels: levels,
    };
  }

  if (haystack.includes("mimo")) {
    return {
      supportsThinking: true,
      supportsEffort: false,
      thinkingParam: "thinking",
      effortParam: "none",
      effortValueMode: "passthrough",
      effortLevels: levels,
    };
  }

  // 4. 通用 OpenAI 语义透传
  return { ...PASSTHROUGH, effortLevels: levels };
}

/** Codex 规范档位序，供 zen 逐模型钳制做大小比较 */
function effortRank(effort: string): number | null {
  switch ((effort || "").trim().toLowerCase()) {
    case "minimal": return 0;
    case "low": return 1;
    case "medium": return 2;
    case "high": return 3;
    case "xhigh": return 4;
    case "max": return 5;
    case "ultra": return 6;
    default: return null;
  }
}

/**
 * 把请求的档位映射 / 钳制到该平台的合法枚举；返回 null 表示这个字段不该发。
 */
export function mapReasoningEffort(
  effort: string,
  mode?: string | null,
  effortLevels?: string[] | null,
): string | null {
  const e = (effort || "").trim().toLowerCase();
  if (!e || e === "none" || e === "off" || e === "disabled") return null;

  switch (mode || "passthrough") {
    case "deepseek_official": {
      const level = deepSeekEffort(e);
      return level === "default" ? null : level;
    }
    case "deepseek":
      return ["max", "xhigh", "ultra"].includes(e) ? "max" : "high";

    case "low_high":
      return ["minimal", "low"].includes(e) ? "low" : "high";

    // OpenRouter 枚举无 max；max 会触发 400 Invalid option，钳到最高合法档 xhigh
    case "openrouter":
      if (["max", "xhigh", "ultra"].includes(e)) return "xhigh";
      return ["high", "medium", "low", "minimal"].includes(e) ? e : null;

    // OpenCode Zen：合法档位逐模型。有表 → 钳到「不小于请求的最近合法档」，请求超出
    // 最高档则取最高合法档。
    //
    // 相对 cc-switch 的改动：原版在「查不到该模型的档位表」时直接不发 reasoning_effort
    // （fail-closed），因为它面向 CLI，宁可少发也不能让请求失败。本项目里档位是用户在
    // 界面上亲手选的，静默忽略比报错更糟，所以无表时退回 passthrough 原值透传——万一
    // 上游不认，rectifier.ts 会按报错撤掉档位重试一次，兜得住。
    case "zen": {
      if (!effortLevels || !effortLevels.length) {
        return mapReasoningEffort(e, "passthrough", null);
      }
      const requested = effortRank(e);
      if (requested == null) return null;
      const ranked = effortLevels
        .map((lv) => ({ rank: effortRank(lv), lv }))
        .filter((x): x is { rank: number; lv: string } => x.rank != null);
      if (!ranked.length) return null;
      const atOrAbove = ranked.filter((x) => x.rank >= requested);
      if (atOrAbove.length) {
        return atOrAbove.reduce((a, b) => (b.rank < a.rank ? b : a)).lv;
      }
      return ranked.reduce((a, b) => (b.rank > a.rank ? b : a)).lv;
    }

    default:
      return ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"].includes(e)
        ? e
        : null;
  }
}

/* ============ Anthropic 侧：thinking 形态按模型族分流 ============ */

function normalizeModelName(model: string): string {
  return (model || "").trim().toLowerCase().replace(/[._]/g, "-");
}

/** 走 adaptive thinking + output_config.effort 的模型族 */
export function usesAdaptiveThinking(model: string): boolean {
  const n = normalizeModelName(model);
  return [
    "fable-5",
    "mythos-5",
    "mythos-preview",
    "sonnet-5",
    "opus-5",
    "opus-4-8",
    "opus-4-7",
    "opus-4-6",
    "sonnet-4-6",
  ].some((needle) => n.includes(needle));
}

/** 拒绝 thinking:{"type":"disabled"} 的模型 */
export function thinkingCannotBeDisabled(model: string): boolean {
  const n = normalizeModelName(model);
  return ["fable-5", "mythos-5"].some((needle) => n.includes(needle));
}

/** 追加 beta 标识到 anthropic_beta 数组（去重） */
export function appendBeta(body: any, beta: string): void {
  if (Array.isArray(body.anthropic_beta)) {
    if (!body.anthropic_beta.includes(beta)) body.anthropic_beta.push(beta);
    return;
  }
  body.anthropic_beta = [beta];
}
