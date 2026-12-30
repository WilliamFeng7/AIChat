import { answerParts, figureTitle, summarizeFigure } from "./figure-spec.mjs?v=20261230a";
import { renderer, asksForPhillips } from "./answer-view.js?v=20261230a";
import { html } from "./figure-frame.js?v=20261230a";

const $ = (id) => document.getElementById(id);
const pageSize = 8;

// Read from the active account's saved conversations only. The index and
// previews are discarded on close. No duplicate copy of the artwork is synced.
function collect(conversations) {
  const result = [];
  const sorted = conversations
    .filter((c) => !c.ephemeral && Array.isArray(c.messages))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  for (const c of sorted) {
    let question = "",
      round = 0;
    const groups = [];
    for (const [index, m] of c.messages.entries()) {
      if (m.role === "user") {
        question = m.content || "";
        round++;
        continue;
      }
      const raw = m.content;
      if (
        m.role !== "assistant" ||
        typeof raw !== "string" ||
        !/<svg\b|\x60{3}|~~~|[\[【]图[：:]|图示\s*[·•]/iu.test(raw)
      )
        continue;
      const prompt = asksForPhillips(c.messages.slice(Math.max(0, index - 9), index));
      const figures = answerParts(raw, false, prompt).filter((p) => p.figure);
      if (!figures.length) continue;
      groups.push(
        figures.map(({ figure }, position) => ({
          spec: figure,
          title: figureTitle(figure),
          subtitle: c.title || "未命名对话",
          raw,
          index,
          round,
          position,
          convId: c.id,
          search: [c.title, question, summarizeFigure(figure, 4096)].join("\n").toLowerCase(),
        })),
      );
    }
    for (const group of groups.reverse()) result.push(...group);
  }
  return result;
}

function preview(item, card, sizeObserver) {
  const stage = card.querySelector(".gallery-stage");
  const trigger = card.querySelector(".gallery-zoom");
  const fail = () => {
    stage.replaceChildren();
    card
      .querySelector(".gallery-picture")
      .append(html("span", "gallery-unavailable", "可在原对话中查看"));
    trigger.disabled = true;
  };
  renderer(item.spec.kind)
    .then(({ buildFigure }) => {
      if (!card.isConnected) return;
      const picture = buildFigure(item.spec);
      const expand = picture.querySelector(".figure-expand");
      if (!expand || picture.querySelector(".figure-fallback")) return fail();
      const motion = picture.querySelector(".art-motion");
      if (motion?.dataset.playing === "true") motion.click();
      stage.append(picture);
      sizeObserver.observe(stage);
      sizeObserver.observe(stage.parentElement);
      trigger.disabled = false;
      trigger.onclick = () => {
        expand.click();
        const zoom = picture.closest("dialog.figure-zoom");
        if (!zoom) return;
        if (motion && !matchMedia("(prefers-reduced-motion: reduce)").matches) motion.click();
        zoom.addEventListener(
          "close",
          () => {
            if (motion?.dataset.playing === "true") motion.click();
            if (trigger.isConnected) trigger.focus({ preventScroll: true });
          },
          { once: true },
        );
      };
    })
    .catch(fail);
}

export function openGallery({ conversations, goTo }) {
  const dialog = $("gallery");
  if (dialog.open) return;
  const grid = $("gallery-results");
  const query = $("gallery-query");
  const prev = $("gallery-prev"),
    next = $("gallery-next");
  const controller = new AbortController();
  const { signal } = controller;
  const drawings = collect(conversations);
  let results = drawings,
    page = 0;
  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (!target.isConnected) continue;
      const box = target.closest(".gallery-picture");
      const stage = box.querySelector(".gallery-stage");
      if (!stage.offsetHeight) continue;
      const factor = Math.min(
        box.clientWidth / stage.offsetWidth,
        box.clientHeight / stage.offsetHeight,
      );
      stage.style.setProperty("--gallery-scale", factor);
      stage.classList.add("ready");
    }
  });
  const visible = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !target.isConnected) continue;
        visible.unobserve(target);
        preview(target.item, target, resize);
      }
    },
    { root: grid, rootMargin: "180px" },
  );

  const draw = () => {
    visible.disconnect();
    resize.disconnect();
    grid.replaceChildren();
    grid.scrollTop = 0;
    $("gallery-count").textContent = results.length + " 张";
    dialog.querySelector("footer").hidden = results.length <= pageSize;
    $("gallery-page").textContent = page + 1 + " / " + Math.ceil(results.length / pageSize);
    prev.disabled = page === 0;
    next.disabled = (page + 1) * pageSize >= results.length;
    if (!results.length) {
      const empty = html("div", "gallery-empty");
      empty.append(
        html("strong", "", drawings.length ? "没有找到匹配的图示" : "还没有保存的图示"),
        html(
          "p",
          "",
          drawings.length ? "可以试试图中的其他文字。" : "在对话中让 AI 画一张图，之后就能在这里找到。",
        ),
      );
      grid.append(empty);
      return;
    }
    for (const item of results.slice(page * pageSize, (page + 1) * pageSize)) {
      const card = html("article", "gallery-card");
      card.item = item;
      const picture = html("div", "gallery-picture");
      const stage = html("div", "gallery-stage");
      stage.inert = true;
      stage.setAttribute("aria-hidden", "true");
      const launch = html("button", "gallery-zoom");
      launch.type = "button";
      launch.disabled = true;
      launch.title = "放大查看";
      launch.setAttribute("aria-label", "放大查看 " + item.title);
      picture.append(stage, launch);
      const source = html("button", "gallery-source");
      source.type = "button";
      source.title = "回到原对话";
      source.setAttribute(
        "aria-label",
        "回到原对话 " + item.subtitle + "，第 " + item.round + " 轮，" + item.title,
      );
      const copy = html("span");
      copy.append(
        html("strong", "", item.title),
        html("small", "", item.subtitle + " · 第 " + item.round + " 轮"),
      );
      const icon = html("span", "gallery-jump");
      icon.innerHTML =
        '<svg width="17" height="17" viewBox="0 0 20 20" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true"><path d="M5 15 15 5M5 5h10v10"/></svg>';
      source.append(copy, icon);
      source.onclick = () => {
        dialog.close();
        goTo(item);
      };
      card.append(picture, source);
      grid.append(card);
      visible.observe(card);
    }
  };
  query.value = "";
  query.addEventListener(
    "input",
    () => {
      const words = query.value.trim().toLowerCase().split(/\s+/);
      results = drawings.filter((item) => words.every((w) => item.search.includes(w)));
      page = 0;
      draw();
    },
    { signal },
  );
  prev.addEventListener(
    "click",
    () => {
      page--;
      draw();
      if (prev.disabled) next.focus();
    },
    { signal },
  );
  next.addEventListener(
    "click",
    () => {
      page++;
      draw();
      if (next.disabled) prev.focus();
    },
    { signal },
  );
  dialog.addEventListener(
    "close",
    () => {
      controller.abort();
      resize.disconnect();
      visible.disconnect();
      grid.replaceChildren();
      query.value = "";
    },
    { once: true },
  );
  draw();
  dialog.showModal();
  if (!matchMedia("(pointer:coarse)").matches) query.focus({ preventScroll: true });
}
