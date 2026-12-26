// Conservative fixes for two common coordinate mistakes in generated artwork.
// All measurements are on the detached, reconstructed image, never live page nodes.
function number(node, attr) {
  const raw = node.getAttribute(attr);
  return raw && Number.isFinite(Number(raw)) ? Number(raw) : NaN;
}
const near = (a, b) => Math.abs(a - b) < 0.05;
const set = (node, attr, n) => node.setAttribute(attr, Number(n.toFixed(3)));

// Motion paths add a translation to the base shape. A model may place the
// shape at the path's absolute start, effectively applying the origin twice.
export function motionOrigins(motion) {
  const restore = [];
  for (const item of motion) {
    if (item.localName !== "animateMotion") continue;
    const parent = item.parentElement;
    const shape =
      parent.localName === "g" && parent.childElementCount === 2 ? parent.firstElementChild : parent;
    if (!["circle", "ellipse"].includes(shape.localName) || shape.hasAttribute("transform")) continue;
    const path = item.getAttribute("path");
    const start = /^[Mm]\s*([+-]?[\d.]+)[ ,\s]+([+-]?[\d.]+)/.exec(path);
    if (!start) continue;
    const x = Number(start[1]),
      y = Number(start[2]);
    if (!Number.isFinite(x + y) || (x === 0 && y === 0)) continue;
    const cx = number(shape, "cx") || 0,
      cy = number(shape, "cy") || 0;
    if (near(cx, x) && near(cy, y)) {
      set(shape, "cx", 0);
      set(shape, "cy", 0);
    } else if (cx !== 0 || cy !== 0) continue;
    // Keep the initial position in the non-animated version, including PNGs.
    restore.push(() => {
      set(shape, "cx", x);
      set(shape, "cy", y);
    });
  }
  return () => restore.forEach((fn) => fn());
}

function sample(curve) {
  if ((curve.getAttribute("d") || curve.getAttribute("points") || "").length > 600) return null;
  const length = curve.getTotalLength();
  if (!(length > 0 && length < 100000)) return null;
  const n = curve.localName === "line" ? 1 : 48;
  const p = Array.from({ length: n + 1 }, (_, i) => curve.getPointAtLength((length * i) / n));
  if (p.at(-1).x < p[0].x) p.reverse();
  const dir = Math.sign(p.at(-1).y - p[0].y);
  if (!dir || p.some((v, i) => i && (v.x <= p[i - 1].x || dir * (v.y - p[i - 1].y) < -0.01)))
    return null;
  return { p, dir };
}

// Two x-monotone curves moving in opposite directions can have only one crossing.
function crossing(a, b) {
  if (!a || !b || a.dir === b.dir) return null;
  const at = (p, q, x) => p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x);
  for (let i = 1, j = 1; i < a.p.length && j < b.p.length;) {
    const u = a.p[i - 1],
      v = a.p[i],
      r = b.p[j - 1],
      s = b.p[j];
    const left = Math.max(u.x, r.x),
      right = Math.min(v.x, s.x);
    if (left < right) {
      const d1 = at(u, v, left) - at(r, s, left),
        d2 = at(u, v, right) - at(r, s, right);
      if (d1 * d2 <= 0 && d1 !== d2) {
        const x = left + ((right - left) * d1) / (d1 - d2);
        return { x, y: at(u, v, x) };
      }
    }
    if (v.x <= s.x) i++;
    if (s.x <= v.x) j++;
  }
  return null;
}

function labelsAtEnds(lines, labels, left, width) {
  for (const line of lines) {
    if (!line.hasAttribute("marker-end")) continue;
    const x = number(line, "x2"),
      y = number(line, "y2");
    if (x <= number(line, "x1") || !near(y, number(line, "y1"))) continue;
    for (const text of labels) {
      const tx = number(text, "x"),
        ty = number(text, "y");
      const size = parseFloat(text.getAttribute("font-size")) || 16;
      if (
        text.getAttribute("text-anchor") !== "middle" ||
        !(tx >= x && tx < x + size && Math.abs(ty - y) < size)
      )
        continue;
      // Middle-aligned short labels frequently cover the tip of the axis arrow.
      const room = left + width - x - 10;
      if (room >= size * [...text.textContent].length) {
        text.setAttribute("text-anchor", "start");
        set(text, "x", x + 6);
      } else {
        text.setAttribute("text-anchor", "end");
        set(text, "x", x);
        set(text, "y", y - size * 0.65);
      }
    }
  }
}

