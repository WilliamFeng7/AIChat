import { providerFetch } from "../outbound";
import { boundedText } from "../limits";
/**
 * 模型列表获取服务
 *
 * 移植自 cc-switch `src-tauri/src/services/model_fetch.rs`（farion1231/cc-switch），
 * 逻辑与其一一对应，只把 Rust/reqwest 换成 TS/fetch。
 *
 * 通过 OpenAI 兼容的 GET /v1/models 端点获取供应商可用模型列表。主要面向第三方
 * 中转 / 聚合站（硅基流动、OpenRouter、OpenCode Zen 等），以及把 Anthropic 协议
 * 挂在兼容子路径上的官方供应商（DeepSeek、Kimi、智谱 GLM 等）。
 *
 * 核心在于「候选 URL 列表」：用户填的 baseURL 形态千奇百怪（带 /v1、带 /v4、带
 * /anthropic 兼容子路径），单条硬拼必然踩 404。这里按序试候选，只有 404/405 才
 * 换下一条，其他状态码直接如实返回。
 */

export interface FetchedModel {
  id: string;
  displayName?: string;
  ownedBy?: string;
}

const FETCH_TIMEOUT_MS = 15_000;

/** 404/405 响应体截断长度：避免把几十 KB 的 HTML 404 页整页塞进错误串 */
const ERROR_BODY_MAX_CHARS = 512;

/**
 * 已知的「Anthropic 协议兼容子路径」后缀；按长度降序，最长前缀优先匹配
 * （否则 /anthropic 会提前吃掉 /api/anthropic 的场景，剥出残缺的 .../api 根）。
 */
const KNOWN_COMPAT_SUFFIXES = [
  "/api/claudecode",
  "/api/anthropic",
  "/apps/anthropic",
  "/api/coding",
  "/claudecode",
  "/anthropic",
  "/step_plan",
  "/coding",
  "/claude",
];

/**
 * 判断 baseURL 是否以 OpenAI 风格的版本段 /v{N} 结尾（N 为一个或多个数字），
 * 例如 /v1、.../paas/v4。这类 URL 版本号已在路径里，模型端点应为 {base}/models，
 * 不能再补 /v1（智谱 Coding Plan 即 .../coding/paas/v4）。
 */
export function endsWithVersionSegment(url: string): boolean {
  const last = url.split("/").pop() || "";
  if (!last.startsWith("v")) return false;
  const digits = last.slice(1);
  return digits.length > 0 && /^\d+$/.test(digits);
}

/** 若 baseURL 以任一已知兼容子路径结尾，返回剥离后的剩余部分；否则 null */
export function stripCompatSuffix(baseUrl: string): string | null {
  for (const suffix of KNOWN_COMPAT_SUFFIXES) {
    if (baseUrl.endsWith(suffix)) {
      return baseUrl.slice(0, baseUrl.length - suffix.length);
    }
  }
  return null;
}

/**
 * 构造「模型列表端点」的候选 URL 列表
 *
 * 候选顺序：
 * 1. modelsUrlOverride 非空 → 只返回它
 * 2. baseURL 拼 /v1/models；若已以版本段 /v{N} 结尾，版本号已在路径里，改拼 /models
 * 3. 版本段非 /v1（如 /v4）时再追加 /v1/models 作为兜底次候选
 * 4. 若 baseURL 命中 KNOWN_COMPAT_SUFFIXES，剥离后缀再拼 /v1/models、/models
 *
 * 结果已去重且保持首次出现顺序。
 */
export function buildModelsUrlCandidates(
  baseUrl: string,
  isFullUrl = false,
  modelsUrlOverride?: string | null,
): string[] {
  const override = (modelsUrlOverride || "").trim();
  if (override) return [override];

  const trimmed = (baseUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) throw new Error("Base URL is empty");

  const candidates: string[] = [];

  if (isFullUrl) {
    const idx = trimmed.indexOf("/v1/");
    if (idx >= 0) {
      candidates.push(`${trimmed.slice(0, idx)}/v1/models`);
    } else {
      const slash = trimmed.lastIndexOf("/");
      if (slash >= 0) {
        const root = trimmed.slice(0, slash);
        const scheme = root.indexOf("://");
        if (scheme >= 0 && root.length > scheme + 3) {
          candidates.push(`${root}/v1/models`);
        }
      }
    }
    if (!candidates.length) {
      throw new Error("Cannot derive models endpoint from full URL");
    }
    return candidates;
  }

  if (endsWithVersionSegment(trimmed)) {
    candidates.push(`${trimmed}/models`);
    // 版本段非 /v1 时，保留旧的 /v1/models 作为兜底次候选（正确路径已在前）
    if (!trimmed.endsWith("/v1")) candidates.push(`${trimmed}/v1/models`);
  } else {
    candidates.push(`${trimmed}/v1/models`);
  }

  const stripped = stripCompatSuffix(trimmed);
  if (stripped != null) {
    const root = stripped.replace(/\/+$/, "");
    if (root && root.includes("://")) {
      candidates.push(`${root}/v1/models`);
      candidates.push(`${root}/models`);
    }
  }

  return candidates.filter((url, i) => candidates.indexOf(url) === i);
}

