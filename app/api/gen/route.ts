import { accountProvider, managedId } from "../managed-providers";
import { requestJson, DataLimitError, MiB } from "../limits";
import { isModelNotavailableInServer } from "../../utils/model";
import { ServiceProvider } from "../../constant";
import { NextResponse } from "next/server";
import { readStore, writeStore } from "../workspace-store";
import { resolveWorkspace, Workspace } from "../accounts";
import { checkOverrideUrl } from "../safeurl";
import { getServerSideConfig } from "../../config/server";
import { writeImages, readImages } from "../imagemap";
import { withStoreLock } from "../storelock";
import {
  normalizeOpenAIBody,
  normalizeAnthropicBody,
  normalizeResponsesBody,
} from "../ccswitch/normalize";
import { teachingCompletion, ChatProviderError } from "../teaching-completion";
import { appendReasoning, finishReasoning, reasoningInfo, savedReasoning, type DisplayState } from "../reasoning-display";
import { describeFailure, type GenerationFailure } from "../provider-failure";
import type { SearchTrace } from "../web-research";
import { figureGuide, compactHistory } from "../../../public/assets/figure-spec.mjs";
import { isConfirmedTextOnlyModel } from "../ccswitch/capabilities";

/**
 * 服务器端生成：浏览器只负责显示，刷新/关闭后服务器继续跑完并写回 store.json。
 *
 * POST /api/gen           启动生成 { convId, providerId, model, effort, systemPrompt, searchInfo }
 *                         无痕模式 { inline:true, provider:{type,baseURL,apiKey}, messages:[已解析] }（不读写 store）
 * POST /api/gen {stop}    中断 { stop:true, convId }
 * GET  /api/gen?convId=   SSE，支持首次快照、增量正文和最终快照
 * GET  /api/gen?active=1  正在运行的任务列表（页面加载时重新挂载用）
 */

const serverConfig = getServerSideConfig();

type Usage = { prompt: number; completion: number };

type GenRun = DisplayState & {
  workspace: Workspace;
  requestId?: string;
  model: string;
  providerId?: string;
  convId: string;
  status: "running" | "done" | "error" | "stopped";
  content: string;
  usage: Usage | null;
  error: GenerationFailure | null;
  searchInfo: SearchTrace | null;
  searchRevision: number;
  abort: AbortController;
  seq: number; // 快照版本号，SSE 按它增量推送
  startedAt: number;
  finishedAt?: number;
  inline: boolean; // 无痕：不读写 store
  replacement?: { index:number; original:unknown };
  providerType: string;
};

// 模块级 Map 在单容器单进程内有效；挂 globalThis 防热重载/多模块实例丢状态
const runs: Map<string, GenRun> =
  (globalThis as any).__genRuns || new Map<string, GenRun>();
(globalThis as any).__genRuns = runs;

// Reserve a conversation before its async image/store preparation starts.
type Starting = { abort: AbortController; requestId?: string; response: Promise<NextResponse> };
const starting: Map<string, Starting> = (globalThis as any).__startingGenRuns ||= new Map();

/** 生成完成后把 assistant 消息写回 store：读-改-写最新文件，只动目标会话 */
function writeBack(run: GenRun, outcome: GenRun["status"]) {
  return withStoreLock(async () => {
    const store = await readStore(run.workspace.dir);
    if (!store || !Array.isArray(store.conversations)) return;
    const conv = store.conversations.find((c: any) => c.id === run.convId);
    if (!conv) return; // 会话已被删除
    conv.messages = conv.messages || [];
    const reply = {
      role: "assistant",
      model: run.model,
      providerId: run.providerId,
      content: run.content,
      ...savedReasoning(run),
      ...(outcome === "error" || outcome === "stopped" ? { interrupted: outcome } : {}),
      ...(run.searchInfo ? { search: run.searchInfo } : {}),
    };
    if (run.replacement) {
      const { index, original } = run.replacement;
      if (conv.messages.length !== index + 1 || !sameMsg(conv.messages[index], original)) {
        throw new Error("Conversation changed during regeneration");
      }
      conv.messages[index] = reply;
    } else conv.messages.push(reply);
    conv.updatedAt = Math.max(Date.now(), (Number(conv.updatedAt) || 0) + 1);
    if (run.usage) conv.lastUsage = run.usage;
    store.updatedAt = Date.now(); // 让其他浏览器按 updatedAt 拉到新数据
    await writeStore(run.workspace.dir, store);
  }, run.workspace.dir);
}

