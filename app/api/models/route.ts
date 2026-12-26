import { accountProvider, managedId } from "../managed-providers";
import { requestJson, DataLimitError } from "../limits";
import { requireAccount } from "../accounts";
/**
 * POST /api/models —— 取供应商模型列表
 *
 * 底层是 cc-switch 的 `services/model_fetch.rs` 移植版（见 app/api/ccswitch/model-fetch.ts）。
 * 放在服务端而不是浏览器，是因为候选 URL 要按序试多条（带 /v1、带 /v4、剥兼容子路径），
 * 浏览器经 `/api/[provider]/[...path]` 代理只能打一条固定路径，试不了候选。
 *
 * 请求体：{ baseURL?, apiKey?, type?, modelsURL? }
 * 鉴权：已登录账号的 HttpOnly 会话 cookie。
 */

import { NextRequest, NextResponse } from "next/server";
import { getServerSideConfig } from "@/app/config/server";
import { checkOverrideUrl, sameProviderBase } from "../safeurl";
import { fetchModels } from "../ccswitch/model-fetch";
import { findCatalogRow, findCatalogModel } from "../ccswitch/reasoning";
import { OPENAI_BASE_URL, ANTHROPIC_BASE_URL, GEMINI_BASE_URL } from "@/app/constant";

function defaultBaseFor(type: string): string {
  if (type === "anthropic") return ANTHROPIC_BASE_URL;
  if (type === "google") return GEMINI_BASE_URL;
  return OPENAI_BASE_URL;
}

export async function POST(req: NextRequest) {
  const account = await requireAccount(req);
  if (account instanceof Response) return account;

  let payload: any;
  try {
    payload = await requestJson(req, 32768);
  } catch (err) {
    if (err instanceof DataLimitError) return NextResponse.json({ error: err.message }, { status: 413 });
    return NextResponse.json({ error: "请求体必须是 JSON" }, { status: 400 });
  }

  if (managedId(payload?.providerId)) {
    const managed = await accountProvider(account.id, payload.providerId);
    if (!managed) return NextResponse.json({ error: "未授权使用此服务商" }, { status: 403 });
    payload = { type: managed.type, name: managed.name, baseURL: managed.baseURL, apiKey: managed.apiKey };
  }
  const type = String(payload?.type || "openai");
  const serverConfig = getServerSideConfig();

  // 供应商没填 baseURL/Key 时退回服务器环境变量（「服务器默认」这个内置供应商就走这条）
  const configuredBase = (type === "anthropic"
    ? serverConfig.anthropicUrl || serverConfig.baseUrl
    : type === "google" ? serverConfig.googleUrl : serverConfig.baseUrl) || defaultBaseFor(type);
  const baseURL = String(payload?.baseURL || "").trim() || (payload?.apiKey ? defaultBaseFor(type) : configuredBase);
  const modelsOverride = String(payload?.modelsURL || "").trim();
  if (!String(payload?.apiKey || "").trim() && (!sameProviderBase(baseURL, configuredBase) || modelsOverride)) {
    return NextResponse.json({ error: "自定义模型接口需要单独填写 API Key" }, { status: 401 });
  }

  const apiKey =
    String(payload?.apiKey || "").trim() ||
    (type === "anthropic"
      ? serverConfig.anthropicApiKey
      : type === "google"
        ? serverConfig.googleApiKey
        : serverConfig.apiKey) ||
    "";

  try {
    const models = await fetchModels({
      baseUrl: baseURL,
      apiKey,
      apiFormat: type,
      modelsUrlOverride: modelsOverride || null,
      // 每条候选单独过 SSRF 白名单：候选是本服务拼出来的，但 baseURL 来自客户端
      guard: (url) => {
        try {
          const root = new URL(/^https?:\/\//i.test(baseURL) ? baseURL : "https://" + baseURL);
          if (new URL(url).origin !== root.origin) return "模型接口必须与服务商同源";
        } catch { return "无效服务商地址"; }
        return checkOverrideUrl(url);
      },
    });
    // 给每个模型补上 Codex 目录里声明的上下文窗口，前端就不用再统一按 1M 猜了
    const row = findCatalogRow(String(payload?.name || ""), baseURL);
    const enriched = models.map((m) => {
      const entry = findCatalogModel(row, m.id);
      return entry?.ctx ? { ...m, ctx: entry.ctx } : m;
    });
    return NextResponse.json({
        models: enriched,
        count: enriched.length,
        preset: row?.name || null,
        apiFormat: row?.fmt || null,
      });
  } catch (e: any) {
    return NextResponse.json(
        { error: String(e?.message || e).slice(0, 500) },
        { status: 502 },
      );
  }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
