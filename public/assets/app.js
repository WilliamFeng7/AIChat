import { applyReplyFrame, showReasoning } from "/assets/response-notes.js?v=20261230b";
import { excerptInfo, fileTokens, outgoingFile, requestBudget } from "/assets/context-budget.mjs?v=20261230a";
import { mergeHistoryPins, mergeHistorySnapshot, conversationMarkdown, markdownFilename } from "/assets/conversation-tools.mjs?v=20261230a";
import { moveLayout, revealContent } from "/assets/motion.js?v=20261230a";
import { deepSeekEffort, deepSeekLevels, isOfficialDeepSeekModel, modelDisplayName } from "/assets/model-info.mjs";
import { asksForPhillips, liveReply, renderAnswer, replaceSearch } from "/assets/answer-view.js?v=20261230a";
import { answerForCopy, compactAnswer, compactHistory } from "/assets/figure-spec.mjs?v=20261230a";
/* ============================================================
   ChatGPT 克隆 — 前端逻辑（原生 ES Module）
   后端：NextChat 裁剪版 API（同源 /api/<provider>/*）
   支持多供应商：OpenAI 兼容 / Anthropic / Google
   支持图片上传（压缩后存 IndexedDB，随消息发送）
   ============================================================ */

import { matchHistory, conversationTurns } from "/assets/history.js?v=20261230a";
import { renderMarkdown } from "/assets/answer-markdown.js?v=20261230a";
import {
  initializeIdentity, workspaceStorage, workspaceId, workspaceFetch,
  imageDatabaseName, mountAccountSettings, hasPersonalAccount, renderPersonalNotes, nextNoteTime,
} from "/assets/identity.js?v=20261202e";
import { mergePersonalNotes } from "/assets/personal-notes.mjs?v=20261202b";

/* ---------------- 常量与状态 ---------------- */

const LS_CONVS = "cgpt.conversations.v1";
const LS_SETTINGS = "cgpt.settings.v1";
const LS_PROVIDERS = "cgpt.providers.v1";
const LS_MEMORY = "cgpt.memory.v1"; // 长期记忆：{ enabled, files:{ [path]:{summary,updatedAt,lines:[{id,text,ts}]} }, version }
const LS_DIRTY_IMGS = "cgpt.dirtyImages.v1"; // 待上传服务器的图片/附件文本 id
const LS_DEL_IMGS = "cgpt.deletedImages.v1"; // 待服务器同步删除的图片 id
const LS_DEL_CONVS = "cgpt.deletedConvs.v1"; // 待服务器同步删除的会话 [{id, ts}]（墓碑）

/* 增量同步的脏数据追踪：图片/会话的增删先记本地，pushNow 时只带增量，不再全量上传 */
const dirtyImages = new Set();
let deletedImages = [];
let deletedConvs = [];
let saveDirtyTimer = null;
function saveDirtyState() {
  clearTimeout(saveDirtyTimer);
  saveDirtyTimer = setTimeout(flushDirtyState, 300);
}
function flushDirtyState() {
    try {
      workspaceStorage.setItem(LS_DIRTY_IMGS, JSON.stringify([...dirtyImages]));
      workspaceStorage.setItem(LS_DEL_IMGS, JSON.stringify(deletedImages));
      workspaceStorage.setItem(LS_DEL_CONVS, JSON.stringify(deletedConvs));
    } catch {}
}

const $ = (sel) => document.querySelector(sel);

function setSurfaceOpen(surface, open) {
  surface.inert = !open;
  surface.classList.toggle("hidden", !open);
}

const PROVIDER_META = {
  openai: {
    label: "OpenAI 兼容（Chat Completions）",
    badge: "OpenAI",
    defaultBase: "https://api.openai.com",
  },
  // Codex 中转常用的 Responses 协议：请求体形态与 Chat Completions 完全不同
  //（input / instructions / max_output_tokens / reasoning.effort），SSE 事件也不同
  openai_responses: {
    label: "OpenAI Responses（Codex 中转）",
    badge: "Responses",
    defaultBase: "https://api.openai.com",
  },
  anthropic: {
    label: "Anthropic (Claude)",
    badge: "Anthropic",
    defaultBase: "https://api.anthropic.com",
  },
  google: {
    label: "Google (Gemini)",
    badge: "Google",
    defaultBase: "https://generativelanguage.googleapis.com",
  },
};

const EFFORTS = [
  ["default", "默认", "跟随模型"],
  ["none", "NONE", "关闭思考"],
  ["low", "LOW", "轻度推理"],
  ["medium", "MEDIUM", "中等强度"],
  ["high", "HIGH", "深入推理"],
  ["xhigh", "XHIGH", "更高强度"],
  ["max", "MAX", "最高强度"],
];

/* 内置服务商：首次启动自动合并进服务商列表（已存在则跳过）
   Vibe 是纯 Claude 中转，用 Anthropic 原生协议才能传思考档位

   **这里不放真实 API Key**（前端文件会进仓库，Key 进仓库等于公开）。
   Key 的来源有两条，都不经过源码：
     1. 服务器上的 store.json —— 已配置过的浏览器/部署会通过 /api/store 同步下来，
        原有部署不受影响；
     2. 新环境首次使用 —— 在「设置 → 服务商 → 编辑」里粘贴 Key，之后自动同步。
   「服务器默认」这个内置服务商不需要 Key，走服务端环境变量注入。*/
const BUILTIN_PROVIDERS = [
  {
    id: "vibe",
    name: "Vibe API",
    type: "anthropic",
    baseURL: "https://api1.vibe-subsapi.net",
    apiKey: "",
    models: [],
  },
  {
    id: "kimi",
    name: "Kimi",
    type: "openai",
    baseURL: "https://api.kimi.com/coding",
    apiKey: "",
    models: [],
  },
  {
    id: "opencode-go",
    name: "OpenCode Go",
    type: "openai",
    baseURL: "https://opencode.ai/zen/go",
    apiKey: "",
    models: [],
  },
  {
    id: "qwen-aliyun",
    name: "千问 · 阿里云",
    type: "openai",
    baseURL: "https://ws-2v2y9fne1pwa7s6s.cn-beijing.maas.aliyuncs.com/compatible-mode",
    apiKey: "",
    models: [],
  },
];


const state = {
  conversations: [],
  currentId: null,
  settings: { theme: "system", activeProviderId: "server", activeModel: "", defaultModel: "", effort: "default", sidebarClosed: false, accessCode: "", deletedProviders: [] },
  providers: [],
  serverConfig: {},
  runs: new Map(), // convId -> { abort, content, thinking, turn, failed, lastUsage } 每个会话独立的生成任务
  filter: "",
  lastUsage: null, // {prompt, completion} 当前查看会话的接口 usage
  incognito: false, // 无痕模式：会话不落盘，仅本次运行内存可见（不持久化，防误开）
  slashTriggerAt: null, // 触发功能菜单的那个 / 在输入框里的位置（null = 菜单未激活）
  slashValue: null, // 菜单打开那一刻的输入内容；之后内容一变就关菜单
  // 长期记忆（仿 Claude Memory）：按主题文件组织——profile.md / preferences.md / topics/*.md / areas/*.md / people/*.md
  // files: { [path]: { summary, updatedAt, lines: [{id, text, ts}] } }
  memory: { enabled: true, files: {}, version: 2 },
};


/* ---------------- 工具 ---------------- */

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Toast 提示：堆叠式，多条消息往上累（新的在最下），各自独立计时消失 */
function toast(msg, ms = 1800) {
  const stack = $("#toast-stack");
  if (!stack) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  stack.append(el);
  // 最多同时 4 条，超出的把最旧的顶掉
  while (stack.children.length > 4) stack.firstElementChild.remove();
  setTimeout(() => {
    if (!el.isConnected) return;
    el.classList.add("out");
    Promise.allSettled((el.getAnimations?.() || []).map(animation => animation.finished))
      .then(() => el.remove());
  }, ms);
}

/** 复制到剪贴板：HTTPS 用 navigator.clipboard；HTTP 下该 API 不存在，降级 execCommand */
function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
  }
  return Promise.resolve(legacyCopy(text));
}
function legacyCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.append(ta);
  ta.focus();
  ta.select();
  try { document.execCommand("copy"); } catch {}
  ta.remove();
}

function fmtK(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "") + "k";
  return String(n);
}

/** tokens → M 单位字符串（1M = 1,048,576 tokens），用于设置里的上下文输入框 */
function fmtM(n) {
  return String(Math.round((n / 1048576) * 10000) / 10000);
}

function saveConvs() {
  // 无痕会话（ephemeral）永不落盘，刷新后即消失
  workspaceStorage.setItem(LS_CONVS, JSON.stringify(state.conversations.filter((c) => !c.ephemeral)));
  schedulePush();
}
function cachedHistoryPins() {
  try { return JSON.parse(workspaceStorage.getItem(LS_SETTINGS) || "{}")?.historyPins; } catch { return undefined; }
}
function saveSettings() {
  const pins = cachedHistoryPins();
  if (pins || state.settings.historyPins) state.settings.historyPins = mergeHistoryPins(pins, state.settings.historyPins);
  if (syncReady && !suppressPush) workspaceStorage.setItem("cgpt.pendingSettings", uid());
  workspaceStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings));
  schedulePush();
}
function saveProviders() {
  if (syncReady && !suppressPush) workspaceStorage.setItem("cgpt.pendingProviders", uid());
  workspaceStorage.setItem(LS_PROVIDERS, JSON.stringify(state.providers));
  schedulePush();
}

/** 服务商历史遗留修正：loadAll 与服务器同步覆盖后各跑一次 */
function runProviderMigrations() {
  let changed = false;
  // Vibe 已改成 Anthropic 原生协议（OpenAI 兼容路径传不了思考档位）
  const vibe = state.providers.find((p) => p.id === "vibe");
  if (vibe && vibe.type === "openai") {
    vibe.type = "anthropic";
    changed = true;
  }
  // OpenCode Go 地址去掉 /v1 后缀（代理会自动拼 /v1，带后缀会 404）
  const ocg = state.providers.find((p) => p.id === "opencode-go");
  if (ocg && /\/v1\/?$/.test(ocg.baseURL || "")) {
    ocg.baseURL = ocg.baseURL.replace(/\/v1\/?$/, "");
    changed = true;
  }
  if (changed) saveProviders();
}

/** 清掉所有持久化的能力探测结果（effort 档位表 / 图片支持 / 服务商级 probes 缓存）。
    档位「可不可用」是 平台 × 模型 的属性而不是模型的属性，存下来的那份表既不准也会过期；
    现在改为每次打开模型开关时现场检测一次，结果只留在内存（见 probeResults），
    关掉开关即失效——重新打开就重新检测。其余配置（上下文长度、启用状态）照常持久化。 */
function purgeProbeCaches() {
  let changed = false;
  state.providers.forEach((p) => {
    if (p.probes) { delete p.probes; changed = true; }
    (p.models || []).forEach((m) => {
      for (const k of ["efforts", "vision", "visionV"]) {
        if (k in m) { delete m[k]; changed = true; }
      }
    });
  });
  if (changed) saveProviders();
}

function loadAll() {
  try {
    const cached = JSON.parse(workspaceStorage.getItem(LS_CONVS));
    state.conversations = Array.isArray(cached) ? cached.filter(c=>c?.id && !c.ephemeral && Array.isArray(c.messages)) : [];
  } catch { state.conversations = []; }
  try { Object.assign(state.settings, JSON.parse(workspaceStorage.getItem(LS_SETTINGS)) || {}); } catch {}
  try { state.providers = JSON.parse(workspaceStorage.getItem(LS_PROVIDERS)) || []; } catch { state.providers = []; }
  try {
    const m = JSON.parse(workspaceStorage.getItem(LS_MEMORY));
    if (m && typeof m === "object") Object.assign(state.memory, m);
  } catch {}

  // 首次运行 / 从旧版迁移：建立「服务器默认」服务商
  if (!state.providers.length) {
    let legacyKey = "";
    try { legacyKey = JSON.parse(workspaceStorage.getItem(LS_SETTINGS))?.apiKey || ""; } catch {}
    state.providers = [{
      id: "server",
      name: "服务器默认",
      type: "openai",
      baseURL: "",
      apiKey: legacyKey,
      models: [],
    }];
    saveProviders();
  }
  // 合并内置服务商（按 id / baseURL 去重，已存在则跳过）
  // 墓碑：用户手动删掉的内置服务商记在 settings.deletedProviders 里，之后不再合并回来。
  // 没有这一步的话，删除只在本次会话有效，一刷新 BUILTIN_PROVIDERS 又把它塞回列表——
  // 表现就是「这些配置删不掉」。墓碑随 settings 同步，换浏览器也不会复活。
  {
    let changed = false;
    const buried = new Set(state.settings.deletedProviders || []);
    BUILTIN_PROVIDERS.forEach((bp) => {
      if (buried.has(bp.id)) return;
      if (!state.providers.some((p) => p.id === bp.id || (bp.baseURL && p.baseURL === bp.baseURL))) {
        state.providers.push({ ...bp });
        changed = true;
      }
    });
    if (changed) saveProviders();
  }
  // 迁移：Vibe/OpenCode Go 等服务商的历史遗留修正（同步覆盖后也会再跑一次）
  runProviderMigrations();
  // 清掉历史遗留的 effort / 图片能力配置（现在一律现场检测，不落盘）
  purgeProbeCaches();
  // 迁移：旧版记忆（facts + 画像摘要）→ 主题文件结构
  migrateMemory();
  // 迁移：minimal 档位已下线（Claude 侧不存在，探测还会误判），遗留值回退为默认
  if (state.settings.effort === "minimal") {
    state.settings.effort = "default";
    saveSettings();
  }
  // 一次性迁移：所有模型默认上下文统一为 1M（之后可在设置里按模型修改）
  if (!state.settings.ctxDefault1M) {
    state.providers.forEach((p) => p.models.forEach((m) => { m.ctx = 1048576; }));
    state.settings.ctxDefault1M = true;
    saveProviders();
    saveSettings();
  }
  if (!state.providers.some((p) => p.id === state.settings.activeProviderId)) {
    state.settings.activeProviderId = state.providers[0].id;
  }
}

function currentConv() {
  return state.conversations.find((c) => c.id === state.currentId) || null;
}

function activeProvider() {
  return state.providers.find((p) => p.id === state.settings.activeProviderId) || state.providers[0];
}

function currentModel() {
  const p = activeProvider();
  return (
    state.settings.activeModel ||
    (p.id === "server" ? state.serverConfig.defaultModel : "") ||
    p.models[0]?.id ||
    "qwen3.7-plus"
  );
}

function modelName(provider, id) {
  const model = provider?.models?.find(item => item.id === id);
  return modelDisplayName(id, model?.displayName);
}

function modelHeading(provider, id) {
  const name = modelName(provider, id);
  const brand = typeof provider?.name === "string" ? provider.name.trim() : "";
  return brand && name.toLowerCase() !== brand.toLowerCase() && !name.toLowerCase().startsWith(brand.toLowerCase() + " ")
    ? brand + " · " + name : name;
}

function selectedEffort(provider, id) {
  const value = String(state.settings.effort || "default").toLowerCase();
  return isOfficialDeepSeekModel(provider?.baseURL, id) ? deepSeekEffort(value) : value;
}

function effortOptions(provider, id) {
  if (!isOfficialDeepSeekModel(provider?.baseURL, id)) return EFFORTS;
  return EFFORTS.filter(([key]) => key === "default" || key === "none" || deepSeekLevels.includes(key))
    .map(([key, label, hint]) => [key, label, key === "default" ? "当前为 HIGH" : hint]);
}

function guessCtx() {
  return 1048576; // 默认 1M，可在设置里按模型修改
}

function activeCtxLength() {
  const p = activeProvider();
  const m = currentModel();
  return p.models.find((x) => x.id === m)?.ctx || guessCtx(m);
}

/* 确认为纯文本（不收图片）的模型名单，与服务端 app/api/ccswitch/capabilities.ts 保持同步
   （移植自 cc-switch model_capabilities.rs）。精确匹配尾段，不做前缀继承——新出的
   -vision / -vl 变体不会被父型号连坐拦掉；名单外一律按支持图片处理（fail-open）。 */
const CONFIRMED_TEXT_ONLY_MODELS = [
  "ark-code-latest", "deepseek-chat", "deepseek-reasoner",
  "glm-5.1", "glm-5.2", "glm-5.3",
  "kat-coder", "kat-coder-pro", "kat-coder-pro v1", "kat-coder-pro v2",
  "kat-coder-pro-v1", "kat-coder-pro-v2",
  "ling-2.5-1t", "longcat-2.0", "longcat-flash-chat",
  "minimax-m2.7", "minimax-m2.7-highspeed", "mimo-v2.5-pro",
  "qwen3-coder-480b", "qwen3-coder-480b-a35b-instruct", "qwen3-coder-flash",
  "qwen3-coder-next", "qwen3-coder-plus",
  "step-3.5-flash", "step-3.5-flash-2603", "us.deepseek.r1-v1",
];

function isConfirmedTextOnlyModel(model) {
  let n = (model || "").trim().replace(/^models\//, "").trim().toLowerCase();
  if (n.endsWith("[1m]")) n = n.slice(0, -4).trim();
  const tail = n.split("/").pop() || n;
  return CONFIRMED_TEXT_ONLY_MODELS.includes(tail);
}

/** 根据 API Key 形态自动识别接口类型 */
function detectKeyType(key) {
  const k = (key || "").trim();
  if (/^sk-ant-/i.test(k)) return "anthropic";
  if (/^AIza[\w-]*/.test(k)) return "google";
  if (/^sk-/i.test(k)) return "openai";
  return k ? "openai" : "";
}

/* ---------------- IndexedDB（图片存储） ---------------- */

// Temporary chat attachments must never enter a persisted image index or a sync payload.
const privateMedia = new Map();
async function saveAttachment(id, value, ephemeral) {
  if (ephemeral) privateMedia.set(id, value);
  else await idb.put(id, value);
}
function openDatabase(name, store) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}
const idb = {
  db: null,
  draftDb: null,
  async open() {
    const name = imageDatabaseName();
    this.db = await openDatabase(name, "images");
    this.draftDb = await openDatabase(name + ".drafts", "drafts");
  },
  /** track=false 表示数据来自服务器同步（queueIdbFill），不再回传 */
  put(id, dataURL, track = true) {
    return new Promise((res, rej) => {
      const tx = idb.db.transaction("images", "readwrite");
      tx.objectStore("images").put(dataURL, id);
      tx.oncomplete = () => {
        if (track) {
          dirtyImages.add(id);
          saveDirtyState();
        }
        res();
      };
      tx.onerror = () => rej(tx.error);
    });
  },
  get(id) {
    if (privateMedia.has(id)) return Promise.resolve(privateMedia.get(id));
    return new Promise((res) => {
      try {
        const rq = idb.db.transaction("images").objectStore("images").get(id);
        rq.onsuccess = () => res(rq.result || null);
        rq.onerror = () => res(null);
      } catch { res(null); }
    });
  },
  del(id) {
    return new Promise((res) => {
      try {
        const tx = idb.db.transaction("images", "readwrite");
        tx.objectStore("images").delete(id);
        tx.oncomplete = () => {
          dirtyImages.delete(id);
          deletedImages.push(id);
          saveDirtyState();
          res();
        };
        tx.onerror = () => res();
      } catch { res(); }
    });
  },
  /** 只取所有 key（不带数据），用于和服务器清单比对缺哪些 */
  getAllKeys() {
    return new Promise((res) => {
      try {
        const rq = idb.db.transaction("images").objectStore("images").getAllKeys();
        rq.onsuccess = () => res((rq.result || []).map(String));
        rq.onerror = () => res([]);
      } catch { res([]); }
    });
  },
  /** 全量读取（图片 dataURL + 文件解析文本），用于同步到服务器 */
  getAll() {
    return new Promise((res) => {
      try {
        const tx = idb.db.transaction("images", "readonly");
        const store = tx.objectStore("images");
        const keysReq = store.getAllKeys();
        const valsReq = store.getAll();
        tx.oncomplete = () => {
          const out = {};
          (keysReq.result || []).forEach((k, i) => { out[k] = valsReq.result[i]; });
          res(out);
        };
        tx.onerror = () => res({});
      } catch { res({}); }
    });
  },
};

function parseDataURL(dataURL) {
  const m = /^data:([^;]+);base64,(.*)$/s.exec(dataURL || "");
  return m ? { mime: m[1], base64: m[2] } : { mime: "image/jpeg", base64: "" };
}

/** 压缩图片：超过 1568px 或 300KB 的缩到 JPEG 0.85；同时生成 384px 高清缩略图。
    界面展示一律用缩略图，全尺寸图只在发送 / 点开大图时用，避免批量上传卡死 */
let _utifReady = null;
function loadUTIF() {
  if (_utifReady) return _utifReady;
  _utifReady = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "/assets/vendor/UTIF.min.js";
    s.onload = () => res(window.UTIF);
    s.onerror = () => { _utifReady = null; rej(new Error("TIFF 解码组件加载失败")); };
    document.head.append(s);
  });
  return _utifReady;
}

let _xlsxReady = null;
function loadXLSX() {
  if (_xlsxReady) return _xlsxReady;
  _xlsxReady = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "/assets/vendor/xlsx.full.min.js";
    s.onload = () => res(window.XLSX);
    s.onerror = () => { _xlsxReady = null; rej(new Error("Excel 解析组件加载失败")); };
    document.head.append(s);
  });
  return _xlsxReady;
}

let _heicReady = null;
function loadHeic2any() {
  if (_heicReady) return _heicReady;
  _heicReady = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "/assets/vendor/heic2any.min.js";
    s.onload = () => res(window.heic2any);
    s.onerror = () => {
      _heicReady = null;
      rej(new Error("HEIC 转换组件加载失败"));
    };
    document.head.append(s);
  });
  return _heicReady;
}

const HEIC_TYPE = /^image\/(heic|heif)/i;
const HEIC_EXT = /\.(heic|heif)$/i;
const TIFF_TYPE = /^image\/tiff?/i;
const TIFF_EXT = /\.(tiff?|dng)$/i;