/* ---------------- 消息解析（store 模式：图片/附件从 images map 取出） ---------------- */

function parseDataURL(dataURL: string) {
  const m = /^data:([^;]+);base64,([\s\S]*)$/s.exec(dataURL || "");
  return { mime: m?.[1] || "image/png", base64: m?.[2] || "" };
}

/** 两条消息是否同一条（稳定序列化比较，用于过期快照的前缀合并） */
function sameMsg(a: any, b: any): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function resolveMessages(messages: any[], imagesMap: Record<string, string>) {
  const out: any[] = [];
  for (const m of messages) {
    let content = m.content || "";
    if (m.attachments?.length) {
      for (const a of m.attachments) {
        const text = a.text ?? imagesMap[a.id];
        if (text) content += `\n\n【附件：${a.name}】\n${text}`;
      }
    }
    if (!m.images?.length) {
      // 空消息（失败/中断残留）不进请求：严格提供商会 400
      if (content.trim()) out.push({ role: m.role, content, ...(m.role === "assistant" && m.search ? {search:m.search} : {}) });
      continue;
    }
    const images: any[] = [];
    for (const img of m.images) {
      const dataURL = img.dataURL || imagesMap[img.id];
      if (dataURL) images.push({ name: img.name, dataURL, ...parseDataURL(dataURL) });
    }
    if (!content.trim() && !images.length) continue;
    out.push({ role: m.role, content, images });
  }
  return out;
}

/* ---------------- 请求构造（与前端 buildRequest 同逻辑，三种协议） ---------------- */

function buildRequestBody(
  type: string,
  model: string,
  messages: any[],
  effort: string,
  systemPrompt: string,
  identity: { name: string; baseUrl: string } = { name: "", baseUrl: "" },
) {
  if (type === "anthropic") {
    const body: any = {
      model,
      max_tokens: 8192,
      stream: true,
      messages: messages.map((m) => {
        if (!m.images?.length) return { role: m.role, content: m.content };
        const parts = m.images.map((img: any) => ({
          type: "image",
          source: { type: "base64", media_type: img.mime, data: img.base64 },
        }));
        if (m.content) parts.push({ type: "text", text: m.content });
        return { role: m.role, content: parts };
      }),
    };
    if (systemPrompt) body.system = systemPrompt;
    // thinking 形态交给 cc-switch 移植的整流器按模型族分流（adaptive / legacy 不能混发）
    if (effort !== "default") {
      body.max_tokens = 16384;
      body.output_config = { effort };
    }
    return normalizeAnthropicBody(body, identity);
  }

  if (type === "google") {
    const body: any = {
      contents: messages.map((m) => {
        const parts: any[] = [];
        if (m.content) parts.push({ text: m.content });
        (m.images || []).forEach((img: any) =>
          parts.push({ inlineData: { mimeType: img.mime, data: img.base64 } }),
        );
        return { role: m.role === "assistant" ? "model" : "user", parts };
      }),
    };
    if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };
    if (effort !== "default") {
      if (effort === "none") {
        body.generationConfig = { thinkingConfig: { thinkingBudget: 0 } };
      } else {
        const budget = ({ low: 1024, medium: 8192, high: 24576, xhigh: 49152, max: 98304 } as any)[effort];
        if (budget) body.generationConfig = { thinkingConfig: { thinkingBudget: budget } };
      }
    }
    if (effort !== "none" && /gemini-(?:2\.5|[3-9])/i.test(model)) {
      body.generationConfig ??= {};
      body.generationConfig.thinkingConfig ??= {};
      body.generationConfig.thinkingConfig.includeThoughts = true;
    }
    return body;
  }

  if (type === "openai_responses") {
    // Responses API：input 数组 + instructions + max_output_tokens
    //（形态见 cc-switch proxy/providers/transform_responses.rs）
    const body: any = {
      model,
      input: messages.map((m) => {
        const parts: any[] = [];
        (m.images || []).forEach((img: any) =>
          parts.push({ type: "input_image", image_url: img.dataURL }),
        );
        if (m.content) parts.push({ type: "input_text", text: m.content });
        return { role: m.role, content: parts };
      }),
      stream: true,
    };
    if (systemPrompt) body.instructions = systemPrompt;
    if (effort !== "default") body.reasoning_effort = effort;
    const normalized = normalizeResponsesBody(body, identity);
    if (effort !== "none") normalized.reasoning = { ...normalized.reasoning, summary: "auto" };
    return normalized;
  }

  // openai 兼容（Chat Completions）
  const body: any = {
    model,
    messages: messages.map((m) => {
      if (!m.images?.length) return { role: m.role, content: m.content };
      const parts = m.images.map((img: any) => ({
        type: "image_url",
        image_url: { url: img.dataURL },
      }));
      if (m.content) parts.push({ type: "text", text: m.content });
      return { role: m.role, content: parts };
    }),
    stream: true,
    stream_options: { include_usage: true },
  };
  if (systemPrompt) body.messages.unshift({ role: "system", content: systemPrompt });
  // 档位形态交给 cc-switch 移植的整流器按「平台 × 模型」翻译（reasoning_effort 不是通用参数）；
  // 旧实现那套按档位推算 max_tokens 的做法已去掉——部分网关对 max_tokens 有硬上限，
  // 凭空撑大反而 400，真撞上 budget 约束由整流器按上游报错修一次。
  if (effort !== "default") body.reasoning_effort = effort;
  return normalizeOpenAIBody(body, identity);
}

