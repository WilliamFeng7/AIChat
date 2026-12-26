import { marked } from "./vendor/marked.js";
import DOMPurify from "./vendor/purify.mjs";

marked.setOptions({ breaks: true, gfm: true });
/* ---------------- Markdown 渲染 ---------------- */

/* ---------------- LaTeX 数学公式（KaTeX） ----------------
   流程：先把数学片段换成占位符（代码块/行内代码里的 $ 不动），
   marked + DOMPurify 之后再换回 KaTeX 渲染的 HTML，避免被转义或清洗 */

function stashMath(text) {
  const maths = [];
  const stash = (tex, display) => `KATEXHOLDx${maths.push({ tex, display }) - 1}x`;
  // $$..$$ / \[..\] 块级；\(..\) / $..$ 行内（$ 允许以反斜杠开头，如 $\int$；
  // 排除转义 \$，闭合 $ 后不能跟数字，防误判价格）
  const mathRe =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$([^\s$](?:\\.|[^$\n\\])*?[^\s$\\]|[^\s$])(?<!\\)\$(?!\d)/g;
  const parts = text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/); // 奇数位是代码段，原样跳过
  const out = parts
    .map((p, i) => {
      if (i % 2 === 1) return p;
      return p.replace(mathRe, (m, dd, ld, li, d) =>
        stash(String(dd ?? ld ?? li ?? d).trim(), m.startsWith("$$") || m.startsWith("\\[")),
      );
    })
    .join("");
  return { text: out, maths };
}