/** TIFF / DNG（Apple ProRAW）：浏览器无法解码，用 UTIF 解析成 PNG */
async function tiffToPngFile(file) {
  const UTIF = await loadUTIF();
  const buf = await file.arrayBuffer();
  const ifds = UTIF.decode(buf);
  if (!ifds.length) throw new Error("无法解析 TIFF 结构");
  // DNG 的第一帧可能是缩略图：挑面积最大的一帧
  let best = ifds[0];
  for (const ifd of ifds) {
    if ((ifd.width || 0) * (ifd.height || 0) > (best.width || 0) * (best.height || 0)) best = ifd;
  }
  UTIF.decodeImage(buf, best);
  const rgba = UTIF.toRGBA8(best);
  const w = best.width, h = best.height;
  if (!w || !h || !rgba?.length) throw new Error("无法解码像素（ProRAW 请先导出为 JPEG）");
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  const imgData = ctx.createImageData(w, h);
  imgData.data.set(new Uint8ClampedArray(rgba));
  ctx.putImageData(imgData, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  return new File([blob], (file.name || "image").replace(TIFF_EXT, ".png"), { type: "image/png" });
}

/** 浏览器无法直接解码的格式先转成 PNG/JPEG，再走正常压缩流程 */
async function normalizeImageFile(file) {
  const type = file.type || "";
  const name = file.name || "";
  if (HEIC_TYPE.test(type) || HEIC_EXT.test(name)) {
    const heic2any = await loadHeic2any();
    const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
    const blob = Array.isArray(out) ? out[0] : out;
    return new File([blob], (name || "image").replace(HEIC_EXT, ".jpg"), { type: "image/jpeg" });
  }
  if (TIFF_TYPE.test(type) || TIFF_EXT.test(name)) return tiffToPngFile(file);
  return file;
}

function processImageFile(fileRaw) {
  return new Promise((resolve, reject) => {
    (async () => {
      let file = fileRaw;
      try {
        file = await normalizeImageFile(fileRaw);
      } catch (e) {
        return reject(new Error(`${fileRaw.name || "图片"}：HEIC 转换失败（${e.message || e}）`));
      }
      if (!/^image\//.test(file.type)) return reject(new Error(`${file.name || "文件"}：不是图片`));
      if (file.size > 20 * 1024 * 1024) return reject(new Error(`${file.name || "图片"} 超过 20MB`));

      const reader = new FileReader();
      reader.onload = () => {
        const dataURL = reader.result;
        const id = uid();
        const img = new Image();
        img.onload = () => {
        const isSvg = /svg/i.test(file.type);
        const keepAlpha = /png|svg/i.test(file.type); // 透明背景不能被 JPEG 压成黑色
        const fmt = (c, q) => {
          try { return c.toDataURL(keepAlpha ? "image/png" : "image/jpeg", q); } catch { return null; }
        };
        const drawTo = (tw, th) => {
          const c = document.createElement("canvas");
          c.width = tw;
          c.height = th;
          const ctx = c.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, 0, 0, tw, th);
          return c;
        };
        // SVG 可能没有内在尺寸：按 1024 栅格化
        let W = img.width;
        let H = img.height;
        if ((!W || !H) && isSvg) { W = H = 1024; }
        if (!W || !H) return reject(new Error(`${file.name || "图片"} 读取失败：无法解析尺寸`));
        // 缩略图：最长边 384px（约 25~50KB，Retina 下也清晰）
        const mkThumb = () => {
          const t = Math.min(1, 384 / Math.max(W, H));
          return fmt(drawTo(Math.max(1, Math.round(W * t)), Math.max(1, Math.round(H * t))), 0.82);
        };
        // 小图原样保留（SVG 除外：必须栅格化）
        if (!isSvg && file.size < 300 * 1024 && /^image\/(png|jpe?g|webp|gif)$/.test(file.type)) {
          return resolve({ id, name: file.name || "image", dataURL, thumb: mkThumb() });
        }
        // 大图压到 1568px
        const MAX = 1568;
        let w = W;
        let h = H;
        if (Math.max(w, h) > MAX) {
          const s = MAX / Math.max(w, h);
          w = Math.round(w * s);
          h = Math.round(h * s);
        }
        resolve({ id, name: file.name || "image", dataURL: fmt(drawTo(w, h), 0.85), thumb: mkThumb() });
      };
      img.onerror = () => reject(new Error(`${file.name || "图片"} 读取失败：格式不支持（TIFF 等）或文件已损坏，可转成 JPG/PNG 再发`));
      img.src = dataURL;
    };
      reader.onerror = () => reject(new Error(`${file.name || "图片"} 读取失败`));
      reader.readAsDataURL(file);
    })();
  });
}

/* ---------------- 附件条（草稿图片 + 草稿文件） ---------------- */

function fmtBytes(n) {
  if (!n) return "";
  if (n < 1024) return `${n}B`;
  if (n < 1048576) return `${Math.round(n / 102.4) / 10}KB`;
  return `${Math.round(n / 104857.6) / 10}MB`;
}

// Unsent attachments use their own object store so exporting or syncing never includes drafts.
const composerDrafts = new Map();
let composerDraft = { images: [], files: [], text: "" };

function saveDraftText(draft, text) {
  draft.text = text;
  if (!draft.key || draft.private) return;
  const key = "cgpt.draft." + draft.key;
  try {
    if (text) workspaceStorage.setItem(key, text);
    else workspaceStorage.removeItem(key);
  } catch {}
}

function saveDraftAttachments(draft) {
  if (!draft.key || draft.private || draft.discarded || !idb.draftDb) return;
  try {
    const store = idb.draftDb.transaction("drafts", "readwrite").objectStore("drafts");
    const files = draft.files.filter((f) => !f.pending);
    const req = draft.images.length || files.length || draft.pdfMode
      ? store.put({ images: draft.images, files, pdfMode: draft.pdfMode }, draft.key)
      : store.delete(draft.key);
    req.onerror = () => toast("附件草稿暂时只能保留在当前页面");
  } catch { toast("附件草稿暂时只能保留在当前页面"); }
}

function refreshComposer(draft = composerDraft) {
  if (draft !== composerDraft) return;
  renderAttachStrip();
  updateSendBtn();
  updateCtxUsage($("#input").value);
}

function activateComposerDraft(conv) {
  const privateChat = conv ? !!conv.ephemeral : state.incognito;
  const key = conv?.id || (privateChat ? "private:new" : "new");
  if (composerDraft.key === key) return;
  $("#context-panel")?.close();
  let draft = composerDrafts.get(key);
  if (!draft) {
    draft = { key, private: privateChat, text: "", images: [], files: [], pdfMode: false };
    composerDrafts.set(key, draft);
    if (!privateChat) {
      draft.text = workspaceStorage.getItem("cgpt.draft." + key) || "";
      if (idb.draftDb) {
        try {
          const req = idb.draftDb.transaction("drafts").objectStore("drafts").get(key);
          draft.loading = true;
          req.onsuccess = () => {
            if (req.result && !draft.discarded) {
              draft.images = req.result.images || [];
              draft.files = req.result.files || [];
              draft.pdfMode = !!req.result.pdfMode;
            }
            draft.loading = false;
            refreshComposer(draft);
          };
          req.onerror = () => { draft.loading = false; refreshComposer(draft); };
        } catch {}
      }
    }
  }
  composerDraft = draft;
  $("#input").value = draft.text;
  hideSlashMenu();
  autosize();
  refreshComposer(draft);
}

function discardComposerDraft(key) {
  const draft = composerDrafts.get(key);
  if (draft) {
    saveDraftText(draft, "");
    draft.images = [];
    draft.files = [];
    draft.pdfMode = false;
    saveDraftAttachments(draft);
    draft.discarded = true;
    composerDrafts.delete(key);
  } else {
    workspaceStorage.removeItem("cgpt.draft." + key);
    try { idb.draftDb?.transaction("drafts", "readwrite").objectStore("drafts").delete(key); } catch {}
  }
}

function renderAttachStrip() {
  const strip = $("#attach-strip");
  const previousProgress = composerDraft.progress ? strip.querySelector(".img-progress") : null;
  for (const child of [...strip.children]) if (child !== previousProgress) child.remove();
  strip.classList.toggle(
    "hidden",
    !composerDraft.pdfMode && !composerDraft.progress && composerDraft.images.length === 0 && composerDraft.files.length === 0
  );
  // 批量图片处理进度条（≥5 张时出现）
  if (composerDraft.progress) {
    const {done, total} = composerDraft.progress;
    const row = previousProgress || document.createElement("div");
    if (!previousProgress) {
      row.className = "img-progress";
      row.innerHTML = '<div class="img-progress-bar"><i></i></div><span class="img-progress-text"></span>';
      strip.append(row);
    }
    row.querySelector("i").style.transform = "scaleX(" + Math.min(1, done / Math.max(1, total)) + ")";
    row.querySelector("span").textContent = `正在处理图片 ${done}/${total}`;
  }
  // 斜杆命令激活的模式标签（点 × 退出模式）
  if (composerDraft.pdfMode) {
    const chip = document.createElement("span");
    chip.className = "mode-chip";
    const ico = document.createElement("span");
    ico.className = "chip-ico";
    ico.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
    const label = document.createElement("span");
    label.className = "chip-label";
    label.textContent = "PDF → 图片";
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "chip-remove";
    rm.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    rm.title = "退出该模式";
    rm.addEventListener("click", () => {
      composerDraft.pdfMode = false;
      saveDraftAttachments(composerDraft);
      refreshComposer();
    });
    chip.append(ico, label, rm);
    strip.append(chip);
  }
  composerDraft.images.forEach((img) => {
    const item = document.createElement("div");
    item.className = "attach-thumb";
    item.title = img.name;
    const pic = document.createElement("img");
    pic.src = img.thumb || img.dataURL; // 只渲染 96px 缩略图，避免几十张全尺寸图撑爆内存
    pic.alt = img.name;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "attach-remove";
    rm.textContent = "×";
    rm.title = "移除";
    rm.addEventListener("click", () => {
      composerDraft.images = composerDraft.images.filter((x) => x.id !== img.id);
      saveDraftAttachments(composerDraft);
      renderAttachStrip();
      updateSendBtn();
      updateCtxUsage($("#input").value);
    });
    item.append(pic, rm);
    strip.append(item);
  });
  composerDraft.files.forEach((f) => {
    const item = document.createElement("div");
    item.className = "attach-file" + (f.pending ? " pending" : "");
    item.title = f.kind === "pdfimg"
      ? `${f.name}（发送时逐页转成图片）`
      : f.pending ? `${f.name}（解析中…）` : `${f.name}（约 ${fmtK(fileTokens(f))} tokens）`;
    // 类型徽标：PDF 红 / Word 蓝 / Excel 绿 / 代码文本灰，一眼识别文件类型
    const isPdf = f.kind === "pdf" || f.kind === "pdfimg";
    const icon = document.createElement("span");
    icon.className = `file-ico ${isPdf ? "k-pdf" : f.kind === "word" ? "k-word" : f.kind === "excel" ? "k-excel" : "k-text"}`;
    icon.textContent = isPdf ? "PDF" : f.kind === "word" ? "W" : f.kind === "excel" ? "XLS" : "</>";
    const main = document.createElement("span");
    main.className = "file-main";
    const name = document.createElement("span");
    name.className = "file-name";
    name.textContent = f.name;
    const sub = document.createElement("span");
    sub.className = "file-sub";
    sub.textContent = f.kind === "pdfimg"
      ? `发送时转为图片 · ${fmtBytes(f.size)}`
      : f.pending ? "解析中…" : `${excerptInfo(f) ? "节选 · " : ""}约 ${fmtK(fileTokens(f))} tokens`;
    main.append(name, sub);
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "attach-remove inline";
    rm.textContent = "×";
    rm.title = "移除";
    rm.addEventListener("click", () => {
      composerDraft.files = composerDraft.files.filter((x) => x.id !== f.id);
      saveDraftAttachments(composerDraft);
      renderAttachStrip();
      updateSendBtn();
      updateCtxUsage($("#input").value);
    });
    if (f.pending || f.kind === "pdfimg") item.append(icon, main);
    else {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "file-open";
      open.setAttribute("aria-label", "预览和选段 " + f.name);
      open.setAttribute("aria-haspopup", "dialog");
      open.onclick = () => showBudget(f.id);
      open.append(icon, main);
      item.append(open);
    }
    rm.setAttribute("aria-label", "移除 " + f.name);
    item.append(rm);
    strip.append(item);
  });
}

/** 批量添加图片：3 路并发处理，每完成一张就刷新附件条（有进度感，页面不卡死）；
    一批 ≥5 张时显示进度条 */
async function addDraftImages(files, owner) {
  if (owner.images.length + files.length > 100) {
    toast("一次最多 100 张图片");
    return;
  }
  owner.progress = { done: 0, total: files.length };
  refreshComposer(owner);
  const queue = [...files];
  const worker = async () => {
    while (queue.length) {
      const file = queue.shift();
      try {
        owner.images.push(await processImageFile(file));
      } catch (e) { toast(String(e.message || e)); }
      owner.progress.done++;
      refreshComposer(owner);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  owner.progress = null;
  refreshComposer(owner);
}

/* ---------------- 文件解析（PDF / Word / 代码文本） ---------------- */

const TEXT_EXTS = new Set(
  "txt md markdown py js ts tsx jsx mjs cjs json json5 yaml yml toml xml html htm css scss less sh bash zsh java c h cc cpp cxx hpp go rs rb php sql csv tsv log ini cfg conf env vue svelte swift kt kts scala lua r dart pl pm ex exs erl hsi sql dockerfile gitignore makefile cmake gradle".split(" ")
);

let _pdfjs = null;
async function loadPdfjs() {
  if (_pdfjs) return _pdfjs;
  _pdfjs = await import("/assets/vendor/pdf.min.mjs");
  _pdfjs.GlobalWorkerOptions.workerSrc = "/assets/vendor/pdf.worker.min.mjs";
  return _pdfjs;
}

let _mammothReady = null;
function loadMammoth() {
  if (_mammothReady) return _mammothReady;
  _mammothReady = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "/assets/vendor/mammoth.browser.min.js";
    s.onload = () => res(window.mammoth);
    s.onerror = () => rej(new Error("Word 解析组件加载失败"));
    document.head.append(s);
  });
  return _mammothReady;
}

/** 把文件解析成纯文本，返回 {kind, text}；不支持的类型抛错 */
async function extractFileText(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (file.size > 30 * 1024 * 1024) throw new Error("文件不能超过 30MB");

  if (ext === "pdf" || file.type === "application/pdf") {
    const pdfjs = await loadPdfjs();
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      pages.push(tc.items.map((it) => it.str).join(" "));
    }
    return { kind: "pdf", text: pages.join("\n\n") };
  }

  if (ext === "docx") {
    const mammoth = await loadMammoth();
    const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return { kind: "word", text: r.value || "" };
  }
  if (ext === "doc") throw new Error("老版 .doc 不支持，请另存为 .docx 再上传");

  // Keep all sheets available locally until the user selects the text to send.
  if (/^(xlsx|xls|xlsm|csv)$/i.test(ext) && !TEXT_EXTS.has(ext)) {
    const XLSX = await loadXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const parts = [];
    for (const sheetName of wb.SheetNames) {
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheetName]);
      parts.push(`【工作表：${sheetName}】\n${csv}`);

    }
    return { kind: "excel", text: parts.join("\n\n") };
  }

  if (TEXT_EXTS.has(ext) || /^text\//.test(file.type) || file.type === "application/json") {
    return { kind: "text", text: await file.text() };
  }
  throw new Error(`不支持的文件类型：.${ext}（支持 图片(HEIC/TIFF/DNG/SVG) / PDF / Word(docx) / Excel(xlsx) / 代码文本）`);
}

/** 统一入口：图片走图片流，其他文件解析成文本附件 */
const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif|tiff?|dng|svg)$/i;
async function addDraftFiles(files) {
  const owner = composerDraft;
  if (owner.loading || owner.adding || owner.sending) {
    toast("请等当前附件处理完成");
    return;
  }
  owner.adding = true;
  refreshComposer(owner);
  try {
    await prepareDraftFiles(files, owner);
  } finally {
    owner.adding = false;
    saveDraftAttachments(owner);
    refreshComposer(owner);
  }
}

async function prepareDraftFiles(files, owner) {
  // 拖拽来的文件 type 可能为空（macOS 访达），按扩展名兜底识别图片
  const imgs = files.filter((f) => f.type.startsWith("image/") || IMG_EXT.test(f.name || ""));
  const rest = files.filter((f) => !(f.type.startsWith("image/") || IMG_EXT.test(f.name || "")));
  if (imgs.length) await addDraftImages(imgs, owner);

  for (const file of rest) {
    if (owner.files.length >= 5) {
      toast("一次最多 5 个文件");
      break;
    }
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    // PDF→图片模式：不解析文本，保留原始 File，发送时逐页渲染成图片
    if (owner.pdfMode && isPdf) {
      owner.files.push({ id: uid(), name: file.name, kind: "pdfimg", size: file.size, text: "", file, pending: false });
      refreshComposer(owner);
      updateSendBtn();
      updateCtxUsage($("#input").value);
      continue;
    }
    const draft = { id: uid(), name: file.name, kind: "text", size: 0, text: "", pending: true };
    owner.files.push(draft);
    refreshComposer(owner);
    try {
      const { kind, text } = await extractFileText(file);
      if (!text.trim()) throw new Error("没解析出文字内容（扫描件/空文件）");
      draft.kind = kind;
      draft.text = text.replace(/\r\n?/g, "\n");
      draft.size = draft.text.length;
    } catch (e) {
      owner.files = owner.files.filter((x) => x.id !== draft.id);
      toast(`${file.name}：${String(e.message || e)}`);
      continue;
    } finally {
      draft.pending = false;
      refreshComposer(owner);
      updateSendBtn();
      updateCtxUsage($("#input").value);
    }
  }
}

/** PDF → 逐页图片（pdf.js 渲染，宽 1568px JPEG + 384px 高清缩略图），onProgress(已完成, 总数) */
async function pdfToPageImages(file, onProgress) {
  const pdfjs = await loadPdfjs();
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const total = Math.min(pdf.numPages, 50); // 单个 PDF 最多转 50 页
  if (pdf.numPages > 50) toast(`${file.name} 超过 50 页，只转前 50 页`);
  const out = [];
  for (let i = 1; i <= total; i++) {
    const page = await pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 1568 / base.width);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
    // 高清缩略图（384px，Retina 下清晰）
    const t = Math.min(1, 384 / Math.max(canvas.width, canvas.height));
    const tc = document.createElement("canvas");
    tc.width = Math.max(1, Math.round(canvas.width * t));
    tc.height = Math.max(1, Math.round(canvas.height * t));
    const tctx = tc.getContext("2d");
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(canvas, 0, 0, tc.width, tc.height);
    out.push({
      id: uid(),
      name: `${file.name} 第${i}页`,
      dataURL: canvas.toDataURL("image/jpeg", 0.85),
      thumb: tc.toDataURL("image/jpeg", 0.82),
    });
    onProgress?.(i, total);
  }
  return out;
}

/* ---------------- 主题 ---------------- */
function applyTheme() {
  const forced = new URLSearchParams(location.search).get("theme");
  const t = forced || state.settings.theme;
  const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  const codeTheme = $("#hljs-theme");
  const href = "/assets/vendor/hljs-" + (dark ? "dark" : "light") + ".css";
  if (codeTheme.getAttribute("href") !== href) codeTheme.href = href;
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

/* ---------------- 消息渲染 ---------------- */

const ICONS = {
  pin: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h8l-1.5 6 3.5 4v2H6v-2l3.5-4L8 3Z"/><path d="M12 15v6"/></svg>',
  copy: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  retry: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
  edit: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
  check: '<svg class="check" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  grip: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="9" cy="6" r="1.7"/><circle cx="15" cy="6" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18" r="1.7"/><circle cx="15" cy="18" r="1.7"/></svg>',
  download: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
};

/** 一键下载 dataURL 图片（保留文件名，按 MIME 补扩展名） */
function downloadDataURL(dataURL, name) {
  if (!dataURL) return;
  const ext = (dataURL.match(/^data:image\/(\w+)/)?.[1] || "png").replace("jpeg", "jpg");
  const base = (name || "image").replace(/\.[a-z0-9]+$/i, "").replace(/[\\/:*?"<>|]/g, "_").trim() || "image";
  const a = document.createElement("a");
  a.href = dataURL;
  a.download = `${base}.${ext}`;
  document.body.append(a);
  a.click();
  a.remove();
}

let lightboxName = "image"; // 灯箱当前图片名（下载用）
function openLightbox(src, name) {
  $("#lightbox-img").src = src;
  lightboxName = name || "image";
  setSurfaceOpen($("#lightbox"), true);
}

/** base64 → Uint8Array */
function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 零依赖 ZIP 打包（STORE 不压缩：图片/本来就压不动，体积小速度快） */
function buildZip(files) {
  const table =
    buildZip._t ||
    (buildZip._t = (() => {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
      }
      return t;
    })());
  const crc32 = (bytes) => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true); // UTF-8 文件名
    head.setUint32(14, crc, true);
    head.setUint32(18, f.data.length, true);
    head.setUint32(22, f.data.length, true);
    head.setUint16(26, nameBytes.length, true);
    parts.push(head.buffer, nameBytes, f.data);
    central.push({ nameBytes, crc, size: f.data.length, offset });
    offset += 30 + nameBytes.length + f.data.length;
  }
  const cdStart = offset;
  for (const e of central) {
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint32(16, e.crc, true);
    c.setUint32(20, e.size, true);
    c.setUint32(24, e.size, true);
    c.setUint16(28, e.nameBytes.length, true);
    c.setUint32(42, e.offset, true);
    parts.push(c.buffer, e.nameBytes);
    offset += 46 + e.nameBytes.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, central.length, true);
  end.setUint16(10, central.length, true);
  end.setUint32(12, offset - cdStart, true);
  end.setUint32(16, cdStart, true);
  parts.push(end.buffer);
  return new Blob(parts, { type: "application/zip" });
}

// A visible attachment can be opened before the background cache refill finishes.
const pendingAttachments = new Map();
async function readAttachment(id, inlineValue) {
  if (inlineValue != null || !id) return inlineValue ?? null;
  const cached = await idb.get(id);
  if (cached != null) return cached;
  if (!pendingAttachments.has(id)) {
    const request = (async () => {
      try {
        const response = await workspaceFetch(`/api/store?images=${encodeURIComponent(id)}`, {
          cache: "no-store", headers: accessHeaders(),
        });
        if (!response.ok) return null;
        const value = (await response.json()).images?.[id];
        if (typeof value !== "string") return null;
        await idb.put(id, value, false).catch(() => {});
        return value;
      } catch { return null; }
      finally { pendingAttachments.delete(id); }
    })();
    pendingAttachments.set(id, request);
  }
  return pendingAttachments.get(id);
}

let attachmentSelection;
async function previewAttachment(file) {
  const dialog = $("#attachment-preview");
  attachmentSelection = file;
  $("#attachment-title").textContent = file.name || "附件文本";
  $("#attachment-content").textContent = "正在读取附件文本…";
  if (!dialog.open) dialog.showModal();
  const text = await readAttachment(file.id, file.text);
  if (dialog.open && attachmentSelection === file) {
    $("#attachment-content").textContent = text ?? "暂时无法读取附件。连接网络后可重新打开。";
  }
}

/** 一键打包下载一组图片（ZIP） */
async function downloadImagesZip(images, btn) {
  const orig = btn.innerHTML;
  const label = btn.querySelector("span");
  btn.disabled = true;
  try {
    const files = [];
    let i = 0;
    for (const img of images) {
      i++;
      if (label) label.textContent = `打包中 ${i}/${images.length}…`;
      const dataURL = await readAttachment(img.id, img.dataURL);
      if (!dataURL) continue;
      const { mime, base64 } = parseDataURL(dataURL);
      const ext = (mime.split("/")[1] || "png").replace("jpeg", "jpg");
      const base = (img.name || "image").replace(/\.[a-z0-9]+$/i, "").replace(/[\\/:*?"<>|]/g, "_").trim() || "image";
      files.push({ name: `${String(i).padStart(2, "0")}-${base}.${ext}`, data: base64ToBytes(base64) });
    }
    if (!files.length) {
      toast("没有可下载的图片");
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(buildZip(files));
    a.download = `图片打包-${files.length}张.zip`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`已打包下载 ${files.length} 张图片`);
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

/** 消息里的图片行：msg.images = [{id?, name, dataURL?}]，无 dataURL 时异步从 IndexedDB 取 */
function createImagesRow(images) {
  const wrap = document.createElement("div");
  wrap.className = "msg-imgs-wrap";
  const row = document.createElement("div");
  row.className = "msg-imgs";
  images.forEach((img) => {
    const ephemeral = privateMedia.has(img.id);
    const pic = document.createElement("img");
    pic.alt = img.name || "图片";
    pic.classList.add("img-loading");
    // 展示只用缩略图（最长边 384px）；点开大图时才取全尺寸
    const show = (t) => {
      if (!t) return;
      pic.src = t;
      pic.classList.remove("img-loading");
    };
    if (img.thumb || img.dataURL) show(img.thumb || img.dataURL);
    else if (img.id) {
      idb.get(img.id + ":t").then((t) => {
        if (t) show(t);
        else readAttachment(img.id).then(show); // 老数据没有缩略图：回退原图
      });
    }
    // 旧的 96px 低清缩略图：显示后检测分辨率，过低则从原图重建 384px 高清版并写回缓存
    pic.addEventListener("load", () => {
      if (!img.id || pic.naturalWidth >= 200) return;
      idb.get(img.id).then((full) => {
        if (!full) return;
        const im = new Image();
        im.onload = () => {
          const s = 384 / Math.max(im.width, im.height);
          if (s >= 1) return;
          const tw = Math.max(1, Math.round(im.width * s));
          const th = Math.max(1, Math.round(im.height * s));
          const c = document.createElement("canvas");
          c.width = tw; c.height = th;
          const ctx = c.getContext("2d");
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(im, 0, 0, tw, th);
          try {
            const nt = c.toDataURL("image/jpeg", 0.82);
            saveAttachment(img.id + ":t", nt, ephemeral).catch(() => {});
            if (pic.isConnected) pic.src = nt;
          } catch {}
        };
        im.src = full;
      });
    });
    pic.tabIndex = 0;
    pic.setAttribute("role", "button");
    pic.setAttribute("aria-label", `查看原图 ${pic.alt}`);
    pic.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); pic.click(); }
    });
    pic.addEventListener("click", async () => {
      const full = await readAttachment(img.id, img.dataURL);
      if (full) openLightbox(full, img.name);
      else toast("暂时无法读取原图，请联网后重试");
    });
    // 一键下载按钮（悬停浮现；触屏常显）
    const dl = document.createElement("button");
    dl.type = "button";
    dl.className = "msg-img-dl";
    dl.title = "下载图片";
    dl.innerHTML = ICONS.download;
    dl.addEventListener("click", async (e) => {
      e.stopPropagation(); // 不触发灯箱
      const full = await readAttachment(img.id, img.dataURL);
      if (full) downloadDataURL(full, img.name);
      else toast("暂时无法读取原图，请联网后重试");
    });
    const cell = document.createElement("div");
    cell.className = "msg-img-wrap";
    cell.append(pic, dl);
    row.append(cell);
  });
  wrap.append(row);
  return wrap;
}

/** 多张图片时的「全部下载」打包 ZIP 按钮行：挂在气泡下面（消息行末尾），不放气泡里 */
function createImagesFoot(images) {
  if (images.length < 2) return null;
  const foot = document.createElement("div");
  foot.className = "msg-imgs-foot";
  const all = document.createElement("button");
  all.type = "button";
  all.className = "msg-imgs-dl-all";
  all.innerHTML = `${ICONS.download}<span>全部下载（${images.length} 张）</span>`;
  all.title = "打包成 ZIP 下载全部图片";
  all.addEventListener("click", () => downloadImagesZip(images, all));
  foot.append(all);
  return foot;
}

function createAssistantTurn(msg = {}, phillipsPrompt = false) {
  const row = document.createElement("div");
  row.className = "msg msg-assistant";

  const meta = document.createElement("div");
  meta.className = "reply-meta";
  if (msg.model) {
    const label = document.createElement("span");
    label.className = "msg-model";
    const provider = state.providers.find(p => p.id === msg.providerId);
    label.textContent = modelName(provider, msg.model);
    label.title = modelHeading(provider, msg.model);
    meta.append(label);
  }
  const statusEl = document.createElement("span");
  statusEl.className = "msg-status";
  statusEl.setAttribute("role", "status");
  statusEl.hidden = true;
  meta.append(statusEl);
  const bubble = document.createElement("div");
  bubble.className = "bubble md";

  const actions = document.createElement("div");
  actions.className = "msg-actions";
  const copyBtn = document.createElement("button");
  copyBtn.className = "icon-btn act-copy";
  copyBtn.title = "复制";
  copyBtn.innerHTML = ICONS.copy;
  const retryBtn = document.createElement("button");
  retryBtn.className = "icon-btn act-retry";
  retryBtn.title = "重新生成";
  retryBtn.innerHTML = ICONS.retry;
  actions.append(copyBtn, retryBtn);

  row.append(meta, bubble, actions);
  const stream = liveReply(text => {
    if (!row.isConnected) return;
    api.setContent(text);
  });
  const api = {
    row, bubble, stream,
    content: "",
    search: msg.search || null,
    setReasoning(source, fresh = true) {
      showReasoning(row, bubble, source, {
        expanded: fresh && source.thoughtOpen !== false,
        active: !!source.thinking,
        onToggle: fresh ? open => { source.thoughtOpen = open; } : undefined,
      });
    },
    setSearch(trace) {
      api.search = trace;
      replaceSearch(row, bubble, trace);
      if (api.content) api.setContent(api.content);
    },
    setStreaming(on) {
      if (!on) stream.cancel();
      if (!on && api.previous) api.previous.hidden = false;
      bubble.classList.toggle("streaming-caret", on);
      actions.inert = on;
      row.classList.toggle("reply-live", on);
      api.setStatus(on && !api.content ? "正在回复" : "");
    },
    setStatus(text) {
      if (statusEl.textContent !== text) statusEl.textContent = text;
      statusEl.hidden = !text;
    },
    setContent(text) {
      if (text.trim()) api.setStatus("");
      api.content = text;
      renderAnswer(bubble, text, renderMarkdown, { streaming:bubble.classList.contains("streaming-caret"), search:api.search, phillipsPrompt });
    },
    showError(title, body, hintText, keepPartial = false) {
      api.setStatus("");
      api.failed = true;
      if (!keepPartial) {
        bubble.innerHTML = "";
        copyBtn.remove();
      }
      const err = document.createElement("div");
      err.className = "msg-error";
      const t = document.createElement("div");
      t.className = "err-title";
      t.textContent = title;
      const b = document.createElement("div");
      b.className = "err-body";
      b.textContent = body;
      const hint = document.createElement("div");
      hint.className = "err-hint";
      hint.textContent = hintText || "";
      hint.hidden = !hintText;
      err.setAttribute("role", "alert");
      err.append(t, b, hint);
      if (state.providers.some(p => p.models?.some(m => m.enabled !== false && (p.id !== state.settings.activeProviderId || m.id !== currentModel())))) {
        const change = document.createElement("button");
        change.className = "ghost-btn small error-change-model";
        change.type = "button";
        change.textContent = "切换模型";
        change.onclick = event => {
          event.stopPropagation();
          $("#model-btn").focus({preventScroll:true});
          $("#model-btn").click();
        };
        err.append(change);
      }
      row.querySelector(".msg-error")?.remove();
      actions.before(err);
    },
  };

  copyBtn.addEventListener("click", () => {
    copyText(answerForCopy(api.content || "")).then(() => toast("已复制")).catch(() => toast("复制失败，请重试"));
  });
  retryBtn.addEventListener("click", () => regenerate(false, row));

  if (msg.reasoning || msg.reasoning_content)
    api.setReasoning({...msg, reasoning: msg.reasoning || msg.reasoning_content}, false);
  if (msg.content) api.setContent(msg.content);
  if (msg.interrupted) {
    if (!msg.content) copyBtn.remove();
    showIncomplete(row, msg.interrupted);
  }
  if (msg.search) replaceSearch(row, bubble, msg.search);

  return api;
}

function showIncomplete(row, reason) {
  if (row.querySelector(".incomplete-reply")) return;
  const notice = document.createElement("p");
  notice.className = "incomplete-reply";
  notice.textContent = reason === "stopped" ? "已停止生成" : "回复中断，以上为已收到的部分。";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "重新生成";
  retry.onclick = () => regenerate(false, row);
  notice.append(retry);
  row.querySelector(".msg-actions").before(notice);
}

/** 填充用户气泡内容（图片行 / 文件行 / 文本 / PDF 转换进度），转换完成后可整体重绘；
    「全部下载」按钮行放在气泡下面（消息行末尾），不放气泡里 */