function upstreamUrl(type: string, baseURL: string | undefined, model: string) {
  let base = (baseURL || "").trim();
  if (!base) {
    base =
      type === "anthropic"
        ? process.env.ANTHROPIC_URL || "https://api.anthropic.com"
        : type === "google"
          ? process.env.GOOGLE_URL || "https://generativelanguage.googleapis.com"
          : serverConfig.baseUrl || "https://api.openai.com";
  }
  if (!base.startsWith("http")) base = `https://${base}`;
  if (base.endsWith("/")) base = base.slice(0, -1);
  // 接口地址自适应：用户填的地址可能带 /v1、/v1beta 后缀，下面会自己拼版本前缀，裁掉避免重复
  base = base.replace(/\/v\d+(beta)?$/i, "");
  if (type === "anthropic") return `${base}/v1/messages`;
  if (type === "google")
    return `${base}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  if (type === "openai_responses") return `${base}/v1/responses`;
  return `${base}/v1/chat/completions`;
}

function upstreamKey(type: string, p: any): string {
  if (p?.apiKey) return p.apiKey;
  if (type === "anthropic") return serverConfig.anthropicApiKey || "";
  if (type === "google") return serverConfig.googleApiKey || "";
  return serverConfig.apiKey || "";
}

function upstreamHeaders(type: string, key: string): Record<string, string> {
  if (type === "anthropic") {
    return {
      "Content-Type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
    };
  }
  if (type === "google") {
    return { "Content-Type": "application/json", "x-goog-api-key": key };
  }
  return { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
}

/* ---------------- 生成执行 ---------------- */

async function executeRun(
  run: GenRun,
  req: { url: string; headers: Record<string, string>; body: any },
  displayReasoning: boolean,
) {
  let timedOut = false;
  const timeout = setTimeout(() => {
    if (!run.abort.signal.aborted) {
      timedOut = true;
      run.abort.abort();
    }
  }, 10 * 60 * 1000);
  // 终态先入局部变量，写回 store 成功后再翻 run.status —— 保证客户端收到终态快照时数据已落库
  let finalStatus: GenRun["status"] = "done";
  try {
    console.log("[Gen] start", run.convId, run.providerType);
    await teachingCompletion({ type:run.providerType, ...req, signal:run.abort.signal,
      onText: chunk => { finishReasoning(run); run.content += chunk; run.seq++; },
      onReasoning: displayReasoning ? (chunk, kind) => {
        appendReasoning(run, chunk, kind);
        run.seq++;
      } : undefined,
      onUsage: usage => { run.usage = usage; run.seq++; },
      onSearch: trace => { finishReasoning(run); run.searchInfo = trace; run.searchRevision++; run.seq++; },
    });
    if (timedOut) throw new Error("timeout");
    finalStatus = run.abort.signal.aborted ? "stopped" : "done";
    if (finalStatus === "done" && !run.content.trim()) {
      finalStatus = "error";
      run.error = {status:502, message:"模型没有返回正文，请重新生成。"};
    }
  } catch (e: any) {
    if (!timedOut && run.abort.signal.aborted) {
      finalStatus = "stopped";
    } else {
      finalStatus = "error";
      run.error = describeFailure(e, {
        status: e instanceof ChatProviderError ? e.status : undefined,
        timeout: timedOut,
        partial: !!run.content,
        managed: managedId(run.providerId),
      });
    }
  } finally {
    clearTimeout(timeout);
    finishReasoning(run);
    // 完成/手动停止/中途出错且有内容 → 先写回 store，再向客户端亮终态
    const hasOutput = run.content || run.searchInfo || run.reasoning.trim();
    if (!run.inline && hasOutput && (!run.replacement || finalStatus === "done")) {
      try {
        await writeBack(run, finalStatus);
      } catch {
        finalStatus = "error";
        run.error = { status: 500, message: "回复已生成，但保存失败。请先复制本次回复。" };
      }
    }
    run.status = finalStatus;
    run.seq++;
    run.finishedAt = Date.now();
    console.log("[Gen] finish", run.convId, run.status, "len", run.content.length);
  }
}

/** 清理终态超过 10 分钟的任务（保留一段时间让晚来的客户端取结果） */
function cleanup() {
  const now = Date.now();
  for (const [id, r] of runs) {
    if (r.status !== "running" && r.finishedAt && now - r.finishedAt > 10 * 60 * 1000) {
      runs.delete(id);
    }
  }
}

/* ---------------- 路由 ---------------- */

export async function POST(req: Request) {
  const workspace = await resolveWorkspace(req);
  if (workspace instanceof Response) return workspace;
  let body: any;
  try {
    body = await requestJson(req, 64 * MiB);
  } catch (err) {
    if (err instanceof DataLimitError) return NextResponse.json({ error: err.message }, { status: 413 });
    return NextResponse.json({ error: "bad body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "bad body" }, { status: 400 });
  }

  const convId = String(body.convId || "");
  if (!convId) return NextResponse.json({ error: "missing convId" }, { status: 400 });
  const key = workspace.scope + ":" + convId;
  if (body.stop) {
    starting.get(key)?.abort.abort();
    const run = runs.get(key);
    if (run?.status === "running") run.abort.abort();
    return NextResponse.json({ ok: true });
  }
  cleanup();
  const requestId = typeof body.requestId === "string" ? body.requestId.slice(0, 128) : undefined;
  const pending = starting.get(key);
  const existing = runs.get(key);
  if (requestId && pending && pending.requestId === requestId) return (await pending.response).clone();
  if (requestId && existing?.requestId === requestId) {
    return NextResponse.json({ ok: true });
  }
  if (pending || existing?.status === "running") {
    return NextResponse.json({ error: "该会话已有正在进行的生成" }, { status: 409 });
  }

  const busy = [...runs.values()].filter(r => r.status === "running");
  const own = busy.filter(r => r.workspace.scope === workspace.scope).length +
    [...starting.keys()].filter(id => id.startsWith(workspace.scope + ":")).length;
  if (own >= 12 || busy.length + starting.size >= 128) return NextResponse.json({ error: "同时生成的对话过多，请稍后重试" }, { status: 429 });

  const abort = new AbortController();
  const response = startGeneration(req, body, convId, workspace, key, abort, requestId);
  starting.set(key, { abort, requestId, response });
  try {
    return await response;
  } catch (err) {
    if (err instanceof DataLimitError) return NextResponse.json({ error: err.message }, { status: 413 });
    throw err;
  } finally {
    starting.delete(key);
  }
}

async function startGeneration(req: Request, body: any, convId: string, workspace: Workspace,
  runKey: string, abort: AbortController, requestId?: string) {
  const { dir } = workspace;
  const model = String(body.model || "");
  const effort = String(body.effort || "default");
  const systemPrompt = String(body.systemPrompt || "");
  let messages: any[] = [];
  let provider: any = null;
  let replacement: GenRun["replacement"];

  if (body.inline) {
    // 无痕模式：消息与服务商整体随请求带来，不读写 store
    messages = Array.isArray(body.messages) ? body.messages : [];
    provider = body.provider || {};
  } else {
    const store = await withStoreLock(async () => {
      const s = (await readStore(dir)) || {};
      s.conversations = Array.isArray(s.conversations) ? s.conversations : [];

      // 客户端随请求带来会话快照 + 本会话图片子集：先 upsert 进 store，
      // 生成不依赖全量同步是否完成（发完即生成，不会被全量推送卡住）
      if (body.replaceLast !== true && body.conv && body.conv.id === convId) {
        s.deleted = s.deleted || {};
        const tomb = s.deleted[convId] || 0;
        if ((body.conv.updatedAt || 0) >= tomb) {
          const idx = s.conversations.findIndex((c: any) => c.id === convId);
          if (idx >= 0) {
            const cur = s.conversations[idx];
            if ((body.conv.updatedAt || 0) >= (cur.updatedAt || 0)) {
              s.conversations[idx] = body.conv;
            } else {
              // 快照旧于服务器（别的窗口先动了 updatedAt）：整体以服务器为准，
              // 但若服务器消息恰是快照消息的前缀——说明本窗口刚追加了新消息还没同步上来，
              // 把这部分并进去，避免生成时丢掉用户刚输入的那条
              const sm = Array.isArray(cur.messages) ? cur.messages : [];
              const cm = Array.isArray(body.conv.messages) ? body.conv.messages : [];
              if (cm.length > sm.length && sm.every((m: any, i: number) => sameMsg(m, cm[i]))) {
                cur.messages = cm;
              }
            }
          } else {
            s.conversations.push(body.conv);
          }
          if (body.images && typeof body.images === "object" && !Array.isArray(body.images)) {
            await writeImages(dir, body.images); // 图片落独立文件，不进 store.json
          }
          s.updatedAt = Date.now();
          await writeStore(dir, s);
        }
      }
      return s;
    }, dir);

    const conv = store.conversations.find((c: any) => c.id === convId);
    if (!conv) {
      return NextResponse.json(
        { error: "服务器上找不到该会话（可能尚未同步），请重试" },
        { status: 404 },
      );
    }
    const providers = Array.isArray(store?.providers) ? store.providers : [];
    // 服务商：请求内联的优先（含 apiKey/models，避免依赖全量同步）；否则 store 查找；最后服务器默认
    provider =
      (body.provider && body.provider.type ? body.provider : null) ||
      providers.find((p: any) => p.id === body.providerId) ||
      providers.find((p: any) => p.id === store?.settings?.activeProviderId);
    if (!provider) provider = { type: "openai", baseURL: "", apiKey: "" }; // 服务器默认（env）

    // 确认为纯文本的模型 → 剥离图片。名单外一律 fail-open（照发），与 cc-switch
    // model_capabilities.rs 同口径：猜错不如让上游如实报错。
    let msgs = Array.isArray(conv.messages) ? conv.messages : [];
    // Keep the last saved response until a successful replacement is ready. A retry
    // from another tab may already have changed this conversation.
    if (body.replaceLast === true) {
      const local = body.conv?.messages;
      if (!Array.isArray(local) || local.length !== msgs.length || msgs.at(-1)?.role !== "assistant" ||
          msgs.at(-2)?.role !== "user" || !sameMsg(local.at(-1), msgs.at(-1)) || !sameMsg(local.at(-2), msgs.at(-2))) {
        return NextResponse.json({ error: "这轮对话已在其他窗口更新，请刷新历史对话后重试。" }, { status: 412 });
      }
      replacement = { index: msgs.length - 1, original: msgs.at(-1) };
      msgs = msgs.slice(0, -1);
    }
    if (isConfirmedTextOnlyModel(model) && msgs.some((m: any) => m.images?.length)) {
      msgs = msgs.map((m: any) =>
        m.images?.length
          ? {
              role: m.role,
              content: `${m.content || ""}\n[${m.images.length} 张图片：当前模型不支持图片，已忽略]`,
              attachments: m.attachments,
            }
          : m,
      );
    }
    // 图片/附件文本从文件存储按 id 读取（store.json 已无内联图片）
    const needIds = new Set<string>();
    for (const m of msgs) {
      (m.images || []).forEach((i: any) => i?.id && !i.dataURL && needIds.add(i.id));
      (m.attachments || []).forEach((a: any) => a?.id && a.text == null && needIds.add(a.id));
    }
    const imagesMap = await readImages(dir, [...needIds]);
    if ([...needIds].some((id) => imagesMap[id] == null)) {
      return NextResponse.json({ error: "这轮对话的附件尚未同步，请恢复网络后重新发送或补传附件。" }, { status: 422 });
    }
    messages = resolveMessages(msgs, imagesMap);
  }

  if (!model) return NextResponse.json({ error: "missing model" }, { status: 400 });
  if (!messages.length || messages.length > 4096 || messages.some(m => !m || typeof m !== "object" || !["user", "assistant", "system", "tool"].includes(m.role))) {
    return NextResponse.json({ error: "没有可发送的消息内容" }, { status: 400 });
  }

  const providerId = body.providerId || provider.id;
  if (managedId(providerId)) {
    const managed = await accountProvider(workspace.scope, providerId);
    if (!managed) return NextResponse.json({ error: "未授权使用此服务商" }, { status: 403 });
    provider = managed;
  }
  const pType = provider.type || "openai";
  const vendor = pType === "anthropic" ? ServiceProvider.Anthropic : pType === "google" ? ServiceProvider.Google : ServiceProvider.OpenAI;
  if (!provider.apiKey && (serverConfig.customModels || serverConfig.disableGPT4) && isModelNotavailableInServer(serverConfig.customModels || "", model, [vendor, model])) {
    return NextResponse.json({ error: "此模型未对当前站点开放" }, { status: 403 });
  }
  const personalDefault = pType === "google" ? "https://generativelanguage.googleapis.com" : pType === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com";
  const url = upstreamUrl(pType, provider.baseURL || (provider.apiKey ? personalDefault : undefined), model);
  const guardError = checkOverrideUrl(url);
  if (guardError) return NextResponse.json({ error: guardError }, { status: 400 });
  // Never forward a configured server credential to a different provider endpoint.
  const key = provider.apiKey || (url === upstreamUrl(pType, undefined, model) ? upstreamKey(pType, provider) : "");
  if (!key) {
    return NextResponse.json({ error: "该服务商缺少 API Key" }, { status: 401 });
  }

  const run: GenRun = {
    workspace,
    requestId,
    model,
    providerId: typeof body.providerId === "string" ? body.providerId : provider.id,
    convId,
    status: "running",
    content: "",
    reasoning: "",
    usage: null,
    error: null,
    searchInfo: null,
    searchRevision: 0,
    abort,
    seq: 0,
    startedAt: Date.now(),
    inline: !!body.inline,
    replacement,
    providerType: pType,
  };

  const identity = {
    name: String(provider.name || ""),
    baseUrl: String(provider.baseURL || url),
  };
  const history = compactHistory(messages);
  const reqBody = buildRequestBody(pType, model, history, effort, [figureGuide(history), systemPrompt].filter(Boolean).join("\n\n"), identity);
  runs.set(runKey, run);
  // The GET stream follows this run after the initiating request returns.
  executeRun(run, {
    url,
    headers: upstreamHeaders(pType, key),
    body: reqBody,
  }, effort !== "none");

  return NextResponse.json({ ok: true });
}

function snapshotOf(run: GenRun) {
  return {
    convId: run.convId,
    requestId: run.requestId,
    model: run.model,
    providerId: run.providerId,
    status: run.status,
    content: run.content,
    reasoning: run.reasoning,
    ...reasoningInfo(run),
    usage: run.usage,
    error: run.error,
  };
}

export async function GET(req: Request) {
  const workspace = await resolveWorkspace(req);
  if (workspace instanceof Response) return workspace;
  const url = new URL(req.url);

  // 活跃任务列表：页面加载时重新挂载（也种 cookie，之后的 SSE 快照流凭它通过）
  if (url.searchParams.get("active")) {
    cleanup();
    const list = [...runs.values()]
      .filter((r) => r.workspace.scope === workspace.scope && r.status === "running" && !r.inline)
      .map((r) => ({ convId: r.convId, requestId: r.requestId, model: r.model, providerId: r.providerId, status: r.status, ...(r.replacement ? { replaceLast:true } : {}) }));
    return NextResponse.json(list, { headers: { "Cache-Control": "private, no-store" } });
  }

  const convId = url.searchParams.get("convId") || "";
  const run = runs.get(workspace.scope + ":" + convId);
  const encoder = new TextEncoder();
  const incremental = url.searchParams.get("stream") === "delta";

  const timers: { iv?: ReturnType<typeof setInterval>; ka?: ReturnType<typeof setInterval> } = {};
  const stream = new ReadableStream({
    start(ctrl) {
      const send = (obj: any) => {
        try {
          ctrl.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {}
      };
      if (!run) {
        send({ status: "idle", convId });
        try {
          ctrl.close();
        } catch {}
        return;
      }
      let lastSeq = -1, lastSearch = -1, sent = 0, sentReasoning = 0;
      let wasThinking = false;
      const finish = () => {
        if (timers.iv) clearInterval(timers.iv);
        if (timers.ka) clearInterval(timers.ka);
        ctrl.close();
      };
      const push = () => {
        if (run.seq === lastSeq) return;
        const initial = lastSeq < 0;
        const terminal = run.status !== "running";
        const changed = lastSearch !== run.searchRevision;
        const search = changed && run.searchInfo ? { searchInfo: run.searchInfo } : {};
        lastSearch = run.searchRevision;
        lastSeq = run.seq;
        if (!incremental) {
          send({ ...snapshotOf(run), ...search });
        } else {
          // The two independent streams can grow in either order. Both restart
          // with a full snapshot on reconnect and finish with a verified copy.
          const thinking = !terminal && run.thinkingSince !== undefined;
          const snapshot = initial || terminal;
          if (!snapshot && !changed && sent === run.content.length &&
              sentReasoning === run.reasoning.length && wasThinking === thinking) return;
          send({
            convId: run.convId, requestId: run.requestId, model: run.model, providerId: run.providerId,
            status: run.status, thinking, usage: run.usage, error: run.error, ...search,
            ...reasoningInfo(run),
            ...(snapshot
              ? { content: run.content, reasoning: run.reasoning }
              : { offset: sent, delta: run.content.slice(sent),
                  reasoningOffset: sentReasoning, reasoningDelta: run.reasoning.slice(sentReasoning) }),
          });
          sent = run.content.length;
          sentReasoning = run.reasoning.length;
          wasThinking = thinking;
        }
        if (terminal) finish();
      };
      push();
      if (run.status !== "running") return;
      timers.iv = setInterval(push, incremental ? 56 : 350);
      timers.ka = setInterval(() => {
        try {
          ctrl.enqueue(encoder.encode(": ka\n\n"));
        } catch {}
      }, 15000);
    },
    cancel() {
      if (timers.iv) clearInterval(timers.iv);
      if (timers.ka) clearInterval(timers.ka);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
