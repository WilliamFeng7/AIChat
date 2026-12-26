// Adapted from farion1231/cc-switch @ 55f5db084d53b7ebe4984f1772aef8514310a3cd:
// src-tauri/src/services/{balance,coding_plan}.rs and src/components/UsageScriptModal.tsx.
// The upstream MIT notice is in LICENSES/CC-Switch-MIT.txt.
type Kind = "deepseek" | "stepfun" | "siliconflow" | "openrouter" | "novita" | "mimo" | "kimi" | "sub2api";
type Endpoint = { kind: Kind; url: string; unit: string };
export type BalanceRow = { label: string; unit: string; remaining?: number; used?: number; total?: number; unlimited?: boolean };
const official: Record<string, [Kind, string, string]> = {
  "api.deepseek.com": ["deepseek", "/user/balance", "CNY"],
  "api.stepfun.com": ["stepfun", "/v1/accounts", "CNY"],
  "api.stepfun.ai": ["stepfun", "/v1/accounts", "CNY"],
  "api.siliconflow.cn": ["siliconflow", "/v1/user/info", "CNY"],
  "api.siliconflow.com": ["siliconflow", "/v1/user/info", "USD"],
  "openrouter.ai": ["openrouter", "/api/v1/credits", "USD"],
  "api.novita.ai": ["novita", "/v3/user/balance", "USD"],
  "api.xiaomimimo.com": ["mimo", "/v1/platform/balance", "CNY"],
};
export function balanceEndpoint(base: string, format?: string): Endpoint | undefined {
  let url: URL;
  try { url = new URL(base); } catch { return; }
  if (url.username || url.password || url.search || url.hash) return;
  if (format === "sub2api") return { kind: "sub2api", url: url.origin + url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "") + "/v1/usage", unit: "USD" };
  if (url.protocol !== "https:" || url.port) return;
  const host = url.hostname.toLowerCase();
  if (["api.kimi.ai", "api.kimi.com"].includes(host) && /^\/coding(?:\/|$)/.test(url.pathname)) {
    return { kind: "kimi", url: url.origin + "/coding/v1/usages", unit: "%" };
  }
  if (!Object.hasOwn(official, host)) return;
  const [kind, path, unit] = official[host];
  const origin = host === "api.stepfun.ai" ? "https://api.stepfun.com" : url.origin;
  return { kind, url: origin + path, unit };
}
function number(value: unknown): number | undefined {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return;
  const n = Number(value); return Number.isFinite(n) ? n : undefined;
}
export function parseBalance({ kind, unit }: Endpoint, body: any): BalanceRow[] {
  if (!body || typeof body !== "object" || body.success === false || body.isValid === false) return [];
  const rows: BalanceRow[] = [];
  const amount = (value: unknown, currency: string = unit) => {
    const remaining = number(value);
    if (remaining !== undefined) rows.push({ label: "余额", remaining, unit: String(currency).slice(0, 12) });
  };
  switch (kind) {
    case "deepseek":
    case "mimo":
      for (const info of Array.isArray(body.balance_infos) ? body.balance_infos : []) {
        if (kind === "deepseek") amount(info?.total_balance, info?.currency || unit);
        else {
          const total = number(info?.total_available), frozen = number(info?.frozen_balance ?? 0);
          if (total !== undefined && frozen !== undefined) amount(total - frozen, info.currency || unit);
        }
      }
      break;
    case "stepfun": amount(body.balance); break;
    case "siliconflow": amount(body.data?.totalBalance); break;
    case "novita": {
      const n = number(body.availableBalance); if (n !== undefined) amount(n / 10000); break;
    }
    case "openrouter": {
      const total = number(body.data?.total_credits), used = number(body.data?.total_usage);
      if (total !== undefined && used !== undefined) rows.push({ label: "余额", total, used, remaining: total - used, unit });
      break;
    }
    case "kimi": {
      const periods = [["limit_5h","5 小时"],["limit_7d","本周"],["limit_month_total","本月总额度"],["limit_month_code","本月编程额度"]];
      for (const [key, label] of periods) {
        const old = key === "limit_5h" ? body.limits?.[0]?.detail : key === "limit_7d" ? body.usage : null;
        const total = number(old?.limit), remaining = number(old?.remaining), ratio = number(body.usages?.[key]?.used_ratio);
        if (total !== undefined && total > 0 && remaining !== undefined) rows.push({ label, remaining: remaining / total * 100, unit: "%" });
        else if (ratio !== undefined && ratio >= 0) rows.push({ label, remaining: Math.max(0, 100 - ratio * 100), unit: "%" });
      }
      break;
    }
    case "sub2api": {
      const remaining = number(body.remaining), total = number(body.quota?.limit), used = number(body.quota?.used);
      const label = typeof body.planName === "string" ? body.planName.slice(0, 60) : "额度";
      const currency = String(body.unit || body.quota?.unit || unit).slice(0, 12);
      if (remaining !== undefined || (total !== undefined && total > 0 && used !== undefined)) {
        rows.push({ label, unit: currency, total, used, remaining: remaining === -1 ? undefined : remaining ?? (total! - used!), unlimited: remaining === -1 });
      }
      break;
    }
  }
  return rows.slice(0, 12);
}
