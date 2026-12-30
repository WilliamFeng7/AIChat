import {
  rangeOf,
  fitRange,
  fileTokens,
  fileAllowance,
  excerptInfo,
} from "./context-budget.mjs?v=20261230a";

const $ = (id) => document.getElementById(id);
const number = (n) => n.toLocaleString("en-US");
const categories = [
  ["history", "对话历史"],
  ["typed", "待发文字"],
  ["documents", "文本附件"],
  ["images", "图片"],
  ["prompt", "记忆与指令"],
  ["reserve", "预留回复"],
];

function showEstimate(b) {
  $("budget-total").textContent = "约 " + number(b.used);
  $("budget-limit").textContent = "/ " + number(b.total) + " tokens";
  const legend = $("budget-legend");
  const rail = document.querySelector("#context-panel .budget-rail");
  legend.replaceChildren();
  rail.replaceChildren();
  for (const [key, label] of categories) {
    if (!b[key]) continue;
    const bar = document.createElement("i");
    bar.className = "budget-" + key;
    bar.style.width = (100 * b[key]) / b.total + "%";
    const row = document.createElement("span");
    row.append(bar.cloneNode(), label + " " + number(b[key]));
    rail.append(bar);
    legend.append(row);
  }
  const advice = $("budget-advice");
  advice.classList.toggle("budget-warning", b.available < 0);
  advice.textContent =
    b.blocked ||
    (b.available < 0
      ? "留出回复空间后，建议减少约 " + number(-b.available) + " tokens。"
      : "扣除回复预留后，还可用约 " + number(b.available) + " tokens。") +
      (b.pending ? "待处理的文件尚未计入。" : "实际用量以模型为准。");
}

function preview(text, start, end) {
  if (end - start <= 12000) return text.slice(start, end);
  const head = start + 3200;
  const tail = end - 1600;
  return text.slice(start, head) + "\n\n… 仅预览首尾，中间内容也会发送 …\n\n" + text.slice(tail, end);
}

// A modal edits an independent set of ranges. Escape, the close button and
// a conversation change leave the draft intact and release all text references.
export function openContext({ files, selected, model, usage, estimate, save, switchModel, fromSend }) {
  const dialog = $("context-panel");
  if (dialog.open) return;
  const controller = new AbortController();
  const listen = (id, type, fn) => $(id).addEventListener(type, fn, { signal: controller.signal });
  const draft = files.map((f) => ({ ...f }));
  const docs = draft.filter((f) => f.kind !== "pdfimg" && !f.pending);
  let active =
    docs.find((f) => f.id === selected) ||
    docs.reduce((max, f) => (!max || fileTokens(f) > fileTokens(max) ? f : max), null);
  let invalid = false;
  $("budget-model").textContent = model;
  $("budget-last").textContent = usage
    ? "上轮接口统计为 " +
      number(usage.prompt || 0) +
      " 输入、" +
      number(usage.completion || 0) +
      " 输出。"
    : "";
  $("budget-files").hidden = !active;
  const picker = $("budget-file");
  picker.replaceChildren(...docs.map((f) => new Option(f.name, f.id)));
  if (active) picker.value = active.id;
  const start = $("budget-start"),
    end = $("budget-end");
  const confirm = $("budget-confirm");
  const apply = $("budget-apply");
  apply.hidden = !fromSend || !active;
  function render(reset = true) {
    if (reset) invalid = false;
    const b = estimate(draft);
    showEstimate(b);
    confirm.disabled = invalid || (fromSend && !!b.blocked);
    apply.disabled = invalid;
    confirm.textContent = fromSend
      ? b.blocked
        ? "发送"
        : b.available < 0
          ? "仍然发送"
          : "发送"
      : active
        ? "保存范围"
        : "完成";
    if (!active) return;
    const text = active.text;
    const r = rangeOf(active);
    if (reset) {
      start.max = end.max = String(text.length);
      start.value = r.start + 1;
      end.value = r.end;
    }
    start.setAttribute("aria-invalid", String(invalid));
    end.setAttribute("aria-invalid", String(invalid));
    $("budget-all").setAttribute("aria-pressed", String(!invalid && !r.start && r.end === text.length));
    const room = fileAllowance(docs, active, b.available);
    if (docs.length > 1) {
      for (const [i, f] of docs.entries())
        picker.options[i].textContent = f.name + (excerptInfo(f) ? " · 节选" : "");
    }
    const fit = room > 36;
    $("budget-first").disabled = $("budget-tail").disabled = !fit;
    $("budget-prev").disabled = !fit || r.start === 0;
    $("budget-next").disabled = !fit || r.end === text.length;
    $("budget-selection").textContent = invalid
      ? "请输入 1 至 " + number(text.length) + " 之间的有效范围。"
      : "已选 " +
        number(r.end - r.start) +
        " / " +
        number(text.length) +
        " 字符，约 " +
        number(fileTokens(active)) +
        " tokens。" +
        (fit ? (docs.length > 1 ? "按文件分配可用空间。" : "按剩余空间选取。") : "请先减少其他内容。");
    $("budget-preview").textContent = invalid ? "" : preview(text, r.start, r.end);
    $("budget-preview").scrollTop = 0;
  }
  listen("budget-file", "change", () => {
    active = docs.find((f) => f.id === picker.value);
    render();
  });
  function edit() {
    const a = start.valueAsNumber,
      b = end.valueAsNumber;
    invalid = !Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b > active.text.length || b < a;
    if (!invalid) active.range = rangeOf(active, a - 1, b);
    render(false);
  }
  for (const id of ["budget-start", "budget-end"]) {
    listen(id, "input", edit);
    listen(id, "change", () => {
      if (!invalid) render();
    });
  }
  listen("budget-all", "click", () => {
    delete active.range;
    render();
  });
  for (const mode of ["first", "tail", "prev", "next"])
    listen("budget-" + mode, "click", () => {
      const b = estimate(draft);
      const room = fileAllowance(docs, active, b.available);
      const { start, end } = rangeOf(active);
      const pos = { first: 0, tail: active.text.length, prev: start, next: end }[mode];
      const reverse = mode === "tail" || mode === "prev";
      const range = fitRange(active, room, pos, reverse);
      if (range) active.range = range;
      render();
      if (mode === "tail") $("budget-preview").scrollTop = $("budget-preview").scrollHeight;
    });
  function finish(send, changeModel = false) {
    if (invalid) return;
    dialog.close();
    if (save(draft, send) && changeModel) switchModel();
  }
  listen("budget-switch", "click", () => finish(false, true));
  listen("budget-apply", "click", () => finish(false));
  listen("budget-confirm", "click", () => finish(fromSend));
  dialog.addEventListener(
    "close",
    () => {
      controller.abort();
      picker.replaceChildren();
      $("budget-preview").textContent = "";
    },
    { once: true },
  );
  render();
  dialog.showModal();
}