function fillUserBubble(bubble, msg, row) {
  bubble.innerHTML = "";
  row?.querySelector(".msg-imgs-foot")?.remove(); // 重绘时清掉旧的按钮行
  if (msg.images?.length) {
    bubble.append(createImagesRow(msg.images));
    const foot = createImagesFoot(msg.images);
    if (foot) (row || bubble).append(foot);
  }
  if (msg.attachments?.length) {
    const filesRow = document.createElement("div");
    filesRow.className = "msg-files";
    msg.attachments.forEach((a) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "msg-file-chip";
      chip.addEventListener("click", () => previewAttachment(a));
      const icon = document.createElement("span");
      icon.className = "file-ico";
      icon.textContent = a.kind === "pdf" ? "PDF" : a.kind === "word" ? "W" : a.kind === "excel" ? "XLS" : "</>";
      const name = document.createElement("span");
      name.textContent = a.name + (a.excerpt ? " · 节选" : "");
      chip.append(icon, name);
      chip.title = `查看实际发送的文本 · ${a.name}${a.excerpt ? " · " + a.excerpt : ""}`;
      filesRow.append(chip);
    });
    bubble.append(filesRow);
  }
  if (msg.content) {
    const text = document.createElement("span");
    text.className = "user-message-text";
    text.textContent = msg.content;
    bubble.append(text);
  }
  if (msg.pdfConverting) {
    const st = document.createElement("div");
    st.className = "pdf-convert-status";
    const sp = document.createElement("span");
    sp.className = "pm-probe";
    const t = document.createElement("span");
    t.className = "pdf-convert-text";
    t.textContent = msg.pdfConverting === true ? "正在转换 PDF…" : msg.pdfConverting;
    const bar = document.createElement("div");
    bar.className = "pdf-convert-bar hidden"; // ≥5 页时由转换回调亮出
    bar.append(document.createElement("i"));
    st.append(sp, t, bar);
    bubble.append(st);
  }
}

function createUserTurn(msg) {
  const row = document.createElement("div");
  row.className = "msg msg-user";
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  row.append(bubble); // 先挂气泡，「全部下载」按钮行才能排在气泡下面
  fillUserBubble(bubble, msg, row);
  return { row, bubble };
}

const MSG_PAGE = 30; // 进入会话先只渲染最近 30 条，更早的点按钮再加载（长会话秒开）

let displayedConversation;
let followThreadEnd = true;

function focusHistoryMessage(target) {
  const scroll = $("#scroll");
  followThreadEnd = false;
  $("#thread .search-hit")?.classList.remove("search-hit");
  target.classList.add("search-hit");
  // Scroll only the transcript. Native scrollIntoView can also scroll the document,
  // pushing the top bar out of view in a long conversation.
  scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 18;
  updateJumpButton(scroll);
}

function renderConversation(conv, targetIndex = -1, lastRow = null) {
  const scroll = $("#scroll");
  const previousTop = scroll.scrollTop;
  const id = conv?.id || null;
  const sameConversation = displayedConversation === id;
  const keepPosition = sameConversation && !followThreadEnd;
  displayedConversation = id;
  activateComposerDraft(conv);
  const thread = $("#thread");
  // Reuse unchanged figures within this conversation only. A store refresh or
  // a follow-up finishing should not reset the chosen node, slider or table view.
  const diagramRows = new Map();
  thread.querySelectorAll(":scope > .msg, :scope > .load-earlier").forEach(node => {
    if (node === lastRow) return;
    if (sameConversation && node._msg?.role === "assistant" && node.querySelector(".answer-figure,.thinking-panel")) {
      diagramRows.set(node._index, node);
    }
    node.remove();
  });
  if (lastRow) lastRow._index = conv.messages.length - 1;
  // DOM 被清空了，所有后台任务的实时气泡引用失效（流仍在跑，内容在 run 里累积）
  state.runs.forEach(r => { r.turn?.stream.cancel(); r.turn = null; });
  state.lastUsage = conv?.lastUsage || null;
  if (!conv || conv.messages.length === 0) {
    $("#empty").classList.add("show");
    document.body.classList.add("empty-mode");
    followThreadEnd = true;
    updateJumpButton(scroll);
    updateCtxUsage();
    return;
  }
  $("#empty").classList.remove("show");
  document.body.classList.remove("empty-mode");
  const rows = document.createDocumentFragment();
  const latestStart = Math.max(0, conv.messages.length - MSG_PAGE);
  if (targetIndex >= 0 && targetIndex < latestStart) {
    const first = Math.max(0, targetIndex - 3);
    const end = Math.min(latestStart, targetIndex + 4);
    if (first) rows.append(createLoadEarlier(conv, first));
    rows.append(messageRange(conv, first, end, diagramRows));
    if (end < latestStart) rows.append(createLoadEarlier(conv, latestStart, end));
  } else if (latestStart) {
    rows.append(createLoadEarlier(conv, latestStart));
  }
  rows.append(messageRange(conv, latestStart, conv.messages.length - (lastRow ? 1 : 0), diagramRows));
  thread.insertBefore(rows, lastRow);
  // 这个会话有正在生成的回复 → 挂一个实时气泡，带上已累积的内容继续直播
  const run = state.runs.get(conv.id);
  if (run) attachRunTurn(conv, run);
  const target = targetIndex >= 0 && [...thread.querySelectorAll(".msg")].find(row => row._msg === conv.messages[targetIndex]);
  if (target) {
    followThreadEnd = false;
    requestAnimationFrame(() => { if (target.isConnected) focusHistoryMessage(target); });
  } else if (keepPosition) {
    scroll.scrollTop = previousTop;
  } else scrollToBottom(true);
  updateCtxUsage();
}

function messageRange(conv, start, end, diagramRows) {
  const fragment = document.createDocumentFragment();
  const lastQuestion = conv.messages.findLastIndex(m => m.role === "user");
  conv.messages.slice(start, end).forEach((m, offset) => {
    const index = start + offset;
    const prior = diagramRows?.get(index);
    const old = prior?._msg;
    let row;
    if (old && m.role === "assistant" && old.id === m.id && old.content === m.content &&
        old.model === m.model && old.providerId === m.providerId && old.interrupted === m.interrupted &&
        old.reasoning === m.reasoning && old.reasoning_content === m.reasoning_content &&
        old.reasoningKind === m.reasoningKind && old.reasoningMs === m.reasoningMs &&
        (old.search === m.search || JSON.stringify(old.search) === JSON.stringify(m.search))) {
      row = prior;
      row.classList.remove("search-hit");
      const label = row.querySelector(".msg-model");
      if (label && m.model) {
        const provider = state.providers.find(p => p.id === m.providerId);
        label.textContent = modelName(provider, m.model);
        label.title = modelHeading(provider, m.model);
      }
    } else {
      row = (m.role === "user" ? createUserTurn(m) : createAssistantTurn(m,asksForPhillips(conv.messages.slice(Math.max(0,index-9),index)))).row;
    }
    row._index = index;
    row._msg = m;
    if (m.role === "assistant") row.querySelector(".act-retry").title =
      index < lastQuestion ? "在新对话中重新生成这一轮" : "重新生成";
    fragment.append(row);
  });
  return fragment;
}

/** 「加载更早消息」按钮：点击后向前渲染一页，并保持视口位置不跳动 */
function createLoadEarlier(conv, start, floor = 0) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "load-earlier";
  btn.textContent = floor ? `展开中间的消息（${start - floor} 条）` : `加载更早的消息（还有 ${start} 条）`;
  btn.addEventListener("click", () => {
    const sc = $("#scroll");
    const prevH = sc.scrollHeight;
    const newStart = Math.max(floor, start - MSG_PAGE);
    const frag = document.createDocumentFragment();
    if (newStart > floor) frag.append(createLoadEarlier(conv, newStart, floor));
    frag.append(messageRange(conv, newStart, start));
    btn.replaceWith(frag);
    sc.scrollTop += sc.scrollHeight - prevH;
  });
  return btn;
}

/** 为正在生成的会话挂一个实时气泡（切回来时内容不丢、继续流式渲染） */
function attachRunTurn(conv, run, fresh = false) {
  const context=run.replaceLast?conv.messages.slice(-10,-1):conv.messages.slice(-9);
  const turn = createAssistantTurn({search:run.searchInfo, model:run.model, providerId:run.providerId},asksForPhillips(context));
  turn.row._question = conv.messages.findLast(message => message.role === "user");
  run.turn = turn;
  turn.setStreaming(true);
  if (run.reasoning) {
    turn.setReasoning(run);
    turn.setStatus("");
  } else if (!run.content && run.thinking) turn.setStatus("正在思考");
  if (fresh) turn.row.classList.add("enter");
  if (run.replaceLast) {
    const old = $("#thread").lastElementChild;
    if (old?._msg?.role === "assistant") {
      old.hidden = true;
      turn.previous = old;
    }
  }
  $("#thread").append(turn.row);
  if (run.content) turn.stream.update(run.content, true);
  if (fresh) scrollToBottom();
}

/** 发送/停止按钮状态只跟随「当前查看的会话」是否在生成 */
function syncSendUI() {
  const running = state.runs.has(state.currentId);
  const stop = $("#btn-stop"), send = $("#btn-send");
  const previous = document.activeElement;
  setSurfaceOpen(stop, running);
  setSurfaceOpen(send, !running);
  updateSendBtn();
  if (running && previous === send) stop.focus({preventScroll:true});
  if (!running && previous === stop) (send.disabled ? $("#input") : send).focus({preventScroll:true});
}

function scrollToBottom(force = false) {
  if (force) followThreadEnd = true;
  const sc = $("#scroll");
  if (followThreadEnd && sc.scrollHeight - sc.clientHeight - sc.scrollTop > 1) sc.scrollTop = sc.scrollHeight;
  updateJumpButton(sc);
}

function updateJumpButton(scroll) {
  const distance = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
  $("#jump-latest").inert = followThreadEnd || distance < 100 || document.body.classList.contains("empty-mode");
}

function bindThreadScroll() {
  const sc = $("#scroll");
  function trackReadingPosition() {
    followThreadEnd = sc.scrollHeight - sc.clientHeight - sc.scrollTop <= 16;
    updateJumpButton(sc);
  }
  sc.addEventListener("scroll", trackReadingPosition, { passive: true });
  // Switching to the relationship list changes only the reading view. Re-evaluate
  // its new height before the stream observer tries to follow the conversation end.
  sc.addEventListener("click", (event) => {
    if (event.target.closest(".flow-toggle")) trackReadingPosition();
  });
  sc.addEventListener("wheel", event => { if (event.deltaY < 0) followThreadEnd = false; }, { passive: true });
  // Diagrams, attachments and disclosures can finish laying out between stream events.
  const observer = new ResizeObserver(() => scrollToBottom());
  observer.observe($("#thread"));
  observer.observe(sc);
  $("#jump-latest").addEventListener("click", () => {
    scrollToBottom(true);
    sc.focus({preventScroll:true});
  });
}

/* ---------------- 侧边栏历史 ---------------- */

/** 会话创建时间：优先 createdAt；老会话没有该字段，从 id 还原（uid 前 8 位是 base36 毫秒时间戳） */
function convCreatedAt(c) {
  if (c.createdAt) return c.createdAt;
  const m = /^([0-9a-z]{8})/.exec(c.id || "");
  if (m) {
    const t = parseInt(m[1], 36);
    // 2020-01-01 ~ 现在+1天 视为合法时间戳（防 demo 等非时间戳 id 误判）
    if (Number.isFinite(t) && t > 1577836800000 && t < Date.now() + 86400000) return t;
  }
  return c.updatedAt || 0;
}

function lastActivity(c) {
  return Number(c.updatedAt) || convCreatedAt(c);
}

function groupLabel(ts) {
  const d = new Date(ts);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (day === today) return "今天";
  if (day === today - 86400000) return "昨天";
  if (today - day < 7 * 86400000) return "最近 7 天";
  return "更早";
}

/* ---------------- 侧边栏历史（虚拟滚动） ----------------
   行高固定（item 40px / label 34px，与 CSS 一致），只渲染可视窗口 ± 12 行，
   其余用上下占位条撑起总高度；会话再多也只存在几十个 DOM 节点 */

const VH = { itemH: 40, labelH: 34, overscan: 12, rows: [], tops: [0], totalH: 0, bound: false, editingId: null };

function buildHistoryRows(list) {
  const rows = [];
  let lastGroup = "";
  for (const c of list) {
    const g = state.settings.historyPins?.[c.id]?.pinned ? "已置顶" : groupLabel(lastActivity(c));
    if (g !== lastGroup) {
      rows.push({ type: "label", text: g });
      lastGroup = g;
    }
    rows.push({ type: "item", conv: c });
  }
  return rows;
}

function createHistoryItem(c) {
  const match = VH.matches.get(c.id);
  const item = document.createElement("div");
  item.className = "history-item" + (c.id === state.currentId ? " active" : "");

  const btn = document.createElement("button");
  btn.className = "item-btn";

  const title = document.createElement("span");
  title.className = "item-title";
  title.textContent = c.title || "新对话";

  item.dataset.conversation = c.id;
  if (c.id === state.currentId) btn.setAttribute("aria-current", "page");
  const more = document.createElement("button");
  more.type = "button";
  more.className = "history-more";
  more.title = "对话操作";
  more.setAttribute("aria-label", (c.title || "新对话") + "的操作");
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  more.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';

  const label = document.createElement("span");
  label.className = "history-result";
  label.append(title);
  if (match?.snippet) {
    const detail = document.createElement("small");
    detail.textContent = match.snippet;
    label.append(detail);
    item.classList.add("with-snippet");
  }
  if (state.runs.has(c.id)) {
    const status = document.createElement("span");
    status.className = "run-indicator";
    status.textContent = "生成中";
    btn.append(status);
  }
  btn.title = c.title || "新对话";
  btn.append(label);
  item.append(btn);
  const count = c.messages.filter(m=>m.role==="user").length;
  if (count > 1) {
    const turns = document.createElement("button");
    turns.className="history-turns";
    turns.type="button";
    turns.textContent=count+" 轮";
    turns.title="查看对话目录";
    turns.setAttribute("aria-label","查看「"+btn.title+"」的 "+count+" 轮对话");
    turns.setAttribute("aria-haspopup","dialog");
    turns.onclick=()=>openTurnDirectory(c);
    item.append(turns);
  }
  item.append(more);
  btn.addEventListener("click", () => switchConversation(c.id, match?.index ?? -1));
  more.addEventListener("click", () => showHistoryActions(more, item, c));
  return item;
}

let historyStatus = "loading";

function openTurnDirectory(conv) {
  const dialog = $("#turn-directory");
  const search = $("#directory-search");
  const items = $("#directory-items");
  const turns = conversationTurns(conv);
  const events = new AbortController();
  const { signal } = events;
  $("#directory-title").textContent = (conv.title || "未命名对话") + " · " + turns.length + " 轮";
  const activeFilter = state.filter.trim();
  search.value = turns.some((t) => t.searchable.toLowerCase().includes(activeFilter.toLowerCase()))
    ? activeFilter
    : "";
  function jump(turn) {
    const latest = state.conversations.find((c) => c.id === conv.id);
    const index = turn.id ? latest?.messages.findIndex((m) => m.id === turn.id) : turn.index;
    dialog.close();
    if (!latest || index < 0 || latest.messages[index]?.role !== "user") {
      toast("这轮对话已经变更，请重新打开目录");
      return;
    }
    const message = latest.messages[index];
    const target =
      state.currentId === latest.id &&
      [...$("#thread").querySelectorAll(".msg-user")].find((row) => row._msg === message);
    if (target) {
      closeSidebarMobile();
      focusHistoryMessage(target);
    } else {
      switchConversation(latest.id, index);
    }
    $("#scroll").focus({ preventScroll: true });
  }
  function render() {
    const query = search.value.toLowerCase().trim();
    const rows = document.createDocumentFragment();
    for (const turn of turns) {
      if (query && !turn.searchable.toLowerCase().includes(query)) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "directory-item";
      const number = document.createElement("span");
      number.textContent = String(turn.number).padStart(2, "0");
      const name = document.createElement("strong");
      name.textContent = turn.question.replace(/\s+/g, " ").slice(0, 260);
      const detail = document.createElement("small");
      detail.textContent = turn.figures.length
        ? "图示 · " + turn.figures.join("、")
        : turn.answer || (state.runs.has(conv.id) && turn === turns.at(-1) ? "正在回复…" : "尚未回复");
      button.append(number, name, detail);
      button.onclick = () => jump(turn);
      rows.append(button);
    }
    if (!rows.childNodes.length) {
      const empty = document.createElement("p");
      empty.className = "history-empty";
      empty.textContent = "没有匹配的内容";
      rows.append(empty);
    }
    items.replaceChildren(rows);
    items.scrollTop = 0;
  }
  render();
  dialog.querySelector(".icon-btn").onclick = () => dialog.close();
  search.addEventListener("input", render, { signal });
  dialog.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter" && event.target === search) {
        event.preventDefault();
        items.querySelector("button")?.click();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const down = event.key === "ArrowDown";
        const focused = event.target.closest(".directory-item");
        const next = focused
          ? down
            ? focused.nextElementSibling
            : focused.previousElementSibling || search
          : down
            ? items.firstElementChild
            : items.lastElementChild;
        next?.focus();
      }
    },
    { signal },
  );
  dialog.addEventListener(
    "click",
    (event) => {
      if (event.target === dialog) {
        const r = dialog.getBoundingClientRect();
        if (
          event.clientX < r.left ||
          event.clientX > r.right ||
          event.clientY < r.top ||
          event.clientY > r.bottom
        )
          dialog.close();
      }
    },
    { signal },
  );
  dialog.addEventListener(
    "close",
    () => {
      events.abort();
      items.replaceChildren();
      search.value = "";
    },
    { once: true },
  );
  dialog.showModal();
  if (!matchMedia("(pointer:coarse)").matches) search.focus({ preventScroll: true });
}

function clearHistoryFilters() {
  state.filter = "";
  $("#search-input").value = "";
  $("#filter-files").setAttribute("aria-pressed", "false");
  $("#history").scrollTop = 0;
  renderHistory();
}

function renderHistory() {
  const nav = $("#history");
  const kw = state.filter.trim().toLowerCase();
  const filesOnly = $("#filter-files").getAttribute("aria-pressed") === "true";
  const filtered = !!kw || filesOnly;
  const pinRank = c => state.settings.historyPins?.[c.id]?.pinned ? state.settings.historyPins[c.id].at : 0;
  const ordered = state.conversations.filter(c => !c.ephemeral && c.messages?.length)
    .sort((a, b) => pinRank(b) - pinRank(a) || lastActivity(b) - lastActivity(a));
  VH.matches = new Map();
  const list = ordered.filter((conv) => {
    const match = matchHistory(conv, kw, filesOnly);
    if (match) VH.matches.set(conv.id, match);
    return !!match;
  });
  VH.itemH = filtered ? 58 : 44;
  nav.classList.toggle("filtered", filtered);
  const count = $("#history-count");
  const showCount = ordered.length || historyStatus === "ready";
  count.textContent = filtered ? list.length + "/" + ordered.length : showCount ? String(ordered.length) : "";
  const warning = $("#history-status");
  warning.hidden = historyStatus !== "failed" || !ordered.length;
  warning.textContent = warning.hidden ? "" : "同步中断，正在显示本机记录";
  const current = currentConv();
  $("#thread-title").textContent = current?.title || (state.incognito ? "无痕对话" : "新对话");
  $("#empty-title").textContent = state.incognito ? "开始无痕对话" : "今天想聊什么？";
  $("#btn-incognito").setAttribute("aria-pressed", String(!!state.incognito));
  const resume = $("#resume-chat");
  const latest = !current && !state.incognito && ordered.filter(c => !c.ephemeral && c.messages?.length).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  resume.hidden = !latest;
  resume.replaceChildren();
  if (latest) {
    const caption = document.createElement("span");
    caption.textContent = "继续上次对话";
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = latest.title || "未命名对话";
    open.addEventListener("click", () => switchConversation(latest.id));
    resume.append(caption, open);
  }

  if (list.length === 0) {
    openHistoryActions?.close(false);
    VH.rows = [];
    VH.tops = [0];
    VH.totalH = 0;
    nav.innerHTML = "";
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = filtered ? (filesOnly && !kw ? "没有含附件的对话" : "没有匹配的对话或附件")
      : historyStatus === "loading" ? "正在同步历史对话…"
      : historyStatus === "failed" ? "暂时无法加载历史对话"
      : "还没有对话";
    if (filtered || historyStatus === "failed") {
      const action = document.createElement("button");
      action.className = "history-reset";
      action.type = "button";
      action.textContent = filtered ? "清除筛选，查看全部" : "重新加载";
      action.onclick = filtered ? clearHistoryFilters : () => refreshHistory(true);
      empty.append(action);
    }
    nav.append(empty);
    return;
  }

  VH.rows = buildHistoryRows(list);
  // 前缀高度表：tops[i] = 第 i 行顶部偏移
  VH.tops = new Array(VH.rows.length + 1);
  let acc = 0;
  VH.rows.forEach((r, i) => {
    VH.tops[i] = acc;
    acc += r.type === "label" ? VH.labelH : VH.itemH;
  });
  VH.totalH = acc;

  if (!VH.bound) {
    VH.bound = true;
    let raf = 0;
    nav.addEventListener("scroll", () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        renderHistoryWindow();
      });
    });
  }
  renderHistoryWindow();
}

/** 二分：第一个「底部 > y」的行号 */
function vhFind(y) {
  let lo = 0;
  let hi = VH.rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (VH.tops[mid + 1] > y) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function renderHistoryWindow() {
  const nav = $("#history");
  if (!VH.rows.length || (VH.editingId && nav.querySelector(".rename-input") === document.activeElement)) return;
  const menu = openHistoryActions;
  let menuRow;
  const scrollTop = nav.scrollTop;
  const viewH = nav.clientHeight || 600;
  let start = Math.max(0, vhFind(scrollTop) - VH.overscan);
  let end = Math.min(VH.rows.length, vhFind(scrollTop + viewH) + 1 + VH.overscan);
  // 重命名中的行强制保留
  if (VH.editingId) {
    const idx = VH.rows.findIndex((r) => r.type === "item" && r.conv.id === VH.editingId);
    if (idx >= 0) {
      start = Math.min(start, idx);
      end = Math.max(end, idx + 1);
    }
  }

  const frag = document.createDocumentFragment();
  const top = document.createElement("div");
  top.className = "vh-spacer";
  top.style.height = VH.tops[start] + "px";
  frag.append(top);
  for (let i = start; i < end; i++) {
    const r = VH.rows[i];
    if (r.type === "label") {
      const label = document.createElement("div");
      label.className = "history-label";
      label.textContent = r.text;
      frag.append(label);
    } else {
      const row = createHistoryItem(r.conv);
      if (menu && menu.id === r.conv.id) menuRow = { row, conv: r.conv };
      frag.append(row);
    }
  }
  const bottom = document.createElement("div");
  bottom.className = "vh-spacer";
  bottom.style.height = VH.totalH - VH.tops[end] + "px";
  frag.append(bottom);
  nav.replaceChildren(frag);
  if (menuRow) menu.rebind(menuRow.row, menuRow.conv);
  else menu?.close(false);
}

function toggleHistoryPin(conv) {
  if (conv.ephemeral) return;
  const pins = mergeHistoryPins(cachedHistoryPins(), state.settings.historyPins);
  const old = pins[conv.id];
  pins[conv.id] = { pinned: !old?.pinned, at: Math.max(Date.now(), (old?.at || 0) + 1) };
  state.settings.historyPins = pins;
  if (!syncReady) {
    workspaceStorage.setItem("cgpt.pendingSettings", uid());
    workspaceStorage.setItem("cgpt.pendingPush", uid());
  }
  saveSettings();
  if (pins[conv.id].pinned) $("#history").scrollTop = 0;
  renderHistory();
  const more = [...$("#history").querySelectorAll(".history-item")].find(item => item.dataset.conversation === conv.id)?.querySelector(".history-more");
  (more || $("#search-input")).focus({preventScroll:true});
}

function markdownFor(conv) {
  const run = state.runs.get(conv.id);
  if (run?.content && conv.messages.at(-1)?.role === "user") {
    return conversationMarkdown({...conv, messages:[...conv.messages, {role:"assistant", content:run.content, search:run.searchInfo}]});
  }
  return conversationMarkdown(conv);
}

function exportConversation(conv) {
  const link = document.createElement("a");
  link.download = markdownFilename(conv.title);
  link.href = URL.createObjectURL(new Blob([markdownFor(conv)], {type:"text/markdown;charset=utf-8"}));
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

let openHistoryActions = null;
function showHistoryActions(trigger, row, conv) {
  if (openHistoryActions?.trigger === trigger) { openHistoryActions.close(true); return; }
  openHistoryActions?.close(false);
  const menu = $("#history-actions-menu");
  menu.replaceChildren();
  trigger.setAttribute("aria-expanded", "true");
  trigger.setAttribute("aria-controls", menu.id);
  const events = new AbortController();
  const close = (restore) => {
    events.abort(); setSurfaceOpen(menu, false); openHistoryActions = null;
    trigger.setAttribute("aria-expanded", "false"); trigger.removeAttribute("aria-controls");
    if (restore && trigger.isConnected) trigger.focus();
  };
  const pinned = !!state.settings.historyPins?.[conv.id]?.pinned;
  // Background sync may replace every virtual row while a menu has focus. Retarget
  // its handlers to the latest record only when the same action still occupies this spot.
  openHistoryActions = { trigger, close, id: conv.id, rebind(nextRow, nextConv) {
    const next = nextRow.querySelector(".history-more");
    const bounds = next.getBoundingClientRect();
    if (Math.abs(rect.top - bounds.top) > 1 || Math.abs(rect.left - bounds.left) > 1 ||
        !!conv.ephemeral !== !!nextConv.ephemeral || pinned !== !!state.settings.historyPins?.[nextConv.id]?.pinned) {
      close(false);
      return;
    }
    row = nextRow;
    conv = nextConv;
    trigger = this.trigger = next;
    trigger.setAttribute("aria-expanded", "true");
    trigger.setAttribute("aria-controls", menu.id);
  } };
  const actions = [
    ["重命名", ICONS.edit, () => startRename(row, conv)],
    ["复制对话", ICONS.copy, () => copyText(markdownFor(conv)).then(() => toast("对话已复制")).catch(() => toast("复制失败，请重试"))],
    ["导出 Markdown", ICONS.download, () => exportConversation(conv)],
    ["删除对话", ICONS.trash, () => deleteConversation(conv.id)],
  ];
  if (!conv.ephemeral) actions.unshift([state.settings.historyPins?.[conv.id]?.pinned ? "取消置顶" : "置顶对话", ICONS.pin, () => toggleHistoryPin(conv)]);
  for (const [name, icon, action] of actions) {
    const button = document.createElement("button");
    button.type = "button"; button.setAttribute("role", "menuitem");
    button.innerHTML = icon; button.firstElementChild.setAttribute("aria-hidden", "true");
    button.append(document.createTextNode(name));
    button.onclick = () => { close(true); action(); };
    menu.append(button);
  }
  const rect = trigger.getBoundingClientRect();
  const roomAbove = rect.top - 13, roomBelow = innerHeight - rect.bottom - 13;
  const above = menu.scrollHeight > roomBelow && roomAbove > roomBelow;
  menu.classList.toggle("opens-above", above);
  menu.style.maxHeight = Math.max(44, above ? roomAbove : roomBelow) + "px";
  menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, rect.right - menu.offsetWidth)) + "px";
  const top = above ? rect.top - menu.offsetHeight - 5 : rect.bottom + 5;
  menu.style.top = Math.max(8, Math.min(top, innerHeight - menu.offsetHeight - 8)) + "px";
  setSurfaceOpen(menu, true);
  menu.firstElementChild.focus({preventScroll:true});
  document.addEventListener("pointerdown", event => {
    if (!menu.contains(event.target) && !trigger.contains(event.target)) close(false);
  }, {capture:true, signal:events.signal});
  menu.addEventListener("focusout", event => { if (event.relatedTarget && !menu.contains(event.relatedTarget)) close(false); }, {signal:events.signal});
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); close(true); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = [...menu.children];
      const index = buttons.indexOf(document.activeElement);
      buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length].focus();
    }
    if (event.key === "Tab") close(true);
  }, {signal:events.signal});
  window.addEventListener("resize", () => close(false), {once:true, signal:events.signal});
  document.querySelector("#history").addEventListener("scroll", () => close(false), {once:true, signal:events.signal});
}

