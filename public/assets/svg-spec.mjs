// Shared, DOM-free transcript protocol. No markup from here is trusted for display.
// The browser separately reconstructs the permitted drawing in svg-art.js.
export const maxSvgChars = 64_000;
const svgFormat = [
  "For any custom diagram or illustration draw the subject directly as a complete SVG in its own fenced block:",
  '\x60\x60\x60svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><title>…</title>…</svg>\n\x60\x60\x60',
  "Choose the aspect ratio for the subject. Compose around one focal point. Use precise paths, curves, layered depth and contrast. Default to ink on light paper. Allow color where helpful. Keep all marks in frame. Use short labels in the user's language (20–24px at 640 wide), clear of lines. The app shows <title> above and optional <desc> below, so don't repeat either.",
  "Use native SVG elements, presentation attributes and local #refs only. Reuse shapes via defs/use, omit comments. No scripts, HTML, external images or links. Escape &amp; and &lt;. Close every tag. For source-code examples use a fenced html block.",
].join("\n");

export function wantsMotion(text) {
  return (
    /动画|动起来|转起来|动效|动态演示|动态[图示]|动图|会动|运动过程|animat(?:e|ion|ed)/iu.test(text) &&
    !/不要动|静态|no animation/iu.test(text)
  );
}

export function svgGuide(question, edit = false) {
  const pictureOnly =
    /只(?:画|要|给|输出|需要)(?:一[幅张个])?(?:图|画|svg)|不用解释|无需文字|不要文字|just (?:the )?(?:svg|picture|diagram)|no (?:prose|explanation)/iu.test(
      question,
    );
  const chart =
    /曲线|坐标|示意图|平衡|均衡|经济|供[需给]|经济学|macro|economics?|curve|graph|axes/iu.test(question);
  return [
    "Use the user's language. Draw when requested or helpful. Never echo diagram summaries or discuss drawing commands.",
    svgFormat,
    chart &&
      'For conceptual charts label the axes and curves by meaning. No invented numbers or formulas. Choose the intersection first. Reuse its exact coordinates as a waypoint in both paths and for guides. Give a unique intersection circle id="intersection". Check labels and endpoints for overlap.',
    edit &&
      "Revise the previous SVG. Keep unaffected geometry, labels, style and viewBox unchanged. Return the complete drawing.",
    wantsMotion(question) &&
      "Use SVG animate, animateTransform or animateMotion (path attribute) inside the moving shape. Give a meaningful static pose and set dur in seconds. For orbits prefer rotate about the actual center. Motion paths start with the moving shape centered at (0,0). Animate numeric geometry, stroke-dashoffset, opacity or solid paint only. No CSS animations or events.",
    pictureOnly && "Output the SVG block alone. No preface, caption, <desc> or afterword.",
  ]
    .filter(Boolean)
    .join("\n");
}

export const wantsArtwork = (text) =>
  wantsMotion(text) ||
  /画|绘|图|示意|可视化|曲线|架构|标注|动效|海报|剖面|矢量|徽标|svg|diagram|illustrat|sketch|draw|depict|visuali[sz]|schematic|chart|logo|icon|poster|infographic/iu.test(
    text,
  );

export const editingArt = (text) =>
  !/另[一画做]|一张新|新的图|独立的|换个话题|再画一[张幅个]|new (drawing|image|diagram)/iu.test(text) &&
  /动起来|转起来|动画|动态|静态|animate|重新?画|[修更]改|改[一为成下大小颜色动进]|换[成为个色]|[增添]加|加[一上下个点]|调[整大小]|去掉|删除|删掉|移[动除到]|放大|缩小|挪到|标[出上注]|画上|补[上充画]|变[为成大小]|保留.*(?:画|图|背景|元素)|(?:继续|再)(?:画|优化|完善)|redraw|recolou?r|modify|keep the|change the|add (?:a|an|the) |remove the|make (?:it|the) /iu.test(
    text,
  );

