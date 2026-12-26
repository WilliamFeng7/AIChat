// Only the local, structured teaching figure is included. The surrounding conversation
// and model data never enter the bitmap. This module is loaded on an explicit save.
const svgStyles = [
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "paint-order",
  "font-size",
  "font-family",
  "font-weight",
  "font-style",
  "letter-spacing",
  "text-anchor",
  "dominant-baseline",
];

async function paintSvg(ctx, element, x, y, size, scale) {
  const svg = element.cloneNode(true);
  const copy = [svg, ...svg.querySelectorAll("*")];
  const original = [element, ...element.querySelectorAll("*")];
  for (const [index, node] of copy.entries()) {
    const style = getComputedStyle(original[index]);
    for (const key of svgStyles) node.style.setProperty(key, style.getPropertyValue(key));
  }
  svg.setAttribute("width", Math.ceil(size.width * scale));
  svg.setAttribute("height", Math.ceil(size.height * scale));
  // Use a self-contained SVG source: WebKit can reject blob-backed SVG images
  // during canvas export. No external resources or foreignObject are needed.
  const source = new XMLSerializer().serializeToString(svg);
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error("Unable to render diagram"));
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source);
  });
  ctx.drawImage(image, x, y, size.width, size.height);
}

// Ask the browser where it wrapped the actual text. This keeps CJK captions, numbers
// and table cells on the same lines as the on-screen figure.
function paintText(ctx, node, origin, style) {
  if (!node.data.trim()) return;
  const range = document.createRange();
  range.selectNodeContents(node);
  const draw = (str, rect) => {
    if (rect.width > 0)
      ctx.fillText(str, rect.x - origin.x, rect.y - origin.y + rect.height / 2, rect.width + 1);
  };
  ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(" ");
  ctx.fillStyle = style.color;
  ctx.textBaseline = "middle";
  if (range.getClientRects().length === 1) return draw(node.data, range.getBoundingClientRect());
  let left = 0,
    line = null,
    start = 0;
  for (const char of node.data) {
    range.setStart(node, left);
    range.setEnd(node, left + char.length);
    const r = range.getBoundingClientRect();
    if (r.width) {
      if (line && r.y > line.y + line.height * 0.6) {
        draw(node.data.slice(start, left), line);
        line = null;
        start = left;
      }
      if (!line) line = r;
      else line.width = Math.max(line.width, r.right - line.left);
    }
    left += char.length;
  }
  if (line) draw(node.data.slice(start), line);
}

function paintBox(ctx, element, style, x, y, rect) {
  const { width, height } = rect;
  if (style.backgroundColor !== "rgba(0, 0, 0, 0)") {
    ctx.fillStyle = style.backgroundColor;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, parseFloat(style.borderRadius) || 0);
    ctx.fill();
  }
  if (element.matches("th, td, .figure-control, .force-panel, .figure-legend i, .org-shares")) {
    for (const side of ["Top", "Left", "Bottom"]) {
      const line = parseFloat(style["border" + side + "Width"]);
      if (!line) continue;
      const edge = style["border" + side + "Style"];
      ctx.save();
      ctx.strokeStyle = style["border" + side + "Color"];
      ctx.lineWidth = line;
      if (edge === "dashed") ctx.setLineDash([6, 3]);
      if (edge === "dotted") ctx.setLineDash([2, 3]);
      if (edge === "double") ctx.setLineDash([8, 3, 2, 3]);
      const v = y + (side === "Bottom" ? height : 0);
      ctx.beginPath();
      ctx.moveTo(x, v);
      ctx.lineTo(x + (side === "Left" ? 0 : width), v + (side === "Left" ? height : 0));
      ctx.stroke();
      ctx.restore();
    }
  }
}

async function snapshot(figure) {
  const origin = figure.getBoundingClientRect();
  const { width, height } = origin;
  if (!width || !height) throw new Error("Empty figure");
  // Bound peak memory even for unusually tall diagrams on a phone.
  const scale = Math.min(3, 4096 / Math.max(width, height), Math.sqrt(8000000 / (width * height)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = getComputedStyle(figure).backgroundColor;
  ctx.fillRect(0, 0, width + 1, height + 1);
  const drawings = [];
  function paint(el) {
    const size = el.getBoundingClientRect();
    if (!size.width || !size.height) return;
    const x = size.x - origin.x,
      y = size.y - origin.y;
    if (el instanceof SVGSVGElement) {
      drawings.push(paintSvg(ctx, el, x, y, size, scale));
      return;
    }
    const style = getComputedStyle(el);
    paintBox(ctx, el, style, x, y, size);
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) paintText(ctx, child, origin, style);
      else if (child.nodeType === Node.ELEMENT_NODE) paint(child);
    }
  }
  paint(figure);
  await Promise.all(drawings);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No image data"))), "image/png"),
  );
}

export async function saveFigure(source, title) {
  if (!source.isConnected) return;
  const host = document.createElement("div");
  host.className = "figure-zoom figure-print";
  host.inert = true;
  host.style.width = source.clientWidth + "px";
  const copy = source.cloneNode(true);
  copy
    .querySelectorAll(".figure-tool,.flow-sr,.figure-control input,.export-status,.pc-traveler")
    .forEach((node) => node.remove());
  host.append(copy);
  document.body.append(host);
  let blob;
  try {
    blob = await snapshot(copy);
  } finally {
    host.remove();
  }
  download(blob, title, "png");
}

// Only accept the rebuilt, isolated artwork supplied by the figure renderer.
// Rasterize the complete viewBox, independent of the current pan/zoom or theme.
export async function saveArt(art, title, format) {
  if (format === "svg") {
    download(new Blob([art.xml], { type: "image/svg+xml;charset=utf-8" }), title, "svg");
    return;
  }
  const canvas = document.createElement("canvas");
  const size = Math.max(art.width, art.height);
  const scale = Math.min(3200 / size, Math.sqrt(8000000 / (art.width * art.height)));
  canvas.width = Math.max(1, Math.round(art.width * scale));
  canvas.height = Math.max(1, Math.round(art.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const svg = new DOMParser().parseFromString(art.still || art.xml, "image/svg+xml").documentElement;
  svg.setAttribute("width", canvas.width);
  svg.setAttribute("height", canvas.height);
  const image = new Image();
  image.src =
    "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  await image.decode();
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("No image data");
  download(blob, title, "png");
}

function download(blob, title, extension) {
  const a = document.createElement("a");
  const name = title
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "-")
    .trim()
    .replace(/^\.+|[. ]+$/g, "");
  a.download = (name || "AIChat 图示") + "." + extension;
  a.href = URL.createObjectURL(blob);
  document.body.append(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}