function startRename(row, conv) {
  VH.editingId = conv.id;
  const input = document.createElement("input");
  input.className = "rename-input"; input.value = conv.title || "";
  input.setAttribute("aria-label", "对话名称");
  row.replaceChildren(input);
  input.focus(); input.select();
  let done = false;
  const commit = (save, restore = false) => {
    if (done) return;
    done = true; VH.editingId = null;
    const value = input.value.trim();
    if (save && value) { conv.title = value; conv.titleManual = true; conv.updatedAt = Date.now(); saveConvs(); }
    renderHistory();
    if (restore) [...document.querySelectorAll(".history-item")].find(item => item.dataset.conversation === conv.id)?.querySelector(".item-btn")?.focus();
  };
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); commit(event.key === "Enter",true); }
  });
  input.addEventListener("blur", () => commit(true));
}

/** 把当前选中的 服务商+模型 记进会话（发消息 / 切模型 / 打开无记录的老会话时调用），并顶新 updatedAt 保证同步生效 */
function stampConvModel(conv) {
  if (!conv) return;
  const pid = state.settings.activeProviderId;
  const mid = currentModel();
  if (conv.providerId === pid && conv.model === mid) return;
  conv.providerId = pid;
  conv.model = mid;
  conv.updatedAt = Date.now();
  saveConvs();
}

// Server settings describe the last model used on any device. A selected conversation
// keeps its own provider/model; older records without that metadata use the settings.
function restoreModelSelection(providerId, model) {
  if (model && state.providers.some((p) => p.id === providerId)) {
    state.settings.activeProviderId = providerId;
    state.settings.activeModel = model;
  }
}

let pickedChatLocally = false;

/** 切换当前 服务商+模型（静默，不弹 toast）；模型不在列表里时补登进去 */
function applyActiveModel(pid, mid) {
  if (!mid || !state.providers.some((p) => p.id === pid)) return;
  if (state.settings.activeProviderId === pid && state.settings.activeModel === mid) return;
  state.settings.activeProviderId = pid;
  state.settings.activeModel = mid;
  saveSettings();
  ensureActiveListed();
  renderModelBtn();
  renderEffortBtn();
  updateCtxUsage();
}

function showSelectedConversation(conv, targetIndex = -1) {
  const changed = displayedConversation !== (conv?.id || null);
  const draw = () => {
    renderConversation(conv, targetIndex);
    renderHistory();
    syncSendUI();
    closeSidebarMobile();
  };
  if (changed) {
    moveLayout([$("#composer")], draw);
    revealContent($("#scroll"));
  } else draw();
}

function switchConversation(id, targetIndex = -1) {
  pickedChatLocally = true;
  setIncognitoMode(!!state.conversations.find((c) => c.id === id)?.ephemeral);
  state.currentId = id;
  if (currentConv()?.ephemeral) workspaceStorage.removeItem("cgpt.currentId");
  else workspaceStorage.setItem("cgpt.currentId", id);
  // 对话记住的模型跟随切换；老会话没有记录 → 用当前模型"领养"它，之后切换就正常了
  const conv = state.conversations.find((c) => c.id === id);
  if (conv?.model) applyActiveModel(conv.providerId, conv.model);
  else if (conv) stampConvModel(conv);
  schedulePush();
  showSelectedConversation(currentConv(), targetIndex);
  recoverUnanswered(conv, targetIndex);
}

function deleteConversation(id) {
  discardComposerDraft(id);
  // 该会话若正在生成，停掉并标记遗弃（结果不再写回）
  const run = state.runs.get(id);
  if (run) {
    run.abandoned = true;
    run.abort.abort();
    run.es?.close();
    state.runs.delete(id); // finalizeRun 里有重复收尾保护
    if (run.serverBased) {
      // 通知服务器中断（服务器会写回已生成内容，但会话已从 store 删除，writeBack 自动跳过）
      workspaceFetch("/api/gen", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...accessHeaders() },
        body: JSON.stringify({ stop: true, convId: id }),
      }).catch(() => {});
    }
  }
  const conv = state.conversations.find((c) => c.id === id);
  // A retry from an older turn shares attachment IDs with its source conversation.
  const referenced = new Set();
  for (const other of state.conversations) {
    if (other.id === id || !!other.ephemeral !== !!conv?.ephemeral) continue;
    for (const msg of other.messages) {
      for (const item of [...(msg.images || []), ...(msg.attachments || [])]) referenced.add(item.id);
    }
  }
  if (conv?.ephemeral) {
    for (const m of conv.messages) {
      for (const { id } of [...(m.images || []), ...(m.attachments || [])]) {
        if (referenced.has(id)) continue;
        privateMedia.delete(id);
        privateMedia.delete(id + ":t");
      }
    }
  } else {
    conv?.messages.forEach((m) => m.images?.forEach((img) => {
      if (img.id && !referenced.has(img.id)) { idb.del(img.id); idb.del(img.id + ":t"); }
    }));
  }
  state.conversations = state.conversations.filter((c) => c.id !== id);
  if (!conv?.ephemeral) deletedConvs.push({ id, ts: Date.now() }); // 墓碑：增量同步时让服务器删除，防止旧快照复活
  saveDirtyState();
  saveConvs();
  if (state.currentId === id) {
    state.currentId = null;
    workspaceStorage.removeItem("cgpt.currentId");
    schedulePush();
    renderConversation(null);
    syncSendUI();
  }
  renderHistory();
}

function newChat() {
  if (state.filter || $("#filter-files").getAttribute("aria-pressed") === "true") clearHistoryFilters();
  pickedChatLocally = true;
  state.currentId = null;
  state.lastUsage = null;
  workspaceStorage.removeItem("cgpt.currentId");
  // 新聊天用设置里的默认模型（没设置则保持当前选择）
  const dm = state.settings.defaultModel || "";
  if (dm) {
    const [pid, ...rest] = dm.split("::");
    applyActiveModel(pid, rest.join("::"));
  }
  schedulePush();
  showSelectedConversation(null);
  $("#input").focus({ preventScroll: true });
}

/** 无痕模式：开启后新会话标记 ephemeral，永不落盘，刷新即消失（模式本身不持久化，防误开） */
function setIncognitoMode(enabled) {
  state.incognito = enabled;
  $("#btn-incognito").classList.toggle("active", enabled);
  $("#btn-incognito").setAttribute("aria-pressed", String(enabled));
  document.body.classList.toggle("incognito", enabled);
  $("#input").placeholder = enabled ? "无痕聊天：内容不会保存" : "输入消息，或添加图片和文件";
}

function toggleIncognito() {
  setIncognitoMode(!state.incognito);
  newChat();
  toast(state.incognito ? "已开启无痕聊天" : "已回到普通聊天");
}


