import { showReasoning } from "./response-notes.js?v=20261230b";
import { moveLayout, revealContent } from "./motion.js?v=20261230a";
const el = (id) => document.getElementById(id);
const form = el("entry-form");
let register = false,
  inviteRequired = false,
  trialState = null,
  pending = false,
  retry = null;
function errorAt(id, message = "") {
  el(id).textContent = message;
  el(id).hidden = !message;
}
async function api(path, body, headers = {}) {
  const res = await fetch(
    "/api/" + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body),
        },
  );
  const data = await res.json();
  if (!res.ok)
    throw Object.assign(new Error(data.error || "请求失败，请重试"), { needCode: data.needCode });
  return data;
}
function mode(next) {
  const changed = register !== next;
  const update = () => {
    register = next;
    el("entry-title").textContent = next ? "创建账号" : "登录账号";
    document.title = el("entry-title").textContent + " · AIChat";
    el("account-prompt").textContent = next ? "已有账号？" : "还没有账号？";
    el("switch-mode").textContent = next ? "去登录" : "创建账号";
    el("submit-auth").textContent = next ? "创建账号" : "登录";
    el("password").autocomplete = next ? "new-password" : "current-password";
    el("password").minLength = next ? 8 : 1;
    el("password").placeholder = next ? "至少 8 个字符" : "";
    el("invite-field").hidden = !(next && inviteRequired);
    el("invite").required = !el("invite-field").hidden;
    errorAt("entry-error");
  };
  if (changed || el("invite-field").hidden === Boolean(next && inviteRequired)) {
    moveLayout([el("entry").querySelector(".entry-panel")], update);
    if (changed) revealContent(el("entry-title"));
  } else update();
}
el("switch-mode").onclick = () => {
  mode(!register);
  el("username").focus();
};
form.onsubmit = async (event) => {
  event.preventDefault();
  errorAt("entry-error");
  el("submit-auth").disabled = el("switch-mode").disabled = true;
  try {
    const invite = register && el("invite").value.trim();
    const data = await api(
      "account",
      {
        action: register ? "register" : "login",
        username: el("username").value.trim(),
        password: el("password").value,
      },
      invite ? { Authorization: "Bearer nk-" + invite } : {},
    );
    if (!data.account) throw new Error("登录未完成，请重试");
    location.replace("/chat");
  } catch (err) {
    if (register && err.needCode) {
      inviteRequired = true;
      mode(true);
      el("invite").focus();
    }
    errorAt("entry-error", err.message);
  } finally {
    el("submit-auth").disabled = el("switch-mode").disabled = false;
  }
};
function line(text, style) {
  const p = document.createElement("p");
  p.className = style;
  p.textContent = text;
  return p;
}
let trialModules;
function trialRow(question) {
  const row = document.createElement("div");
  const answer = document.createElement("div");
  answer.className = "trial-answer";
  const content = document.createElement("div");
  content.className = "trial-prose md";
  answer.append(content);
  row.append(line(question, "turn question"), answer);
  return row;
}

function trialRenderer() {
  if (!trialModules) {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/assets/vendor/katex.min.css";
    const script = document.createElement("script");
    script.src = "/assets/vendor/katex.min.js";
    const math = new Promise((resolve) => {
      script.onload = script.onerror = resolve;
    });
    document.head.append(css, script);
    trialModules = Promise.all([
      import("./answer-view.js?v=20261230a"),
      import("./answer-markdown.js?v=20261230a"),
      math,
    ]).then(([view, { renderMarkdown }]) => ({ ...view, markdown: renderMarkdown }));
  }
  return trialModules;
}

async function renderTrialAnswer(node, item, fresh) {
  const content = node.querySelector(".trial-prose");
  const hadText = content.hasChildNodes();
  showReasoning(node, content, item, {expanded:fresh});
  try {
    const view = await trialRenderer();
    view.renderAnswer(content, item.answer, view.markdown, {
      search: item.search,
      phillipsPrompt: view.asksForPhillips([{ role: "user", content: item.question }]),
    });
    view.replaceSearch(node, content, item.search);
  } catch {
    content.textContent = /<svg\b|(?:\x60{3}|~~~)\s*(?:svg|figure|plot)\b/i.test(item.answer)
      ? "图文内容加载失败，请刷新页面。"
      : item.answer;
  }
  if (fresh && !hadText && node.isConnected && !content.querySelector(".answer-figure"))
    revealContent(content);
}

