import { figureFrame } from "./figure-frame.js?v=20261230a";
import { summarizeFigure } from "./figure-spec.mjs?v=20261230a";
import { prepareSvg, svgUrl } from "./svg-art.js?v=20261230a";

const artwork = new WeakMap();
function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const mark = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("width", "17");
  svg.setAttribute("height", "17");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  mark.setAttribute("d", path);
  mark.setAttribute("fill", "none");
  mark.setAttribute("stroke", "currentColor");
  mark.setAttribute("stroke-width", "1.6");
  mark.setAttribute("stroke-linecap", "round");
  mark.setAttribute("stroke-linejoin", "round");
  svg.append(mark);
  return svg;
}
function control(label, path) {
  const el = document.createElement("button");
  el.className = "figure-tool";
  el.type = "button";
  el.title = label;
  el.setAttribute("aria-label", label);
  if (path) el.append(icon(path));
  return el;
}

function mountArt(figure, _head, trigger, spec) {
  let art;
  const fail = () => {
    const note = document.createElement("p");
    note.className = "figure-fallback";
    note.textContent = "这张图含有无法显示的内容，请让模型用原生 SVG 重新绘制。";
    figure.replaceChildren(note);
    artwork.delete(figure);
  };
  try {
    art = prepareSvg(spec.svg);
  } catch {
    fail();
    return false;
  }
  const viewport = document.createElement("div");
  viewport.className = "art-viewport";
  const image = new Image();
  image.className = "art-image" + (art.monochrome ? " art-ink" : "");
  image.alt = summarizeFigure(spec, 500);
  image.style.aspectRatio = art.width + " / " + art.height;
  image.draggable = false;
  image.onerror = fail;
  if (art.still) {
    const button = control("播放动画");
    button.classList.add("art-motion");
    const play = icon("M6 4l10 6-10 6Z");
    const stop = icon("M5 5h10v10H5Z");
    let playing = false;
    const toggle = (animate) => {
      playing = animate;
      button.dataset.playing = String(playing);
      image.src = svgUrl(playing ? art.xml : art.still);
      button.replaceChildren(playing ? stop : play);
      button.title = playing ? "显示静态图" : "播放动画";
      button.setAttribute("aria-label", button.title);
    };
    toggle(!matchMedia("(prefers-reduced-motion: reduce)").matches);
    button.onclick = () => toggle(!playing);
    trigger.before(button);
  } else image.src = svgUrl(art.xml);
  viewport.append(image);
  viewport.onclick = () => {
    if (!figure.closest(".figure-zoom")) trigger.click();
  };
  figure.append(viewport);
  artwork.set(figure, { art, image, viewport });
  return true;
}

function artViewer(figure, trigger) {
  const { art, viewport, image } = artwork.get(figure);
  const status = document.createElement("small");
  status.className = "export-status";
  status.setAttribute("role", "status");
  let timer;
  const title = figure.querySelector(".figure-head > span").textContent;
  const actions = ["svg", "png"].map((format) => {
    const label = format.toUpperCase();
    const button = control("保存为 " + label, "M10 2v10m-4-4 4 4 4-4M3 13v4h14v-4");
    button.classList.add("art-download", "figure-save");
    button.append(label);
    button.onclick = async () => {
      if (button.hasAttribute("aria-busy")) return;
      button.setAttribute("aria-busy", "true");
      try {
        const { saveArt } = await import("./figure-export.js?v=20261230a");
        if (!button.isConnected) return;
        await saveArt(art, title, format);
        status.textContent = "已生成 " + label;
      } catch {
        status.textContent = "保存失败，请重试";
      } finally {
        button.removeAttribute("aria-busy");
        clearTimeout(timer);
        timer = setTimeout(() => (status.textContent = ""), 2000);
      }
    };
    return button;
  });
  trigger.before(status, ...actions);

  // Keep scroll position centred on the same part of the drawing at each scale.
  const tools = document.createElement("div");
  tools.className = "art-scale";
  const less = control("缩小图形", "M4 10h12");
  const reset = control("适应窗口");
  const more = control("放大图形", "M4 10h12M10 4v12");
  reset.classList.add("art-reset");
  const levels = [1, 1.5, 2, 3, 4];
  let index = 0;
  const set = (value) => {
    const x = (viewport.scrollLeft + viewport.clientWidth / 2) / viewport.scrollWidth;
    const y = (viewport.scrollTop + viewport.clientHeight / 2) / viewport.scrollHeight;
    index = Math.max(0, Math.min(levels.length - 1, value));
    const percent = levels[index] * 100 + "%";
    image.style.width =
      "min(" + percent + ", max(220px, 58dvh) * " + (art.width / art.height) * levels[index] + ")";
    viewport.classList.toggle("is-scaled", index !== 0);
    reset.textContent = percent;
    reset.setAttribute("aria-label", "适应窗口，当前 " + percent);
    less.disabled = index === 0;
    more.disabled = index === levels.length - 1;
    viewport.scrollLeft = x * viewport.scrollWidth - viewport.clientWidth / 2;
    viewport.scrollTop = y * viewport.scrollHeight - viewport.clientHeight / 2;
  };
  less.onclick = () => set(index - 1);
  more.onclick = () => set(index + 1);
  reset.onclick = () => set(0);
  tools.append(less, reset, more);
  viewport.after(tools);
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "group");
  viewport.setAttribute("aria-label", "图形细节，可用加减键缩放、方向键移动");
  const dialog = figure.closest("dialog");
  const keys = (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "+" || event.key === "=") set(index + 1);
    else if (event.key === "-") set(index - 1);
    else if (event.key === "0") set(0);
    else return;
    event.preventDefault();
  };
  dialog.addEventListener("keydown", keys);
  // Touch uses native two-axis scrolling. Desktop also supports click and drag.
  let drag;
  viewport.onpointerdown = (event) => {
    if (event.pointerType === "touch" || event.button !== 0 || !index) return;
    viewport.setPointerCapture(event.pointerId);
    drag = [event.clientX + viewport.scrollLeft, event.clientY + viewport.scrollTop];
  };
  viewport.onpointermove = (event) => {
    if (!drag || !viewport.hasPointerCapture(event.pointerId)) return;
    viewport.scrollLeft = drag[0] - event.clientX;
    viewport.scrollTop = drag[1] - event.clientY;
  };
  viewport.onlostpointercapture = () => (drag = null);
  set(0);
  return () => {
    dialog.removeEventListener("keydown", keys);
    clearTimeout(timer);
    tools.remove();
    status.remove();
    for (const el of actions) el.remove();
    image.style.removeProperty("width");
    viewport.classList.remove("is-scaled");
    viewport.removeAttribute("tabindex");
    viewport.removeAttribute("role");
    viewport.removeAttribute("aria-label");
    viewport.onpointerdown = viewport.onpointermove = viewport.onlostpointercapture = null;
    viewport.scrollLeft = viewport.scrollTop = 0;
  };
}

export function buildFigure(spec) {
  return figureFrame(spec, mountArt, artViewer);
}