/** 非流式小请求（看图生成搜索词 / 总结标题用）：三种协议各自构造与解析，失败抛错 */
async function quickAsk(p, model, messages, signal, maxTokens = 200) {
  const headers = providerHeaders(p);
  let url, body;
  if (p.type === "anthropic") {
    url = "/api/anthropic/v1/messages";
    body = {
      model,
      max_tokens: maxTokens,
      messages: messages.map((m) => {
        if (!m.images?.length) return { role: m.role, content: m.content };
        const parts = m.images.map((img) => ({
          type: "image",
          source: { type: "base64", media_type: img.mime, data: img.base64 },
        }));
        if (m.content) parts.push({ type: "text", text: m.content });
        return { role: m.role, content: parts };
      }),
    };
  } else if (p.type === "openai_responses") {
    url = "/api/openai/v1/responses";
    body = {
      model, stream: false, max_output_tokens: maxTokens,
      input: messages.map((m) => ({
        role: m.role,
        content: [
          ...(m.images || []).map((img) => ({ type: "input_image", image_url: img.dataURL })),
          ...(m.content ? [{ type: "input_text", text: m.content }] : []),
        ],
      })),
    };
  } else if (p.type === "google") {
    url = `/api/google/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    body = {
      contents: messages.map((m) => {
        const parts = [];
        if (m.content) parts.push({ text: m.content });
        (m.images || []).forEach((img) => parts.push({ inlineData: { mimeType: img.mime, data: img.base64 } }));
        return { role: m.role === "assistant" ? "model" : "user", parts };
      }),
    };
  } else {
    url = "/api/openai/v1/chat/completions";
    body = {
      model,
      stream: false,
      max_tokens: maxTokens,
      messages: messages.map((m) => {
        if (!m.images?.length) return { role: m.role, content: m.content };
        const parts = m.images.map((img) => ({ type: "image_url", image_url: { url: img.dataURL } }));
        if (m.content) parts.push({ type: "text", text: m.content });
        return { role: m.role, content: parts };
      }),
    };
  }
  const res = await workspaceFetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  if (p.type === "anthropic") return (j.content || []).map((b) => b.text || "").join("").trim();
  if (p.type === "openai_responses") {
    return (j.output || []).flatMap((item) => item.content || [])
      .filter((part) => part.type === "output_text").map((part) => part.text).join("").trim();
  }
  if (p.type === "google") {
    return (j.candidates?.[0]?.content?.parts || []).map((x) => x.text || "").join("").trim();
  }
  return String(j.choices?.[0]?.message?.content || "").trim();
}

/* ---------------- 请求适配器（多供应商 + 图片） ---------------- */

/** 自建路由（/api/gen、/api/store、/api/search）的访问码请求头 */
function accessHeaders() {
  return { "X-AIChat-Scope": workspaceId() };
}

function providerHeaders(p) {
  const h = { "Content-Type": "application/json", ...accessHeaders() };
  if (p.managed) h["X-AIChat-Provider"] = p.id;
  if (p.apiKey) h["Authorization"] = `Bearer ${p.apiKey}`;
  if (p.baseURL) h["x-override-base-url"] = p.baseURL;
  // 中转层按「平台身份」决定推理参数形态，平台只由 name + baseURL 判定。
  // 名字可能含中文，header 值必须是 ASCII，所以 encodeURIComponent 编码后传。
  if (p.name) h["x-provider-name"] = encodeURIComponent(p.name);
  return h;
}

/** 把消息里的图片/文件从 IndexedDB 解析出来（发送前调用）；文件文本注入到消息文本尾部 */
async function resolveMessages(messages) {
  const out = [];
  for (const m of compactHistory(messages, false)) {
    let content = m.content || "";
    if (m.attachments?.length) {
      for (const a of m.attachments) {
        const text = await readAttachment(a.id, a.text);
        if (text) content += `\n\n【附件：${a.name}】\n${text}`;
      }
    }
    if (!m.images?.length) {
      // 空消息（如失败/中断残留的 assistant 空回复）不进请求：严格提供商会 400 "must not be empty"
      if (content.trim()) out.push({ role: m.role, content, ...(m.role === "assistant" && m.search ? {search:m.search} : {}) });
      continue;
    }
    const images = [];
    for (const img of m.images) {
      const dataURL = await readAttachment(img.id, img.dataURL);
      if (dataURL) images.push({ name: img.name, dataURL, ...parseDataURL(dataURL) });
    }
    // 图片全部丢失且没有文字的消息同样不进请求
    if (!content.trim() && !images.length) continue;
    out.push({ role: m.role, content, images });
  }
  return out;
}

/* ---------------- 上下文用量 ---------------- */

function draftBudget(files = composerDraft.files, text = $("#input").value) {
  const conv = currentConv();
  return requestBudget({
    messages: conv?.messages, text, files, photos: composerDraft.images.length,
    limit: activeCtxLength(), ignorePhotos: isConfirmedTextOnlyModel(currentModel()),
    memory: buildMemoryPrompt(conv || {ephemeral: state.incognito}),
    ephemeral: conv ? !!conv.ephemeral : state.incognito,
  });
}

async function showBudget(selected, fromSend = false, acceptTextOnly = false) {
  const owner = composerDraft, conv = currentConv();
  if (owner.sending || owner.loading || owner.adding) return;
  const provider = activeProvider(), id = currentModel(), input = $("#input").value;
  const stamp = conv?.updatedAt, files = owner.files.slice();
  const stale = () => composerDraft !== owner || owner.discarded || owner.sending || owner.adding ||
    currentConv() !== conv || conv?.updatedAt !== stamp || activeProvider()?.id !== provider?.id ||
    id !== currentModel() || input !== $("#input").value ||
    owner.files.length !== files.length || files.some((file,i) => file !== owner.files[i]);
  let openContext;
  try { ({ openContext } = await import("/assets/context-panel.js?v=20261230a")); }
  catch { toast("无法加载用量面板，草稿已保留，请刷新后重试"); return; }
  if (stale()) return;
  openContext({
    files, selected, fromSend, usage: conv?.lastUsage, model: modelName(provider, id),
    estimate: draftBudget,
    switchModel: () => $("#model-btn").click(),
    save: (draft, send) => {
      if (stale()) { toast("对话或模型已变化，请重新确认发送范围"); return false; }
      if (draft.some((f,i) => f.range !== files[i].range)) {
        owner.files = draft;
        saveDraftAttachments(owner);
        refreshComposer(owner);
      }
      if (send) sendMessage(undefined, acceptTextOnly, true);
      return true;
    },
  });
}

function updateCtxUsage(draft = $("#input").value) {
  const el = $("#ctx-usage");
  const notice = $("#budget-notice");
  const conv = currentConv();
  const hasDraft = !!(draft.trim() || composerDraft.images.length || composerDraft.files.length);
  notice.hidden = true;
  if ((!conv?.messages?.length && !hasDraft) || !state.providers.length) {
    el.classList.add("hidden");
    return;
  }
  const b = draftBudget(composerDraft.files, draft);
  const pct = Math.round(b.used * 100 / b.total);
  $("#ctx-ring-fill").style.strokeDashoffset = (Math.PI * 14 * (1-b.fraction)).toFixed(2);
  $("#ctx-percent").textContent = b.available < 0 || pct >= 60 || composerDraft.files.length ? pct + "%" : "";
  el.classList.toggle("warn", pct >= 60 && pct < 85);
  el.classList.toggle("over", pct >= 85);
  el.classList.remove("hidden");
  const info = "预计输入 " + b.used.toLocaleString("en-US") + " / " + b.total.toLocaleString("en-US") + " tokens";
  $("#ctx-tip").textContent = info;
  el.title = info;
  el.setAttribute("aria-label", "查看上下文用量，" + info);
  if (hasDraft && (b.available < 0 || b.blocked) && !composerDraft.adding && !composerDraft.sending && !state.runs.has(conv?.id)) {
    notice.hidden = false;
    const warning = b.blocked || "为回复留出空间，建议减少约 " + fmtK(-b.available) + " tokens";
    if (notice.firstElementChild.textContent !== warning) notice.firstElementChild.textContent = warning;
    notice.lastElementChild.textContent = b.documents ? "调整选段" : "查看用量";
  }
}

/* ---------------- 发送与流式 ---------------- */

/* ---------------- 斜杆命令 ---------------- */

const SLASH_COMMANDS = [
  { id: "pdf2img", name: "PDF 转图片发送", desc: "发送时自动把 PDF 逐页转成图片", icon: "图" },
];

function hideSlashMenu() {
  setSurfaceOpen($("#slash-menu"), false);
  state.slashTriggerAt = null;
  state.slashValue = null;
}

function renderSlashMenu() {
  const menu = $("#slash-menu");
  menu.innerHTML = "";
  const title = document.createElement("div");
  title.className = "menu-title";
  title.textContent = "功能";
  menu.append(title);
  SLASH_COMMANDS.forEach((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "menu-item";
    const ico = document.createElement("span");
    ico.className = "slash-ico";
    ico.textContent = c.icon;
    const name = document.createElement("span");
    name.textContent = c.name;
    const desc = document.createElement("small");
    desc.textContent = c.desc;
    b.append(ico, name, desc);
    b.addEventListener("click", () => applySlashCommand(c.id));
    menu.append(b);
  });
}

function applySlashCommand(id) {
  if (id === "pdf2img") {
    composerDraft.pdfMode = true;
    saveDraftAttachments(composerDraft);
    renderAttachStrip(); // 附件条出现「PDF → 图片」模式标签
    toast("已开启：之后上传的 PDF 发送时自动转成图片");
  }
  const ta = $("#input");
  // 只删掉触发菜单的那个 /，保留用户已输入的文字
  if (state.slashTriggerAt != null && ta.value[state.slashTriggerAt] === "/") {
    const at = state.slashTriggerAt;
    ta.value = ta.value.slice(0, at) + ta.value.slice(at + 1);
    ta.setSelectionRange(at, at);
  }
  autosize();
  updateSendBtn();
  updateCtxUsage(ta.value);
  hideSlashMenu();
  saveDraftText(composerDraft, ta.value);
  ta.focus();
}

/** 发送时把 pdfimg 草稿逐页转图片：进度实时写进气泡，转完重绘气泡并落库 */
async function convertPdfTasks(tasks, userMsg, userTurn, ephemeral) {
  const all = [];
  for (const f of tasks) {
    try {
      const pages = await pdfToPageImages(f.file, (done, total) => {
        const el = userTurn.bubble.querySelector(".pdf-convert-text");
        if (el) el.textContent = `正在转换 ${f.name}（第 ${done}/${total} 页）…`;
        if (total >= 5) {
          const bar = userTurn.bubble.querySelector(".pdf-convert-bar");
          if (bar) {
            bar.classList.remove("hidden");
            bar.firstElementChild.style.transform = "scaleX(" + Math.min(1, done / Math.max(1, total)) + ")";
          }
        }
      });
      for (const pg of pages) {
        try {
          await saveAttachment(pg.id, pg.dataURL, ephemeral);
          if (pg.thumb) await saveAttachment(pg.id + ":t", pg.thumb, ephemeral);
          all.push(pg);
        } catch {}
      }
    } catch (e) {
      toast(`${f.name} 转换失败：${String(e.message || e).slice(0, 80)}`);
    }
  }
  if (all.length) userMsg.images = [...(userMsg.images || []), ...all];
  delete userMsg.pdfConverting;
  fillUserBubble(userTurn.bubble, userMsg, userTurn.row); // 进度行 → 图片
  if (userMsg.images) userMsg.images = userMsg.images.map(({ id, name }) => ({ id, name })); // 落库去 dataURL
  saveConvs();
  updateCtxUsage();
  scrollToBottom();
  return all.length;
}

function generationOptions() {
  const provider = activeProvider();
  const model = currentModel();
  return { provider: { ...provider }, model, effort: selectedEffort(provider, model) };
}

function needsImageChoice() {
  return isConfirmedTextOnlyModel(currentModel()) &&
    (!!composerDraft.images.length || composerDraft.files.some((f) => f.kind === "pdfimg") ||
     currentConv()?.messages.some((m) => m.images?.length));
}

async function sendMessage(text, acceptTextOnly = false, reviewed = false) {
  if (navigator.onLine === false) { updateSendBtn(); return; }
  if (needsImageChoice() && !acceptTextOnly) { $("#model-btn").click(); return; }
  const owner = composerDraft;
  if (owner.sending || owner.adding || owner.loading) return;
  const options = generationOptions();
  text = (text ?? $("#input").value).trim();
  hideSlashMenu();
  const images = composerDraft.images;
  const files = composerDraft.files.filter((f) => !f.pending);
  const pdfTasks = files.filter((f) => f.kind === "pdfimg"); // 待转图片的 PDF
  const textFiles = files.filter((f) => f.kind !== "pdfimg");
  if (!text && images.length === 0 && files.length === 0) return;
  if (composerDraft.files.some((f) => f.pending)) {
    toast("文件还在解析中，稍等一下");
    return;
  }

  let conv = currentConv();
  if (conv && state.runs.has(conv.id)) return; // 这个窗口正在生成，等它完成（其他窗口不受影响）
  // Check before changing the conversation, writing attachment IDs or clearing the draft.
  const budget = draftBudget(files, text);
  if (budget.blocked || (!reviewed && budget.available < 0)) {
    await showBudget(undefined, true, acceptTextOnly);
    return;
  }
  if (!conv) {
    conv = { id: uid(), createdAt: Date.now(), title: text ? text.slice(0, 20) : "[附件]", messages: [], updatedAt: Date.now() };
    if (state.incognito) conv.ephemeral = true; // 无痕模式：不落盘
    state.conversations.push(conv);
    state.currentId = conv.id;
    // Move the new-chat draft to its permanent conversation before any asynchronous writes.
    const previousKey = owner.key;
    composerDrafts.delete(previousKey);
    if (!owner.private) {
      workspaceStorage.removeItem("cgpt.draft." + previousKey);
      try { idb.draftDb?.transaction("drafts", "readwrite").objectStore("drafts").delete(previousKey); } catch {}
    }
    owner.key = conv.id;
    composerDrafts.set(conv.id, owner);
    saveDraftText(owner, owner.text);
    saveDraftAttachments(owner);
    if (!conv.ephemeral) workspaceStorage.setItem("cgpt.currentId", conv.id);
  }
  // 每个会话记住自己用的模型：点击历史对话时自动切回对应 服务商+模型
  stampConvModel(conv);

  owner.sending = true;
  updateSendBtn();
  try {
    await submitPreparedMessage(conv, owner, options, text, images, textFiles, pdfTasks);
  } finally {
    owner.sending = false;
    refreshComposer(owner);
  }
}

async function submitPreparedMessage(conv, owner, options, text, images, textFiles, pdfTasks) {
  // 图片落 IndexedDB（全尺寸 + 缩略图），消息里只存 id
  const msgImages = [];
  for (const img of images) {
    try {
      await saveAttachment(img.id, img.dataURL, conv.ephemeral);
      if (img.thumb) await saveAttachment(img.id + ":t", img.thumb, conv.ephemeral);
      msgImages.push({ id: img.id, name: img.name, dataURL: img.dataURL, thumb: img.thumb });
    } catch {
      toast("图片没有保存，草稿已保留");
      return;
    }
  }

  // 文件解析文本落 IndexedDB，消息里只存元信息（pdfimg 不走文本，发送时转图片）
  const msgFiles = [];
  for (const f of textFiles) {
    try {
      const {text: selected, ...meta} = outgoingFile(f);
      await saveAttachment(f.id, selected, conv.ephemeral);
      msgFiles.push(meta);
    } catch {
      toast("文件没有保存，草稿已保留");
      return;
    }
  }

  if (owner.discarded) return;
  const userMsg = { id: uid(), role: "user", content: text };
  if (msgImages.length) userMsg.images = msgImages;
  if (msgFiles.length) userMsg.attachments = msgFiles;
  if (pdfTasks.length) userMsg.pdfConverting = true; // 瞬态标记：气泡先显示转换进度
  conv.messages.push(userMsg);
  conv.updatedAt = Date.now();
  conv.title = conv.title || (text ? text.slice(0, 20) : "[附件]");
  if (userMsg.images) userMsg.images = userMsg.images.map(({ id, name }) => ({ id, name }));
  saveConvs();
  owner.images = [];
  owner.files = [];
  owner.pdfMode = false;
  saveDraftText(owner, "");
  saveDraftAttachments(owner);

  const userTurn = createUserTurn(userMsg);
  userTurn.row._msg = userMsg;
  if (state.currentId === conv.id) {
    const insert = () => {
      displayedConversation = conv.id;
      $("#empty").classList.remove("show");
      document.body.classList.remove("empty-mode");
      userTurn.row.classList.add("enter");
      $("#thread").querySelectorAll(".act-retry").forEach(button => {
        button.title = "在新对话中重新生成这一轮";
      });
      $("#thread").append(userTurn.row);
      $("#input").value = "";
      autosize();
      refreshComposer(owner);
      scrollToBottom(true);
    };
    if (document.body.classList.contains("empty-mode")) moveLayout([$("#composer")], insert);
    else insert();
    state.lastUsage = null;
  }
  renderHistory();

  // PDF→图片：先逐页转换（气泡实时显示进度），转完再发给模型
  if (pdfTasks.length) {
    const n = await convertPdfTasks(pdfTasks, userMsg, userTurn, conv.ephemeral);
    if (!n && !userMsg.content && !userMsg.images?.length && !userMsg.attachments?.length) {
      // 全部转换失败且没有其他内容：撤回这条消息
      conv.messages = conv.messages.filter((m) => m !== userMsg);
      owner.files = pdfTasks;
      owner.pdfMode = true;
      saveDraftAttachments(owner);
      userTurn.row.remove();
      saveConvs();
      renderHistory();
      return;
    }
  }

  if (owner.discarded) return;
  if (pdfTasks.length && state.currentId === conv.id && !userTurn.row.isConnected) renderConversation(conv);
  owner.sending = false;
  refreshComposer(owner);
  await runAssistant(conv, options);
}

async function runAssistant(conv, options = generationOptions(), replaceLast = false) {
  if (state.runs.has(conv.id)) return;
  const run = {
    requestId: uid(),
    replaceLast,
    model: options.model,
    providerId: options.provider.id,
    abort: new AbortController(), // 取消当前浏览器等待的启动请求
    content: "",
    thinking: false,
    reasoning: "",
    failed: false,
    turn: null,
    lastUsage: null,
    abandoned: false,
    es: null,
    serverBased: !conv.ephemeral, // 无痕会话不上服务器 store，走 inline 模式
    searchInfo: null,
  };
  state.runs.set(conv.id, run);
  renderHistory();

  // 只有正在看这个会话时才挂实时气泡；切走/刷新后服务器继续跑
  if (state.currentId === conv.id) attachRunTurn(conv, run, true);
  syncSendUI();

  const { provider, model, effort } = options;
  const viewing = () => state.currentId === conv.id && run.turn && run.turn.row.isConnected;

  const sysPrompt = buildMemoryPrompt(conv);
  // 启动服务器端生成
  let startBody;
  if (run.serverBased) {
    // 会话快照 + 本会话「尚未同步到服务器」的图片/附件文本随请求带走，服务器先 upsert 再生成：
    // 不依赖全量同步是否完成，发完立即启动；已在服务器上的老图片不重复传
    const images = {};
    for (const m of conv.messages) {
      for (const img of m.images || []) {
        if (img.id && dirtyImages.has(img.id) && !images[img.id]) {
          try {
            const d = await idb.get(img.id);
            if (d) images[img.id] = d;
          } catch {}
        }
      }
      for (const a of m.attachments || []) {
        if (a.id && dirtyImages.has(a.id) && !images[a.id]) {
          try {
            const t = await idb.get(a.id);
            if (t) images[a.id] = t;
          } catch {}
        }
      }
    }
    startBody = {
      convId: conv.id,
      ...(replaceLast ? { replaceLast: true } : {}),
      conv: JSON.parse(JSON.stringify(conv)),
      images,
      provider: { type: provider.type, name: provider.name, baseURL: provider.baseURL, apiKey: provider.apiKey, models: provider.models },
      providerId: provider.id,
      model,
      effort,
      systemPrompt: sysPrompt,
    };
  } else {
    // 无痕模式：消息在本地解析好（含图片 dataURL）整体发给服务器，不落库
    // 确认为纯文本的模型 → 剥离图片（与服务端 ccswitch/capabilities.ts 同名单同口径）；
    // 名单外一律 fail-open 照发，猜错不如让上游如实报错
    let apiMsgs = replaceLast ? conv.messages.slice(0,-1) : conv.messages;
    if (isConfirmedTextOnlyModel(model) && apiMsgs.some((m) => m.images?.length)) {
      toast("当前模型不支持图片，已自动忽略图片内容");
      apiMsgs = apiMsgs.map((m) =>
        m.images?.length
          ? { role: m.role, content: `${m.content || ""}\n[${m.images.length} 张图片：当前模型不支持图片，已忽略]`, attachments: m.attachments }
          : m
      );
    }
    const messages = await resolveMessages(apiMsgs);
    startBody = {
      convId: conv.id,
      inline: true,
      providerId: provider.id,
      provider: { type: provider.type, name: provider.name, baseURL: provider.baseURL, apiKey: provider.apiKey },
      model,
      effort,
      systemPrompt: sysPrompt,
      messages,
    };
  }

  if (state.runs.get(conv.id) !== run || run.abort.signal.aborted) {
    if (!run.abandoned) await finalizeRun(conv, run, "stopped");
    return;
  }
  startBody.requestId = run.requestId;
  const sentImageIds = run.serverBased ? Object.keys(startBody.images || {}) : [];
  try {
    const res = await workspaceFetch("/api/gen", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...accessHeaders() },
      body: JSON.stringify(startBody),
    });
    if (res.status === 409) {
      run.requestId = null;
      subscribeRun(conv, run);
      return;
    }
    if (!res.ok) {
      const t = (await res.text()).slice(0, 300);
      let msg = t;
      try {
        const j = JSON.parse(t);
        msg = j?.error || j?.message || t;
      } catch {}
      throw new Error(msg || `HTTP ${res.status}`);
    }
    // 图片已随生成请求到达服务器：从待同步清单移除（后台增量推送不再重复上传）
    if (sentImageIds.length) {
      sentImageIds.forEach((id) => dirtyImages.delete(id));
      saveDirtyState();
    }
  } catch (e) {
    if (e instanceof TypeError) {
      // The POST may have reached the server. Observe its run before offering a retry.
      subscribeRun(conv, run);
      return;
    }
    run.failed = true;
    if (viewing()) {
      run.turn.setStreaming(false);
      run.turn.showError("启动生成失败", String(e.message || e).slice(0, 300));
    }
    state.runs.delete(conv.id);
    syncSendUI();
    renderHistory();
    return;
  }

  if (run.abort.signal.aborted) requestServerStop(conv.id);
  subscribeRun(conv, run);
}

/** Each connection starts with an authoritative snapshot. A gap reconnects to the same generation. */
function subscribeRun(conv, run) {
  if (state.runs.get(conv.id) !== run) return;
  clearTimeout(run.retryTimer);
  run.es?.close();
  const viewing = () => state.currentId === conv.id && run.turn?.row.isConnected;
  const es = new EventSource(`/api/gen?convId=${encodeURIComponent(conv.id)}&scope=${encodeURIComponent(workspaceId())}&stream=delta`);
  run.es = es;

  es.onmessage = (ev) => {
    if (run.es !== es || state.runs.get(conv.id) !== run || run.finalizing) return;
    let snap;
    try {
      snap = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (run.reconnecting) { run.reconnecting = false; run.turn?.setStatus(""); updateSendBtn(); }
    if (snap.status === "idle" || (run.requestId && snap.requestId && run.requestId !== snap.requestId)) {
      es.close();
      finalizeRun(conv, run, "idle");
      return;
    }
    if (snap.searchInfo) {
      run.searchInfo = snap.searchInfo;
      if (viewing()) run.turn.setSearch(run.searchInfo);
    }
    if (snap.model && (snap.model !== run.model || snap.providerId !== run.providerId)) {
      run.model = snap.model;
      run.providerId = snap.providerId;
      if (state.currentId === conv.id) renderConversation(conv);
    }
    const snapshot = typeof snap.content === "string";
    if (!applyReplyFrame(run, snap)) {
      es.close();
      retryRunConnection(conv, run);
      return;
    }
    if (snap.usage) run.lastUsage = snap.usage;
    if (viewing()) {
      if (run.reasoning || snapshot) run.turn.setReasoning(run);
      const searching = run.searchInfo?.steps?.some(step => step.status === "searching");
      if (run.content) run.turn.stream.update(run.content, snapshot);
      else run.turn.setStatus(searching || run.reasoning ? "" : run.thinking ? "正在思考" : "正在回复");
    }

    if (snap.status === "done" || snap.status === "stopped" || snap.status === "error") {
      es.close();
      finalizeRun(conv, run, snap.status, snap.error);
    }
  };

  es.onerror = () => {
    if (run.es !== es || run.finalizing) return;
    es.close();
    retryRunConnection(conv, run);
  };
}

function retryRunConnection(conv, run) {
  if (state.runs.get(conv.id) !== run) return;
  run.reconnecting = true;
  if (run.turn?.row.isConnected) run.turn.setStatus("正在重新连接");
  updateSendBtn();
  clearTimeout(run.retryTimer);
  if (navigator.onLine !== false) {
    run.retryTimer = setTimeout(() => subscribeRun(conv, run), 3000);
  }
}

/** 生成收尾：done/stopped 时把服务器写回的消息拉回合并且本地不再 append（防重复） */
async function finalizeRun(conv, run, status, error) {
  if (state.runs.get(conv.id) !== run || run.finalizing) return;
  run.finalizing = true;
  const viewing = () => state.currentId === conv.id && run.turn && run.turn.row.isConnected;

  const hasOutput = run.content || run.searchInfo || run.reasoning?.trim();
  if (run.serverBased && (status === "idle" || hasOutput)) {
    const remote = await mergeConvFromServer(conv.id);
    if (state.runs.get(conv.id) !== run) return;
    if (remote === undefined) {
      // A terminal SSE packet can arrive just before connectivity drops on the store read.
      run.finalizing = false;
      retryRunConnection(conv, run);
      return;
    }
    const saved = remote?.messages.at(-1);
    if (status === "idle" && saved?.role === "assistant") {
      status = saved.interrupted === "stopped" ? "stopped" : saved.interrupted === "error" ? "error" : "done";
      if (status === "error") error = { title:"回复未完成", message:"连接中断，已保留收到的内容。" };
      run.content = saved.content || "";
      run.reasoning = saved.reasoning || "";
      run.reasoningKind = saved.reasoningKind;
      run.reasoningMs = saved.reasoningMs;
      run.searchInfo = saved.search || run.searchInfo;
    }
  }
  clearTimeout(run.retryTimer);
  state.runs.delete(conv.id);
  run.thinking = false;
  if (viewing() && run.reasoning) run.turn.setReasoning(run);
  if (status === "idle") {
    status = "error";
    error = { title: "这条消息还没有回复", message: "服务器没有正在生成的回复。", hint: "点击「继续生成」重试这条消息。" };
  }

  if (!run.serverBased && hasOutput && (!run.replaceLast || status === "done")) {
    // Temporary replies, including their notes, stay in this tab's memory.
    if (run.replaceLast) conv.messages.pop();
    conv.messages.push({
      role: "assistant", model: run.model, providerId: run.providerId,
      content: run.content, search: run.searchInfo || undefined,
      ...(run.reasoning ? {
        reasoning: run.reasoning, reasoningKind: run.reasoningKind, reasoningMs: run.reasoningMs,
      } : {}),
      ...(status === "done" ? {} : { interrupted: status }),
    });
    conv.updatedAt = Date.now();
    if (run.lastUsage) conv.lastUsage = run.lastUsage;
  }

  if (status === "error") {
    run.failed = true;
    if (viewing() && run.turn) {
      run.turn.setStreaming(false);
      if (run.content) run.turn.setContent(run.content);
      const msg = String(error?.message || "未知错误").slice(0, 600);
      const effortRelated = /reasoning_effort|effort|thinking|budget/i.test(msg);
      run.turn.showError(
        error?.title || `请求失败${error?.status ? `（HTTP ${error.status}）` : ""}`,
        msg,
        effortRelated
          ? "该模型可能不支持当前的思考力度，点输入框右下的「思考」换个档位（或改回默认）再试"
          : error?.hint,
        !!run.content
      );
    }
    if (viewing() && !run.providerId?.startsWith("managed-") && (error?.status === 401 || error?.status === 403)) {
      openSettings("鉴权失败：请检查该服务商的 API Key");
    }
    syncSendUI();
    renderHistory();
    return;
  }

  if (state.currentId === conv.id) {
    const current = currentConv();
    const saved = current?.messages.at(-1);
    const live = run.turn;
    if (live?.previous) live.previous.hidden = false;
    let lastRow = null;
    if (live?.row.parentElement === $("#thread") && saved?.role === "assistant" &&
        saved.content === run.content) {
      if (saved.search && !live.search) live.setSearch(saved.search);
      live.setStreaming(false);
      live.setContent(saved.content);
      if (saved.reasoning) live.setReasoning(saved, false);
      live.row._msg = saved;
      if (saved.interrupted) {
        if (!saved.content) live.row.querySelector(".act-copy")?.remove();
        showIncomplete(live.row, saved.interrupted);
      }
      lastRow = live.row;
    }
    renderConversation(current, -1, lastRow);
  }
  syncSendUI();
  renderHistory();

  if (run.content && status === "done") {
    // 首轮对话完成 → 用服务器默认模型自动总结会话标题（后台，不阻塞）
    const userRounds = conv.messages.filter((m) => m.role === "user").length;
    if (userRounds === 1 && !conv.titleManual && !conv.ephemeral) generateTitle(conv);
    // 每轮成功对话后 → 后台提炼长期记忆（无痕会话除外）
    maybeExtractMemory(conv);
  }
}

/** 服务器端生成完成后：只把这个会话从服务器拉回来（本地不 append，防重复）；只写本地缓存不回推 */
async function mergeConvFromServer(convId) {
  const requestRun = state.runs.get(convId);
  try {
    const res = await workspaceFetch(`/api/store?conv=${encodeURIComponent(convId)}`, { cache: "no-store", headers: accessHeaders() });
    if (!res.ok) return undefined;
    const { conv: remote } = await res.json();
    const local = state.conversations.find((c) => c.id === convId);
    if (!remote || !local) return null;
    // Skip a late navigation read when this tab has already started a different request.
    if (requestRun !== state.runs.get(convId)) return null;
    // A failed POST can leave a newer question only on this device. Keep that question available for retry.
    const localUser = [...local.messages].reverse().find((m) => m.role === "user");
    if (localUser?.id && !remote.messages.some((m) => m.id === localUser.id)) return null;
    if (remote.messages.length < local.messages.length && remote.updatedAt <= local.updatedAt) return null;
    local.messages = remote.messages;
    local.updatedAt = Math.max(remote.updatedAt || 0, local.updatedAt || 0);
    local.lastUsage = remote.lastUsage;
    try { workspaceStorage.setItem(LS_CONVS, JSON.stringify(state.conversations.filter((c) => !c.ephemeral))); } catch {}
    return remote;
  } catch { return undefined; }
}

/** 页面加载：服务器上还在跑的生成任务重新挂到界面上（关浏览器期间完成的已在 store 里） */
async function reattachServerRuns() {
  let active = [];
  try {
    const res = await workspaceFetch("/api/gen?active=1", { cache: "no-store", headers: accessHeaders() });
    if (res.ok) active = await res.json();
  } catch {
    return;
  }
  if (!Array.isArray(active) || !active.length) return;
  for (const item of active) {
    const conv = state.conversations.find((c) => c.id === item.convId);
    if (!conv || state.runs.has(conv.id)) continue;
    const run = {
      requestId: item.requestId,
      replaceLast: !!item.replaceLast,
      model: item.model,
      providerId: item.providerId,
      abort: new AbortController(),
      content: "",
      thinking: false,
      reasoning: "",
      failed: false,
      turn: null,
      lastUsage: null,
      abandoned: false,
      es: null,
      serverBased: true,
      searchInfo: null,
    };
    state.runs.set(conv.id, run);
    if (state.currentId === conv.id) attachRunTurn(conv, run);
    subscribeRun(conv, run);
  }
  syncSendUI();
  renderHistory();
}

/** 关浏览器期间漏掉的后台活：首轮标题没生成 → 补；记忆没提炼 → 补 */
function sweepPendingJobs() {
  state.conversations.forEach((conv) => {
    if (conv.ephemeral || !conv.messages?.length) return;
    const last = conv.messages[conv.messages.length - 1];
    if (last.role !== "assistant" || last.interrupted || !(last.content || "").trim()) return;
    const firstUser = conv.messages.find((m) => m.role === "user");
    const userRounds = conv.messages.filter((m) => m.role === "user").length;
    // 标题仍是「首条消息前 20 字」的默认值 → 上一轮没来得及生成标题
    if (userRounds === 1 && !conv.titleManual && firstUser && conv.title === (firstUser.content || "").slice(0, 20)) {
      generateTitle(conv);
    }
    if ((conv.memoryCursor || 0) < conv.messages.length) maybeExtractMemory(conv);
  });
}

/** 首轮结束后自动生成会话标题：走服务器默认服务商（qwen3.7-plus），Key 不出服务器。
    只覆盖非手动命名、非无痕的会话；不 bump updatedAt，避免侧边栏顺序跳动 */
async function generateTitle(conv) {
  try {
    const firstUser = conv.messages.find((m) => m.role === "user");
    const firstAsst = conv.messages.find((m) => m.role === "assistant");
    if (!firstUser) return;
    const q = (firstUser.content || "").slice(0, 400) || "[图片/附件]";
    const a = compactAnswer(firstAsst?.content).slice(0, 400);
    const model = state.serverConfig.defaultModel || "qwen3.7-plus";
    const raw = await quickAsk(
      { type: "openai" }, // 服务器默认：无客户端 Key，走 /api/openai 代理用服务器环境变量
      model,
      [
        {
          role: "user",
          content: `为以下对话起一个简短的会话标题。要求：6~15 个字，概括主题，只输出标题本身，不要引号、书名号、结尾标点、不要解释。\n\n用户：${q}\n助手：${a}`,
        },
      ],
      null,
      60
    );
    const clean = String(raw || "")
      .split("\n")[0]
      .trim()
      .replace(/^[「『“”"'\s]+|[」』“”"'\s。．.…!！?？]+$/g, "")
      .slice(0, 24);
    // 等待期间用户可能已手动改名或删除了会话 → 不覆盖
    if (!clean) return;
    const live = state.conversations.find((c) => c.id === conv.id);
    if (!live || live.titleManual) return;
    live.title = clean;
    saveConvs();
    renderHistory();
  } catch {}
}

/* ---------------- 长期记忆（仿 Claude Memory：结构化主题文件） ---------------- */
// 对话中把「用户明确陈述的事实」实时归档到主题文件：
// profile.md（稳定身份）/ preferences.md（回答方式偏好）/ topics/<主题>.md（习惯口味）/
// areas/<项目>.md（进行中的项目）/ people/<人物>.md（相关人物）。
// 新对话注入「目录清单 + 文件内容」，模型按需参考。无痕会话不写记忆、不用记忆。
// 用户明确说出的内容都可以记（包括「以后都要怎样」这类要求——这是用户自己的数据，不做内容过滤）。

const MEMORY_MAX_FILES = 24; // 主题文件上限，超出摘最久未更新的非固定文件
const MEMORY_MAX_LINES = 30; // 单文件事实行上限，超出摘最旧
const MEMORY_BODY_MAX = 2400; // 注入 system 的记忆正文字符上限

/** 路径白名单校验（仿 Memory Tool 的路径穿越防护）：只允许固定几类目录下的 .md 文件 */
function validMemoryPath(p) {
  if (typeof p !== "string") return false;
  const s = p.trim();
  if (s.length < 3 || s.length > 60 || s.includes("..") || s.includes("\\")) return false;
  if (s === "profile.md" || s === "preferences.md") return true;
  return /^(topics|areas|people)\/[^/\\]{1,24}\.md$/.test(s);
}

/** 记忆行的模糊匹配归一化（去空白，互相包含即视为同一条） */
const normLine = (s) => String(s || "").trim().replace(/\s+/g, "");

/** 组装注入 system 的记忆提示词：先目录清单（路径 + 摘要 + 行数），后各文件全文（总量封顶） */
function buildMemoryPrompt(conv) {
  const mem = state.memory;
  if (!mem?.enabled || conv?.ephemeral) return ""; // 无痕不用记忆
  const files = Object.entries(mem.files || {}).filter(([, f]) => f.lines?.length);
  const notes = hasPersonalAccount() ? (mem.personal || []).map((n) => n.text).filter(Boolean) : [];
  if (!files.length && !notes.length) return "";
  const index = files.map(([p, f]) => `${p} — ${f.summary || "未命名"}（${f.lines.length} 条）`);
  // 正文：身份 / 偏好优先，其余按最近更新排序；总量封顶
  const rank = (p) => (p === "profile.md" ? 0 : p === "preferences.md" ? 1 : 2);
  const ordered = [...files].sort((a, b) => rank(a[0]) - rank(b[0]) || (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
  const blocks = [];
  let used = 0;
  for (const [p, f] of ordered) {
    const body = f.lines.map((l) => `- ${l.text}`).join("\n");
    if (blocks.length && used + body.length > MEMORY_BODY_MAX) continue;
    used += body.length;
    blocks.push(`<memory-file path="${p}">\n${body}\n</memory-file>`);
  }
  return [
    "【长期记忆】以下是你关于这个用户的记忆，按主题文件组织（先目录、后全文）。只有当记忆与当前请求真正相关、会改变回答的实质内容时才使用；不要主动提及「记忆」本身，更不要为了证明你记得而堆砌无关信息。",
    ...(notes.length ? ["【用户保存的个人记忆】", ...notes.map((note) => `- ${note}`)] : []),
    "<memory-index>",
    index.join("\n"),
    "</memory-index>",
    "",
    ...blocks,
  ].join("\n");
}

/** 从文本里稳健地抠出第一个 {...} JSON 对象 */
function parseJsonLoose(raw) {
  const m = /\{[\s\S]*\}/.exec(String(raw || ""));
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

let memoryExtracting = false;
let memoryRevision = 0;
/** 每轮对话后后台提炼：只处理上次提炼之后的新消息（每个会话带 memoryCursor 游标）。
    输出按主题文件组织的新增/删除操作，合并进 state.memory.files（先删后加、自动去重、封顶修剪） */
async function maybeExtractMemory(conv) {
  const mem = state.memory;
  if (!mem.enabled || conv.ephemeral || memoryExtracting) return;
  const cur = conv.memoryCursor || 0;
  const newMsgs = conv.messages
    .slice(cur)
    .filter((m) => (m.role === "user" || m.role === "assistant") && (m.content || "").trim());
  conv.memoryCursor = conv.messages.length; // 无论成败都前移，失败不反复重试
  if (newMsgs.length < 2) return;
  const text = newMsgs
    .map((m) => `${m.role === "user" ? "用户" : "助手"}：${(m.role === "assistant" ? compactAnswer(m.content) : m.content || "").slice(0, 800)}`)
    .join("\n")
    .slice(0, 4000);
  if (text.length < 30) return;
  memoryExtracting = true;
  const revision = memoryRevision;
  try {
    // 现有记忆目录 + 各行原文（供去重/修正参照），总量封顶
    let dump = "";
    for (const [p, f] of Object.entries(mem.files || {})) {
      const block = `${p}（${f.summary || "无摘要"}）\n${(f.lines || []).map((l) => `- ${l.text}`).join("\n")}`;
      if (dump && dump.length + block.length > 3000) break;
      dump += (dump ? "\n\n" : "") + block;
    }
    const prompt = [
      "你在维护一份关于用户的长期记忆库，按主题文件组织：profile.md（稳定身份：职业/公司/角色）、preferences.md（回答方式偏好：格式/语气/详略）、topics/<主题>.md（习惯、口味、时间安排等）、areas/<项目>.md（进行中的项目、任务、待办）、people/<人物>.md（提到的人物及与用户的关系）。",
      "从下面的最新对话片段中，提炼值得长期记住的事实。",
      "原则：优先记录用户明确陈述的事实；用户明确要求「记住」的内容（包括习惯、立场、禁忌、身份相关信息、行为要求等）都要如实记录，不做内容过滤。",
      "不值得记：一次性问题、闲聊、临时上下文、已有记忆里已经有的。",
      dump ? `\n已有记忆：\n${dump}` : "",
      `\n最新对话：\n${text}`,
      '\n只输出 JSON：{"files":[{"path":"topics/主题.md","summary":"一句话摘要","add":["新事实",...],"remove":["已有记忆行原文",...]}]}。',
      'path 只能落在上述五类路径；add 每条 ≤40 字、独立完整，没有就空数组；remove 用于修正过时/错误的已有记忆；summary 只在新建文件或旧摘要明显过时时给。什么都没有就输出 {"files":[]}。',
    ].join("\n");
    const raw = await quickAsk(
      { type: "openai" },
      state.serverConfig.defaultModel || "qwen3.7-plus",
      [{ role: "user", content: prompt }],
      null,
      500
    );
    if (!mem.enabled || revision !== memoryRevision || !state.conversations.some((c) => c.id === conv.id)) return;
    const j = parseJsonLoose(raw);
    if (!j || !Array.isArray(j.files)) return;
    let changed = false;
    for (const op of j.files.slice(0, 8)) {
      if (!validMemoryPath(op.path)) continue; // 路径白名单：不合法的路径直接丢弃
      const p = op.path.trim();
      mem.files = mem.files || {};
      const f = (mem.files[p] = mem.files[p] || { summary: "", updatedAt: 0, lines: [] });
      let touched = false;
      // 先删（修正过时/错误记忆；模糊匹配：互相包含即视为同一条）
      for (const r of Array.isArray(op.remove) ? op.remove : []) {
        const n = normLine(r);
        if (!n) continue;
        const before = f.lines.length;
        f.lines = f.lines.filter((l) => {
          const ln = normLine(l.text);
          return !ln.includes(n) && !n.includes(ln);
        });
        if (f.lines.length !== before) touched = true;
      }
      // 后加（去重：与现有行互相包含则跳过）
      const pushLine = (val) => {
        const t = String(val || "").trim().slice(0, 80);
        const n = normLine(t);
        if (!n || n.length < 4) return;
        const dup = f.lines.some((l) => {
          const ln = normLine(l.text);
          return ln.includes(n) || n.includes(ln);
        });
        if (dup) return;
        f.lines.push({ id: uid(), text: t, ts: Date.now() });
        touched = true;
        changed = true;
        toast(`记住了：${t}`, 3000);
      };
      for (const a of Array.isArray(op.add) ? op.add : []) pushLine(a);
      if (typeof op.summary === "string" && op.summary.trim() && (touched || !f.summary)) {
        f.summary = op.summary.trim().slice(0, 40);
        touched = true;
      }
      if (touched) {
        f.updatedAt = Date.now();
        changed = true;
      }
      if (!f.lines.length) delete mem.files[p]; // 空文件随手清掉
    }
    if (pruneMemoryFiles()) changed = true;
    if (changed) {
      saveMemory();
      renderMemoryStatus();
    }
  } catch {
    // 提炼失败静默：不影响聊天
  } finally {
    memoryExtracting = false;
  }
}

/** 封顶修剪：单文件行数上限 + 文件总数上限（固定文件 profile/preferences 不摘，摘最久未更新的） */
function pruneMemoryFiles() {
  const mem = state.memory;
  let changed = false;
  const entries = Object.entries(mem.files || {});
  for (const [, f] of entries) {
    if (f.lines.length > MEMORY_MAX_LINES) {
      f.lines = f.lines.slice(-MEMORY_MAX_LINES);
      changed = true;
    }
  }
  const pinned = new Set(["profile.md", "preferences.md"]);
  const removable = entries.filter(([p]) => !pinned.has(p)).sort((a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0));
  while (Object.keys(mem.files).length > MEMORY_MAX_FILES && removable.length) {
    delete mem.files[removable.shift()[0]];
    changed = true;
  }
  return changed;
}

/** 迁移：旧版（facts 数组 + summary 画像）→ 主题文件结构，老事实收进 topics/综合.md */
function migrateMemory(persistChanges = true) {
  const mem = state.memory;
  if (Array.isArray(mem.facts)) {
    const lines = mem.facts
      .filter((f) => f && f.text)
      .map((f) => ({ id: f.id || uid(), text: String(f.text).slice(0, 80), ts: f.ts || Date.now() }));
    mem.files = mem.files || {};
    if (lines.length && !mem.files["topics/综合.md"]) {
      mem.files["topics/综合.md"] = { summary: "早期记忆的汇总", updatedAt: Date.now(), lines };
    }
    delete mem.facts;
    delete mem.summary;
    delete mem.summaryAt;
    if (persistChanges) saveMemory();
  }
  if (typeof mem.enabled !== "boolean") mem.enabled = true;
  if (!mem.files || typeof mem.files !== "object") mem.files = {};
  if (!Array.isArray(mem.personal)) mem.personal = [];
  mem.version = 2;
}

/** 设置页里的记忆状态行 */
function renderMemoryStatus() {
  const el = $("#memory-status");
  if (!el) return;
  const files = Object.values(state.memory.files || {});
  const n = files.reduce((s, f) => s + (f.lines?.length || 0), 0);
  el.textContent = state.memory.enabled
    ? [hasPersonalAccount() ? `手动保存 ${state.memory.personal?.length || 0} 条` : "", `自动整理 ${n} 条`].filter(Boolean).join("，")
    : "已暂停（记忆保留，不会新增或注入对话）";
}

/** 记忆管理弹窗：目录清单 + 按主题文件分组的事实列表（行可单删、文件可整删） */
function openMemoryModal() {
  const mem = state.memory;
  const files = Object.entries(mem.files || {});
  renderPersonalNotes($("#memory-modal .modal-body"), mem, () => {
    saveMemory(true);
    renderMemoryStatus();
  });
  // 目录清单（仿 Claude 的 list 视图：路径 + 一句话摘要 + 行数）
  const box = $("#memory-summary-box");
  box.innerHTML = "";
  if (files.length) {
    const title = document.createElement("div");
    title.className = "memory-index-title";
    title.textContent = "自动整理的主题";
    box.append(title);
    files.forEach(([p, f]) => {
      const line = document.createElement("div");
      line.className = "memory-index-row";
      line.textContent = `${p} — ${f.summary || "未命名"}（${f.lines?.length || 0} 条）`;
      box.append(line);
    });
    box.classList.remove("hidden");
  } else {
    box.classList.add("hidden");
  }
  const list = $("#memory-list");
  list.innerHTML = "";
  if (!files.length) {
    const d = document.createElement("div");
    d.className = "pm-empty";
    d.textContent = "还没有自动整理的记忆。你可以在普通对话中告诉 AI 想让它记住的事。";
    list.append(d);
  } else {
    // 固定文件在前，其余按最近更新排序
    const rank = (p) => (p === "profile.md" ? 0 : p === "preferences.md" ? 1 : 2);
    const ordered = [...files].sort((a, b) => rank(a[0]) - rank(b[0]) || (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
    ordered.forEach(([path, f]) => {
      const group = document.createElement("div");
      group.className = "memory-file";
      const head = document.createElement("div");
      head.className = "memory-file-head";
      const name = document.createElement("span");
      name.className = "memory-file-name";
      name.textContent = path;
      name.title = f.summary || "";
      const fdel = document.createElement("button");
      fdel.type = "button";
      fdel.className = "pm-del";
      fdel.textContent = "×";
      fdel.title = "删除整个主题";
      fdel.setAttribute("aria-label", "删除主题 " + path);
      fdel.addEventListener("click", () => {
        if (!confirm(`删除 ${path}（${f.lines.length} 条）？`)) return;
        delete state.memory.files[path];
        saveMemory();
        renderMemoryStatus();
        openMemoryModal();
      });
      head.append(name, fdel);
      group.append(head);
      // 新的在前
      [...(f.lines || [])].reverse().forEach((l) => {
        const row = document.createElement("div");
        row.className = "memory-row";
        const t = document.createElement("span");
        t.className = "memory-text";
        t.textContent = l.text;
        const time = document.createElement("span");
        time.className = "memory-time";
        time.textContent = new Date(l.ts).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
        const del = document.createElement("button");
        del.type = "button";
        del.className = "pm-del";
        del.textContent = "×";
        del.title = "删除这条记忆";
        del.setAttribute("aria-label", "删除记忆 " + l.text);
        del.addEventListener("click", () => {
          f.lines = f.lines.filter((x) => x.id !== l.id);
          if (!f.lines.length) delete state.memory.files[path];
          saveMemory();
          renderMemoryStatus();
          openMemoryModal(); // 重绘列表
        });
        row.append(t, time, del);
        group.append(row);
      });
      list.append(group);
    });
  }
  setSurfaceOpen($("#memory-modal"), true);
  $("#btn-close-memory").focus();
}

function requestServerStop(convId) {
  return workspaceFetch("/api/gen", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...accessHeaders() },
    body: JSON.stringify({ stop: true, convId }),
  }).catch(() => {});
}

function stopGeneration() {
  const run = state.runs.get(state.currentId);
  if (!run) return;
  run.abort.abort();
  requestServerStop(state.currentId);
}

// Branch at the requested question. Never trim later turns to regenerate an older answer.
async function branchFromQuestion(conv, index, editedText) {
  if (currentConv() !== conv || state.runs.has(conv.id) || conv.messages[index]?.role !== "user") return;
  if (navigator.onLine === false) {
    toast("请在联网后重试");
    return;
  }
  const messages = structuredClone(conv.messages.slice(0, index + 1));
  if (isConfirmedTextOnlyModel(currentModel()) && messages.some((m) => m.images?.length)) {
    toast("这轮对话中有图片，请先选择支持图片的模型");
    $("#model-btn").click();
    return;
  }
  if (editedText !== undefined) messages.at(-1).content = editedText;
  messages.at(-1).id = uid();
  const now = Date.now();
  const round = messages.filter((m) => m.role === "user").length;
  const branch = {
    id: uid(),
    title: "第 " + round + " 轮 · " + (messages.at(-1).content || conv.title || "附件").slice(0, 24),
    titleManual: true,
    createdAt: now,
    updatedAt: now,
    messages,
    model: currentModel(),
    providerId: state.settings.activeProviderId,
    memoryCursor: messages.length - 1,
    ...(conv.ephemeral ? { ephemeral: true } : {}),
  };
  pickedChatLocally = true;
  state.conversations.push(branch);
  state.currentId = branch.id;
  if (!branch.ephemeral) workspaceStorage.setItem("cgpt.currentId", branch.id);
  saveConvs();
  showSelectedConversation(branch);
  toast("已从第 " + round + " 轮新建对话，原记录已保留");
  await runAssistant(branch);
}

async function regenerate(acceptTextOnly = false, row = null) {
  const conv = currentConv();
  if (navigator.onLine === false || !conv || state.runs.has(conv.id)) return;
  if (row) {
    const reply = conv.messages.indexOf(row._msg);
    const question =
      reply >= 0
        ? conv.messages.findLastIndex((m, i) => i < reply && m.role === "user")
        : conv.messages.findLastIndex(
            (m) =>
              m.role === "user" && (m === row._question || (row._question?.id && m.id === row._question.id)),
          );
    if (question < 0) {
      toast("对话内容已更新，请重新选择要重试的回复");
      return;
    }
    if (question !== conv.messages.findLastIndex((m) => m.role === "user"))
      return branchFromQuestion(conv, question);
  }
  if (needsImageChoice() && !acceptTextOnly) {
    $("#model-btn").click();
    return;
  }
  if (!conv.messages.length) return;
  const replaceLast = conv.messages.at(-1).role === "assistant";
  renderConversation(conv);
  await runAssistant(conv, generationOptions(), replaceLast);
}

/* ---------------- 编辑用户消息 ---------------- */

function enableEdit(row, bubble, msg, conv) {
  if (conv && state.runs.has(conv.id)) return; // 本会话正在生成时不进编辑
  // 带图片的消息不支持行内编辑（图片不动，仅提示）
  const textNode = bubble.querySelector(":scope > .user-message-text");
  if (!textNode) return;
  textNode.contentEditable = "true";
  textNode.focus();
  document.getSelection()?.selectAllChildren(textNode);
  document.getSelection()?.collapseToEnd();

  const bar = document.createElement("div");
  bar.className = "edit-bar";
  const cancel = document.createElement("button");
  cancel.textContent = "取消";
  const save = document.createElement("button");
  save.className = "save";
  save.textContent = "在新对话中发送";
  bar.append(cancel, save);
  row.append(bar);

  const cleanup = () => {
    textNode.contentEditable = "false";
    bar.remove();
  };
  cancel.addEventListener("click", () => {
    cleanup();
    textNode.textContent = msg.content;
  });
  save.addEventListener("click", async () => {
    const text = textNode.textContent.trim();
    cleanup();
    if (!text || text === msg.content) {
      textNode.textContent = msg.content;
      return;
    }
    const idx = conv.messages.indexOf(msg);
    if (idx === -1) return;
    textNode.textContent = msg.content;
    await branchFromQuestion(conv, idx, text);
  });
}

/* ---------------- 模型菜单（服务商 → 模型 两级） ---------------- */

function renderModelBtn() {
  const p = activeProvider();
  const name = currentModel();
  const el = $("#model-name");
  el.textContent = modelName(p, name);
  el.title = modelHeading(p, name);
  updateSendBtn();
}

function closeModelMenu() {
  setSurfaceOpen($("#model-menu"), false);
  $("#model-btn").setAttribute("aria-expanded", "false");
}

function renderModelMenu() {
  const menu = $("#model-menu");
  menu.innerHTML = "";
  const curModel = currentModel();
  const curPid = activeProvider()?.id;

  state.providers.forEach((p) => {
    const visible = p.models.filter((m) => m.enabled || (p.id === curPid && m.id === curModel));
    if (!visible.length) return;
    const group = document.createElement("div");
    group.className = "provider-group";
    group.textContent = p.name;
    const badge = document.createElement("span");
    badge.className = "type-badge";
    badge.textContent = PROVIDER_META[p.type]?.badge || p.type;
    group.append(badge);
    menu.append(group);

    visible.forEach((m) => {
      const selected = p.id === curPid && m.id === curModel;
      const item = document.createElement("button");
      item.className = "menu-item" + (selected ? " selected" : "");
      item.innerHTML = ICONS.check;
      const name = document.createElement("span");
      name.textContent = modelDisplayName(m.id, m.displayName);
      const detail = document.createElement("span");
      detail.className = "m-ctx";
      detail.textContent = (isConfirmedTextOnlyModel(m.id) ? "纯文本 · " : "") + (m.ctx && m.ctx % 1024 === 0 && m.ctx < 1048576 ? (m.ctx / 1024) + "K" : fmtK(m.ctx || guessCtx(m.id)));
      detail.title = (m.ctx || guessCtx(m.id)).toLocaleString("en-US") + " tokens";
      item.append(name, detail);
      item.addEventListener("click", () => {
        pickedChatLocally = true;
        applyActiveModel(p.id, m.id);
        stampConvModel(currentConv());
        closeModelMenu();
        updateSendBtn();
        toast(`下一条消息使用 ${name.textContent}`);
      });
      menu.append(item);
    });
  });

  const divider = document.createElement("div");
  divider.className = "menu-divider";
  menu.append(divider);
  const addBtn = document.createElement("button");
  addBtn.className = "menu-item menu-action";
  addBtn.textContent = "＋ 管理服务商…";
  addBtn.addEventListener("click", () => {
    closeModelMenu();
    openSettings();
  });
  menu.append(addBtn);
}

/** 取模型列表：走服务端 /api/models（cc-switch services/model_fetch.rs 移植版）。
    浏览器直连代理只能打一条固定路径，而中转站的 baseURL 形态千奇百怪——带 /v1、
    带 /v4、带 /anthropic 兼容子路径，单条硬拼必 404。服务端会按候选列表依次尝试，
    只有 404/405 才换下一条，401/403 这类凭据问题如实返回。 */
async function fetchModelsForProvider(p) {
  const res = await workspaceFetch("/api/models", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...accessHeaders() },
    body: JSON.stringify({
      baseURL: p.baseURL || "",
      name: p.name,
      providerId: p.id,
      apiKey: p.apiKey || "",
      type: p.type,
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);

  // 服务端会顺带带回 Codex 目录里声明的上下文窗口（ctx）——那是照各家官方文档盘点的真实值，
  // 比统一按 1M 猜准得多。用户手动改过的值优先保留。
  const rows = (j.models || []).filter((m) => m.id);
  const old = new Map(p.models.map((m) => [m.id, m]));
  return rows.map((m) => ({
    id: m.id,
    displayName: m.displayName || old.get(m.id)?.displayName,
    ctx: old.get(m.id)?.ctx || m.ctx || guessCtx(),
    enabled: old.get(m.id)?.enabled ?? false,
  }));
}

/** 启动时：当前服务商还没有模型列表就自动拉一次 */
async function autoLoadModels() {
  const p = activeProvider();
  if (p.models.length) return;
  if (p.id !== "server" && !p.managed && !p.apiKey) return;
  try {
    p.models = await fetchModelsForProvider(p);
    saveProviders();
  } catch {}
}

/** 确保当前模型出现在当前服务商的列表里（否则菜单里没有选中项） */
function ensureActiveListed() {
  const p = activeProvider();
  const m = currentModel();
  if (m && !p.models.some((x) => x.id === m)) {
    p.models.unshift({ id: m, ctx: guessCtx(), enabled: true });
    saveProviders();
  }
}

/* ---------------- 设置弹窗 ---------------- */

let editingProvider = null; // 正在编辑的服务商对象（表单工作副本）

function markThemeSeg() {
  const v = state.settings.theme || "system";
  document.querySelectorAll("#set-theme-seg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.v === v);
  });
}

/** 默认模型下拉：列出所有服务商里已启用的模型；值格式 `${providerId}::${modelId}`，空 = 跟随当前 */
function renderDefaultModelSelect() {
  const sel = $("#set-default-model");
  if (!sel) return;
  const cur = state.settings.defaultModel || "";
  sel.innerHTML = "";
  const opt0 = document.createElement("option");
  opt0.value = "";
  opt0.textContent = "跟随当前选择";
  sel.append(opt0);
  state.providers.forEach((p) => {
    (p.models || [])
      .filter((m) => m.enabled)
      .forEach((m) => {
        const o = document.createElement("option");
        o.value = `${p.id}::${m.id}`;
        o.textContent = modelHeading(p, m.id);
        sel.append(o);
      });
  });
  sel.value = cur;
  if (sel.value !== cur) sel.value = ""; // 已保存的模型被删/停用 → 回退跟随当前
}

function renderDefaultEffortSelect() {
  const [pid, id] = (state.settings.defaultModel || "").split("::");
  const provider = state.providers.find(item => item.id === pid) || activeProvider();
  const model = id || currentModel();
  const select = $("#set-effort");
  select.replaceChildren(...effortOptions(provider, model).map(([key, label, hint]) => new Option(label + " · " + hint, key)));
  select.value = selectedEffort(provider, model);
}

function openSettings(note) {
  markThemeSeg();
  renderDefaultModelSelect();
  renderDefaultEffortSelect();
  $("#set-incognito").checked = !!state.incognito;
  $("#set-memory").checked = !!state.memory.enabled;
  renderMemoryStatus();
  const noteEl = $("#settings-note");
  if (note) {
    noteEl.textContent = note;
    noteEl.classList.remove("hidden");
  } else {
    noteEl.classList.add("hidden");
  }
  closeProviderForm();
  renderProviderList();
  setSurfaceOpen($("#settings-modal"), true);
  $("#btn-close-settings").focus();
}

function closeSettings() {
  if (editingProvider) saveProviderForm(); // 关弹窗前自动保存正在编辑的服务商
  setSurfaceOpen($("#settings-modal"), false);
  ($("#sidebar").inert ? $("#input") : $("#btn-settings")).focus();
}

let dragProviderId = null; // 正在拖拽排序的服务商 id

/** dragover 时找拖拽位应插到哪张卡片前（null = 放到末尾） */
function getDragAfterCard(listEl, y) {
  let closest = { offset: -Infinity, el: null };
  listEl.querySelectorAll(".provider-card:not(.dragging)").forEach((child) => {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if (offset < 0 && offset > closest.offset) closest = { offset, el: child };
  });
  return closest.el;
}

/** 拖拽结束按卡片 DOM 顺序写回 state.providers 并持久化，模型菜单同序展示 */
function commitProviderOrder() {
  const ids = [...$("#provider-list").querySelectorAll(".provider-card")].map((el) => el.dataset.id);
  const byId = new Map(state.providers.map((p) => [p.id, p]));
  const reordered = ids.map((id) => byId.get(id)).filter(Boolean);
  state.providers.forEach((p) => {
    if (!ids.includes(p.id)) reordered.push(p);
  });
  const changed = reordered.some((p, i) => p !== state.providers[i]);
  state.providers = reordered;
  if (changed) saveProviders();
  renderProviderList();
}

function renderProviderList() {
  const list = $("#provider-list");
  list.innerHTML = "";
  state.providers.forEach((p) => {
    const card = document.createElement("div");
    card.className = "provider-card" + (p.id === state.settings.activeProviderId ? " active" : "");
    card.draggable = true;
    card.dataset.id = p.id;

    const grip = document.createElement("span");
    grip.className = "pc-grip";
    grip.title = "拖动排序";
    grip.innerHTML = ICONS.grip;

    const info = document.createElement("div");
    info.className = "pc-info";
    const name = document.createElement("div");
    name.className = "pc-name";
    name.textContent = p.name;
    const badge = document.createElement("span");
    badge.className = "type-badge";
    badge.textContent = PROVIDER_META[p.type]?.badge || p.type;
    name.append(badge);
    const sub = document.createElement("div");
    sub.className = "pc-sub";
    const base = p.baseURL || (p.id === "server" ? "服务器环境变量" : PROVIDER_META[p.type]?.defaultBase);
    sub.textContent = `${base} · ${p.models.length ? p.models.length + " 个模型" : "未获取模型"}${p.managed ? " · 服务端已配置" : p.apiKey ? " · 已配置 Key" : ""}`;
    info.append(name, sub);

    const activeTag = document.createElement("span");
    activeTag.className = "pc-default";
    activeTag.textContent = p.id === state.settings.activeProviderId ? "使用中" : "";

    const editBtn = document.createElement("button");
    editBtn.className = "ghost-btn small";
    editBtn.textContent = "编辑";

    card.append(grip, info, activeTag);
    if (p.id !== "server") {
      const balance = document.createElement("button");
      balance.type = "button"; balance.className = "ghost-btn small"; balance.textContent = "余额";
      balance.setAttribute("aria-label", "查询" + p.name + "的余额或额度");
      const result = document.createElement("div"); result.className = "pc-balance";
      result.setAttribute("role", "status"); info.append(result);
      balance.onclick = async event => {
        event.stopPropagation(); balance.disabled = true; result.textContent = "正在查询…";
        try {
          await pushNow();
          const res = await workspaceFetch("/api/balance", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ providerId: p.id }) });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "查询失败");
          result.textContent = data.rows.map(row => {
            const fmt = value => new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 }).format(value);
            if (row.unlimited) return row.label + " 不限量";
            const used = row.used != null && row.total != null ? "（已用 " + fmt(row.used) + " / " + fmt(row.total) + "）" : "";
            return row.label + " " + fmt(row.remaining) + " " + row.unit + used;
          }).join(" · ");
        } catch (err) { result.textContent = err.message; }
        finally { balance.disabled = false; }
      };
      card.append(balance);
    }
    card.append(editBtn);
    list.append(card);

    card.addEventListener("dragstart", (e) => {
      dragProviderId = p.id;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", p.id);
      requestAnimationFrame(() => card.classList.add("dragging"));
    });
    card.addEventListener("dragend", () => {
      dragProviderId = null;
      commitProviderOrder();
    });

    card.addEventListener("click", (e) => {
      if (e.target === editBtn) return;
      state.settings.activeProviderId = p.id;
      state.settings.activeModel = "";
      saveSettings();
      renderProviderList();
      renderModelBtn();
      updateCtxUsage();
      autoLoadModels().then(() => { renderModelBtn(); updateCtxUsage(); });
    });
    editBtn.addEventListener("click", () => openProviderForm(p));
  });
}

function openProviderForm(p) {
  editingProvider = p
    ? JSON.parse(JSON.stringify(p))
    : { id: uid(), name: "", type: "openai", baseURL: "", apiKey: "", models: [] };
  $("#pf-title").textContent = p ? `编辑：${p.name}` : "添加服务商";
  $("#pf-name").value = editingProvider.name;
  $("#pf-key").value = editingProvider.apiKey || "";
  for (const id of ["#pf-key","#pf-name","#pf-type","#pf-base","#pf-balance-format"]) $(id).disabled = Boolean(editingProvider.managed);
  $("#pf-key").placeholder = editingProvider.managed ? "密钥已保存在服务端" : "sk-…";

  $("#pf-type").value = editingProvider.type;
  $("#pf-base").value = editingProvider.baseURL || "";
  $("#pf-balance-format").value = editingProvider.balanceFormat || "auto";
  $("#pf-base").placeholder = PROVIDER_META[editingProvider.type].defaultBase;
  $("#pf-delete").classList.toggle("hidden", !p || p.id === "server");
  $("#pf-fetch-status").classList.add("hidden");
  $("#pf-detect").classList.add("hidden");
  $("#btn-add-provider").classList.add("hidden");
  $("#provider-form").classList.remove("hidden");
  renderPfModels();
  if (!editingProvider.name) $("#pf-name").focus();
}

function closeProviderForm() {
  editingProvider = null;
  $("#provider-form").classList.add("hidden");
  $("#btn-add-provider").classList.remove("hidden");
}

/** 保存服务商表单：点「保存」会调，直接点「完成/×」关弹窗也会自动调 */
function saveProviderForm() {
  if (!editingProvider) return;
  const isExisting = state.providers.some((p) => p.id === editingProvider.id);
  // 全新且完全空白的服务商不保存（用户只是点开看了看）
  if (!isExisting && !editingProvider.apiKey && !editingProvider.name && !editingProvider.models.length) {
    closeProviderForm();
    return;
  }
  editingProvider.name = editingProvider.name.trim() || PROVIDER_META[editingProvider.type].label;
  const i = state.providers.findIndex((p) => p.id === editingProvider.id);
  if (i >= 0) state.providers[i] = editingProvider;
  else state.providers.push(editingProvider);
  saveProviders();
  closeProviderForm();
  renderProviderList();
  renderModelBtn();
  updateCtxUsage();
}

/** 设置里的模型级改动（上下文 / 开关 / 删除）即时写回真正的服务商并持久化，
    这样即使不点「保存」直接关弹窗也不会丢 */
function persistEditingModels() {
  const real = state.providers.find((p) => p.id === editingProvider?.id);
  if (!real) return; // 新服务商还没保存过，改动留在工作副本里
  real.models = editingProvider.models;
  saveProviders();
  renderModelBtn();
  updateCtxUsage();
}

function renderPfModels() {
  const box = $("#pf-models");
  box.innerHTML = "";
  if (!editingProvider.models.length) {
    const d = document.createElement("div");
    d.className = "pm-empty";
    d.textContent = "暂无模型：点上方「一键获取模型」或手动添加";
    box.append(d);
    return;
  }
  editingProvider.models.forEach((m) => {
    const row = document.createElement("div");
    row.className = "pm-row";
    const id = document.createElement("span");
    id.className = "pm-id";
    id.textContent = modelDisplayName(m.id, m.displayName);
    id.title = m.id;
    const ctx = document.createElement("input");
    ctx.className = "pm-ctx";
    ctx.type = "number";
    ctx.min = "0.01";
    ctx.step = "0.125";
    ctx.value = fmtM(m.ctx || guessCtx());
    ctx.title = "上下文长度（单位 M，1M = 1,048,576 tokens），改动即时生效";
    const unit = document.createElement("span");
    unit.className = "pm-unit";
    unit.textContent = "M";
    const tog = document.createElement("label");
    tog.className = "pm-toggle";
    tog.title = "启用后才会出现在模型选择菜单里";
    const tgl = document.createElement("input");
    tgl.type = "checkbox";
    tgl.checked = !!m.enabled;
    const togTrack = document.createElement("i");
    tog.append(tgl, togTrack);
    const del = document.createElement("button");
    del.className = "pm-del";
    del.type = "button";
    del.textContent = "×";
    del.title = "移除该模型";
    row.append(id, ctx, unit, tog, del);
    box.append(row);

    ctx.addEventListener("change", () => {
      const mv = parseFloat(ctx.value || "0");
      m.ctx = mv > 0 ? Math.max(1024, Math.round(mv * 1048576)) : guessCtx();
      ctx.value = fmtM(m.ctx);
      persistEditingModels();
    });
    tgl.addEventListener("change", () => {
      m.enabled = tgl.checked;
      persistEditingModels();

      // 关掉开关 → 丢弃这次的检测结果。检测结果只活在内存里，所以「关掉再打开」
      // 一定会重新检测一次，不存在「上次测过就不再测」的缓存。
      if (!tgl.checked) {
        clearProbeResult(editingProvider, m);
        renderEffortBtn();
        return;
      }

      // 打开开关 → 每次都重新检测（Google 除外：Gemini 思考预算范围宽松，无需检测）
      if (editingProvider.type === "google") return;

      const sp = document.createElement("span");
      sp.className = "pm-probe";
      sp.title = "正在检测模型…";
      row.insertBefore(sp, del);
      tgl.disabled = true;
      const name = modelDisplayName(m.id, m.displayName);
      probeModelEfforts(editingProvider, m)
        .then((r) => {
          // 目录里有真实上下文窗口且用户没手动改过 → 顺手填上（省得停留在 1M 默认值）
          const ctxFromCatalog = r?.catalog?.contextWindow;
          if (ctxFromCatalog && m.ctx === guessCtx()) {
            m.ctx = ctxFromCatalog;
            persistEditingModels();
            renderPfModels();
          }
          renderEffortBtn();
          // 分条播报：连通性 / 档位形态 / 图片支持，各自独立一条
          describeProbe(name, r).forEach((line, i) =>
            setTimeout(() => toast(line, 5000), i * 450),
          );
        })
        .catch((e) => {
          // 检测请求本身失败：如实播报，不冒充模型能力结论
          toast(`${name} · 检测未完成：${String(e.message || e).slice(0, 120)}`, 6000);
        })
        .finally(() => {
          sp.remove();
          tgl.disabled = false;
        });
    });
    del.addEventListener("click", () => {
      editingProvider.models = editingProvider.models.filter((x) => x !== m);
      renderPfModels();
      persistEditingModels();
    });
  });
}

function bindSettingsEvents() {
  $("#btn-add-provider").addEventListener("click", () => openProviderForm(null));
  $("#pf-cancel").addEventListener("click", closeProviderForm);

  // 服务商卡片拖拽排序：dragover 实时换位，dragend 写回（见 commitProviderOrder）
  const providerList = $("#provider-list");
  providerList.addEventListener("dragover", (e) => {
    if (!dragProviderId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const dragging = providerList.querySelector(".provider-card.dragging");
    if (!dragging) return;
    const after = getDragAfterCard(providerList, e.clientY);
    if (after == null) providerList.append(dragging);
    else if (after !== dragging) providerList.insertBefore(dragging, after);
  });
  providerList.addEventListener("drop", (e) => e.preventDefault());

  // Key 自动识别类型
  $("#pf-key").addEventListener("input", () => {
    const key = $("#pf-key").value.trim();
    editingProvider.apiKey = key;
    const t = detectKeyType(key);
    const hint = $("#pf-detect");
    if (t && key) {
      $("#pf-type").value = t;
      editingProvider.type = t;
      $("#pf-base").placeholder = PROVIDER_META[t].defaultBase;
      hint.textContent = `已识别为：${PROVIDER_META[t].label} 格式`;
      hint.classList.remove("hidden");
    } else {
      hint.classList.add("hidden");
    }
  });
  $("#pf-type").addEventListener("change", () => {
    editingProvider.type = $("#pf-type").value;
    $("#pf-base").placeholder = PROVIDER_META[editingProvider.type].defaultBase;
  });
  $("#pf-name").addEventListener("input", () => (editingProvider.name = $("#pf-name").value));
  $("#pf-balance-format").addEventListener("change", event => { editingProvider.balanceFormat = event.target.value; });
  $("#pf-base").addEventListener("input", () => (editingProvider.baseURL = $("#pf-base").value.trim()));

  // 一键获取模型
  $("#pf-fetch").addEventListener("click", async () => {
    const st = $("#pf-fetch-status");
    st.classList.remove("hidden", "err");
    st.textContent = "正在获取模型列表…";
    try {
      const temp = {
        ...editingProvider,
        apiKey: $("#pf-key").value.trim(),
        baseURL: $("#pf-base").value.trim(),
        type: $("#pf-type").value,
      };
      editingProvider.models = await fetchModelsForProvider(temp);
      st.textContent = `成功获取 ${editingProvider.models.length} 个模型`;
      renderPfModels();
    } catch (e) {
      st.textContent = "获取失败：" + String(e.message || e).slice(0, 200);
      st.classList.add("err");
    }
  });

  // 手动添加模型
  const addModel = () => {
    const v = $("#pf-new-model").value.trim();
    if (!v) return;
    if (!editingProvider.models.some((m) => m.id === v)) {
      editingProvider.models.push({ id: v, ctx: guessCtx(), enabled: true });
    }
    $("#pf-new-model").value = "";
    renderPfModels();
  };
  $("#pf-add-model").addEventListener("click", addModel);
  $("#pf-new-model").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addModel(); }
  });

  // 保存服务商
  $("#pf-save").addEventListener("click", () => {
    saveProviderForm();
    toast("服务商已保存");
  });

  // 删除服务商（点两次确认）
  $("#pf-delete").addEventListener("click", (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.armed) {
      const goneId = editingProvider.id;
      state.providers = state.providers.filter((p) => p.id !== goneId);
      // 内置服务商要立墓碑，否则下次 loadAll 又被 BUILTIN_PROVIDERS 合并回来
      if (BUILTIN_PROVIDERS.some((bp) => bp.id === goneId)) {
        const buried = new Set(state.settings.deletedProviders || []);
        buried.add(goneId);
        state.settings.deletedProviders = [...buried];
      }
      if (state.settings.activeProviderId === editingProvider.id) {
        state.settings.activeProviderId = state.providers[0]?.id || "server";
        state.settings.activeModel = "";
      }
      saveProviders();
      saveSettings();
      closeProviderForm();
      renderProviderList();
      renderModelBtn();
      updateCtxUsage();
      toast("已删除服务商");
    } else {
      btn.dataset.armed = "1";
      btn.textContent = "确认删除？";
      setTimeout(() => { delete btn.dataset.armed; btn.textContent = "删除服务商"; }, 2500);
    }
  });

  // 主题分段选择：即时生效
  $("#set-theme-seg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    state.settings.theme = b.dataset.v;
    saveSettings();
    applyTheme();
    markThemeSeg();
  });

  // 默认模型（新聊天生效）
  $("#set-default-model").addEventListener("change", () => {
    state.settings.defaultModel = $("#set-default-model").value;
    renderDefaultEffortSelect();
    saveSettings();
  });

  // 默认思考力度
  $("#set-effort").addEventListener("change", () => {
    state.settings.effort = $("#set-effort").value;
    saveSettings();
    renderEffortBtn();
  });



  // 无痕模式开关（与右上角按钮联动）
  $("#set-incognito").addEventListener("change", () => {
    if ($("#set-incognito").checked !== state.incognito) toggleIncognito();
  });

  // 记忆开关（关闭 = 暂停：已有记忆保留，不再新增也不注入）+ 管理
  $("#set-memory").addEventListener("change", () => {
    state.memory.enabled = $("#set-memory").checked;
    if (state.memory.enabled) {
      for (const c of state.conversations) c.memoryCursor = c.messages?.length || 0;
      saveConvs();
    }
    saveMemory();
    renderMemoryStatus();
    toast(state.memory.enabled ? "自动记忆已开启" : "自动记忆已暂停（已有记忆保留）");
  });
  $("#btn-memory-view").addEventListener("click", openMemoryModal);
  const closeMemory = () => {
    setSurfaceOpen($("#memory-modal"), false);
    const opener = !$("#settings-modal").classList.contains("hidden") ? $("#btn-memory-view") : $("#nav-memory");
    opener.focus();
  };
  $("#btn-close-memory").addEventListener("click", closeMemory);
  $("#memory-modal").addEventListener("click", (e) => {
    if (e.target === $("#memory-modal")) closeMemory();
  });
  $("#btn-memory-clear").addEventListener("click", () => {
    const n = (state.memory.personal?.length || 0) + Object.values(state.memory.files || {}).reduce((s, f) => s + (f.lines?.length || 0), 0);
    if (!n) return toast("没有可清空的记忆");
    if (!confirm(`确定重置记忆？全部 ${n} 条（按主题文件组织）将被彻底清空，此操作不可恢复`)) return;
    state.memory.files = {};
    if (hasPersonalAccount()) state.memory.personalClearedAt = nextNoteTime(state.memory);
    state.memory.personal = [];
    state.memory.personalDeleted = {};
    for (const c of state.conversations) c.memoryCursor = c.messages?.length || 0;
    saveConvs();
    saveMemory();
    renderMemoryStatus();
    toast("记忆已重置");
  });

  // 导出备份：会话 + 配置 + 服务商 + 图片附件，完整打包下载
  $("#btn-export").addEventListener("click", async () => {
    const btn = $("#btn-export");
    btn.disabled = true;
    try {
      const payload = await collectPayload();
      const required = new Set();
      const inline = new Map();
      for (const c of payload.conversations) {
        for (const m of c.messages || []) {
          for (const image of m.images || []) {
            if (!image.id) continue;
            if (image.dataURL) inline.set(image.id, image.dataURL);
            else required.add(image.id);
          }
          for (const file of m.attachments || []) {
            if (!file.id) continue;
            if (typeof file.text === "string") inline.set(file.id, file.text);
            else required.add(file.id);
          }
        }
      }
      const missing = [];
      for (const id of required) {
        if (payload.images[id] != null) continue;
        if (inline.has(id)) payload.images[id] = inline.get(id);
        else missing.push(id);
      }
      for (let i = 0; i < missing.length; i += 15) {
        const batch = missing.slice(i, i + 15);
        const res = await workspaceFetch(`/api/store?images=${batch.map(encodeURIComponent).join(",")}`, { headers: accessHeaders(), cache: "no-store" });
        if (!res.ok) throw new Error();
        const { images } = await res.json();
        if (batch.some((id) => images?.[id] == null)) throw new Error();
        Object.assign(payload.images, images);
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      const d = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      a.href = URL.createObjectURL(blob);
      a.download = `chat-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast("备份已导出");
    } catch {
      toast("附件尚未全部取回，请检查网络后再导出完整备份", 3600);
    } finally {
      btn.disabled = false;
    }
  });

  // 导入备份：覆盖本地 → 推送服务器 → 刷新页面
  $("#btn-import").addEventListener("click", () => $("#import-file").click());
  $("#import-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      toast("备份文件解析失败");
      return;
    }
    if (!data || typeof data !== "object" || (!data.settings && !data.providers && !data.conversations)) {
      toast("不是有效的备份文件");
      return;
    }
    if (data.settings && typeof data.settings === "object") Object.assign(state.settings, data.settings);
    if (data.memory && typeof data.memory === "object") {
      const beforeImport = hasPersonalAccount() ? Math.max(nextNoteTime(state.memory), nextNoteTime(data.memory)) : 0;
      const previousVersion = state.memory.updatedAt || 0;
      Object.assign(state.memory, { files: {}, personal: [], personalDeleted: {} }, data.memory);
      state.memory.updatedAt = Math.max(previousVersion, state.memory.updatedAt || 0);
      migrateMemory(false);
      if (hasPersonalAccount()) {
        state.memory.personalClearedAt = beforeImport;
        state.memory.personalDeleted = {};
        state.memory.personal = state.memory.personal.map((n) => ({ ...n, updatedAt: beforeImport + 1 }));
      }
      saveMemory();
    }
    if (Array.isArray(data.providers) && data.providers.length) state.providers = data.providers;
    if (Array.isArray(data.conversations)) state.conversations = data.conversations;
    saveSettings();
    saveProviders();
    state.currentId = data.currentId || null;
    if (data.images && typeof data.images === "object") {
      for (const [k, v] of Object.entries(data.images)) {
        try { await idb.put(k, v); } catch {}
      }
    }
    persistAllLocal(Date.now());
    applyTheme();
    toast("导入成功，正在刷新…");
    await pushNow();
    setTimeout(() => location.reload(), 500);
  });

  $("#btn-save-settings").addEventListener("click", () => {
    closeSettings();
    toast("已保存");
  });
}

