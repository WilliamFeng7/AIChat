import { providerFetch } from "../outbound";
/**
 * 供应商连通性检查（reachability）
 *
 * 移植自 cc-switch `src-tauri/src/services/stream_check.rs`（farion1231/cc-switch）。
 *
 * 仅探测供应商 baseURL 是否可达，**不发送真实大模型请求**：
 * - 收到任意 HTTP 响应（200/4xx/5xx）即判定「可达」（端口通、网关存活）
 * - 仅 DNS / 连接被拒 / TLS / 超时等网络级错误判定「不可达」
 * - 延迟 = 收到响应头的耗时（TTFB，真实往返）
 *
 * ## 设计取舍：可达 ≠ 配置正确
 *
 * 本检查刻意不验证鉴权或模型，因此不会被第三方供应商的鉴权拦截 / 模型校验误判为
 * 「不可用」。代价是它无法告诉你鉴权对不对、模型存不存在——那是取模型列表和真实
 * 请求该回答的问题，两件事分开。
 */

export type HealthStatus = "operational" | "degraded" | "failed";

export interface StreamCheckConfig {
  /** 单次探测超时（毫秒） */
  timeoutMs: number;
  /** 超时类失败的最大重试次数 */
  maxRetries: number;
  /** 降级阈值（毫秒）：可达但 TTFB 超过该值判定为「较慢」 */
  degradedThresholdMs: number;
}

export const DEFAULT_CHECK_CONFIG: StreamCheckConfig = {
  timeoutMs: 8_000,
  maxRetries: 1,
  degradedThresholdMs: 6_000,
};

export interface StreamCheckResult {
  status: HealthStatus;
  success: boolean;
  message: string;
  responseTimeMs: number | null;
  httpStatus: number | null;
  testedAt: number;
  retryCount: number;
}

function determineStatus(latencyMs: number, threshold: number): HealthStatus {
  return latencyMs <= threshold ? "operational" : "degraded";
}

function shouldRetry(msg: string): boolean {
  const lower = (msg || "").toLowerCase();
  return (
    lower.includes("timeout") ||
    lower.includes("abort") ||
    lower.includes("timed out")
  );
}

/**
 * 轻量可达性探测：GET baseURL，收到任意 HTTP 响应即可达。
 * 不读 body，计时天然是 TTFB。
 */
async function probeReachability(
  baseUrl: string,
  timeoutMs: number,
  customUserAgent?: string | null,
): Promise<{ httpStatus: number } | { error: string }> {
  const url = (baseUrl || "").trim();
  if (!url) return { error: "base_url 为空" };

  const headers: Record<string, string> = {
    accept: "*/*",
    "accept-encoding": "identity",
  };
  if (customUserAgent) headers["user-agent"] = customUserAgent;

  try {
    const res = await providerFetch(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
      cache: "no-store",
    });
    await res.body?.cancel();
    return { httpStatus: res.status };
  } catch (e: any) {
    const name = e?.name || "";
    if (name === "TimeoutError" || name === "AbortError") {
      return { error: "Request timeout" };
    }
    return { error: e?.message || String(e) };
  }
}

/** 执行连通性检查（仅对超时类失败重试） */
export async function checkWithRetry(
  baseUrl: string,
  config: StreamCheckConfig = DEFAULT_CHECK_CONFIG,
  customUserAgent?: string | null,
): Promise<StreamCheckResult> {
  let lastResult: StreamCheckResult | null = null;

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    const start = Date.now();
    const probe = await probeReachability(baseUrl, config.timeoutMs, customUserAgent);
    const responseTimeMs = Date.now() - start;
    const testedAt = Math.floor(Date.now() / 1000);

    if ("httpStatus" in probe) {
      return {
        status: determineStatus(responseTimeMs, config.degradedThresholdMs),
        success: true,
        message: "Reachable",
        responseTimeMs,
        httpStatus: probe.httpStatus,
        testedAt,
        retryCount: attempt,
      };
    }

    const result: StreamCheckResult = {
      status: "failed",
      success: false,
      message: probe.error,
      responseTimeMs,
      httpStatus: null,
      testedAt,
      retryCount: attempt,
    };

    // 仅超时 / abort 类网络抖动值得重试；连接被拒、DNS 失败等立即返回
    if (shouldRetry(probe.error) && attempt < config.maxRetries) {
      lastResult = result;
      continue;
    }
    return result;
  }

  return (
    lastResult || {
      status: "failed",
      success: false,
      message: "Check failed",
      responseTimeMs: null,
      httpStatus: null,
      testedAt: Math.floor(Date.now() / 1000),
      retryCount: config.maxRetries,
    }
  );
}
