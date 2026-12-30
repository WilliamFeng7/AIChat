import { revealFigure } from "./motion.js?v=20261230a";
import { answerParts } from "./figure-spec.mjs?v=20261230a";
export { asksForPhillips } from "./phillips.mjs?v=20261230a";
const views = new WeakMap();
// Load only the renderer used by this message. Native illustrations do not
// need the graph layout, expression parser or interactive lesson components.
export function renderer(kind) {
  return kind === "svg"
    ? import("./svg-view.js?v=20261230a")
    : import("./figure-renderer.js?v=20261230a");
}
function safeLink(value) {
  try {
    const u = new URL(value);
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
function values(v) {
  return Array.isArray(v) ? v : [];
}
function stepsOf(trace) {
  if (Array.isArray(trace?.steps)) return trace.steps;
  if (trace?.query || trace?.results || trace?.status === "unavailable")
    return [
      {
        queries: trace.query ? [trace.query] : [],
        sources: trace.results || [],
        status: trace.status === "unavailable" ? "failed" : "done",
      },
    ];
  return [];
}
function addCitations(parts, text, trace) {
  const refs = values(trace?.citations);
  if (!refs.length) return;
  const ends = new Map(),
    urls = [];
  for (const ref of refs.slice(0, 32)) {
    const url = safeLink(ref.url);
    if (!url || !Number.isInteger(ref.end) || ref.end < 0) continue;
    if (!urls.includes(url)) urls.push(url);
    const links = ends.get(ref.end) || new Set();
    links.add(
      " [" +
        (urls.indexOf(url) + 1) +
        "](<" +
        url.replace(/[<>\s\\]/g, (c) => encodeURIComponent(c)) +
        ">)",
    );
    ends.set(ref.end, links);
  }
  const inserts = [];
  let cp = 0,
    offset = 0;
  for (const character of text) {
    offset += character.length;
    cp++;
    if (ends.has(cp)) inserts.push([offset, [...ends.get(cp)].join("")]);
  }
  // Provider offsets refer to the original answer. Code inside a figure stays intact.
  for (const p of parts) {
    if (!p.text) continue;
    const end = p.from + p.text.length;
    for (const [at, link] of inserts.filter(([at]) => at > p.from && at <= end).reverse()) {
      const i = at - p.from;
      p.text = p.text.slice(0, i) + link + p.text.slice(i);
    }
  }
}
// Reuse the unchanged Markdown prefix, including code blocks with a horizontal scroll position.
function patchMarkdown(node, html) {
  if (!node.hasChildNodes()) {
    node.innerHTML = html;
    return;
  }
  const next = document.createElement("template");
  next.innerHTML = html;
  let old = node.firstChild;
  while (old && next.content.firstChild) {
    const incoming = next.content.firstChild;
    if (old.isEqualNode(incoming)) {
      old = old.nextSibling;
      incoming.remove();
      continue;
    }
    if (
      old.nodeName === "P" &&
      incoming.nodeName === "P" &&
      old.childNodes.length === 1 &&
      incoming.childNodes.length === 1 &&
      old.firstChild.nodeType === Node.TEXT_NODE &&
      incoming.firstChild.nodeType === Node.TEXT_NODE &&
      incoming.textContent.startsWith(old.textContent)
    ) {
      old.firstChild.appendData(incoming.textContent.slice(old.textContent.length));
      old = old.nextSibling;
      incoming.remove();
      continue;
    }
    break;
  }
  while (old) {
    const nextNode = old.nextSibling;
    old.remove();
    old = nextNode;
  }
  node.append(next.content);
}

// Coalesce input bursts into short, adaptive paints. Terminal packets, reconnects and
// reduced motion always show the full available text without waiting on a timer.
export function liveReply(paint) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let target = "",
    shown = 0,
    frame = 0,
    lastPaint = 0;
  function next(now) {
    frame = 0;
    if (shown >= target.length) return;
    const cost = target.length > 24000 ? 110 : target.length > 8000 ? 66 : 30;
    if (now - lastPaint >= cost || !shown) {
      const count = target.length - shown;
      const take = Math.max(3, Math.ceil(count / 3));
      shown =
        count > 240 || reduced.matches || document.hidden
          ? target.length
          : Math.min(shown + take, target.length);
      if (shown < target.length && /[\uD800-\uDBFF]/.test(target[shown - 1])) shown++;
      paint(target.slice(0, shown));
      lastPaint = now;
    }
    if (shown < target.length) frame = requestAnimationFrame(next);
  }
  function cancel() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }
  return {
    update(text, immediate = false) {
      const resync = text.length < shown || !text.startsWith(target);
      target = text;
      if (immediate || resync || reduced.matches || document.hidden) {
        cancel();
        shown = text.length;
        paint(text);
      } else if (!frame && shown < text.length) {
        frame = requestAnimationFrame(next);
      }
    },
    cancel,
  };
}