// Accept exported SVG files with a declaration, and common XML/empty fences.
export function startsSvg(body, partial = false) {
  const s = body.trimStart();
  if (partial && ("<svg".startsWith(s.toLowerCase()) || "<?xml".startsWith(s.toLowerCase())))
    return true;
  if (/^<\?xml\s/i.test(s) && !s.includes("?>")) return partial;
  const root = s.replace(/^<\?xml\s[^>]*\?>\s*/i, "");
  return /^<svg(?:[\s/>]|$)/i.test(root) || (partial && "<svg".startsWith(root.toLowerCase()));
}

// Find one balanced document. Nested viewports and comments are common in exported art.
// This locates a block only. The XML parser at render time owns structural validation.
export function svgEnd(text, start) {
  const tokens = /<!--|<!\[CDATA\[|<\/?svg(?=[\s/>])[^<>]*>/gi;
  tokens.lastIndex = start;
  let depth = 0,
    token;
  while ((token = tokens.exec(text))) {
    if (token[0].startsWith("<!")) {
      const end = text.indexOf(token[0] === "<!--" ? "-->" : "]]>", tokens.lastIndex);
      if (end < 0) return -1;
      tokens.lastIndex = end + 3;
      continue;
    }
    if (token[0][1] === "/") depth--;
    else if (!token[0].endsWith("/>")) depth++;
    if (depth <= 0) return tokens.lastIndex;
  }
  return -1;
}

const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
function label(value, limit) {
  if (typeof value !== "string") return "";
  return [
    ...value
      .replace(/<[^>]*>/g, "")
      .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (token, id) => {
        if (id[0] !== "#") return Object.hasOwn(entities, id) ? entities[id] : token;
        const n = Number(id.slice(1).replace(/^x/i, "0x"));
        return n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
      })
      .replace(/\s+/g, " ")
      .trim(),
  ]
    .slice(0, limit)
    .join("");
}

export function svgSpec(source, meta = {}) {
  if (typeof source !== "string" || source.length > maxSvgChars) return null;
  const svg = source
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim()
    .replace(/^<\?xml\s[^>]*\?>\s*/i, "");
  if (!startsSvg(svg)) return null;
  if (svgEnd(svg, 0) !== svg.length || /<!DOCTYPE|<!ENTITY|<\?/i.test(svg)) return null;
  let title = label(meta.title, 80);
  let caption = label(meta.caption, 260);
  const labels = new Set();
  // Only the visible words go into history and clipboard summaries, never path data.
  const text = svg;
  const tags = /<(title|desc|text)(?=[\s>])[^>]*>/gi;
  let tag;
  while ((tag = tags.exec(text))) {
    const close = new RegExp("</" + tag[1] + "\\s*>", "ig");
    close.lastIndex = tags.lastIndex;
    const end = close.exec(text);
    if (!end) break;
    const value = text.slice(tags.lastIndex, end.index);
    tags.lastIndex = close.lastIndex;
    const kind = tag[1].toLowerCase();
    if (kind === "title") title ||= label(value, 80);
    if (kind === "desc") caption ||= label(value, 260);
    if (kind === "text" && labels.size < 128) {
      const word = label(value, 100);
      if (word) labels.add(word);
    }
  }
  title ||= label(/^<svg\s[^>]*?\baria-label=["']([^"']+)["']/i.exec(svg)?.[1], 80);
  labels.delete(title);
  return { kind: "svg", title, caption, labels: [...labels], svg };
}

// Only carry one small, self-contained drawing into an explicit revision. Normal
// follow-ups use the label summary, even for diagrams with thousands of path points.
export function editableSvg(s) {
  return (
    s.kind === "svg" &&
    s.svg.length <= 12_000 &&
    !/<(?:script|foreignObject|image|iframe|a)\b|\son\w+\s*=|@import|(?:href\s*=\s*["']|url\(\s*["']?)(?!#)/i.test(
      s.svg,
    )
  );
}