async function sendTrial(body, version) {
  const res = await fetch("/api/trial", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify(body),
  });
  if (!res.headers.get("content-type")?.includes("application/x-ndjson")) {
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || "暂时无法回复，请重试");
    return result;
  }
  const view = await trialRenderer();
  const answer = el("turns").querySelector(".trial-pending .trial-answer");
  const content = answer?.querySelector(".trial-prose");
  const reader = res.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "",
    full = "",
    trace;
  const phillipsPrompt = view.asksForPhillips([
    ...(trialState?.turns || []).flatMap((item) => [
      { role: "user", content: item.question },
      { role: "assistant", content: item.answer },
    ]),
    { role: "user", content: body.message },
  ]);
  const notes = {reasoning:"",reasoningKind:"reasoning"};
  let writingNotes = false, noteFrame = 0;
  const paintNotes = () => {
    noteFrame=0;
    if (version===trialVersion && content?.isConnected && notes.reasoning)
      showReasoning(answer,content,notes,{expanded:true,active:writingNotes});
  };
  const live = view.liveReply((text) => {
    if (content?.isConnected && version === trialVersion) {
      view.renderAnswer(content, text, view.markdown, {
        streaming: true,
        search: trace,
        phillipsPrompt,
      });
    }
  });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("连接中断，正在恢复试用记录");
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n");
      buffer = frames.pop();
      for (const frame of frames) {
        if (!frame.trim()) continue;
        const event = JSON.parse(frame);
        if (event.error) throw new Error(event.error);
        if (event.done) return event.done;
        if (typeof event.reasoningDelta === "string" && event.reasoningDelta) {
          notes.reasoning+=event.reasoningDelta;
          notes.reasoningKind=event.reasoningKind;
          writingNotes=true;
          if (!noteFrame) noteFrame=requestAnimationFrame(paintNotes);
        }
        if (writingNotes && (event.delta || event.search)) {
          writingNotes=false;
          if (!noteFrame) noteFrame=requestAnimationFrame(paintNotes);
        }
        if (event.search && content?.isConnected) {
          trace = event.search;
          view.replaceSearch(answer, content, trace);
        }
        if (event.delta) {
          full += event.delta;
          live.update(full);
        }
      }
    }
  } finally {
    live.cancel();
    if (noteFrame) cancelAnimationFrame(noteFrame);
    reader.releaseLock();
  }
}

function drawTrial(value) {
  const live = Boolean(trialState);
  trialState = value;
  const turns = el("turns");
  const rows = new Map([...turns.querySelectorAll("[data-turn]")].map((row) => [row.dataset.turn, row]));
  let waiting = turns.querySelector(".trial-pending");
  for (const item of value.turns) {
    if (rows.delete(item.id)) continue;
    const matches =
      waiting &&
      (waiting.dataset.request
        ? waiting.dataset.request === item.id
        : item === value.turns.at(-1) && waiting.firstElementChild.textContent === item.question);
    const row = matches ? waiting : trialRow(item.question);
    if (matches) {
      waiting = null;
      row.classList.remove("trial-pending");
    } else turns.append(row);
    row.dataset.turn = item.id;
    renderTrialAnswer(row.querySelector(".trial-answer"), item, live);
  }
  for (const row of rows.values()) row.remove();
  if (value.busy && value.pendingQuestion) {
    if (!waiting || waiting.firstElementChild.textContent !== value.pendingQuestion) {
      waiting?.remove();
      waiting = trialRow(value.pendingQuestion);
      waiting.className = "trial-pending";
      waiting.dataset.request = retry?.id || "";
      turns.append(waiting);
      if (live) waiting.firstElementChild.classList.add("turn-enter");
    }
    if (value.pendingSearch) {
      const row = waiting,
        trace = value.pendingSearch;
      row._search = trace;
      import("./answer-view.js?v=20261230a").then((view) => {
        if (!row.isConnected || !row.classList.contains("trial-pending") || row._search !== trace)
          return;
        const answer = row.querySelector(".trial-answer");
        view.replaceSearch(answer, answer.querySelector(".trial-prose"), trace);
      });
    }
  } else waiting?.remove();
  const empty = turns.querySelector(".empty-prompt");
  if (value.turns.length || value.busy) empty?.remove();
  else if (!empty) turns.append(line("想从什么问题开始？", "empty-prompt"));
  el("quota").textContent = value.busy ? "正在回复…" : "剩余 " + value.remaining + " 轮";
  const ended = !value.busy && value.remaining === 0;
  el("trial-form").hidden = ended;
  el("trial-end").hidden = !ended;
  el("trial-send").disabled = pending || value.busy || ended;
}
let refreshTimer,
  trialVersion = 0;