// A single labelled intersection in a qualitative chart. Never adjust a data
// series, ticked plots, transformed art, multiple points or ambiguous crossings.
export function alignCrossing(root, box) {
  const points = root.querySelectorAll("circle");
  if (points.length !== 1 || root.querySelector("[transform],use,svg")) return;
  const point = points[0];
  if (
    point.id !== "intersection" &&
    !/均衡|交点|equilibrium|intersection/iu.test(root.querySelector("title")?.textContent || "")
  )
    return;
  const labels = Array.from(root.querySelectorAll("text"));
  if (labels.some((t) => /^[-+−]?[\d.,]+%?$/.test(t.textContent.trim()))) return;
  const [left, , width, height] = box;
  const x = number(point, "cx"),
    y = number(point, "cy");
  if (!Number.isFinite(x + y) || !(number(point, "r") < Math.min(width, height) * 0.05)) return;
  const lines = Array.from(root.querySelectorAll("line")).filter((l) => !l.closest("defs,marker"));
  const vertical = lines.filter((l) => near(number(l, "x1"), x) && near(number(l, "x2"), x));
  const horizontal = lines.filter((l) => near(number(l, "y1"), y) && near(number(l, "y2"), y));
  if (!vertical.length || !horizontal.length) return;
  const curves = Array.from(root.querySelectorAll("path,polyline,line")).filter(
    (n) =>
      !n.closest("marker,defs,clipPath,mask") &&
      !n.hasAttribute("stroke-dasharray") &&
      !n.hasAttribute("marker-end") &&
      (n.localName !== "line" ||
        (!near(number(n, "x1"), number(n, "x2")) && !near(number(n, "y1"), number(n, "y2")))),
  );
  if (curves.length !== 2) return;
  let pt;
  try {
    pt = crossing(...curves.map(sample));
  } catch {
    return;
  }
  if (
    !pt ||
    !Number.isFinite(pt.x + pt.y) ||
    Math.abs(pt.x - x) > width * 0.15 ||
    Math.abs(pt.y - y) > height * 0.15
  )
    return;
  labelsAtEnds(lines, labels, left, width);
  const ends = [];
  for (const line of [...vertical, ...horizontal]) {
    for (const key of ["1", "2"]) {
      const X = number(line, "x" + key),
        Y = number(line, "y" + key);
      const dx = near(X, x) ? pt.x - x : 0,
        dy = near(Y, y) ? pt.y - y : 0;
      ends.push({ X, Y, dx, dy });
      if (dx) set(line, "x" + key, X + dx);
      if (dy) set(line, "y" + key, Y + dy);
    }
  }
  for (const t of labels) {
    const tx = number(t, "x"),
      ty = number(t, "y");
    const close = ends.find(
      ({ X, Y }) => Math.hypot(tx - X, ty - Y) < 1.7 * (parseFloat(t.getAttribute("font-size")) || 16),
    );
    if (close) {
      const size = parseFloat(t.getAttribute("font-size")) || 16;
      const shortLabel =
        near(close.X, x) &&
        near(close.Y, y) &&
        tx >= x &&
        Math.abs(ty - y) < size &&
        ["start", null].includes(t.getAttribute("text-anchor")) &&
        t.textContent.trim().length <= 3;
      const gap = Math.min(size * 2, (left + width - pt.x) * 0.22);
      set(t, "x", shortLabel ? pt.x + Math.max(tx - x, gap) : tx + close.dx);
      set(t, "y", shortLabel ? pt.y + size * 0.34 : ty + close.dy);
    }
  }
  set(point, "cx", pt.x);
  set(point, "cy", pt.y);
}