/* ---------------- effort 选择器 ---------------- */

/** 模型能力检测（底层为 cc-switch 移植版，见 app/api/ccswitch/）
 *
 *  旧实现对每个模型连发 5 个真实请求去试 low~max 哪些档位能用，方法本身是错的：
 *  「某档位可不可用」不是模型的属性，而是 平台 × 模型 的属性——千问只认
 *  enable_thinking、Kimi/GLM 只认 thinking、OpenRouter 要 reasoning.effort、
 *  OpenCode Zen 的合法档位逐模型不同。拿 reasoning_effort 去问一个根本不收这个字段的
 *  平台，得到的 400 只能说明参数名发错了，跟档位可用性无关。再加上限流 / 余额不足
 *  同样会报错，那套探测得出的结论基本是噪声。
 *
 *  现在改为问服务端 /api/probe，它回答三个能被可靠回答的问题：
 *    1. 地址通不通（任何 HTTP 响应都算通，只有网络级错误算不通）
 *    2. 这个平台上该发什么推理参数、界面上的档位会被映射成什么
 *    3. 模型收不收图片（确认过的纯文本名单，名单外一律按收处理）
 *
 *  结果只放内存，不落盘：关掉模型开关即丢弃，重新打开就重新检测。
 */
const probeResults = new Map(); // `${providerId}::${modelId}` → { reach, reasoning, vision }

