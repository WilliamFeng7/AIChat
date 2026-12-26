import { accountProvider, managedId } from "../managed-providers";
import { requestJson, DataLimitError, boundedText } from "../limits";
import { NextResponse } from "next/server";
import { resolveWorkspace, errorResponse } from "../accounts";
import { readStoreRaw } from "../workspace-store";
import { providerFetch } from "../outbound";
import { balanceEndpoint, parseBalance } from "../ccswitch/usage";

export async function POST(req: Request) {
  const workspace = await resolveWorkspace(req);
  if (workspace instanceof Response) return workspace;
  let input: { providerId?: string } | null;
  try { input = await requestJson(req, 4096); }
  catch (err) { return errorResponse("请求体无效", err instanceof DataLimitError ? 413 : 400); }
  const providerId = input?.providerId;
  if (typeof providerId !== "string" || providerId === "server") return errorResponse("请选择个人服务商", 400);
  let provider;
  if (managedId(providerId)) {
    provider = await accountProvider(workspace.scope, providerId);
  } else {
    const store = await readStoreRaw(workspace.dir);
    provider = (Array.isArray(store?.providers) ? store.providers : []).find((p: any) => p?.id === providerId);
  }
  if (!provider) return errorResponse("请先保存服务商，再查询余额", 404);
  const endpoint = balanceEndpoint(provider.baseURL, provider.balanceFormat);
  if (!endpoint) return errorResponse("此服务商未提供已支持的余额接口", 422);
  if (!provider.apiKey) return errorResponse("请先填写并保存此服务商的 API Key", 422);
  try {
    const upstream = await providerFetch(endpoint.url, {
      headers: { Authorization: "Bearer " + provider.apiKey, Accept: "application/json" }, signal: AbortSignal.timeout(15000),
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return errorResponse([401,403].includes(upstream.status) ? "服务商拒绝了此密钥，请检查密钥和余额查询权限" : "服务商暂时无法查询余额", 502);
    }
    const rows = parseBalance(endpoint, JSON.parse(await boundedText(upstream, 128 * 1024)));
    if (!rows.length) return errorResponse("服务商未返回可识别的金额或额度", 502);
    return NextResponse.json({ rows, checkedAt: Date.now() }, { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
  } catch { return errorResponse("余额查询失败，请检查服务商地址后重试", 502); }
}
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