async function refreshTrial(version = trialVersion) {
  clearTimeout(refreshTimer);
  try {
    const value = await api("trial");
    if (version !== trialVersion) return;
    if (!value.started) {
      location.replace("/");
      return;
    }
    const awaiting =
      pending && retry && !value.busy && !value.turns.some((turn) => turn.id === retry.id);
    drawTrial(awaiting ? { ...value, busy: true, pendingQuestion: retry.message } : value);
    if (value.busy || awaiting) refreshTimer = setTimeout(() => refreshTrial(version), 1400);
  } catch (err) {
    if (version === trialVersion) errorAt("trial-error", err.message);
  }
}
async function openTrial(start) {
  el("start-trial").disabled = true;
  try {
    const value = await api("trial", start ? { action: "start" } : undefined);
    if (!value.started) {
      history.replaceState(null, "", "/");
      return;
    }
    trialRenderer();
    el("entry").hidden = true;
    el("trial").hidden = el("return-login").hidden = false;
    history.replaceState(null, "", "/?trial=1");
    document.title = "试用对话 · AIChat";
    drawTrial(value);
    if (value.busy) refreshTimer = setTimeout(() => refreshTrial(trialVersion), 1400);
    if (start) revealContent(el("trial"));
    if (!el("trial-form").hidden) el("trial-message").focus({ preventScroll: true });
  } catch (err) {
    errorAt("entry-error", err.message);
  } finally {
    el("start-trial").disabled = false;
    document.documentElement.classList.remove("restoring-trial");
  }
}
el("start-trial").onclick = () => openTrial(true);
let followTrial;
function followNewReply() {
  followTrial?.disconnect();
  const row = el("turns").querySelector(".trial-pending");
  if (!row || !window.ResizeObserver) return;
  let lastY = window.scrollY;
  const observer = new ResizeObserver(() => {
    // Keep the new graphic clear of the sticky composer, without jumping to
    // the end of a long lesson or fighting someone scrolling up to read.
    if (!row.isConnected || window.scrollY < lastY - 2 || document.querySelector(".figure-zoom[open]"))
      return observer.disconnect();
    const { top, bottom } = row.getBoundingClientRect();
    const edge = document.querySelector(".trial-controls").getBoundingClientRect().top;
    const distance = Math.min(top - 12, bottom - edge + 8);
    if (distance > 1) window.scrollBy(0, Math.ceil(distance));
    lastY = window.scrollY;
    if (top <= 12 || (!row.classList.contains("trial-pending") && !row.querySelector(".figure-pending,.live-figure")))
      observer.disconnect();
  });
  observer.observe(row);
  followTrial = observer;
}
el("trial-form").onsubmit = async (event) => {
  event.preventDefault();
  if (pending || trialState?.busy) return;
  const message = el("trial-message").value.trim();
  if (!message) return;
  if (!retry || retry.message !== message)
    retry = {
      message,
      id:
        globalThis.crypto.randomUUID?.() ||
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join(""),
    };
  const version = ++trialVersion;
  clearTimeout(refreshTimer);
  pending = true;
  el("trial-send").disabled = true;
  el("trial-message").readOnly = true;
  el("trial-message").value = "";
  drawTrial({ ...trialState, busy: true, pendingQuestion: message });
  followNewReply();
  errorAt("trial-error");
  try {
    const value = await sendTrial({ action: "send", ...retry }, version);
    ++trialVersion;
    clearTimeout(refreshTimer);
    retry = null;
    el("trial-message").value = "";
    drawTrial(value);
  } catch (err) {
    ++trialVersion;
    clearTimeout(refreshTimer);
    pending = false;
    el("trial-message").value = message;
    drawTrial({ ...trialState, busy: false, pendingQuestion: null, pendingSearch: null });
    errorAt("trial-error", err.message);
    await refreshTrial();
    if (trialState?.turns.some((turn) => turn.id === retry?.id)) {
      retry = null;
      el("trial-message").value = "";
      errorAt("trial-error");
    }
  } finally {
    pending = false;
    el("trial-message").readOnly = false;
    el("trial-send").disabled = !!trialState?.busy || !trialState?.remaining;
    if (!el("trial-form").hidden) el("trial-message").focus({ preventScroll: true });
  }
};
el("trial-message").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    el("trial-form").requestSubmit();
  }
};
el("turns").addEventListener("click", async (event) => {
  const source = event.target.closest(".math-eq,.latex-eq,.codeblock-copy");
  if (!source) return;
  const value = source.dataset.tex || source.dataset.code;
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    const label = source.querySelector(".codeblock-copy span");
    if (label) {
      label.textContent = "已复制";
      setTimeout(() => (label.textContent = "复制代码"), 1400);
    }
  } catch {
    errorAt("trial-error", "无法自动复制，请选中内容复制。");
  }
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
api("config")
  .then((data) => {
    inviteRequired = !!data.needCode;
    if (register) mode(true);
  })
  .catch(() => {});
if (new URLSearchParams(location.search).has("trial")) openTrial(false);
else
  api("account")
    .then((data) => {
      if (data.account) location.replace("/chat" + location.search);
    })
    .catch(() => {});
