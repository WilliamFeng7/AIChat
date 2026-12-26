import { maxSvgChars } from "./svg-spec.mjs?v=20261213b";
import { alignCrossing, motionOrigins } from "./svg-layout.js?v=20261213b";

// A drawing is an isolated image. Never adopt the parsed nodes or their styles
// into the page. Only this rebuilt document can be displayed or downloaded.
const ns = "http://www.w3.org/2000/svg";
const words = (s) => new Set(s.split(/\s+/));
const elements = words(
  "svg g defs symbol use title desc path line polyline polygon rect circle ellipse text tspan textPath " +
    "linearGradient radialGradient stop pattern marker clipPath mask filter feGaussianBlur feDropShadow " +
    "feOffset feBlend feColorMatrix feFlood feComposite feMerge feMergeNode",
);
const hidden = words("defs symbol pattern marker clipPath mask filter linearGradient radialGradient");
const shapes = words("path line polyline polygon rect circle ellipse text use");
const textTags = words("text tspan textPath title desc");
const motions = words("animate animateTransform animateMotion");
const dynamic = words(
  "x y x1 x2 y1 y2 cx cy r rx ry width height opacity stroke-width stroke-dashoffset stroke-opacity fill-opacity",
);
const colors = words("color fill stroke stop-color flood-color");
const references = words("clip-path mask marker marker-start marker-mid marker-end filter");
const presentation = words(
  "opacity fill-opacity stroke-opacity stop-opacity flood-opacity stroke-width stroke-linejoin " +
    "stroke-linecap stroke-dasharray stroke-dashoffset stroke-miterlimit fill-rule clip-rule paint-order " +
    "text-anchor font-size font-weight font-style font-family font-variant font-stretch text-decoration " +
    "dominant-baseline alignment-baseline baseline-shift letter-spacing word-spacing writing-mode " +
    "vector-effect shape-rendering text-rendering color-interpolation-filters visibility display " +
    "transform transform-origin transform-box isolation mix-blend-mode",
);
const geometry = words(
  "x y x1 y1 x2 y2 cx cy dx dy r rx ry width height viewBox preserveAspectRatio points pathLength " +
    "textLength lengthAdjust startOffset method spacing rotate side offset fx fy fr spreadMethod " +
    "gradientUnits patternUnits patternContentUnits clipPathUnits maskUnits maskContentUnits mask-type " +
    "markerWidth markerHeight markerUnits refX refY orient filterUnits primitiveUnits stdDeviation " +
    "in in2 result mode values type operator k1 k2 k3 k4",
);
const transform = words("transform patternTransform gradientTransform");
const id = /^[\w.:\u0080-\uffff-]{1,96}$/u;
const pathData = /^[MmLlHhVvCcSsQqTtAaZz\d.,+\seE-]+$/;
const paint = /^(?:#[\da-f]{3,8}|[a-z-]+|(?:rgb|hsl)a?\([\d+\-.,%\s/]+\))$/i;
const link = /^url\(\s*["']?#([\w.:\u0080-\uffff-]{1,96})["']?\s*\)$/iu;
const invalid = () => {
  throw new Error("Unsupported or oversized SVG");
};

function monochrome(value) {
  if (
    /^(black|white|gr[ae]y|silver|none|currentcolor|transparent|inherit|context-fill|context-stroke)$/i.test(
      value,
    )
  )
    return true;
  const rgb = /^#([\da-f]{6})(?:[\da-f]{2})?$/i.exec(value);
  if (rgb) {
    const channels = rgb[1].match(/../g).map((v) => parseInt(v, 16));
    return Math.max(...channels) - Math.min(...channels) <= 5;
  }
  return (
    /^#([a-f\d])\1\1[a-f\d]?$/i.test(value) ||
    /^rgba?\(\s*(\d+)[,\s]+\1[,\s]+\1(?:[,\s/]+[\d.]+)?\s*\)$/i.test(value)
  );
}

function declarations(source) {
  const styles = new Map();
  for (const item of source.split(";")) {
    const pos = item.indexOf(":");
    if (pos < 1) continue;
    const name = item.slice(0, pos).trim().toLowerCase();
    const value = item
      .slice(pos + 1)
      .replace(/\s*!important\s*$/i, "")
      .trim();
    if (presentation.has(name) || colors.has(name) || references.has(name)) styles.set(name, value);
    if (name === "background" || name === "background-color") styles.set("background-color", value);
    if (name === "font") {
      const font = /^(?:(italic|normal)\s+)?(?:(bold|[1-9]00)\s+)?([\d.]+(?:px|em|pt))\s+(.+)$/i.exec(
        value,
      );
      if (font) {
        if (font[1]) styles.set("font-style", font[1]);
        if (font[2]) styles.set("font-weight", font[2]);
        styles.set("font-size", font[3]);
        styles.set("font-family", font[4]);
      }
    }
  }
  return styles;
}

// Flatten simple tag, class and id rules to attributes. No stylesheet, selector,
// @import, font URL or custom CSS variable is copied into the output document.
function readStyles(root) {
  const rules = [];
  for (const style of root.querySelectorAll("style")) {
    if (style.textContent.length > 12000) invalid();
    const source = style.textContent.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@import[^;{}]*;/gi, "");
    for (const block of source.split("}")) {
      const [selectors, body, extra] = block.split("{");
      if (!body || extra !== undefined) continue;
      const decl = declarations(body);
      for (const selector of selectors.split(",")) {
        const parts = /^([a-zA-Z]\w*|\*)?([.#])?([\w-]+)?$/.exec(selector.trim());
        if (!parts || (!parts[1] && !parts[2]) || !!parts[2] !== !!parts[3]) continue;
        const [, tag, kind, name] = parts;
        rules.push({
          tag,
          kind,
          name,
          decl,
          priority: (kind === "#" ? 100 : kind ? 10 : 0) + (tag && tag !== "*" ? 1 : 0),
        });
        if (rules.length > 96) invalid();
      }
    }
  }
  return rules.sort((a, b) => a.priority - b.priority);
}

function properties(node, rules) {
  const attrs = new Map();
  for (const a of node.attributes) {
    if (!a.namespaceURI || a.name === "xlink:href") attrs.set(a.localName, a.value.trim());
  }
  for (const { tag, kind, name, decl } of rules) {
    if (tag && tag !== "*" && tag !== node.localName) continue;
    if (kind === "." && !node.classList.contains(name)) continue;
    if (kind === "#" && node.id !== name) continue;
    for (const [key, value] of decl) attrs.set(key, value);
  }
  if (attrs.has("style")) {
    for (const [key, value] of declarations(attrs.get("style"))) attrs.set(key, value);
  }
  return attrs;
}

function safeValue(tag, name, value, state) {
  if (!value) return null;
  if (name === "d") return tag === "path" && pathData.test(value) ? value : null;
  if (value.length > (name === "points" ? 32000 : 1024)) return null;
  if (name === "id") return id.test(value) ? value : null;
  if (name === "href") {
    if (!["use", "textPath", "pattern", "linearGradient", "radialGradient"].includes(tag)) return null;
    return value[0] === "#" && id.test(value.slice(1)) ? value : null;
  }
  if (colors.has(name) || references.has(name)) {
    const ref = link.exec(value);
    if (ref) return "url(#" + ref[1] + ")";
    if (references.has(name)) return value === "none" ? "none" : null;
    if (!paint.test(value)) return null;
    if (!monochrome(value)) state.mono = false;
    return value;
  }
  if (transform.has(name)) {
    return /^(?:(?:translate|matrix|scale|rotate|skewX|skewY)\s*\([\d.,+\seE-]+\)[\s,]*)+$/.test(value)
      ? value
      : null;
  }
  if (name === "font-family") return /^[\p{L}\p{N}_,'"\s.-]+$/u.test(value) ? value : null;
  if (name === "stdDeviation" && !value.split(/[\s,]+/).every((v) => Number(v) >= 0 && Number(v) <= 24))
    return null;
  if (presentation.has(name) || geometry.has(name)) {
    return /^[\w\s+,.%-]+$/.test(value) ? value : null;
  }
  return null;
}

// Bound the expanded tree as well as file size. A small document can reuse one
// group many times, and clip paths, gradients and patterns can reference others.
function checkReferences(root, ids, edges) {
  const visited = new Map();
  const count = (node, depth) => {
    if (depth > 48) invalid();
    if (visited.has(node)) return visited.get(node);
    visited.set(node, Infinity);
    let size = 1;
    for (const child of node.children) size += count(child, depth + 1);
    for (const [name, target] of edges.get(node) || []) {
      const ref = ids.get(target);
      if (!ref) node.removeAttribute(name);
      else size += count(ref, depth + 1);
    }
    if (size > 6500) invalid();
    visited.set(node, size);
    return size;
  };
  count(root, 0);
}

function dimensions(root) {
  const view = (root.getAttribute("viewBox") || root.getAttribute("viewbox") || "")
    .trim()
    .split(/[,\s]+/)
    .map(Number);
  const px = (key, fallback) => {
    const value = root.getAttribute(key) || "";
    return /^\d*\.?\d+(?:px)?$/.test(value) ? parseFloat(value) : fallback;
  };
  const box = view.length === 4 ? view : [0, 0, px("width", 640), px("height", 360)];
  const [, , w, h] = box;
  if (
    !box.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e6) ||
    Math.min(w, h) < 0.01 ||
    Math.max(w / h, h / w) > 50
  )
    invalid();
  return box;
}

// Declarative animation only. It can move or recolour its immediate shape.
// No target references, event-based starts or mutation of arbitrary attributes.
function addMotion(node, parent, state) {
  if (!parent || (!shapes.has(parent.localName) && parent.localName !== "g")) return;
  const get = (name) => node.getAttribute(name)?.trim() || "";
  if (get("href") || get("xlink:href") || state.motion.length >= 48) return;
  const duration = /^(\d*\.?\d+)(ms|s)?$/.exec(get("dur"));
  if (!duration) return;
  const seconds = Number(duration[1]) / (duration[2] === "ms" ? 1000 : 1);
  if (seconds < 0.18 || seconds > 180) return;
  const element = parent.ownerDocument.createElementNS(ns, node.localName);
  const set = (key, value) => element.setAttribute(key, value);
  const numeric = /^[-+\d.eE,%\s]+$/;
  let valid = (v) => numeric.test(v);
  if (node.localName === "animateMotion") {
    let path = get("path");
    // Resolve a local mpath to the same restricted path syntax. Do not carry
    // the link or any other attributes on the referenced node into the motion.
    if (!path) {
      const mpath = node.querySelector("mpath");
      const url = mpath?.getAttribute("href") || mpath?.getAttribute("xlink:href");
      if (!url?.startsWith("#") || !id.test(url.slice(1))) return;
      const route = node.ownerDocument.getElementById(url.slice(1));
      if (route?.localName !== "path") return;
      path = route.getAttribute("d");
    }
    if (!path || !pathData.test(path) || path.length > 4096) return;
    set("path", path);
    if (/^(auto|auto-reverse|-?[\d.]+)$/.test(get("rotate"))) set("rotate", get("rotate"));
  } else {
    const attr = get("attributeName");
    if (node.localName === "animateTransform") {
      if (!/^(translate|scale|rotate|skewX|skewY)$/.test(get("type"))) return;
      set("attributeName", "transform");
      set("type", get("type"));
      if (get("additive") === "sum") set("additive", "sum");
    } else {
      if (attr === "d" && parent.localName === "path") valid = (v) => pathData.test(v);
      else if (attr === "fill" || attr === "stroke") {
        valid = (v) => paint.test(v) && !/^url/i.test(v);
      } else if (!dynamic.has(attr)) return;
      set("attributeName", attr);
    }
    const list = get("values");
    const values = (list ? list.split(";") : [get("from"), get("to")]).map((v) => v.trim());
    if (
      values.length < 2 ||
      values.length > 80 ||
      values.some((v) => !v || v.length > 2048 || !valid(v))
    )
      return;
    if ((attr === "fill" || attr === "stroke") && !values.every(monochrome)) state.mono = false;
    if (node.localName === "animate" && !parent.hasAttribute(attr)) parent.setAttribute(attr, values[0]);
    set("values", values.join(";"));
    if (/^(?:linear|discrete|paced|spline)$/.test(get("calcMode"))) set("calcMode", get("calcMode"));
    for (const key of ["keyTimes", "keySplines"]) {
      if (/^[\d.,;\s]{1,1024}$/.test(get(key))) set(key, get(key));
    }
  }
  set("dur", seconds + "s");
  if (/^-?\d{0,5}\.?\d+(?:ms|s)$/.test(get("begin"))) set("begin", get("begin"));
  if (get("fill") === "freeze") set("fill", "freeze");
  if (/^(?:indefinite|\d{1,3})$/.test(get("repeatCount"))) set("repeatCount", get("repeatCount"));
  parent.appendChild(element);
  state.motion.push(element);
}

function parseDrawing(input) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(input, "image/svg+xml");
  if (!doc.querySelector("parsererror")) return doc;
  // Some completions use HTML-style numeric attributes and void shapes. A
  // second strict XML pass permits only these mechanical corrections.
  const paired = new Set(Array.from(input.matchAll(/<\/(\w+)\s*>/g), (m) => m[1]));
  const repaired = input.replace(/<(\w+)(?=[\s>])[^<>]*>/g, (tag, name, offset) => {
    if (!elements.has(name)) return tag;
    const attrs = tag.replace(
      /(\s[\w-]+\s*=\s*)(-?[\d.]+%?|#[\da-fA-F]{3,8}|none|currentColor)(?=[\s/>])/g,
      '$1"$2"',
    );
    if (
      !/^(?:path|rect|line|circle|ellipse|polyline|polygon|stop|use)$/.test(name) ||
      paired.has(name) ||
      attrs.endsWith("/>") ||
      /^\s*<(?:animate|title|desc)/.test(input.slice(offset + tag.length, offset + tag.length + 120))
    )
      return attrs;
    return attrs.slice(0, -1) + "/>";
  });
  return repaired === input ? doc : parser.parseFromString(repaired, "image/svg+xml");
}

function drawable(node) {
  const positive = (key) => parseFloat(node.getAttribute(key)) > 0;
  switch (node.localName) {
    case "text":
      return !!node.textContent.trim();
    case "rect":
      return positive("width") && positive("height");
    case "circle":
      return positive("r");
    case "ellipse":
      return positive("rx") && positive("ry");
    case "path":
      return node.hasAttribute("d");
    case "polygon":
    case "polyline":
      return node.hasAttribute("points");
    case "use":
      return node.hasAttribute("href");
    default:
      return true;
  }
}

export function prepareSvg(source) {
  if (!source || source.length > maxSvgChars || /<!DOCTYPE|<!ENTITY|<\?/i.test(source)) invalid();
  // Repair only familiar XML slips in model output. No external entities or DTD.
  let input = source
    .replace(/&nbsp;/g, "&#160;")
    .replace(/&(?!(?:quot|amp|apos|gt|lt|#\d+|#x[\da-fA-F]+);)/g, "&amp;")
    .replace(/<(?=[\s\d=])/g, "&lt;");
  if (input.includes("xlink:href") && !input.includes("xmlns:xlink"))
    input = input.replace(/^<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  const doc = parseDrawing(input);
  const root = doc.documentElement;
  if (
    root.localName !== "svg" ||
    doc.querySelector("parsererror") ||
    doc.getElementsByTagName("*").length > 1500
  )
    invalid();
  const [x, y, width, height] = dimensions(root);
  const rules = readStyles(root);
  const out = document.implementation.createDocument(ns, "svg", null);
  const ids = new Map(),
    edges = new Map();
  const state = { mono: true, shapes: [], filters: 0, bytes: 0, motion: [], background: null };
  function copy(node, parent, depth, visible) {
    const tag = node.localName;
    if (node.namespaceURI && node.namespaceURI !== ns) return;
    if (motions.has(tag)) return addMotion(node, parent, state);
    if (!elements.has(tag)) return;
    if (depth > 32 || (tag.startsWith("fe") && ++state.filters > 24)) invalid();
    const target = depth === 0 ? out.documentElement : out.createElementNS(ns, tag);
    for (const [name, raw] of properties(node, rules)) {
      if (depth === 0 && name === "background-color" && paint.test(raw))
        state.background = safeValue(tag, "fill", raw, state);
      const value = safeValue(tag, name, raw, state);
      if (value === null) continue;
      if ((state.bytes += name.length + value.length) > 160_000) invalid();
      if (name === "id") {
        if (ids.has(value)) continue;
        ids.set(value, target);
      }
      if (name === "href" || value.startsWith("url(#")) {
        if (!edges.has(target)) edges.set(target, []);
        edges.get(target).push([name, name === "href" ? value.slice(1) : value.slice(5, -1)]);
      }
      target.setAttribute(name, value);
    }
    if (parent) parent.appendChild(target);
    if (visible && shapes.has(tag)) state.shapes.push(target);
    for (const child of node.childNodes) {
      if (child.nodeType === 1) copy(child, target, depth + 1, visible && !hidden.has(tag));
      else if ((child.nodeType === 3 || child.nodeType === 4) && textTags.has(tag))
        target.appendChild(out.createTextNode(child.data));
    }
  }
  copy(root, null, 0, true);
  const image = out.documentElement;
  checkReferences(image, ids, edges);
  if (!state.shapes.some(drawable)) invalid();
  if (state.background) {
    const paper = out.createElementNS(ns, "rect");
    for (const [attr, val] of Object.entries({
      x,
      y,
      width,
      height,
      fill: state.background,
      stroke: "none",
    }))
      paper.setAttribute(attr, val);
    image.insertBefore(paper, image.firstChild);
  }
  image.setAttribute("viewBox", [x, y, width, height].join(" "));
  const scale = Math.min(1, 4096 / Math.max(width, height));
  image.setAttribute("width", width * scale);
  image.setAttribute("height", height * scale);
  if (!image.hasAttribute("font-family")) image.setAttribute("font-family", "system-ui, sans-serif");
  if (!image.hasAttribute("color")) image.setAttribute("color", "#171717");
  if (!state.motion.length) alignCrossing(image, [x, y, width, height]);
  const restore = motionOrigins(state.motion);
  const serializer = new XMLSerializer();
  const xml = serializer.serializeToString(image);
  for (const motion of state.motion) motion.remove();
  restore();
  const still = state.motion.length ? serializer.serializeToString(image) : null;
  return { xml, still, width, height, monochrome: state.mono };
}

export const svgUrl = (xml) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