/**
 * 按接口协议选鉴权头：Anthropic 用 x-api-key，Google 用 x-goog-api-key，
 * 其余（OpenAI 兼容）用 Authorization: Bearer。
 *
 * 这是中转站取模型最常见的踩坑点——用错头就是 401，跟地址对不对无关。
 */
export function buildModelFetchHeaders(
  apiKey: string,
  apiFormat?: string | null,
  requestHeaders?: Record<string, string> | null,
): Record<string, string> {
  const custom = requestHeaders || {};
  const customCount = Object.keys(custom).length;
  if (!apiKey && customCount === 0) {
    throw new Error("API Key or request headers are required to fetch models");
  }

  const headers: Record<string, string> = { accept: "application/json" };

  if (apiKey) {
    switch (apiFormat) {
      case "anthropic":
      case "anthropic-messages":
        headers["x-api-key"] = apiKey;
        headers["anthropic-version"] = "2023-06-01";
        break;
      case "google":
      case "google-generative-ai":
        headers["x-goog-api-key"] = apiKey;
        break;
      default:
        headers["Authorization"] = `Bearer ${apiKey}`;
    }
  }

  for (const [rawName, rawValue] of Object.entries(custom)) {
    const name = rawName.trim();
    if (!name) continue;
    headers[name] = rawValue;
  }

  return headers;
}

/** 截断响应体，避免 HTML 404 页占满错误串 */
function truncateBody(body: string): string {
  return body.length <= ERROR_BODY_MAX_CHARS
    ? body
    : body.slice(0, ERROR_BODY_MAX_CHARS) + "…";
}

/** 错误体里出现 Key 原文时打码，避免日志/前端 toast 泄漏凭据 */
function redactKnownSecrets(body: string, secrets: string[]): string {
  let out = body;
  for (const secret of secrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join("[REDACTED]");
  }
  return out;
}

function redactModelFetchErrorBody(body: string, secrets: string[]): string {
  return truncateBody(redactKnownSecrets(body, secrets));
}

interface ModelsResponseShape {
  // OpenAI 兼容 / Anthropic：data[]；智谱 Responses 接口：models[]（用 slug 当 id）
  data?: Array<{ id?: string; name?: string; display_name?: string; owned_by?: string }>;
  models?: Array<{ slug?: string; name?: string; id?: string }>;
}

/**
 * 获取供应商的可用模型列表：按候选列表顺序尝试，404/405 才换下一条。
 */
export async function fetchModels(opts: {
  baseUrl: string;
  apiKey: string;
  isFullUrl?: boolean;
  modelsUrlOverride?: string | null;
  apiFormat?: string | null;
  requestHeaders?: Record<string, string> | null;
  /** 每条候选发起前的校验钩子（用于 SSRF 白名单），返回错误串表示拒绝 */
  guard?: (url: string) => string | null;
}): Promise<FetchedModel[]> {
  const google = opts.apiFormat === "google" || opts.apiFormat === "google-generative-ai";
  const googleBase = opts.baseUrl.trim().replace(/\/+$/, "").replace(/\/v1(?:beta)?$/, "");
  const candidates = google && !opts.modelsUrlOverride ? [googleBase + "/v1beta/models"] : buildModelsUrlCandidates(
    opts.baseUrl,
    opts.isFullUrl ?? false,
    opts.modelsUrlOverride,
  );
  const headers = buildModelFetchHeaders(
    opts.apiKey,
    opts.apiFormat,
    opts.requestHeaders,
  );
  const knownSecrets = [opts.apiKey, ...Object.values(opts.requestHeaders || {})];

  let lastErr: string | null = null;

  for (const url of candidates) {
    const guardErr = opts.guard?.(url);
    if (guardErr) {
      lastErr = guardErr;
      continue;
    }

    let response: Response;
    try {
      response = await providerFetch(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        redirect: "error",
        cache: "no-store",
      });
    } catch (e: any) {
      // 网络级错误：整条候选链的目标主机多半一致，直接如实返回
      throw new Error(`Request failed: ${e?.message || e}`);
    }

    if (response.ok) {
      let resp: ModelsResponseShape;
      try {
        resp = (JSON.parse(await boundedText(response, 2 * 1024 * 1024))) as ModelsResponseShape;
      } catch (e: any) {
        throw new Error(`Failed to parse response: ${e?.message || e}`);
      }

      const models: FetchedModel[] = Array.isArray(resp.data)
        ? resp.data
            .map((m) => {
              const name = m.display_name || m.name;
              return { id: m.id || "", ownedBy: m.owned_by,
                ...(typeof name === "string" && name.trim() ? { displayName: name.trim().slice(0, 128) } : {}) };
            })
            .filter((m) => !!m.id)
        : (resp.models || [])
            .map((m) => ({ id: google ? (m.name || "").replace(/^models\//, "") : (m.slug || m.id || m.name || "") }))
            .filter((m) => !!m.id);

      models.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return models;
    }

    const body = redactModelFetchErrorBody(
      await boundedText(response, 16384),
      knownSecrets,
    );

    // 只有「这条路径不对」才继续试下一条；401/403/429 等是凭据/配额问题，如实返回
    if (response.status === 404 || response.status === 405) {
      lastErr = `HTTP ${response.status}: ${body}`;
      continue;
    }

    throw new Error(`HTTP ${response.status}: ${body}`);
  }

  throw new Error(`All candidates failed: ${lastErr || "no candidates"}`);
}
