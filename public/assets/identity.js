// The cookie authenticates requests. This hint selects an offline cache only.
const hintKey = "cgpt.workspace.v1";
let account = null;
let changing = false;

export const workspaceId = () => account?.id || "legacy";
const key = (name) => account ? `cgpt.account.${account.id}.${name}` : name;
const volatileCache = new Map();
let storageWarning = false;
export const workspaceStorage = {
  key,
  getItem(name) {
    const k = key(name);
    if (volatileCache.has(k)) return volatileCache.get(k);
    try { return localStorage.getItem(k); } catch { return null; }
  },
  setItem(name, value) {
    const k = key(name);
    try {
      localStorage.setItem(k, value);
      volatileCache.delete(k);
    } catch {
      volatileCache.set(k, String(value));
      if (!storageWarning) {
        storageWarning = true;
        window.dispatchEvent(new Event("workspace-cache-unavailable"));
      }
    }
  },
  removeItem(name) {
    const k = key(name);
    try { localStorage.removeItem(k); volatileCache.delete(k); }
    catch { volatileCache.set(k, null); }
  },
};
export const imageDatabaseName = () => key("cgpt-images");

function hint() {
  try { return JSON.parse(localStorage.getItem(hintKey)) || null; } catch { return null; }
}

function remember(value) {
  try {
    if (value) localStorage.setItem(hintKey, JSON.stringify(value));
    else localStorage.removeItem(hintKey);
  } catch {}
}

export async function initializeIdentity() {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch("/api/account", { cache: "no-store", signal: controller.signal });
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (!Object.hasOwn(data, "account")) throw new Error();
    account = data.account;
    remember(account);
  } catch {
    account = hint();
  } finally {
    clearTimeout(deadline);
  }
  window.addEventListener("storage", (e) => {
    if (e.key === hintKey && (hint()?.id || "legacy") !== workspaceId()) reloadWorkspace();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) reloadWorkspace();
  });
}

function reloadWorkspace() {
  if (changing) return;
  changing = true;
  document.body.style.visibility = "hidden";
  location.reload();
}

export async function workspaceFetch(url, options = {}) {
  if (changing) throw new Error("正在切换账号");
  const headers = new Headers(options.headers);
  headers.set("X-AIChat-Scope", workspaceId());
  const res = await fetch(url, { ...options, headers });
  if ((res.status === 401 || res.status === 409) && (await res.clone().json().catch(() => null))?.scopeChanged) {
    reloadWorkspace();
    throw new Error("账号已切换，请重新打开会话");
  }
  return res;
}

