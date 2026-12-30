// The provider's optional public notes have their own stream and disclosure.
// They are never interpreted as Markdown, diagrams, tool calls or HTML.
const views = new WeakMap();

function duration(ms) {
  if (!Number.isFinite(ms) || ms < 1000) return "";
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? seconds + " 秒" : Math.floor(seconds / 60) + " 分 " + (seconds % 60) + " 秒";
}

export function showReasoning(
  container,
  before,
  state,
  { expanded = false, active = false, onToggle } = {},
) {
  const text = state?.reasoning;
  let view = views.get(container);
  if (typeof text !== "string" || !text.trim()) {
    view?.details.remove();
    views.delete(container);
    return;
  }
  if (!view) {
    const details = document.createElement("details");
    details.className = "thinking-panel";
    const summary = document.createElement("summary");
    const name = document.createElement("span");
    name.textContent = "思考过程";
    const info = document.createElement("small");
    summary.append(name, info);
    const body = document.createElement("div");
    body.className = "thinking-text";
    body.role = "region";
    body.setAttribute("aria-label", "模型返回的思考内容");
    body.setAttribute("aria-live", "off");
    body.tabIndex = 0;
    const node = document.createTextNode("");
    body.append(node);
    details.append(summary, body);
    details.open = expanded;
    container.insertBefore(details, container.querySelector(":scope > .web-activity") || before);
    view = { details, info, body, node, text: "" };
    views.set(container, view);
    details.addEventListener("toggle", () => {
      if (details.open) body.scrollTop = details.hasAttribute("data-active") ? body.scrollHeight : 0;
      view.onToggle?.(details.open);
    });
  }
  view.onToggle = onToggle;
  const { details, info, body, node } = view;
  details.toggleAttribute("data-active", active);
  const meta = [
    state.reasoningKind === "summary" ? "模型摘要" : "",
    active ? "正在思考" : duration(state.reasoningMs),
  ]
    .filter(Boolean)
    .join(" · ");
  if (info.textContent !== meta) info.textContent = meta;
  if (text !== view.text) {
    const follow = details.open && body.scrollHeight - body.scrollTop - body.clientHeight < 12;
    if (text.startsWith(view.text)) node.appendData(text.slice(view.text.length));
    else node.data = text;
    view.text = text;
    if (follow) body.scrollTop = body.scrollHeight;
  }
}

// Validate both offsets before applying either change. A stale frame requests
// a fresh snapshot instead of duplicating part of the answer or its notes.
export function applyReplyFrame(run, packet) {
  const full = typeof packet.content === "string";
  const prior = run.reasoning || "";
  if (!full && (typeof packet.delta !== "string" || packet.offset !== run.content.length)) return false;
  if (typeof packet.reasoningDelta === "string" && packet.reasoningOffset !== prior.length) return false;
  run.content = full ? packet.content : run.content + packet.delta;
  if (typeof packet.reasoning === "string") run.reasoning = packet.reasoning;
  else if (typeof packet.reasoningDelta === "string") run.reasoning = prior + packet.reasoningDelta;
  if (packet.reasoningKind) run.reasoningKind = packet.reasoningKind;
  if (typeof packet.reasoningMs === "number") run.reasoningMs = packet.reasoningMs;
  run.thinking = packet.status === "running" && (packet.thinking ?? (!!run.reasoning && !run.content));
  return true;
}