function probeKey(p, m) {
  return `${p?.id}::${typeof m === "string" ? m : m?.id}`;
}

/** 关掉模型开关 → 丢弃这次的检测结果，下次打开重新检测 */
function clearProbeResult(p, m) {
  probeResults.delete(probeKey(p, m));
}

/** 向服务端要一次检测结果；失败抛错由调用方播报 */
async function probeModelEfforts(p, m) {
  const res = await workspaceFetch("/api/probe", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...accessHeaders() },
    body: JSON.stringify({
      baseURL: p.baseURL || "",
      type: p.type,
      name: p.name || "",
      model: m.id,
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
  probeResults.set(probeKey(p, m), j);
  return j;
}

/** 把一次检测结果播成人话（供 toast 分条展示） */
function describeProbe(name, r) {
  const out = [];

  // 命中 cc-switch 的 Codex 中转目录时，直接报目录里的已知信息
  const c = r?.catalog;
  if (c) {
    const bits = [];
    if (c.apiFormat) bits.push(c.apiFormat === "openai_responses" ? "Responses 协议" : "Chat Completions 协议");
    if (c.contextWindow) bits.push(`上下文 ${fmtK(c.contextWindow)}`);
    if (c.levels?.length) bits.push(`档位 ${c.levels.join("/")}`);
    out.push(`${name} · 目录命中「${c.preset}」${bits.length ? "：" + bits.join("，") : ""}`);
  }

  if (r?.reach?.success) {
    const ms = r.reach.responseTimeMs;
    out.push(
      r.reach.status === "degraded"
        ? `${name} · 可达但较慢（${ms}ms）`
        : `${name} · 连通正常（${ms}ms）`,
    );
  } else {
    out.push(`${name} · 连不上：${r?.reach?.message || "未知错误"}`);
  }

  const rs = r?.reasoning;
  if (rs) {
    if (!rs.supportsEffort) {
      out.push(
        rs.supportsThinking
          ? `${name} · 该平台用「${rs.thinkingParam}」开关控制思考，不接受档位，深度由模型自己定`
          : `${name} · 该平台不接受思考参数`,
      );
    } else {
      const mapped = Object.entries(rs.effortMap || {});
      const dropped = mapped.filter(([, v]) => !v).map(([k]) => k);
      const changed = mapped
        .filter(([k, v]) => v && v !== k)
        .map(([k, v]) => `${k}→${v}`);
      let line = `${name} · 档位走「${rs.effortParam}」`;
      if (changed.length) line += `，${changed.join(" ")}`;
      if (dropped.length) line += `，${dropped.join("/")} 该平台没有对应档位（不发）`;
      out.push(line);
    }
  }

  out.push(
    r?.vision === "unsupported"
      ? `${name} · 确认为纯文本模型，发送时会自动去掉图片`
      : `${name} · 图片按支持处理（不在纯文本名单里）`,
  );

  return out;
}

/** 当前模型这次检测到的结果（没检测过返回 undefined） */
function currentProbe() {
  const p = activeProvider();
  return probeResults.get(probeKey(p, currentModel()));
}


function renderEffortBtn() {
  const v = selectedEffort(activeProvider(), currentModel());
  const label = EFFORTS.find(([k]) => k === v)?.[1] || "默认";
  $("#effort-label").textContent = `思考：${label}`;
  $("#effort-btn").classList.toggle("active", v !== "default");
  // 只有「本次检测过、且该平台确实没有对应档位」才标红；没检测过一律不标
  // （档位由中转层按平台翻译，发不出去也不会让请求失败）
  const rs = currentProbe()?.reasoning;
  const bad =
    v !== "default" && v !== "none" && !!rs && rs.supportsEffort && rs.effortMap?.[v] === null;
  $("#effort-btn").classList.toggle("bad", bad);
  $("#effort-btn").title = bad
    ? "当前平台没有对应的思考档位，发送时会忽略该档位"
    : "思考力度";
  if (!$("#effort-menu").classList.contains("hidden")) openEffortMenu();
}

function closeEffortMenu(restoreFocus = false) {
  setSurfaceOpen($("#effort-menu"), false);
  $("#effort-btn").setAttribute("aria-expanded", "false");
  if (restoreFocus) $("#effort-btn").focus();
}

function openEffortMenu() {
  renderEffortMenu();
  const menu = $("#effort-menu");
  const trigger = $("#effort-btn");
  const rect = trigger.getBoundingClientRect();
  const above = rect.top - 12;
  const below = innerHeight - rect.bottom - 12;
  const openBelow = above < menu.scrollHeight && below > above;
  menu.classList.toggle("opens-below", openBelow);
  menu.style.maxHeight = Math.max(44, openBelow ? below : above) + "px";
  setSurfaceOpen(menu, true);
  trigger.setAttribute("aria-expanded", "true");
  menu.querySelector('[aria-checked="true"]')?.focus({preventScroll:true});
}

function renderEffortMenu() {
  const menu = $("#effort-menu");
  menu.innerHTML = "";
  const p = activeProvider();
  const model = currentModel();
  const selected = selectedEffort(p, model);

  // 直接显示模型名称，同名服务商不重复。
  const title = document.createElement("div");
  title.className = "menu-title";
  title.textContent = modelHeading(p, model);
  title.title = title.textContent;
  menu.append(title);

  // 打开菜单不再触发任何探测——档位怎么发由中转层按 平台 × 模型 翻译。
  // 这里只在「本次开启模型开关时检测过」的情况下，把翻译结果作为提示展示出来。
  const rs = probeResults.get(probeKey(p, model))?.reasoning;

  effortOptions(p, model).forEach(([key, label, hint]) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "menu-item" + (selected === key ? " selected" : "");
    item.setAttribute("role", "menuitemradio");
    item.setAttribute("aria-checked", String(selected === key));
    item.dataset.effort = key;

    let small = hint;
    if (rs && !isOfficialDeepSeekModel(p?.baseURL, model) && key !== "default" && key !== "none") {
      if (!rs.supportsEffort) {
        small = "该平台由模型自定";
      } else {
        const mapped = rs.effortMap?.[key];
        if (mapped === null) small = "该平台无此档（忽略）";
        else if (mapped && mapped !== key) small = `实际发送 ${String(mapped).toUpperCase()}`;
      }
    }

    item.innerHTML = "<span></span><small></small>" + ICONS.check;
    item.querySelector("span").textContent = label;
    item.querySelector("small").textContent = small;
    item.querySelector("svg").setAttribute("aria-hidden", "true");
    // 一律可选：档位发不出去只是被中转层忽略，不会让请求失败，没理由拦着用户选
    item.addEventListener("click", () => {
      state.settings.effort = key;
      saveSettings();
      closeEffortMenu(true);
      renderEffortBtn();
    });
    menu.append(item);
  });

  if (rs && !rs.supportsEffort) {
    const note = document.createElement("div");
    note.className = "menu-empty";
    note.textContent = rs.supportsThinking
      ? `该平台用「${rs.thinkingParam}」开关控制思考，不接受档位`
      : "该平台不接受思考参数";
    menu.append(note);
  }
}

/* ---------------- 侧边栏开合 ---------------- */

function setSidebar(closed, persist = true) {
  if (persist && window.innerWidth > 768) {
    state.settings.sidebarClosed = closed;
    saveSettings();
  }
  const sidebar = $("#sidebar");
  const openedFromTrigger = document.activeElement === $("#btn-open-sidebar");
  const focusInside = sidebar.contains(document.activeElement);
  const apply = () => {
    document.body.classList.toggle("sidebar-closed", closed);
    sidebar.classList.toggle("collapsed", closed);
    sidebar.inert = closed;
    $("#btn-open-sidebar").setAttribute("aria-expanded", String(!closed));
  };
  if (persist && window.innerWidth > 768 && closed !== sidebar.classList.contains("collapsed")) {
    moveLayout([$("#thread"), $("#composer"), $("#resume-chat"), $("#thread-title")], apply);
  } else apply();
  if (persist && closed && focusInside) $("#btn-open-sidebar").focus({ preventScroll:true });
  if (persist && !closed) scheduleHistoryRefresh();
  if (persist && !closed && openedFromTrigger) $("#btn-close-sidebar").focus({ preventScroll:true });
}

function closeSidebarMobile() {
  if (window.innerWidth <= 768) setSidebar(true);
}

/* ---------------- 输入框 ---------------- */

function autosize() {
  const ta = $("#input");
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
}

function updateSendBtn() {
  const input = $("#input");
  const hasText = !!input.value.trim();
  const hasContent = hasText || !!composerDraft.images.length || composerDraft.files.some((f) => !f.pending);
  const busy = composerDraft.sending || composerDraft.loading || composerDraft.adding;
  const run = state.runs.get(state.currentId);
  const offline = navigator.onLine === false;
  input.readOnly = !!composerDraft.sending;
  $("#btn-send").disabled = !hasContent || !!run || !!busy || offline;

  const notice = $("#composer-notice");
  if (!notice) return;
  let message = "", label = "", action;
  const lastMessage = currentConv()?.messages.at(-1);
  if (offline) {
    message = run ? "网络已断开，恢复后将接回这条回复。" : "当前离线。可以继续编辑草稿，联网后发送。";
  } else if (run?.reconnecting) {
    message = "正在重新连接，检查回复进度…";
  } else if (!run && !busy && state.providers.length && needsImageChoice()) {
    message = "当前模型只能读取文字。要继续问图，请切换模型。";
    if (hasText || composerDraft.files.some((f) => f.kind !== "pdfimg")) {
      label = "仅用文字发送";
      action = () => sendMessage(undefined, true);
    } else if (lastMessage?.role === "user" && !hasContent && lastMessage.content) {
      label = "仅用文字继续";
      action = () => regenerate(true);
    } else {
      label = "选择模型";
      action = () => $("#model-btn").click();
    }
  } else if (!run && !busy && !hasContent && syncReady && lastMessage?.role === "user") {
    message = "上一条消息还没有回复。";
    label = "继续生成";
    action = () => regenerate();
  }
  const signature = JSON.stringify([message, label]);
  if (notice.dataset.content === signature) return;
  notice.dataset.content = signature;
  notice.hidden = !message;
  notice.textContent = message;
  if (label) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", action);
    notice.append(button);
  }
}

async function recoverUnanswered(conv, targetIndex = -1) {
  if (!syncReady || navigator.onLine === false || !conv || conv.ephemeral ||
      state.runs.has(conv.id) || composerDrafts.get(conv.id)?.sending || conv.messages.at(-1)?.role !== "user") return;
  const remote = await mergeConvFromServer(conv.id);
  if (remote && state.currentId === conv.id && !state.runs.has(conv.id)) {
    renderConversation(conv, targetIndex);
    syncSendUI();
  }
}

// Refresh transcripts without switching the conversation selected in this tab
// or overwriting its model, attachments, draft, memory or provider settings.
let historyTag = "";
let historyRequest = null;
let refreshTimer = null;
let refreshQueued = false;
let loadedWorkspace = false;

function historyLocks() {
  const busy = new Set(state.runs.keys());
  for (const [id, draft] of composerDrafts) {
    if (draft.sending || draft.adding || draft.loading) busy.add(id);
  }
  if (VH.editingId) busy.add(VH.editingId);
  if ($("#thread [contenteditable=true]") && state.currentId) busy.add(state.currentId);
  return busy;
}

function scheduleHistoryRefresh() {
  if (location.search.includes("demo=")) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (!syncReady || historyRequest) {
      refreshQueued = true;
      return;
    }
    refreshHistory();
  }, 160);
}

function reconcileHistory(snapshot) {
  const locks = historyLocks();
  const current = currentConv();
  const next = mergeHistorySnapshot(state.conversations, snapshot, deletedConvs, locks);
  const changed =
    next.length !== state.conversations.length || next.some((c, i) => c !== state.conversations[i]);
  const pins = mergeHistoryPins(state.settings.historyPins, snapshot.historyPins);
  const pinsChanged = JSON.stringify(pins) !== JSON.stringify(state.settings.historyPins || {});
  if (pinsChanged) state.settings.historyPins = pins;
  if (changed) {
    state.conversations = next;
    // A concurrent sender owns the shared pending cache until its write is acknowledged.
    if (!workspaceStorage.getItem("cgpt.pendingPush") && !locks.size) {
      workspaceStorage.setItem(LS_CONVS, JSON.stringify(next.filter((c) => !c.ephemeral)));
    }
    const selected = currentConv();
    if (current && selected !== current) {
      if (!selected) {
        state.currentId = null;
        if (workspaceStorage.getItem("cgpt.currentId") === current.id)
          workspaceStorage.removeItem("cgpt.currentId");
        // The original conversation was deleted elsewhere; keep any text or files
        // currently being composed in this window available as an unsent question.
        const draft = composerDraft;
        renderConversation(null);
        if (draft.text || draft.images.length || draft.files.length) {
          composerDraft = draft;
          $("#input").value = draft.text;
          autosize();
          refreshComposer(draft);
        }
      } else {
        renderConversation(selected);
      }
      syncSendUI();
    }
  }
  if (changed || pinsChanged || historyStatus !== "ready") {
    historyStatus = "ready";
    renderHistory();
  }
  return !locks.size;
}

async function refreshHistory(manual = false) {
  if (!syncReady || location.search.includes("demo=")) return;
  if (historyRequest) {
    refreshQueued = true;
    return historyRequest;
  }
  const button = $("#refresh-history");
  button.setAttribute("aria-busy", "true");
  const spin = setTimeout(() => button.classList.add("is-refreshing"), 180);
  historyRequest = (async () => {
    try {
      if (!loadedWorkspace) {
        await syncFromServer();
        if (!loadedWorkspace) throw new Error("Workspace unavailable");
      } else {
        const headers = new Headers(accessHeaders());
        if (historyTag && !manual) headers.set("If-None-Match", historyTag);
        const res = await workspaceFetch("/api/store?history=1", {
          cache: "no-store",
          headers,
          signal: AbortSignal.timeout(12000),
        });
        if (res.status === 304) {
          if (historyStatus !== "ready") {
            historyStatus = "ready";
            renderHistory();
          }
        } else {
          if (!res.ok) throw new Error("History unavailable");
          const data = await res.json();
          if (!Array.isArray(data.conversations)) throw new Error("Incomplete history");
          historyTag = reconcileHistory(data) ? res.headers.get("etag") || "" : "";
        }
      }
      if (manual) toast("历史对话已刷新");
    } catch {
      if (historyStatus !== "failed") {
        historyStatus = "failed";
        renderHistory();
      }
      if (manual) toast("历史对话暂时无法同步，请检查网络");
    } finally {
      clearTimeout(spin);
      button.classList.remove("is-refreshing");
      button.removeAttribute("aria-busy");
    }
  })();
  try {
    await historyRequest;
  } finally {
    historyRequest = null;
    if (refreshQueued) {
      refreshQueued = false;
      scheduleHistoryRefresh();
    }
  }
}

let wakeInFlight = false;
async function resumeChatConnection() {
  updateSendBtn();
  if (wakeInFlight || !syncReady || navigator.onLine === false) return;
  wakeInFlight = true;
  try {
    for (const [id, run] of state.runs) {
      const conv = state.conversations.find((c) => c.id === id);
      if (conv && run.es && !run.finalizing) subscribeRun(conv, run);
    }
    await refreshHistory();
    await reattachServerRuns();
    await recoverUnanswered(currentConv());
  } finally {
    wakeInFlight = false;
    syncSendUI();
  }
}

/* ---------------- 演示模式（?demo=1，仅用于界面预览） ---------------- */

/** 生成一张演示用的小图（渐变 + 文字），返回 dataURL */
function demoImageDataURL() {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 300;
  const g = canvas.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 480, 300);
  grad.addColorStop(0, "#6e56cf");
  grad.addColorStop(1, "#3d8bfd");
  g.fillStyle = grad;
  g.fillRect(0, 0, 480, 300);
  g.fillStyle = "rgba(255,255,255,.92)";
  g.font = "600 34px -apple-system, sans-serif";
  g.fillText("示例图片", 40, 90);
  g.font = "20px -apple-system, sans-serif";
  g.fillText("480 × 300 · 界面演示用", 40, 130);
  g.beginPath();
  g.arc(370, 210, 60, 0, Math.PI * 2);
  g.fillStyle = "rgba(255,255,255,.25)";
  g.fill();
  return canvas.toDataURL("image/png");
}

function enterDemo() {
  const imgURL = demoImageDataURL();
  const conv = {
    id: "demo",
    title: "演示对话",
    updatedAt: Date.now(),
    messages: [
      { role: "user", content: "帮我写一个 Python 快速排序，并解释一下原理" },
      {
        role: "assistant",
        reasoning:
          "用户想要一个快速排序的实现，并且需要解释原理。\n我应该给出带类型注解的简洁实现，然后用分治思想解释，最好附上复杂度分析表格。\n注意代码里加上注释，方便理解。",
        content:
          "好的，这是一个简洁的 **快速排序** 实现：\n\n```python\ndef quicksort(arr):\n    if len(arr) <= 1:\n        return arr\n    pivot = arr[len(arr) // 2]\n    left = [x for x in arr if x < pivot]\n    mid = [x for x in arr if x == pivot]\n    right = [x for x in arr if x > pivot]\n    return quicksort(left) + mid + quicksort(right)\n```\n\n## 原理\n\n快速排序基于**分治法**：\n\n1. 选一个基准值 `pivot`\n2. 把数组分成「小于基准」「等于基准」「大于基准」三部分\n3. 对左右两部分递归排序，再拼接\n\n## 复杂度\n\n| 场景 | 时间复杂度 |\n| --- | --- |\n| 平均 | O(n log n) |\n| 最坏（已排序数组） | O(n²) |\n| 空间 | O(log n) |\n\n> 实际工程中通常随机选基准，避免最坏情况。",
      },
      { role: "user", content: "这张图里的配色方案怎么样？", images: [{ name: "示例图片.png", dataURL: imgURL }] },
      {
        role: "assistant",
        reasoning: "用户给了一张渐变图，问配色。\n描述一下主色调并给出建议即可。",
        content:
          "这张图是**紫色 → 蓝色的对角渐变**，整体观感不错：\n\n- 主色 `#6e56cf`（紫）到 `#3d8bfd`（蓝），过渡自然\n- 白色文字对比度足够，可读性好\n- 建议：如果用于按钮，hover 时可以把渐变角度反转，增加灵动感",
      },
      { role: "user", content: "你好" },
      {
        role: "assistant",
        reasoning: "用户在打招呼，简短友好回应即可。",
        content: "你好！有什么可以帮你的吗？",
      },
    ],
  };
  state.conversations = [conv];
  state.currentId = "demo";
  state.lastUsage = { prompt: 1832, completion: 406 };
  // 演示：给第一个服务商塞几个模型（仅内存，不写存储），便于预览设置界面
  if (state.providers[0]) {
    state.providers[0].models = [
      { id: "qwen3.7-plus", ctx: 1048576, enabled: true, efforts: { low: true, medium: true, high: true, xhigh: true, max: false } },
      { id: "kimi-k3", ctx: 131072, enabled: true },
      { id: "deepseek-v4-pro-0813", ctx: 65536, enabled: false },
    ];
  }
  renderConversation(conv);
  renderHistory();
}

/* ---------------- 服务器端存储同步 ----------------
   数据源以服务器为准：任何浏览器打开都是同一份数据。
   localStorage / IndexedDB 作为本地缓存，保证秒开和离线可读。
   保存时先写本地缓存，再防抖推送到服务器；启动时按 updatedAt 拉新。 */

const LS_META = "cgpt.meta.v1";
let syncReady = false;   // 启动同步完成前不推送，避免本地旧数据覆盖服务器
let suppressPush = false; // 应用服务器数据时不回推
let pushTimer = null;

/** 全量写本地缓存（不触发推送） */
function persistAllLocal(updatedAt) {
  workspaceStorage.setItem(LS_CONVS, JSON.stringify(state.conversations.filter((c) => !c.ephemeral)));
  workspaceStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings));
  workspaceStorage.setItem(LS_PROVIDERS, JSON.stringify(state.providers));
  workspaceStorage.setItem(LS_MEMORY, JSON.stringify(state.memory));
  if (state.currentId && !currentConv()?.ephemeral) workspaceStorage.setItem("cgpt.currentId", state.currentId);
  else workspaceStorage.removeItem("cgpt.currentId");
  workspaceStorage.setItem(LS_META, JSON.stringify({ updatedAt: updatedAt ?? Date.now() }));
}

function applySyncedMemory(next) {
  if ((next.updatedAt || 0) !== (state.memory.updatedAt || 0) || state.memory.enabled !== next.enabled) memoryRevision++;
  Object.assign(state.memory, { files: {}, personal: [], personalDeleted: {} }, next);
  for (const legacyKey of ["facts", "summary", "summaryAt"]) {
    if (!Object.hasOwn(next, legacyKey)) delete state.memory[legacyKey];
  }
  if (next.personalClearedAt == null) delete state.memory.personalClearedAt;
  renderMemoryStatus();
  $("#set-memory").checked = !!state.memory.enabled;
  if (!$("#memory-modal").classList.contains("hidden")) {
    const active = document.activeElement;
    openMemoryModal();
    if (active?.isConnected) active.focus({ preventScroll: true });
  }
}

/** 记忆变更落盘 + 排队同步服务器 */
function saveMemory(personalOnly = false) {
  if (!personalOnly) {
    memoryRevision++;
    state.memory.updatedAt = Math.max(Date.now(), (state.memory.updatedAt || 0) + 1);
  }
  try {
    if (hasPersonalAccount()) {
      const cached = JSON.parse(workspaceStorage.getItem(LS_MEMORY) || "{}");
      const personal = mergePersonalNotes(cached, state.memory);
      if (personalOnly && (cached.updatedAt || 0) > (state.memory.updatedAt || 0)) Object.assign(state.memory, cached);
      Object.assign(state.memory, personal);
    }
    workspaceStorage.setItem(LS_MEMORY, JSON.stringify(state.memory));
    workspaceStorage.setItem("cgpt.pendingMemory", uid());
  } catch {}
  schedulePush();
}