function escapeAttr(s) {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function restoreMath(html, maths) {
  if (!maths.length) return html;
  return html.replace(/KATEXHOLDx(\d+)x/g, (m, i) => {
    const item = maths[+i];
    if (!item) return m;
    if (!window.katex) return escapeAttr(item.tex);
    let inner;
    try {
      inner = katex.renderToString(item.tex, {
        displayMode: item.display,
        throwOnError: false,
        output: "html",
      });
    } catch {
      return escapeAttr(item.tex);
    }
    // 所有公式统一包一层可点壳：悬浮高亮，单击复制该公式的 LaTeX 源码
    return `<span class="math-eq${item.display ? " is-display" : ""}" data-tex="${escapeAttr(item.tex)}" title="点击复制 LaTeX">${inner}</span>`;
  });
}

/** ```latex 代码块内容 → 分段：% 注释行变小节标题，公式逐行独立（aligned 环境整组） */
function latexSegments(raw) {
  const segs = [];
  let group = [];
  const flush = () => {
    if (!group.length) return;
    const joined = group.some((l) => l.includes("\\begin{"));
    segs.push({ tex: joined ? group.join("\n") : "", lines: group.slice(), joined });
    group = [];
  };
  raw.split("\n").forEach((line) => {
    const t = line.trim();
    if (!t) return flush();
    if (t.startsWith("%")) {
      flush();
      segs.push({ caption: t.replace(/^%+\s*/, "") });
      return;
    }
    group.push(t);
  });
  flush();
  return segs;
}

/** 判断一段被包进 ```text 围栏的内容其实是不是 LaTeX/数学文本（模型的常见失误）：
    有 $$…$$ / \[…\] / \begin{环境} 等块级特征，或行内 $…$ 且带 \frac 类命令 */
function looksLikeLatexSource(s) {
  if (/\$\$[\s\S]+?\$\$|\\\[|\\begin\{/.test(s)) return true;
  const inlineDollar = /\$[^\s$][^$\n]*\$/.test(s);
  const cmds = (s.match(/\\[a-zA-Z]+/g) || []).length;
  return inlineDollar && cmds >= 1;
}

/** 剥掉公式行首尾的 $$…$$ / $…$ / \[…\] / \(…\) 定界符（模型常把它们写进 latex 代码块） */
function stripMathDelims(t) {
  const s = t.trim();
  if (s.startsWith("$$") && s.endsWith("$$") && s.length > 4) return s.slice(2, -2).trim();
  if (s.startsWith("\\[") && s.endsWith("\\]")) return s.slice(2, -2).trim();
  if (s.startsWith("\\(") && s.endsWith("\\)")) return s.slice(2, -2).trim();
  if (/^\$[^$]+\$$/.test(s)) return s.slice(1, -1).trim();
  return s;
}

/** 把 ```latex 代码块渲染成无外框的公式表；悬浮可选中，单击复制该行 LaTeX 源码。
    任何情况都不掉回黑色代码框：渲染不了的行显示浅色源码 */
function buildLatexSheet(raw) {
  const body = document.createElement("div");
  body.className = "latex-sheet";

  const tryRender = (tex) => {
    if (!window.katex) return null;
    try {
      return katex.renderToString(tex, { displayMode: true, throwOnError: true, output: "html" });
    } catch {
      return null;
    }
  };
  const addEq = (tex0) => {
    const tex = stripMathDelims(tex0);
    if (!tex) return;
    const html = tryRender(tex);
    const div = document.createElement("div");
    div.className = "latex-eq";
    div.title = "点击复制 LaTeX";
    div.dataset.tex = tex;
    if (html) div.innerHTML = html;
    else {
      div.classList.add("latex-raw");
      div.textContent = tex;
    }
    body.append(div);
  };

  latexSegments(raw).forEach((seg) => {
    if (seg.caption != null) {
      const cap = document.createElement("div");
      cap.className = "latex-caption";
      cap.textContent = seg.caption;
      body.append(cap);
      return;
    }
    if (seg.joined) return addEq(seg.tex); // \begin{环境} 整组一个公式
    seg.lines.forEach(addEq); // 每行独立公式，独立可复制
  });

  return body.childElementCount ? body : null;
}

export function renderMarkdown(text, depth = 0) {
  const { text: stashed, maths } = stashMath(text || "");
  // Diagrams go through the isolated art renderer. Never mount inline model SVG here.
  const rawHtml = DOMPurify.sanitize(marked.parse(stashed), { FORBID_TAGS: ["svg", "style"] });
  const tpl = document.createElement("template");
  tpl.innerHTML = rawHtml;
  // Restore math in text nodes only. Never insert typeset markup into a link or attribute.
  if (maths.length) {
    const walk = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode())
      if (walk.currentNode.data.includes("KATEXHOLDx")) nodes.push(walk.currentNode);
    for (const node of nodes) {
      const restored = document.createElement("template");
      restored.innerHTML = restoreMath(escapeAttr(node.data), maths);
      node.replaceWith(restored.content);
    }
  }
  tpl.content.querySelectorAll("code").forEach((code) => {
    if (!code.closest("pre") && /^(mg|[NTFfθ]|f_[ks])$/.test(code.textContent))
      code.classList.add("math-symbol");
  });
  tpl.content.querySelectorAll("pre > code").forEach((code) => {
    const pre = code.parentElement;
    const lang = (code.className.match(/language-(\S+)/) || [])[1] || "";
    const raw = code.textContent;

    const box = document.createElement("div");
    box.className = "codeblock";
    const head = document.createElement("div");
    head.className = "codeblock-head";
    const langEl = document.createElement("span");
    langEl.className = "codeblock-lang";
    langEl.textContent = lang || "text";
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "codeblock-copy";
    copyBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg><span>复制代码</span>';
    copyBtn.dataset.code = raw;
    head.append(langEl, copyBtn);

    // ```latex/tex/math 代码块 → 直接渲染成无外框公式表（逐公式点击复制源码）
    if (["latex", "tex", "math"].includes(lang.toLowerCase())) {
      const sheet = buildLatexSheet(raw);
      if (sheet) {
        pre.replaceWith(sheet);
        return;
      }
    }
    // 模型把 LaTeX/数学内容包进 ```text（或无名/markdown）围栏 → 拆掉围栏按 Markdown 重渲染，公式正常出
    if (
      depth < 2 &&
      ["text", "txt", "markdown", "md", ""].includes(lang.toLowerCase()) &&
      looksLikeLatexSource(raw)
    ) {
      const un = document.createElement("div");
      un.className = "latex-unwrap";
      un.innerHTML = renderMarkdown(raw, depth + 1);
      pre.replaceWith(un);
      return;
    }
    if (lang && window.hljs && hljs.getLanguage(lang)) {
      try {
        code.innerHTML = hljs.highlight(raw, { language: lang }).value;
      } catch {}
    }
    pre.replaceWith(box);
    box.append(head, pre);
  });
  // 去重：模型把同一公式既写成 $$…$$ 又写进 ```latex 块时，只保留第一份
  tpl.content.querySelectorAll(".latex-sheet").forEach((sheet) => {
    const eqs = sheet.querySelectorAll(".latex-eq");
    if (eqs.length !== 1) return;
    const norm = (s) => (s || "").replace(/\s+/g, "").replace(/\\[,;!]/g, "");
    const tex = norm(eqs[0].dataset.tex);
    let sib = sheet.previousElementSibling;
    while (sib) {
      const prev = sib.dataset?.tex ? sib : sib.querySelector?.("[data-tex]");
      if (prev) {
        if (norm(prev.dataset.tex) === tex) sheet.remove();
        return; // 只和最近的公式比一次
      }
      sib = sib.previousElementSibling;
    }
  });
  return tpl.innerHTML;
}
