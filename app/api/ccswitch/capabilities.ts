/**
 * 模型图片输入能力
 *
 * 移植自 cc-switch `src-tauri/src/model_capabilities.rs`（farion1231/cc-switch）。
 *
 * ## 为什么是「白名单 + fail-open」而不是探测
 *
 * 旧实现靠发一张测试图去试模型收不收——但报错文本千奇百怪，限流 / 余额 / 网关参数
 * 校验都会被误读成「不支持图片」，然后真正能识图的模型被静默剥掉图片。
 *
 * cc-switch 的做法：只维护一份**确认过的纯文本模型**名单，名单外一律按「支持」处理
 * （fail-open）。名单是精确匹配而非前缀匹配——新出的 -vision / -vl 变体不会被父型号
 * 连坐拦掉。代价是纯文本模型收到图片时会被上游报错，但这个错来自上游、是真的，
 * 比自己猜错强。
 */

export type ImageInputCapability = "supported" | "unsupported" | "unknown";

/** 上下文标记（如 GLM-5.2[1M]）在归一化时剥掉 */
const ONE_M_CONTEXT_MARKER = "[1m]";

function normalizeModelId(value: string): string {
  let normalized = (value || "")
    .trim()
    .replace(/^models\//, "")
    .trim()
    .toLowerCase();
  if (normalized.endsWith(ONE_M_CONTEXT_MARKER)) {
    normalized = normalized.slice(0, -ONE_M_CONTEXT_MARKER.length).trim();
  }
  return normalized;
}

/**
 * 确认为纯文本（不收图片）的模型。精确匹配尾段，不做前缀继承。
 */
export function isConfirmedTextOnlyModel(model: string): boolean {
  const normalized = normalizeModelId(model);
  const tail = normalized.split("/").pop() || normalized;

  const CONFIRMED_TAILS = [
    "ark-code-latest",
    "deepseek-chat",
    "deepseek-reasoner",
    // deepseek-v4-flash / v4-pro 故意不在名单：官方已把它们路由到识图的 Flash，
    // 继续按纯文本硬拦会把图片剥掉，必须 fail-open。
    "glm-5.1",
    // 精确而非前缀：GLM 视觉模型是 v 后缀（glm-5.2v），必须保持可识图
    "glm-5.2",
    "glm-5.3",
    "kat-coder",
    "kat-coder-pro",
    "kat-coder-pro v1",
    "kat-coder-pro v2",
    "kat-coder-pro-v1",
    "kat-coder-pro-v2",
    "ling-2.5-1t",
    "longcat-2.0",
    "longcat-flash-chat",
    "minimax-m2.7",
    "minimax-m2.7-highspeed",
    "mimo-v2.5-pro",
    "qwen3-coder-480b",
    "qwen3-coder-480b-a35b-instruct",
    "qwen3-coder-flash",
    "qwen3-coder-next",
    "qwen3-coder-plus",
    "step-3.5-flash",
    "step-3.5-flash-2603",
    "us.deepseek.r1-v1",
  ];

  return CONFIRMED_TAILS.includes(tail);
}

/**
 * 先看显式声明，再查纯文本名单；都没有则 unknown（按可用处理，不剥图片）。
 */
export function resolveImageInputCapability(
  model: string,
  declaredSupport?: boolean | null,
  useConfirmedRegistry = true,
): ImageInputCapability {
  if (declaredSupport === true) return "supported";
  if (declaredSupport === false) return "unsupported";
  if (useConfirmedRegistry && isConfirmedTextOnlyModel(model)) return "unsupported";
  return "unknown";
}