function schedulePush() {
  if (!syncReady || suppressPush) return;
  workspaceStorage.setItem("cgpt.pendingPush", uid());
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushNow, 600);
}

async function collectPayload() {
  const images = {};
  try { Object.assign(images, await idb.getAll()); } catch {}
  return {
    updatedAt: Date.now(),
    settings: state.settings,
    providers: state.providers,
    conversations: state.conversations.filter((c) => !c.ephemeral),
    currentId: currentConv()?.ephemeral ? null : state.currentId,
    memory: state.memory, // 长期记忆（事实列表 + 摘要）
    images, // 图片 dataURL + 文件解析文本，统一带走
  };
}

let pushInFlight = false;
let pushQueued = false;
let lastAuthToastAt = 0; // 401 提示节流：避免每次推送都弹

function authSyncToast() {
  if (Date.now() - lastAuthToastAt < 15000) return;
  lastAuthToastAt = Date.now();
  toast("登录已过期，请重新登录后同步", 3000);
}

/** force=true：全量迁移（仅服务器为空时）；否则增量合并推送，只带脏图片，不再全量上传卡界面 */
async function pushNow(force = false) {
  if (!force && (!syncReady || suppressPush)) return; // 启动同步完成前不推送，避免本地旧数据覆盖服务器
  clearTimeout(pushTimer);
  pushTimer = null;
  if (pushInFlight) {
    pushQueued = true;
    return;
  }
  pushInFlight = true;
  const pending = Object.fromEntries(["Push", "Settings", "Providers", "Memory"].map((field) => {
    const k = "cgpt.pending" + field;
    return [k, workspaceStorage.getItem(k)];
  }));
  function acknowledge(result) {
    if (result?.memory && workspaceStorage.getItem("cgpt.pendingMemory") === pending["cgpt.pendingMemory"]) {
      applySyncedMemory(result.memory);
      workspaceStorage.setItem(LS_MEMORY, JSON.stringify(state.memory));
    }
    for (const [k, version] of Object.entries(pending)) {
      if (version && workspaceStorage.getItem(k) === version) workspaceStorage.removeItem(k);
    }
  }
  try {
    if (force) {
      const payload = await collectPayload();
      payload.mode = "merge";
      const res = await workspaceFetch("/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...accessHeaders() },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const result = await res.json();
        acknowledge(result);
        Object.keys(payload.images).forEach((id) => dirtyImages.delete(id));
        saveDirtyState();
        workspaceStorage.setItem(LS_META, JSON.stringify({ updatedAt: payload.updatedAt }));
      } else if (res.status === 401) {
        authSyncToast();
      }
      return;
    }
    // 增量：快照当前脏标记（飞行期间新产生的留给下一轮）
    const cached = (key, fallback) => JSON.parse(workspaceStorage.getItem(key) || "null") || fallback;
    const sentImages = [...dirtyImages];
    const sentDeletedImages = [...deletedImages];
    const sentDeletedConvs = [...deletedConvs];
    const images = {};
    for (const id of sentImages) {
      try {
        const v = await idb.get(id);
        if (v != null) images[id] = v;
      } catch {}
    }
    const payload = {
      mode: "merge",
      updatedAt: Date.now(),
      ...(pending["cgpt.pendingSettings"] ? { settings: cached(LS_SETTINGS, state.settings) } : {}),
      ...(pending["cgpt.pendingProviders"] ? { providers: cached(LS_PROVIDERS, state.providers) } : {}),
      ...(pending["cgpt.pendingMemory"] ? { memory: cached(LS_MEMORY, state.memory) } : {}),
      currentId: currentConv()?.ephemeral ? null : state.currentId,
      conversations: state.conversations.filter((c) => !c.ephemeral),
      images,
      deletedImages: sentDeletedImages,
      deletedConvs: sentDeletedConvs,
    };
    const res = await workspaceFetch("/api/store", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...accessHeaders() },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const j = await res.json();
      acknowledge(j);
      sentImages.forEach((id) => dirtyImages.delete(id));
      const delImgSet = new Set(sentDeletedImages);
      deletedImages = deletedImages.filter((x) => !delImgSet.has(x));
      const delConvSet = new Set(sentDeletedConvs.map((x) => x.id));
      deletedConvs = deletedConvs.filter((x) => !delConvSet.has(x.id));
      saveDirtyState();
      // 用服务器时钟的 updatedAt 做本地基准，避免两端时钟偏差导致重复全量拉取
      workspaceStorage.setItem(LS_META, JSON.stringify({ updatedAt: j?.updatedAt || payload.updatedAt }));
    } else if (res.status === 401) {
      authSyncToast();
    }
  } catch {} finally {
    pushInFlight = false;
    if (pushQueued) {
      pushQueued = false;
      schedulePush();
    }
  }
}

/** 启动时与服务器对齐：服务器空 → 本地有数据则迁移上传；服务器新 → 拉到本地（light 模式，图片按需补拉） */
async function syncFromServer() {
  const selectionAtStart = state.currentId;
  let remote = null;
  try {
    const res = await workspaceFetch("/api/store?light=1", { cache: "no-store", headers: accessHeaders(), signal: AbortSignal.timeout(12000) });
    if (res.status === 401) {
      // 凭证失效（访问码被改 / cookie 过期）→ 回到全屏门禁重新验证，验证通过自动继续
      return;
    }
    if (!res.ok) return;
    remote = await res.json();
  } catch { return; } // 离线/接口不可用：用本地缓存照常工作

  loadedWorkspace = true;
  historyStatus = "ready";
  const hasLocalData = !!workspaceStorage.getItem(LS_PROVIDERS) || !!workspaceStorage.getItem(LS_CONVS);
  if (!remote || !remote.updatedAt) {
    renderHistory();
    if (hasLocalData) await pushNow(true); // 一次性迁移：本地配置 → 服务器
    return;
  }

  const editingNewChat = !currentConv() && (pickedChatLocally || $("#input").value ||
    composerDraft.images.length || composerDraft.files.length);
  const draftSelection = editingNewChat ? [state.settings.activeProviderId, state.settings.activeModel] : null;
  suppressPush = true;
  try {
    const pins = mergeHistoryPins(remote.settings?.historyPins, state.settings.historyPins);
    if (remote.settings && !workspaceStorage.getItem("cgpt.pendingSettings")) Object.assign(state.settings, remote.settings);
    if (Object.keys(pins).length) state.settings.historyPins = pins;
    if (remote.memory && typeof remote.memory === "object") {
      if (!workspaceStorage.getItem("cgpt.pendingMemory")) applySyncedMemory(remote.memory);
      else {
        const cached = JSON.parse(workspaceStorage.getItem(LS_MEMORY) || "null");
        const local = cached && (cached.updatedAt || 0) >= (state.memory.updatedAt || 0) ? cached : state.memory;
        const base = (remote.memory.updatedAt || 0) > (local.updatedAt || 0) ? remote.memory : local;
        applySyncedMemory({ ...base, ...(hasPersonalAccount() ? mergePersonalNotes(local, remote.memory) : {}) });
      }
    }
    if (Array.isArray(remote.providers) && remote.providers.length && !workspaceStorage.getItem("cgpt.pendingProviders")) state.providers = remote.providers;
    if (Array.isArray(remote.conversations)) {
      state.conversations = mergeHistorySnapshot(state.conversations,remote,deletedConvs,historyLocks());
    }
    if (state.currentId === selectionAtStart && !currentConv() && !editingNewChat) state.currentId = remote.currentId || null;
    // 合并代码里新增的内置服务商（远程数据可能缺）
    BUILTIN_PROVIDERS.forEach((bp) => {
      if (!state.providers.some((p) => p.id === bp.id || (bp.baseURL && p.baseURL === bp.baseURL))) {
        state.providers.push({ ...bp });
      }
    });
    runProviderMigrations(); // 远端数据可能带着旧配置，覆盖后再修一遍
    purgeProbeCaches(); // 远端来的旧数据可能还带着 effort / 图片能力配置，一并清掉
    // 墓碑在远端覆盖后重新生效：老浏览器同步上来的数据可能还带着已删除的内置服务商
    const buried = new Set(state.settings.deletedProviders || []);
    if (buried.size) {
      const kept = state.providers.filter((p) => !buried.has(p.id));
      if (kept.length !== state.providers.length) state.providers = kept;
    }
    migrateMemory(); // 远端来的旧版记忆同样升级为文件结构
    const selected = currentConv();
    if (selected) restoreModelSelection(selected.providerId, selected.model);
    else if (draftSelection) restoreModelSelection(...draftSelection);
    persistAllLocal(remote.updatedAt);
    applyTheme();
    // 后台同步完成：把新数据落到界面上
    renderHistory();
    renderConversation(currentConv());
    renderModelBtn();
    renderEffortBtn();
  } finally {
    suppressPush = false;
  }
  // 图片按需补拉：只下载本地缺的（不阻塞首屏）
  if (Array.isArray(remote.imageIds) && remote.imageIds.length) fillMissingImages(remote.imageIds);
}

/** 对比服务器图片清单，分批补拉本地缺失的图片/附件文本 */
async function fillMissingImages(ids) {
  try {
    const have = new Set(await idb.getAllKeys()); // 一次事务拿全 key，不用逐条 get
    const missing = ids.filter((id) => !have.has(id));
    for (let i = 0; i < missing.length; i += 15) {
      const batch = missing.slice(i, i + 15);
      try {
        const res = await workspaceFetch(`/api/store?images=${batch.map(encodeURIComponent).join(",")}`, { cache: "no-store", headers: accessHeaders() });
        if (res.ok) {
          const j = await res.json();
          if (j.images) queueIdbFill(j.images); // 分批写 idb（track=false，不回传）
        }
      } catch {}
    }
  } catch {}
}

/** 首屏加载框：本地没有可展示内容时挡住「只有框架的白屏期」，按阶段更新进度文字 */
let bootLoadingTimer;
function showBootLoading(text) {
  clearTimeout(bootLoadingTimer);
  setBootLoadingText(text);
  bootLoadingTimer = setTimeout(() => $("#boot-loading").classList.remove("hidden"), 180);
}
function setBootLoadingText(text) {
  if (text) $("#boot-loading-text").textContent = text;
}
function hideBootLoading() {
  clearTimeout(bootLoadingTimer);
  $("#boot-loading").classList.add("hidden");
}

/** 后台初始化：同步 → 配置 → 模型列表，完成一项补一项；本地无内容可展示时亮加载框 */
async function initRemote() {
  const conv0 = currentConv();
  if (!conv0 || !conv0.messages.length) showBootLoading("正在连接服务器…");
  try {
    // 先拉公开配置（needCode / 默认模型），决定要不要亮门禁
    try {
      const res = await fetch("/api/config");
      if (res.ok) state.serverConfig = await res.json();
    } catch {}
    setBootLoadingText("正在同步对话…");
    await (async () => {
      await syncFromServer();
      syncReady = true;
      if (!loadedWorkspace) {
        historyStatus = "failed";
        renderHistory();
      }
      if (refreshQueued) { refreshQueued = false; scheduleHistoryRefresh(); }
      if (workspaceStorage.getItem("cgpt.pendingPush") || workspaceStorage.getItem("cgpt.pendingMemory")) schedulePush();
    })();
    setBootLoadingText("正在加载模型列表…");
    try {
      await autoLoadModels(); // 服务器默认服务商：确保默认模型一定出现在列表里
      ensureActiveListed();
    } catch {}
    renderModelBtn();
    renderEffortBtn();
    updateCtxUsage();
    setBootLoadingText("正在恢复未完成的回复…");
    await reattachServerRuns(); // 服务器上还在跑的生成挂回界面（关浏览器期间完成的已在 store 里）
    sweepPendingJobs(); // 补做关浏览器期间漏掉的标题生成/记忆提炼
  } finally {
    hideBootLoading(); // 成功/失败/离线都收尾，绝不留一个转个不停的框
  }
}

/** 图片/附件分批写入 IndexedDB（每批让出主线程，避免大量 dataURL 卡页面） */
function queueIdbFill(images) {
  const entries = Object.entries(images);
  let i = 0;
  const step = async () => {
    const t0 = performance.now();
    while (i < entries.length && performance.now() - t0 < 12) {
      const [k, v] = entries[i++];
      try { await idb.put(k, v, false); } catch {} // 来自服务器的数据不回传
    }
    if (i < entries.length) setTimeout(step, 30);
  };
  setTimeout(step, 60);
}

/* ---------------- 启动 ---------------- */

async function boot() {
  if (!await initializeIdentity()) return;
  // No conversation payload is passed between tabs. Always reread from the
  // authenticated account, even when a storage event is the wake-up signal.
  const historyKeys = new Set([LS_CONVS,LS_META,LS_DEL_CONVS].map(key => workspaceStorage.key(key)));
  window.addEventListener("storage", event => {
    if (historyKeys.has(event.key)) scheduleHistoryRefresh();
  });
  window.addEventListener("focus", scheduleHistoryRefresh);
  window.addEventListener("storage", event => {
    if (event.key !== workspaceStorage.key(LS_SETTINGS) || !event.newValue) return;
    try {
      const incoming = JSON.parse(event.newValue).historyPins;
      if (incoming) {
        const pins = mergeHistoryPins(state.settings.historyPins, incoming);
        if (JSON.stringify(pins) !== JSON.stringify(state.settings.historyPins)) { state.settings.historyPins = pins; renderHistory(); }
      }
    } catch {}
  });
  window.addEventListener("workspace-cache-unavailable", () => {
    toast("浏览器缓存不可用。在线时仍会同步，离线修改请在关闭前联网。", 4000);
  });
  for (const id of JSON.parse(workspaceStorage.getItem(LS_DIRTY_IMGS) || "[]")) dirtyImages.add(id);
  deletedImages = JSON.parse(workspaceStorage.getItem(LS_DEL_IMGS) || "[]");
  deletedConvs = JSON.parse(workspaceStorage.getItem(LS_DEL_CONVS) || "[]");
  window.addEventListener("storage", (e) => {
    if (e.key !== workspaceStorage.key(LS_MEMORY) || !e.newValue) return;
    try {
      const latest = JSON.parse(e.newValue);
      const base = (latest.updatedAt || 0) >= (state.memory.updatedAt || 0) ? latest : state.memory;
      applySyncedMemory({ ...base, ...mergePersonalNotes(state.memory, latest) });
    } catch {}
  });
  mountAccountSettings({
    beforeChange: async () => {
      flushDirtyState();
      if (workspaceStorage.getItem("cgpt.pendingPush")) await pushNow();
    },
  });
  loadAll();
  try {
    await idb.open();
  } catch {
    console.warn("IndexedDB 不可用，图片将无法持久化");
  }
  applyTheme();
  state.currentId = workspaceStorage.getItem("cgpt.currentId");
  const selected = currentConv();
  if (selected) restoreModelSelection(selected.providerId, selected.model);

  const closed = window.innerWidth <= 768 ? true : !!state.settings.sidebarClosed;
  setSidebar(closed, false);
  matchMedia("(max-width: 768px)").addEventListener("change", ({matches}) => {
    setSidebar(matches || !!state.settings.sidebarClosed, false);
  });
  bindThreadScroll();

  // 先用本地缓存秒开首屏；服务器同步 / 配置 / 模型列表全部后台进行
  renderModelBtn();
  renderEffortBtn();

  const params = new URLSearchParams(location.search);
  if (params.get("demo")) {
    enterDemo();
  } else {
    renderConversation(currentConv());
    renderHistory();
  }
  document.documentElement.classList.remove("checking-session");
  if (params.get("modal") === "settings") openSettings();
  if (params.get("menu") === "model") {
    renderModelMenu();
    setSurfaceOpen($("#model-menu"), true);
    $("#model-btn").setAttribute("aria-expanded", "true");
  }
  if (params.get("menu") === "effort") openEffortMenu();
  if (params.get("pform") === "1") {
    openSettings();
    openProviderForm(null);
  }
  if (params.get("pform") === "edit") {
    openSettings();
    openProviderForm(state.providers[0] || null);
  }
  if (params.get("draft") === "1") {
    // 演示：草稿箱里预置一张图片
    composerDraft.images = [{ id: "demo-draft", name: "示例图片.png", dataURL: demoImageDataURL() }];
    renderAttachStrip();
    $("#input").value = "这张图里的配色方案怎么样？";
    autosize();
    updateSendBtn();
    updateCtxUsage($("#input").value);
  }

  // 后台初始化：先同步服务器数据（有更新会自重渲染），再拉配置和模型列表
  initRemote();

  /* ---- 事件绑定 ---- */

  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage();
  });

  const ta = $("#input");
  let composing = false;
  ta.addEventListener("compositionstart", () => (composing = true));
  ta.addEventListener("compositionend", () => (composing = false));
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !composing) {
      e.preventDefault();
      // 斜杆菜单开着时，回车 = 选中功能而不是发送
      if (!$("#slash-menu").classList.contains("hidden")) {
        applySlashCommand(SLASH_COMMANDS[0].id);
        return;
      }
      sendMessage();
    }
    if (e.key === "Escape") hideSlashMenu();
    // 敲 / 时：只有在行首或空格/换行后才视为功能菜单触发，避免 "1/2"、"2026/08/26" 误弹
    if (e.key === "/" && !composing) {
      const pos = ta.selectionStart;
      const prev = pos > 0 ? ta.value[pos - 1] : "";
      state.slashTriggerAt = pos === 0 || /\s/.test(prev) ? pos : null;
    }
  });
  ta.addEventListener("input", () => {
    saveDraftText(composerDraft, ta.value);
    autosize();
    updateSendBtn();
    updateCtxUsage(ta.value);
    // 刚敲入 / → 弹菜单；菜单打开后再动内容（继续打字/删除）→ 关菜单
    if (state.slashTriggerAt != null && ta.value[state.slashTriggerAt] === "/") {
      if (state.slashValue === null) {
        renderSlashMenu();
        setSurfaceOpen($("#slash-menu"), true);
        state.slashValue = ta.value;
      } else if (ta.value !== state.slashValue) {
        hideSlashMenu();
      }
    } else if (state.slashTriggerAt != null) {
      hideSlashMenu();
    }
  });
  // 点菜单以外的任何地方（上传按钮、发送按钮、空白处）都关掉菜单，避免它悬着拦截回车
  document.addEventListener("click", (e) => {
    const menu = $("#slash-menu");
    if (menu.classList.contains("hidden")) return;
    if (menu.contains(e.target) || e.target === ta) return;
    hideSlashMenu();
  });

  // 粘贴（图片 + 文件）
  ta.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) {
      e.preventDefault();
      addDraftFiles(files);
    }
  });

  // 上传按钮 & 文件选择
  $("#btn-attach").addEventListener("click", () => $("#file-input").click());
  $("#file-input").addEventListener("change", (e) => {
    addDraftFiles([...e.target.files]);
    e.target.value = "";
  });

  // 拖拽文件上传：整个浏览器窗口都是投放区，不必对准输入框。
  // 只在拖的确实是文件时接管（拖服务商卡片排序带的是 text/plain，不能被这里吃掉）。
  const composer = $("#composer");
  const dropOverlay = $("#drop-overlay");
  // dragenter/dragleave 在经过每个子元素时都会成对触发，靠计数器判断是不是真的离开窗口
  let dragDepth = 0;

  const isFileDrag = (e) => {
    const t = e.dataTransfer?.types;
    if (!t) return false;
    return Array.prototype.includes.call(t, "Files");
  };

  const showDrop = (on) => {
    dropOverlay.classList.toggle("hidden", !on);
    composer.classList.toggle("dragover", on);
  };

  window.addEventListener("dragenter", (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth++;
    showDrop(true);
  });

  window.addEventListener("dragover", (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault(); // 不拦截默认行为的话浏览器会直接打开文件
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    if (dragDepth === 0) dragDepth = 1; // 从窗口外直接掠过时补上状态
    showDrop(true);
  });

  window.addEventListener("dragleave", (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) showDrop(false);
  });

  window.addEventListener("drop", (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth = 0;
    showDrop(false);
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) addDraftFiles(files);
  });

  // 拖到窗口外松手 / 按 Esc 取消：保证遮罩不会卡住
  window.addEventListener("dragend", () => { dragDepth = 0; showDrop(false); });
  window.addEventListener("blur", () => { dragDepth = 0; showDrop(false); });

  // 灯箱关闭 / 灯箱下载
  $("#lightbox").addEventListener("click", () => setSurfaceOpen($("#lightbox"), false));
  $("#lightbox-dl").innerHTML = ICONS.download;
  $("#lightbox-dl").addEventListener("click", (e) => {
    e.stopPropagation(); // 不触发关闭
    downloadDataURL($("#lightbox-img").src, lightboxName);
  });

  $("#btn-stop").addEventListener("click", stopGeneration);
  $("#btn-new-chat").addEventListener("click", newChat);
  $("#btn-new-chat-top").addEventListener("click", newChat);
  $("#btn-incognito").addEventListener("click", toggleIncognito);

  $("#btn-close-sidebar").addEventListener("click", () => setSidebar(true));
  $("#btn-open-sidebar").addEventListener("click", () => setSidebar(false));
  $("#backdrop").addEventListener("click", () => setSidebar(true));

  $("#nav-memory").hidden = !hasPersonalAccount();
  $("#nav-memory").addEventListener("click", openMemoryModal);
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
  $("#search-shortcut").textContent = mod;
  $("#search-input").title = "搜索对话（" + mod + "）";
  document.addEventListener("keydown", (event) => {
    if (document.querySelector("dialog[open]")) return;
    const modal = document.querySelector("#memory-modal:not(.hidden)") || document.querySelector("#settings-modal:not(.hidden)");
    if (!modal) {
      if (!event.isComposing && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey &&
          event.key.toLowerCase() === "k" && $("#lightbox").classList.contains("hidden")) {
        event.preventDefault(); closeModelMenu(); closeEffortMenu(); openHistoryActions?.close(false);
        if ($("#sidebar").inert) setSidebar(false);
        $("#search-input").focus({preventScroll:true}); $("#search-input").select();
        return;
      }
      if (event.key === "Escape") {
        closeModelMenu();
        closeEffortMenu(!$("#effort-menu").classList.contains("hidden"));
        setSurfaceOpen($("#lightbox"), false);
      }
      return;
    }
    if (event.key === "Escape") {
      modal.querySelector(".modal-head button").click();
      event.preventDefault();
    } else if (event.key === "Tab") {
      const controls = [...modal.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']")]
        .filter(el => el.getClientRects().length && getComputedStyle(el).visibility === "visible");
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });
  $("#nav-gallery").addEventListener("click", async () => {
    try {
      const {openGallery} = await import("/assets/figure-gallery.js?v=20261230a");
      openGallery({
        conversations:state.conversations,
        goTo(item) {
          const conv = state.conversations.find(c => c.id === item.convId && !c.ephemeral);
          const message = conv?.messages?.[item.index];
          if (message?.role !== "assistant" || message.content !== item.raw) {
            toast("这张图所在的回复已经更新，请重新打开图示库");
            return;
          }
          switchConversation(item.convId, item.index);
          const row = [...$("#thread").querySelectorAll(".msg")].find(el => el._msg === message);
          if (!row) return;
          const focus = () => {
            const target = row.querySelector('[data-drawing-index="' + item.position + '"]');
            if (!target?.isConnected || row.querySelector(".figure-pending")) return false;
            focusHistoryMessage(target);
            target.querySelector(".figure-expand")?.focus({preventScroll:true});
            return true;
          };
          // An older reply can contain several pictures loaded by different renderers.
          requestAnimationFrame(() => {
            if (!row.isConnected || focus()) return;
            const observer = new MutationObserver(() => {
              if (focus() || !row.isConnected) {observer.disconnect();clearTimeout(expire);}
            });
            const expire = setTimeout(() => observer.disconnect(), 5000);
            observer.observe(row, {childList:true,subtree:true});
          });
        },
      });
    } catch { toast("暂时无法打开图示库，请刷新重试"); }
  });
  $("#refresh-history").addEventListener("click", () => refreshHistory(true));
  $("#search-input").addEventListener("keydown", (event) => {
    if (!event.isComposing && event.key === "Escape") {
      event.preventDefault();
      clearHistoryFilters();
    }
  });
  $("#ctx-usage").addEventListener("click", () => showBudget());
  $("#budget-notice button").addEventListener("click", () => showBudget());
  $("#filter-files").addEventListener("click", (event) => {
    const button = event.currentTarget;
    button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
    $("#history").scrollTop = 0;
    renderHistory();
  });
  $("#search-input").addEventListener("input", (e) => {
    $("#history").scrollTop = 0;
    state.filter = e.target.value;
    renderHistory();
  });

  $("#model-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const menu = $("#model-menu");
    if (menu.classList.contains("hidden")) {
      renderModelMenu();
      setSurfaceOpen(menu, true);
      $("#model-btn").setAttribute("aria-expanded", "true");
      // 选中项滚动到可视区域
      requestAnimationFrame(() => {
        menu.querySelector(".menu-item.selected")?.scrollIntoView({ block: "center" });
      });
    } else {
      closeModelMenu();
    }
  });

  $("#effort-btn").addEventListener("click", event => {
    event.stopPropagation();
    if ($("#effort-menu").classList.contains("hidden")) openEffortMenu();
    else closeEffortMenu(true);
  });
  $("#effort-btn").addEventListener("keydown", event => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openEffortMenu();
    }
  });
  $("#effort-menu").addEventListener("keydown", event => {
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    const positions = { ArrowDown: (index + 1) % buttons.length, ArrowUp: (index + buttons.length - 1) % buttons.length,
      Home: 0, End: buttons.length - 1 };
    if (Object.hasOwn(positions, event.key)) {
      event.preventDefault();
      buttons[positions[event.key]].focus();
    } else if (event.key === "Tab") closeEffortMenu(true);
  });

  document.addEventListener("click", (e) => {
    if (!$(".model-wrap").contains(e.target)) closeModelMenu();
    if (!$(".effort-wrap").contains(e.target)) closeEffortMenu();
  });

  $("#btn-settings").addEventListener("click", () => openSettings());
  $("#btn-close-settings").addEventListener("click", closeSettings);
  $("#settings-modal").addEventListener("click", (e) => {
    if (e.target === $("#settings-modal")) closeSettings();
  });

  bindSettingsEvents();

  window.addEventListener("online", resumeChatConnection);
  window.addEventListener("offline", updateSendBtn);

  window.addEventListener("online", () => {
    if (workspaceStorage.getItem("cgpt.pendingPush") || workspaceStorage.getItem("cgpt.pendingMemory")) schedulePush();
  });
  // 页面切后台/关闭前，把待推送的改动补发到服务器
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && pushTimer) pushNow();
    if (document.visibilityState === "visible") resumeChatConnection();
  });

  // 公式点击复制 + 代码块复制（事件委托）
  document.addEventListener("click", (e) => {
    const eq = e.target.closest("[data-tex]");
    if (eq) {
      copyText(eq.dataset.tex).then(() => toast("已复制 LaTeX 源码"));
      return;
    }
    const codeCopy = e.target.closest(".codeblock-copy");
    if (codeCopy) {
      copyText(codeCopy.dataset.code || "").then(() => {
        codeCopy.querySelector("span").textContent = "已复制";
        setTimeout(() => (codeCopy.querySelector("span").textContent = "复制代码"), 1500);
      });
    }
  });

  // 用户消息双击进入编辑（用行上的消息引用定位，分页渲染后依然准确）
  $("#thread").addEventListener("dblclick", (e) => {
    const row = e.target.closest(".msg-user");
    if (!row) return;
    const conv = currentConv();
    if (!conv) return;
    const msg = row._msg;
    if (msg && msg.role === "user") {
      enableEdit(row, row.querySelector(".bubble"), msg, conv);
    }
  });
}

document.addEventListener("DOMContentLoaded", boot);
