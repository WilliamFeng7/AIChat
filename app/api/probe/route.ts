import { requestJson, DataLimitError } from "../limits";
import { requireAccount } from "../accounts";
/**
 * POST /api/probe —— 服务商 / 模型检测
 *
 * 底层是 cc-switch 的 `services/stream_check.rs`（连通性）+ `proxy/providers/codex.rs`
 * （推理形态判定）+ `model_capabilities.rs`（图片能力）移植版。
 *
 * 它回答三个**能被可靠回答**的问题，而不是靠发一堆真实请求去猜：
 * 1. 这个地址通不通（任何 HTTP 响应都算通，只有网络级错误算不通）
 * 2. 这个模型在这个平台上该怎么发思考参数、有哪些合法档位
 * 3. 这个模型收不收图片（确认过的纯文本名单，名单外一律按收处理）
 *
 * 请求体：{ baseURL?, type?, name?, model? }
 * 鉴权：已登录账号的 HttpOnly 会话 cookie。
 */

import { NextRequest, NextResponse } from "next/server";
import { getServerSideConfig } from "@/app/config/server";
import { checkOverrideUrl } from "../safeurl";
import { checkWithRetry } from "../ccswitch/reachability";
import {
  resolveReasoningConfig,
  mapReasoningEffort,
  findCatalogRow,
  findCatalogModel,
} from "../ccswitch/reasoning";
import { resolveImageInputCapability } from "../ccswitch/capabilities";
import { OPENAI_BASE_URL, ANTHROPIC_BASE_URL, GEMINI_BASE_URL } from "@/app/constant";

const UI_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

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

  const type = String(payload?.type || "openai");
  const name = String(payload?.name || "");
  const model = String(payload?.model || "");
  const serverConfig = getServerSideConfig();

  const baseURL =
    String(payload?.baseURL || "").trim() ||
    (type === "anthropic"
      ? serverConfig.anthropicUrl || serverConfig.baseUrl || ""
      : serverConfig.baseUrl || "") ||
    defaultBaseFor(type);

  const guardErr = checkOverrideUrl(baseURL);
  if (guardErr) {
    return NextResponse.json({ error: guardErr }, { status: 400 });
  }

  const reach = await checkWithRetry(baseURL);

  // 推理形态：平台优先（只看 name + baseURL），平台没命中再按模型族判定
  const cfg =
    type === "anthropic"
      ? null
      : resolveReasoningConfig(name, baseURL, model);

  // 界面上那几档在这个平台实际会被映射成什么；null = 该平台不发这个字段
  const effortMap: Record<string, string | null> = {};
  if (cfg?.supportsEffort) {
    for (const lv of UI_EFFORTS) {
      effortMap[lv] = mapReasoningEffort(lv, cfg.effortValueMode, cfg.effortLevels);
    }
  }

  // Codex 目录里这家中转 / 这个模型的已知信息（上下文窗口、接口格式、输入模态、默认档位）。
  // 这批数据是 cc-switch 照各家官方文档人工盘点的，比探测准，能查到就别猜。
  const row = findCatalogRow(name, baseURL);
  const entry = findCatalogModel(row, model);

  // 图片能力：目录声明的输入模态优先，其次纯文本名单，都没有则 unknown（按支持处理）
  const declared = entry?.mod
    ? entry.mod.some((x) => x.trim().toLowerCase() === "image")
    : null;
  const vision = resolveImageInputCapability(model, declared);

  return NextResponse.json({
      reach,
      reasoning: cfg
        ? {
            supportsThinking: cfg.supportsThinking,
            supportsEffort: cfg.supportsEffort,
            thinkingParam: cfg.thinkingParam,
            effortParam: cfg.effortParam,
            effortValueMode: cfg.effortValueMode,
            effortMap,
          }
        : {
            // Anthropic 协议：思考档位由 thinking 形态承载，全档位可用
            supportsThinking: true,
            supportsEffort: true,
            thinkingParam: "thinking",
            effortParam: "output_config.effort",
            effortValueMode: "passthrough",
            effortMap: Object.fromEntries(UI_EFFORTS.map((lv) => [lv, lv])),
          },
      vision,
      catalog: row
        ? {
            preset: row.name,
            apiFormat: row.fmt || null,
            contextWindow: entry?.ctx ?? null,
            levels: entry?.lv ?? null,
            defaultLevel: entry?.dl ?? null,
            matchedModel: entry?.m ?? null,
          }
        : null,
    });
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
