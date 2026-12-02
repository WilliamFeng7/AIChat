/**
 * x-override-base-url 的安全校验（客户端可控的代理目标）。
 * 拒绝：非 http(s) 协议、链路本地段 169.254.0.0/16（云元数据接口，
 * 如 169.254.169.254，拿到它等于拿到云主机临时凭证）。
 * 放行：回环与内网网段——用户可能接局域网/本地 LLM 服务，属正常用途。
 *
 * 生产环境（NODE_ENV=production，即 Docker 容器）强制校验；
 * 本地开发默认不校验（测试要用 127.0.0.1 的 mock 上游），
 * 可用 ENFORCE_SAFE_OVERRIDE=1 在开发环境强制开启（dev-tests 就是这么测的）。
 *
 * 注意：这里只按字面主机名过滤，不解析 DNS（防 DNS rebinding 需解析后二次校验，
 * 当前场景风险可控，见 HANDOVER 遗留项）。
 */

function isUnsafeBaseUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return true; // 解析不了的一律拒绝
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return true;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (/^169\.254\./.test(host)) return true; // 链路本地（含各家云元数据）
  if (/^fe80:/.test(host)) return true; // IPv6 链路本地
  if (host === "metadata.google.internal") return true;
  return false;
}

/** 目标地址被禁止时返回错误文案，否则返回 null */
export function checkOverrideUrl(raw: string | null): string | null {
  if (!raw) return null;
  const enforced =
    process.env.NODE_ENV === "production" ||
    process.env.ENFORCE_SAFE_OVERRIDE === "1";
  if (!enforced) return null;
  return isUnsafeBaseUrl(raw) ? "代理目标地址被安全策略禁止" : null;
}

/** Compare configured provider roots, tolerating the optional scheme and version suffix used by the proxy. */
export function sameProviderBase(left: string, right: string): boolean {
  function normalize(value: string) {
    const url = new URL(/^https?:\/\//i.test(value) ? value : "https://" + value);
    if (url.username || url.password || url.search || url.hash) throw new Error("Invalid provider root");
    return url.origin + url.pathname.replace(/\/+$/, "").replace(/\/v\d+(beta)?$/i, "");
  }
  try {
    return normalize(left) === normalize(right);
  } catch {
    return false;
  }
}

/** Proxied content is external even when the browser opens it on our own origin. */
export function providerResponseHeaders(response: Response): Headers {
  const headers = new Headers(response.headers);
  headers.delete("www-authenticate");
  headers.delete("set-cookie");
  headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}
