import { figureTitle } from "./figure-spec.mjs?v=20261230a";

export const html = (tag, cls, txt) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = txt;
  return node;
};

// Preserve the live picture and its controls while the dialog is open.
function enlarge(figure, trigger, tools) {
  if (typeof HTMLDialogElement === "undefined") return;
  const dialog = html("dialog", "figure-zoom");
  dialog.setAttribute("aria-label", trigger.getAttribute("aria-label"));
  const slot = html("div", "figure-slot");
  slot.style.height = figure.getBoundingClientRect().height + "px";
  figure.replaceWith(slot);
  dialog.append(figure);
  document.body.append(dialog);
  const cleanup = tools(figure, trigger);
  figure.classList.remove("live-figure");
  const title = trigger.getAttribute("aria-label");
  trigger.setAttribute("aria-label", "关闭大图");
  trigger.title = "关闭大图";
  const close = () => dialog.close();
  trigger.onclick = close;
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener(
    "close",
    () => {
      cleanup();
      trigger.setAttribute("aria-label", title);
      trigger.title = "放大图示";
      trigger.onclick = () => enlarge(figure, trigger, tools);
      if (slot.isConnected) {
        figure.classList.remove("live-figure");
        slot.replaceWith(figure);
        trigger.focus({ preventScroll: true });
      }
      dialog.remove();
    },
    { once: true },
  );
  dialog.showModal();
  figure.querySelector("aichat-drawing")?.draw();
  trigger.focus({ preventScroll: true });
}
export function figureFrame(s, render, tools) {
  const fig = html("figure", "teaching-figure"),
    title = figureTitle(s);
  fig.dataset.kind = s.kind;
  const head = html("figcaption", "figure-head");
  const zoom = html("button", "figure-expand figure-tool");
  zoom.type = "button";
  zoom.title = "放大图示";
  zoom.setAttribute("aria-label", "放大图示 " + title);
  zoom.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="expand-icon" d="M12 3h5v5m0-5-6 6M8 17H3v-5m0 5 6-6"/><path class="close-icon" d="M4 4l12 12M16 4 4 16"/></svg>';
  zoom.onclick = () => enlarge(fig, zoom, tools);
  const heading = /^(.{3,40})（([^（）]{14,})）$/u.exec(title);
  head.append(html("span", null, heading?.[1] || title));
  head.append(zoom);
  fig.append(head);
  if (heading) fig.append(html("div", "figure-subtitle", heading[2]));
  if (render(fig, head, zoom, s) === false) return fig;
  if (s.caption && s.caption !== title) fig.append(html("p", "figure-caption", s.caption));
  return fig;
}
