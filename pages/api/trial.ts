import { trialProvider } from "../../app/api/managed-providers";
import type { NextApiRequest, NextApiResponse } from "next";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import ipaddr from "ipaddr.js";
import { withStoreLock, uniqueTmp } from "../../app/api/storelock";
import { getServerSideConfig } from "../../app/config/server";
import { resolveReasoningConfig } from "../../app/api/ccswitch/reasoning";
import { teachingCompletion } from "../../app/api/teaching-completion";
import {
  appendReasoning,
  finishReasoning,
  savedReasoning,
  type DisplayState,
  type ReasoningKind,
} from "../../app/api/reasoning-display";
import type { SearchTrace } from "../../app/api/web-research";
import { figureGuide, compactHistory, wantsArtwork } from "../../public/assets/figure-spec.mjs";

const limit = 3;
const day = 86_400_000;
const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
const file = path.join(dir, "trials.json");
type Turn = {
  id: string;
  question: string;
  answer: string;
  search?: SearchTrace;
  at: number;
  reasoning?: string;
  reasoningKind?: ReasoningKind;
  reasoningMs?: number;
};
type Pending = { id: string; at: number; search?: SearchTrace; question?: string };
type Trial = { created: number; network: string; turns: Turn[]; pending?: Pending };
type Ledger = { salt: string; sessions: Record<string, Trial> };
class TrialError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const { lock } = require("proper-lockfile") as {
  lock: (file: string, options: object) => Promise<() => Promise<void>>;
};
async function readLedger(): Promise<Ledger> {
  let ledger: Ledger;
  try {
    ledger = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (err: any) {
    if (err.code !== "ENOENT") throw err;
    ledger = { salt: randomBytes(32).toString("hex"), sessions: {} };
  }
  const now = Date.now();
  for (const [key, trial] of Object.entries(ledger.sessions)) {
    if (trial.created < now - 30 * day) delete ledger.sessions[key];
    else if (trial.pending && trial.pending.at < now - 120_000) delete trial.pending;
  }
  return ledger;
}
function edit<T>(update: (ledger: Ledger) => T) {
  return withStoreLock(async () => {
    await fs.mkdir(dir, { recursive: true });
    const release = await lock(file, {
      realpath: false,
      retries: { retries: 14, minTimeout: 20, maxTimeout: 400 },
    });
    try {
      const ledger = await readLedger();
      const result = update(ledger);
      const tmp = uniqueTmp(file);
      await fs.writeFile(tmp, JSON.stringify(ledger), { mode: 0o600 });
      await fs.rename(tmp, file);
      return result;
    } finally {
      await release();
    }
  }, file);
}
function clientAddress(req: NextApiRequest) {
  const normalize = (value: string) => (ipaddr.isValid(value) ? ipaddr.process(value).toString() : "");
  let peer = normalize(req.socket.remoteAddress || "");
  const proxies = (process.env.AICHAT_TRUSTED_PROXY_IPS || "")
    .split(",")
    .map((ip) => normalize(ip.trim()))
    .filter(Boolean);
  const forwarded = String(req.headers["x-forwarded-for"] || "")
    .split(",")
    .reverse();
  for (const previous of forwarded) {
    if (!proxies.includes(peer)) break;
    peer = normalize(previous.trim());
  }
  return peer || "unknown";
}
function state(trial: Trial) {
  return {
    started: true,
    ...(trial.pending?.search ? { pendingSearch: trial.pending.search } : {}),
    ...(trial.pending?.question ? { pendingQuestion: trial.pending.question } : {}),
    remaining: limit - trial.turns.length - Number(Boolean(trial.pending)),
    busy: Boolean(trial.pending),
    turns: trial.turns.map(
      ({ id, question, answer, search, reasoning, reasoningKind, reasoningMs }) => ({
        id,
        question,
        answer,
        ...(reasoning ? { reasoning, reasoningKind, reasoningMs } : {}),
        ...(search ? { search } : {}),
      }),
    ),
  };
}

async function reply(
  turns: Turn[],
  question: string,
  onSearch: (trace: SearchTrace) => void,
  onText?: (chunk: string) => void,
  onReasoning?: (chunk: string, kind: ReasoningKind) => void,
) {
  const config = getServerSideConfig();
  const managed = await trialProvider();
  const model = managed?.model || process.env.TRIAL_MODEL || config.defaultModel;
  const key = managed?.apiKey || config.apiKey;
  if (!model || !key) throw new TrialError(503, "试用模型尚未配置，请联系管理员");
  const base = (managed?.baseURL || config.baseUrl || "https://api.openai.com")
    .replace(/\/+$/, "")
    .replace(/\/v1$/, "");
  const messages = compactHistory([
    ...turns.flatMap((t) => [
      { role: "user", content: t.question },
      { role: "assistant", content: t.answer, search: t.search },
    ]),
    { role: "user", content: question },
  ]).map(({ role, content }: { role: string; content: string }) => ({ role, content }));
  const drawing =
    wantsArtwork(question) || messages.some((m: { content: string }) => /<svg\b/i.test(m.content));
  const display: DisplayState = { reasoning: "" };
  try {
    const result = await teachingCompletion({
      type: "openai",
      url: base + "/v1/chat/completions",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      signal: AbortSignal.timeout(90_000),
      maxText: 64000,
      onText: (chunk) => {
        finishReasoning(display);
        onText?.(chunk);
      },
      onSearch: (trace) => {
        finishReasoning(display);
        onSearch(trace);
      },
      onReasoning: (chunk, kind) => {
        const added = appendReasoning(display, chunk, kind);
        if (added) onReasoning?.(added, kind);
      },
      body: {
        model,
        messages: [{ role: "system", content: figureGuide(messages) }, ...messages],
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: drawing ? 4096 : 1200,
        ...(new URL(base).hostname === "api.deepseek.com"
          ? { thinking: { type: "enabled" } }
          : resolveReasoningConfig("", base, model).thinkingParam === "enable_thinking"
            ? { enable_thinking: true }
            : {}),
      },
    });
    if (!result.text.trim()) throw new Error("empty response");
    // The stream already has a hard size cap. Never slice off the final SVG tag on reload.
    finishReasoning(display);
    return { answer: result.text.trim(), search: result.search, ...savedReasoning(display) };
  } catch {
    throw new TrialError(502, "模型暂时无法回复，本轮未扣次数");
  }
}

export default async function handle(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Vary", "Cookie");
  if (!["GET", "POST"].includes(req.method || "")) {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }
  if (req.method === "POST") {
    let originHost: string | undefined;
    try {
      if (req.headers.origin) originHost = new URL(req.headers.origin).host;
    } catch {
      return res.status(403).end();
    }
    if (
      req.headers["sec-fetch-site"] === "cross-site" ||
      (originHost && originHost !== req.headers.host)
    )
      return res.status(403).end();
    if (req.headers["content-type"]?.split(";")[0] !== "application/json") return res.status(415).end();
  }
  const raw = req.cookies.aichat_trial || "";
  const prior = /^[0-9a-f]{64}$/.test(raw) ? createHash("sha256").update(raw).digest("hex") : "";
  if (!prior && req.method === "GET") return res.json({ started: false });
  const addr = clientAddress(req);
  const net = (ledger: Ledger) => createHmac("sha256", ledger.salt).update(addr).digest("hex");
  try {
    if (req.method === "GET") {
      const trial = (await readLedger()).sessions[prior];
      return res.json(trial ? state(trial) : { started: false });
    }
    if (req.body?.action === "start") {
      const token = randomBytes(32).toString("hex");
      const key = createHash("sha256").update(token).digest("hex");
      const snapshot = await edit((ledger) => {
        const network = net(ledger);
        if (prior && ledger.sessions[prior])
          return { data: state(ledger.sessions[prior]), fresh: false };
        const recent = Object.values(ledger.sessions).filter(
          (s) => s.network === network && s.created > Date.now() - day,
        );
        if (recent.length >= 12) throw new TrialError(429, "今天的试用申请过多，请登录继续");
        if (Object.keys(ledger.sessions).length >= 2048)
          throw new TrialError(503, "试用人数较多，请稍后重试或登录");
        const trial: Trial = { created: Date.now(), network, turns: [] };
        ledger.sessions[key] = trial;
        return { data: state(trial), fresh: true };
      });
      if (snapshot.fresh) {
        const https =
          (req.socket as { encrypted?: boolean }).encrypted ||
          req.headers["x-forwarded-proto"] === "https";
        res.setHeader(
          "Set-Cookie",
          "aichat_trial=" +
            token +
            "; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000" +
            (https ? "; Secure" : ""),
        );
      }
      return res.json(snapshot.data);
    }
    if (!prior) throw new TrialError(401, "请先开始试用");
    const { id, message } = req.body || {};
    if (
      req.body?.action !== "send" ||
      typeof id !== "string" ||
      !/^[\w-]{12,80}$/.test(id) ||
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 2000
    )
      throw new TrialError(400, "请输入 1 至 2000 个字符");
    const question = message.trim();
    const reservation = await edit((ledger) => {
      const trial = ledger.sessions[prior];
      if (!trial) throw new TrialError(401, "试用已过期");
      const existing = trial.turns.find((t) => t.id === id);
      if (existing) {
        if (existing.question !== question) throw new TrialError(409, "这次消息编号已使用，请重试");
        return { done: state(trial), turns: [] };
      }
      if (trial.pending) throw new TrialError(409, "上一条消息正在回复，请稍候");
      if (trial.turns.length >= limit) throw new TrialError(429, "三轮试用已用完，请登录继续");
      trial.pending = { id, question, at: Date.now() };
      return { done: null, turns: trial.turns };
    });
    if (reservation.done) return res.json(reservation.done);
    // Stream to the initiating browser, while refreshes and older clients use the durable ledger.
    const streaming = req.headers.accept === "application/x-ndjson";
    function emit(frame: object) {
      if (streaming && !res.destroyed && !res.writableEnded) res.write(JSON.stringify(frame) + "\n");
    }
    if (streaming) {
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
    }
    let latest: SearchTrace | undefined;
    let saving: Promise<void> | undefined;
    function progress(trace: SearchTrace) {
      emit({ search: trace });
      latest = trace;
      if (saving) return;
      saving = (async () => {
        while (latest) {
          const update = latest;
          latest = undefined;
          await edit((ledger) => {
            const pending = ledger.sessions[prior]?.pending;
            if (pending && pending.id === id) pending.search = update;
          });
        }
      })()
        .catch(() => {})
        .finally(() => {
          saving = undefined;
        });
    }
    try {
      const result = await reply(
        reservation.turns,
        question,
        progress,
        streaming ? (chunk) => emit({ delta: chunk }) : undefined,
        streaming ? (chunk, kind) => emit({ reasoningDelta: chunk, reasoningKind: kind }) : undefined,
      );
      await saving;
      const snapshot = await edit((ledger) => {
        const trial = ledger.sessions[prior];
        if (!trial || trial.pending?.id !== id) throw new TrialError(409, "试用状态已更新，请刷新");
        trial.turns.push({ id, at: trial.pending.at, question, ...result });
        delete trial.pending;
        return state(trial);
      });
      if (streaming) {
        emit({ done: snapshot });
        res.end();
        return;
      }
      return res.json(snapshot);
    } catch (err) {
      await edit((ledger) => {
        const trial = ledger.sessions[prior];
        if (trial?.pending?.id === id) delete trial.pending;
      });
      throw err;
    }
  } catch (err) {
    const error = err instanceof TrialError ? err.message : "暂时无法完成试用，请重试";
    if (res.headersSent) {
      if (!res.destroyed && !res.writableEnded) res.end(JSON.stringify({ error }) + "\n");
      return;
    }
    return res.status(err instanceof TrialError ? err.status : 502).json({ error });
  }
}
export const config = { api: { bodyParser: { sizeLimit: "12kb" } } };
