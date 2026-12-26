import { allowedEndpoint } from "./outbound";

export function checkOverrideUrl(raw: string | null): string | null {
  return raw && !allowedEndpoint(raw) ? "代理目标地址被安全策略禁止" : null;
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
  const headers = new Headers({ "Cache-Control": "private, no-store", Vary: "Cookie" });
  for (const name of ["content-type", "content-disposition", "retry-after", "x-request-id", "x-relay-rectified"]) {
    const value = response.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}