function drawingPlaceholder(node) {
  node.className = "answer-figure figure-pending";
  node.setAttribute("role", "status");
  node.setAttribute("aria-busy", "true");
  node.innerHTML =
    '<span class="figure-preparing"><svg width="24" height="18" viewBox="0 0 24 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 15 9 5 14 12 18 7 22 15H2Z"/></svg>正在绘图</span>';
}
function figureNote(node, message) {
  node.className = "answer-notice";
  node.removeAttribute("aria-busy");
  node.textContent = message;
}

export function renderAnswer(
  el,
  text,
  markdown,
  { streaming = false, search = null, phillipsPrompt = false } = {},
) {
  const original = String(text || "");
  const parts = answerParts(original, streaming, phillipsPrompt);
  addCitations(parts, original, search);
  const prior = views.get(el) || [],
    next = [];
  let drawingIndex = 0;
  parts.forEach((p, i) => {
    const type = p.text !== undefined ? "text" : "figure";
    const key =
      type === "text"
        ? p.text
        : p.figure
          ? JSON.stringify(p.figure)
          : p.pending && streaming
            ? "pending"
            : p.invalid
              ? "invalid:" + (p.issue || "无法识别这张图的连线关系。")
              : "incomplete";
    let v = prior[i];
    if (!v || v.type !== type || v.node.parentNode !== el) {
      const node = document.createElement("div");
      node.className = "answer-" + type;
      if (streaming && type === "text") node.classList.add("live-text");
      if (v?.node.parentNode === el) v.node.replaceWith(node);
      else el.append(node);
      v = { node, type, key: null };
    }
    if (p.figure) v.node.dataset.drawingIndex = String(drawingIndex++);
    else if (type === "figure") delete v.node.dataset.drawingIndex;
    if (v.key !== key) {
      v.key = key;
      if (type === "text") patchMarkdown(v.node, markdown(key));
      else if (key === "incomplete") figureNote(v.node, "图示在传输结束前被截断，可重新生成这条回复。");
      else if (key.startsWith("invalid:")) figureNote(v.node, key.slice(8));
      else {
        if (!v.node.classList.contains("figure-pending")) drawingPlaceholder(v.node);
        if (p.figure) {
          renderer(p.figure.kind)
            .then(({ buildFigure }) => {
              if (v.key !== key || v.node.parentNode !== el) return;
              const figure = buildFigure(p.figure);
              // WebKit can clamp scrollTop while replacing the placeholder with an
              // empty custom element, before its SVG has acquired its final height.
              const scroll = el.closest("#scroll");
              const top = scroll?.scrollTop;
              const atEnd = scroll && scroll.scrollHeight - scroll.clientHeight - top <= 1;
              const above =
                scroll &&
                !atEnd &&
                v.node.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().top;
              const oldHeight = above ? v.node.offsetHeight : 0;
              const previousHeight = streaming && v.node.isConnected ? v.node.offsetHeight : 0;
              v.node.className = "answer-figure";
              v.node.removeAttribute("aria-busy");
              v.node.removeAttribute("role");
              v.node.replaceChildren(figure);
              if (streaming && !above) revealFigure(v.node, previousHeight);
              if (scroll) {
                if (atEnd) scroll.scrollTop = scroll.scrollHeight;
                else if (above) scroll.scrollTop = top + v.node.offsetHeight - oldHeight;
                else if (scroll.scrollTop < top) scroll.scrollTop = top;
              }
            })
            .catch(() => {
              if (v.key === key) figureNote(v.node, "图示加载失败，请刷新重试。");
            });
        }
      }
    }
    next.push(v);
  });
  prior.slice(parts.length).forEach((v) => v.node.remove());
  views.set(el, next);
}
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function updateStep(section, step) {
  if (!section.firstChild) section.innerHTML = "<p></p><p></p><ul></ul><small></small>";
  const [reason, terms, list, status] = section.children;
  setText(reason, step.reason || "");
  reason.hidden = !step.reason;
  const prefix =
    step.action === "open_page" ? "打开网页 · " : step.action === "find_in_page" ? "页内查找 · " : "";
  setText(terms, prefix + values(step.queries).join(" / "));
  terms.hidden = !step.queries?.length;

  const previous = new Map([...list.children].map((li) => [li.firstElementChild.href, li]));
  let index = 0;
  const seen = new Set();
  for (const source of values(step.sources)) {
    const url = safeLink(source.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const host = new URL(url).hostname;
    let li = previous.get(url);
    if (!li) {
      li = document.createElement("li");
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      li.append(link, document.createElement("small"));
    }
    previous.delete(url);
    setText(li.firstElementChild, source.title || host);
    setText(li.lastElementChild, host);
    if (list.children[index] !== li) list.insertBefore(li, list.children[index] || null);
    index++;
  }
  for (const li of previous.values()) li.remove();
  list.hidden = !index;
  status.hidden = Boolean(index);
  if (!index)
    setText(
      status,
      step.status === "failed"
        ? "本次未能取得搜索结果"
        : step.status === "searching"
          ? "正在查询来源…"
          : "未返回可展示的来源",
    );
}

// Keep the native disclosure, its focus and existing links while search events arrive.
export function replaceSearch(container, before, trace) {
  const steps = stepsOf(trace);
  let box = container.querySelector(":scope > .web-activity");
  if (!steps.length) {
    box?.remove();
    return;
  }
  if (!box) {
    box = document.createElement("details");
    box.className = "web-activity";
    box.innerHTML = "<summary><span></span><small></small></summary>";
    container.insertBefore(box, before || null);
  }
  const [title, countLabel] = box.firstElementChild.children;
  const query = steps
    .filter((s) => !s.action || s.action === "search")
    .flatMap((s) => values(s.queries))
    .find(Boolean);
  const count = new Set(
    steps
      .flatMap((s) => values(s.sources))
      .map((s) => safeLink(s.url))
      .filter(Boolean),
  ).size;
  const stage = steps.some((s) => s.status === "searching")
    ? "正在搜索"
    : steps.every((s) => s.status === "failed")
      ? "搜索未完成"
      : "已搜索";
  setText(title, stage + (query ? "「" + query + "」" : "网页"));
  setText(countLabel, count ? count + " 个来源" : "");
  countLabel.hidden = !count;
  const previous = new Map(
    [...box.querySelectorAll(":scope > .web-step")].map((section) => [section.dataset.step, section]),
  );
  steps.forEach((step, index) => {
    const key = String(step.id ?? index);
    const section = previous.get(key) || document.createElement("div");
    previous.delete(key);
    section.className = "web-step";
    section.dataset.step = key;
    updateStep(section, step);
    if (box.children[index + 1] !== section) box.insertBefore(section, box.children[index + 1] || null);
  });
  for (const section of previous.values()) section.remove();
}