export function mountAccountSettings({ accessHeaders, beforeChange }) {
  const settings = document.querySelector("#settings-note");
  const row = document.createElement("section");
  row.className = "set-section account-section";
  row.innerHTML = `<h3>账号</h3><div class="set-row"><div class="set-row-info">
    <strong class="set-row-label"></strong><span class="set-row-desc"></span></div>
    <button type="button" id="account-action" class="ghost-btn small"></button></div>`;
  settings.after(row);
  const name = account?.username || "共享空间";
  row.querySelector("strong").textContent = name;
  row.querySelector(".set-row-desc").textContent = account
    ? "你的对话、附件和个人记忆会随账号同步。" : "原有对话保存在这里。登录后可进入自己的空间。";
  const sidebar = document.querySelector("#btn-settings");
  sidebar.querySelector(".user-name").textContent = name;
  sidebar.querySelector(".user-sub").textContent = account ? "个人空间与设置" : "登录与设置";
  const avatar = sidebar.querySelector(".avatar");
  if (avatar && account) avatar.textContent = Array.from(name)[0].toUpperCase();

  const dialog = document.createElement("dialog");
  dialog.className = "identity-dialog";
  dialog.setAttribute("aria-labelledby", "identity-heading");
  dialog.innerHTML = `<form id="identity-form">
    <header><h2 id="identity-heading"></h2><button type="button" class="icon-btn" data-close aria-label="关闭">×</button></header>
    <p class="identity-description"></p>
    <div data-fields>
      <label>用户名<input name="username" required minlength="2" maxlength="40" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
      <label>密码<input name="password" type="password" maxlength="128" autocomplete="current-password" required></label>
      <label data-site-code>站点访问码<input name="siteCode" type="password" autocomplete="off"></label>
    </div>
    <div role="alert" class="identity-error"></div>
    <button type="submit" class="primary-btn"></button>
    <button type="button" class="identity-link" data-switch></button>
  </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  const err = dialog.querySelector(".identity-error");
  const submit = form.querySelector('[type="submit"]');
  const switchBtn = form.querySelector("[data-switch]");
  const fields = form.querySelector("[data-fields]");
  const siteLabel = form.querySelector("[data-site-code]");
  let action = "login";
  let fromGate = false;
  const renderForm = (next) => {
    action = next;
    const registering = action === "register", logout = action === "logout";
    err.textContent = "";
    dialog.querySelector("h2").textContent = logout ? "退出当前账号？" : registering ? "创建个人账号" : "登录个人账号";
    dialog.querySelector("p").textContent = logout ? "退出后将回到共享空间。下次登录可继续自己的对话。" :
      registering ? "从一个空白的个人空间开始。原有对话保留在共享空间。" : "继续你的对话，使用自己的附件和记忆。";
    fields.hidden = logout;
    form.elements.username.disabled = logout;
    form.elements.password.disabled = logout;
    form.elements.password.autocomplete = registering ? "new-password" : "current-password";
    form.elements.password.minLength = registering ? 8 : 1;
    form.elements.password.placeholder = registering ? "至少 8 个字符" : "";
    siteLabel.hidden = !(fromGate && !logout);
    form.elements.siteCode.disabled = siteLabel.hidden;
    switchBtn.hidden = logout;
    switchBtn.textContent = registering ? "已有账号，去登录" : "还没有账号？创建账号";
    submit.textContent = logout ? "退出账号" : registering ? "创建账号" : "登录";
  };
  const open = (gate = false) => {
    fromGate = gate;
    form.reset();
    renderForm(account ? "logout" : "login");
    dialog.showModal();
    if (!account) form.elements.username.focus();
  };
  const btn = row.querySelector("#account-action");
  btn.textContent = account ? "退出账号" : "登录 / 注册";
  btn.addEventListener("click", () => open());
  const gateBtn = document.createElement("button");
  gateBtn.className = "identity-link";
  gateBtn.type = "button";
  gateBtn.textContent = "登录个人账号";
  gateBtn.addEventListener("click", () => open(true));
  if (!account) document.querySelector("#auth-gate-form").append(gateBtn);
  form.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.addEventListener("close", () => form.reset());
  switchBtn.onclick = () => renderForm(action === "login" ? "register" : "login");
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    err.textContent = "";
    submit.disabled = true;
    switchBtn.disabled = true;
    try {
      await beforeChange();
      const headers = { ...accessHeaders(), "Content-Type": "application/json" };
      if (!siteLabel.hidden && form.elements.siteCode.value.trim()) headers.Authorization = "Bearer nk-" + form.elements.siteCode.value.trim();
      const body = { action };
      if (action !== "logout") {
        body.username = form.elements.username.value.trim();
        body.password = form.elements.password.value;
      }
      const res = await workspaceFetch("/api/account", { method: "POST", headers, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.needCode ? "请输入正确的站点访问码。" : (data.error || "账号操作失败，请重试。"));
      remember(data.account);
      reloadWorkspace();
    } catch (e) {
      err.textContent = e instanceof TypeError ? "暂时连不上服务器，请检查网络后重试。" : e.message;
    } finally {
      submit.disabled = false;
      switchBtn.disabled = false;
    }
  };
}

export function hasPersonalAccount() { return Boolean(account); }

// Explicit notes live separately from automatically extracted topics. The model can read
// these notes but its maintenance operations never change or prune them.
export function nextNoteTime(memory) {
  const timestamps = [...(Array.isArray(memory.personal) ? memory.personal.map((n) => n?.updatedAt) : []), ...Object.values(memory.personalDeleted || {}),
    memory.personalClearedAt, memory.updatedAt].filter(Number.isFinite);
  return Math.max(Date.now(), timestamps.reduce((n, t) => Math.max(n, t + 1), 0));
}
export function renderPersonalNotes(host, memory, onChange) {
  const existing = host.querySelector(".personal-memory");
  if (existing) { existing.refresh(); return; }
  if (!account) return;
  const section = document.createElement("section");
  section.className = "personal-memory";
  section.innerHTML = `<h3>我希望 AI 记住的事</h3>
    <p>保存常用称呼、回复偏好或长期背景。你可以随时修改。</p>
    <div class="personal-memory-list"></div>
    <form class="personal-memory-form">
      <label>记忆内容<textarea name="note" rows="2" maxlength="160" required placeholder="例如：请用简体中文回答，先给结论。"></textarea></label>
      <button class="ghost-btn small" type="submit">添加记忆</button>
      <button class="ghost-btn small" data-cancel type="button" hidden>取消编辑</button>
      <div class="identity-error" role="alert"></div>
    </form>`;
  host.prepend(section);
  const form = section.querySelector("form");
  const field = form.elements.note;
  const submit = form.querySelector('[type="submit"]');
  const cancel = form.querySelector("[data-cancel]");
  const err = form.querySelector('[role="alert"]');
  const list = section.querySelector(".personal-memory-list");
  let editing = null;
  const reset = () => {
    editing = null;
    field.value = "";
    err.textContent = "";
    cancel.hidden = true;
    submit.textContent = "添加记忆";
  };
  const draw = () => {
    list.replaceChildren();
    for (const n of memory.personal || []) {
      const item = document.createElement("div");
      item.className = "personal-memory-item";
      const text = document.createElement("span");
      text.textContent = n.text;
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "ghost-btn small";
      edit.textContent = "编辑";
      edit.setAttribute("aria-label", "编辑记忆 " + n.text);
      edit.onclick = () => {
        editing = n.id;
        field.value = n.text;
        cancel.hidden = false;
        submit.textContent = "保存修改";
        field.focus();
      };
      const del = document.createElement("button");
      del.type = "button";
      del.className = "ghost-btn small";
      del.textContent = "删除";
      del.setAttribute("aria-label", "删除记忆 " + n.text);
      del.onclick = () => {
        if (!confirm("删除这条个人记忆？")) return;
        (memory.personalDeleted ||= {})[n.id] = nextNoteTime(memory);
        memory.personal = memory.personal.filter((entry) => entry.id !== n.id);
        if (editing === n.id) reset();
        draw();
        onChange();
        field.focus();
      };
      item.append(text, edit, del);
      list.append(item);
    }
  };
  cancel.onclick = () => { reset(); field.focus(); };
  form.onsubmit = (e) => {
    e.preventDefault();
    const value = field.value.trim();
    if (!value) { field.focus(); return; }
    const notes = memory.personal ||= [];
    if (!editing && notes.length >= 12) { err.textContent = "最多保存 12 条个人记忆。可以编辑或删除已有记忆。"; return; }
    if (notes.some((n) => n.id !== editing && n.text === value)) { err.textContent = "这条记忆已经保存。"; return; }
    const updatedAt = nextNoteTime(memory);
    const note = notes.find((n) => n.id === editing);
    if (editing && !note) { err.textContent = "这条记忆已删除。取消编辑后可保存为新记忆。"; return; }
    if (note) Object.assign(note, { text: value, updatedAt });
    else notes.push({ updatedAt, id: globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2), text: value });
    reset();
    draw();
    onChange();
    field.focus();
  };
  section.refresh = draw;
  draw();
}
