import { shareLabel } from "./organization.mjs?v=20261213b";
import { flowLayout } from "./flow-layout.mjs?v=20261213b";
import { figureTitle, summarizeFigure } from "./figure-spec.mjs?v=20261213b";
import { compileExpression } from "./plot-expression.mjs";
import { figureFrame, html } from "./figure-frame.js?v=20261213b";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}, text) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text != null) node.textContent = text;
  return node;
};
const fmt = (n) =>
  Number.isFinite(n) ? Number(n.toPrecision(4)).toString().replace(/^-/, "−") : "无定义";
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const rad = (d) => (d * Math.PI) / 180;
const point = (x, y, d, angle) => [x + d * Math.cos(angle), y + d * Math.sin(angle)];
let serial = 0;
function frame(w, h, s) {
  const el = svg("svg", {
    viewBox: [0, 0, w, h].join(" "),
    role: "img",
    "aria-label": summarizeFigure(s),
  });
  el.append(svg("title", {}, figureTitle(s)), svg("desc", {}, summarizeFigure(s)));
  const id = "aichat-arrow-" + ++serial;
  const defs = svg("defs"),
    marker = svg("marker", {
      id,
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 6,
      markerHeight: 6,
      orient: "auto-start-reverse",
    });
  marker.append(svg("path", { d: "M0.5 1 L9.5 5 L0.5 9 L2.3 5 Z", class: "figure-arrowhead" }));
  defs.append(marker);
  el.append(defs);
  return { el, arrow: "url(#" + id + ")" };
}
function line(parent, x1, y1, x2, y2, cls, extra = {}) {
  parent.append(svg("line", { x1, y1, x2, y2, class: cls, ...extra }));
}
function arc(parent, cx, cy, r, start, end, cls = "figure-angle") {
  const sweep = clamp(end - start, -Math.PI * 1.99999, Math.PI * 1.99999);
  if (Math.abs(sweep) < 0.001) return;
  const d =
    "M" +
    point(cx, cy, r, start).join(" ") +
    " A" +
    [
      r,
      r,
      0,
      Number(Math.abs(sweep) > Math.PI),
      Number(sweep > 0),
      ...point(cx, cy, r, start + sweep),
    ].join(" ");
  parent.append(svg("path", { d, class: cls }));
}
function polygon(parent, points, cls) {
  parent.append(svg("polygon", { points: points.map((p) => p.join(",")).join(" "), class: cls }));
}
function textAt(parent, x, y, value, cls = "figure-label", anchor = "middle") {
  const label = svg(
    "text",
    { x, y, class: cls, "text-anchor": anchor, "dominant-baseline": "central" },
    value,
  );
  parent.append(label);
  return label;
}

let measuring;
function textWidth(value, px = 13) {
  measuring ??= document.createElement("canvas").getContext("2d");
  measuring.font = "500 " + px + 'px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  return Math.ceil(measuring.measureText(value).width);
}
function wrapText(value, width, px = 13) {
  const lines = [];
  let line = "";
  for (const word of String(value).match(/[A-Za-z0-9.+%_-]+|\s+|./gu) || []) {
    if (line && textWidth(line + word, px) > width) {
      lines.push(line.trim());
      line = "";
    }
    if (textWidth(word, px) > width) {
      for (const c of word) {
        if (textWidth(line + c, px) > width && line) {
          lines.push(line);
          line = "";
        }
        line += c;
      }
    } else line += word;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}
function multiText(el, x, y, lines, cls, dy = 18) {
  const group = svg("g", { class: cls });
  lines.forEach((row, i) => textAt(group, x, y + (i - (lines.length - 1) / 2) * dy, row, cls));
  el.append(group);
}
function overlaps(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// Choose an open label position using text measurements; constrain the whole label, not just its anchor.
function labelLayer(el, w, h, occupied = [], segments = []) {
  return (x, y, value, cls = "figure-scene-label") => {
    if (!value) return;
    const lines = wrapText(value, Math.max(72, Math.min(180, w - 20))),
      width = Math.max(1, ...lines.map((t) => textWidth(t))) + 10,
      height = lines.length * 17 + 2;
    const candidates = [
      [0, 0],
      [0, -17],
      [0, 17],
      [-19, 0],
      [19, 0],
      [0, 34],
      [0, -34],
      [-30, -18],
      [30, -18],
      [30, 18],
      [-30, 18],
    ];
    let best,
      bestScore = Infinity;
    for (const [dx, dy] of candidates) {
      const rect = {
        x: clamp(x + dx - width / 2, 3, w - width - 3),
        y: clamp(y + dy - height / 2, 3, h - height - 3),
        w: width,
        h: height,
      };
      let score = Math.hypot(dx, dy) + occupied.filter((b) => overlaps(rect, b)).length * 100;
      for (const [x1, y1, x2, y2] of segments) {
        // Closest point on a segment in a coordinate system scaled to the label's box.
        const ax = (x1 - rect.x - width / 2) / width,
          ay = (y1 - rect.y - height / 2) / height;
        const vx = (x2 - x1) / width,
          vy = (y2 - y1) / height;
        const t = clamp(-(ax * vx + ay * vy) / (vx * vx + vy * vy || 1), 0, 1);
        if (Math.abs(ax + t * vx) < 0.5 && Math.abs(ay + t * vy) < 0.5) score += 35;
      }
      if (score < bestScore) {
        best = rect;
        bestScore = score;
      }
      if (!score) break;
    }
    occupied.push(best);
    multiText(el, best.x + width / 2, best.y + height / 2, lines, cls, 17);
  };
}

// Draw a rounded elbow only when both adjoining straight segments have room for it.
function routePath(points) {
  let path = "M" + points[0].join(" ");
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i],
      a = points[i - 1],
      b = points[i + 1];
    const dx = a[0] - x,
      dy = a[1] - y,
      ex = b[0] - x,
      ey = b[1] - y;
    const radius = Math.min(7, Math.hypot(dx, dy) / 2, Math.hypot(ex, ey) / 2);
    if (radius && dx * ex + dy * ey === 0) {
      path +=
        "L" +
        (x + Math.sign(dx) * radius) +
        " " +
        (y + Math.sign(dy) * radius) +
        "Q" +
        x +
        " " +
        y +
        " " +
        (x + Math.sign(ex) * radius) +
        " " +
        (y + Math.sign(ey) * radius);
    } else path += "L" + points[i].join(" ");
  }
  return path + "L" + points.at(-1).join(" ");
}

function graph(s, layout) {
  const { el, arrow } = frame(layout.width, layout.height, s);
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", figureTitle(s));
  el.setAttribute("class", "flow-graph " + layout.mode);
  el.querySelector("desc").textContent = "用方向键移动，按回车查看节点之间的联系。";
  for (const y of layout.rules || []) line(el, 6, y, layout.width - 6, y, "figure-grid");
  for (const link of layout.links) {
    el.append(
      svg("path", {
        d: routePath(link.points),
        class: "figure-link",
        "data-links": link.edges.join(" "),
        ...(link.arrow ? { "marker-end": arrow } : {}),
      }),
    );
  }
  for (const label of layout.labels) {
    const group = svg("g", { "data-links": label.edges.join(" "), "aria-hidden": "true" });
    label.lines.forEach((t, i) =>
      textAt(
        group,
        label.x,
        label.y + (i - (label.lines.length - 1) / 2) * 16,
        t,
        "figure-edge-label",
        label.anchor,
      ),
    );
    el.append(group);
  }
  for (const b of layout.nodes) {
    const group = svg("g", {
      class:
        "flow-node" +
        (layout.mode.startsWith("branch-graph") ? " branch-node" : "") +
        (b.tone ? " is-" + b.tone : ""),
      "data-flow-node": b.id,
      role: "button",
      tabindex: -1,
      "aria-label": s.nodes[b.id],
      "aria-pressed": "false",
    });
    group.append(
      svg("rect", { x: b.x, y: b.y, width: b.width, height: b.height, rx: 8, class: "figure-node" }),
    );
    const nameHeight = b.lines.length * 19;
    const noteHeight = b.noteLines.length ? b.noteLines.length * 16 + 3 : 0;
    if (noteHeight)
      multiText(group, b.cx, b.cy - nameHeight / 2 - 1.5, b.noteLines, "figure-edge-label", 16);
    multiText(group, b.cx, b.cy + noteHeight / 2, b.lines, "figure-label", 19);
    el.append(group);
  }
  return el;
}

// The heading, department and role are three typographic levels. Only the root
// needs a filled node. Preserve the model's grouping on every screen width.
function jobLines(roles, width) {
  const rows = [];
  for (const role of roles) {
    const last = rows.at(-1);
    if (last && textWidth(last + "、" + role, 13) <= width) rows[rows.length - 1] = last + "、" + role;
    else rows.push(...wrapText(role, width, 13));
  }
  return rows;
}

function organizationMap(s, w) {
  const { el } = frame(w, 1, s);
  const count = s.groups.length;
  const col = w / count;
  const wide =
    col >= Math.max(80, ...s.groups.map(([name]) => Math.min(168, textWidth(name, 15) + 18))) &&
    w >= 410;
  const paired = !wide && count >= 4 && s.groups.every(([, roles]) => roles.length === 0);
  el.setAttribute("class", "org-chart flow-graph " + (wide ? "is-columns" : "is-rows"));
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", s.title);
  const node = (id, x, y, width, height, root = false) => {
    const group = svg("g", {
      class: "flow-node " + (root ? "org-root" : "org-department"),
      "data-flow-node": id,
      role: "button",
      tabindex: -1,
      "aria-label": s.nodes[id],
      "aria-pressed": "false",
    });
    group.append(svg("rect", { x, y, width, height, rx: root ? height / 2 : 9, class: "org-bg" }));
    el.append(group);
    return group;
  };
  const lineFor = (ids, points) =>
    el.append(svg("path", { d: routePath(points), "data-links": ids.join(" "), class: "org-wire" }));
  const linesAt = (target, lines, x, y, cls, anchor = "middle", dy = 20) => {
    lines.forEach((line, i) => textAt(target, x, y + i * dy, line, cls, anchor));
  };
  const ids = s.groups.map((_, i) => i);
  const rootW = clamp(textWidth(s.root, 15) + 42, 80, w - 14);
  const rootLines = wrapText(s.root, rootW - 26, 15),
    rootH = Math.max(36, 18 + rootLines.length * 19);
  const rootX = wide || paired ? w / 2 : rootW / 2 + 6,
    bottom = 6 + rootH;
  const root = node(0, rootX - rootW / 2, 6, rootW, rootH, true);
  linesAt(
    root,
    rootLines,
    rootX,
    6 + rootH / 2 - (rootLines.length - 1) * 9.5,
    "org-head",
    "middle",
    19,
  );
  let height;
  if (wide) {
    const y = bottom + 17;
    const titles = s.groups.map(([name]) => wrapText(name, col - 14, 15));
    const roles = s.groups.map(([, items]) => items.flatMap((t) => wrapText(t, col - 14, 13)));
    const headingH = Math.max(...titles.map((a) => a.length)) * 20;
    const tallest = Math.max(...roles.map((a) => a.length));
    const blockH = Math.max(44, headingH + 20 + (tallest ? tallest * 22 + 6 : 0));
    const top = y + 15;
    lineFor(ids, [
      [rootX, bottom],
      [rootX, y],
    ]);
    const centers = ids.map((i) => (i + 0.5) * col);
    const stops = [...new Set([...centers, rootX])].sort((a, b) => a - b);
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1],
        b = stops[i];
      const related = ids.filter((j) => (a >= rootX ? centers[j] >= b : centers[j] <= a));
      lineFor(related, [
        [a, y],
        [b, y],
      ]);
    }
    for (const i of ids) {
      const x = centers[i];
      lineFor(
        [i],
        [
          [x, y],
          [x, top],
        ],
      );
      const group = node(i + 1, col * i + 2, top + 4, col - 4, blockH);
      linesAt(group, titles[i], x, top + 25, "org-name");
      linesAt(group, roles[i], x, top + headingH + 31, "org-role", "middle", 22);
    }
    height = top + blockH + 9;
  } else if (paired) {
    const center = w / 2,
      width = center - 25;
    let top = bottom + 10,
      previous = bottom;
    for (let i = 0; i < count; i += 2) {
      const pair = ids.slice(i, i + 2);
      const titles = pair.map((k) => wrapText(s.groups[k][0], width - 10, 14));
      const h = Math.max(44, ...titles.map((rows) => rows.length * 20 + 12)),
        mid = top + h / 2;
      lineFor(ids.slice(i), [
        [center, previous],
        [center, mid],
      ]);
      for (const [side, index] of pair.entries()) {
        const x = side ? center + 23 : 2;
        const group = node(index + 1, x, top, width, h);
        linesAt(group, titles[side], x + width / 2, mid - (titles[side].length - 1) * 10, "org-name");
        lineFor(
          [index],
          [
            [center, mid],
            [center + (side ? 19 : -19), mid],
          ],
        );
      }
      previous = mid;
      top += h + 1;
    }
    height = top + 3;
  } else {
    const left = 40,
      tail = 19;
    const colWidth = clamp(Math.max(...s.groups.map(([name]) => textWidth(name, 14) + 7)), 58, w * 0.35);
    let top = bottom + 11,
      previous = bottom;
    for (const i of ids) {
      const [name, roles] = s.groups[i];
      const stack = w < 250;
      const title = wrapText(name, stack ? w - left - 16 : colWidth - 3, 14);
      const x = stack ? left + 6 : left + colWidth + 14;
      const jobs = jobLines(roles, w - x - 8);
      const h = Math.max(
        44,
        16 + (stack ? (title.length + jobs.length) * 20 : Math.max(title.length, jobs.length) * 20),
      );
      const y = top + h / 2;
      lineFor(ids.slice(i), [
        [tail, previous],
        [tail, y],
      ]);
      lineFor(
        [i],
        [
          [tail, y],
          [left - 2, y],
        ],
      );
      const group = node(i + 1, left, top, w - left - 2, h);
      const ty = stack ? top + 18 : y - (title.length - 1) * 10;
      const jy = stack ? ty + title.length * 20 : y - (jobs.length - 1) * 10;
      linesAt(group, title, left + 6, ty, "org-name", "start");
      linesAt(group, jobs, x, jy, "org-role", "start");
      if (i) line(el, left + 6, top - 1, w - 6, top - 1, "figure-grid");
      previous = y;
      top += h + 2;
    }
    height = top + 4;
  }
  el.setAttribute("viewBox", [0, 0, w, height].join(" "));
  return el;
}

function organizationShares(s) {
  const section = html("section", "org-shares");
  const header = html("div", "org-shares-heading");
  const total = s.shares.reduce((sum, p) => sum + p.lo, 0);
  const approximate = s.shares.some((p) => p.approx);
  const ranged = s.shares.some((p) => p.hi !== p.lo);
  const sub = ranged ? "估算范围" : (approximate ? "合计约 " : "合计 ") + Number(total.toFixed(2)) + "%";
  header.append(html("strong", null, "人数占比"), html("span", null, sub));
  section.append(header);
  const stats = html("div", "org-stats");
  for (const share of s.shares) {
    const item = html("div", "org-stat");
    const legend = html("div", "org-stat-heading");
    legend.append(html("span", null, share.name), html("b", null, shareLabel(share)));
    const track = html("div", "org-track");
    const fill = html("i", "org-fill"),
      range = html("i", "org-range");
    fill.style.width = share.lo + "%";
    range.style.width = share.hi + "%";
    track.append(range, fill);
    item.append(legend, track);
    stats.append(item);
  }
  section.append(stats);
  return section;
}

function relationTable(s, layout) {
  const wrapper = html("div", "flow-table");
  const table = html("table");
  wrapper.append(table);
  table.setAttribute("aria-label", figureTitle(s) + "的关系清单");
  const row = table.createTHead().insertRow();
  for (const label of s.kind === "org" ? ["负责人", "部门", "岗位"] : ["起点", "关系", "终点"]) {
    const th = html("th", null, label);
    th.scope = "col";
    row.append(th);
  }
  const body = table.createTBody();
  const namedCell = (tr, id) => {
    const button = html("button", "flow-name", s.nodes[id]);
    button.setAttribute("data-flow-node", id);
    button.type = "button";
    tr.insertCell().append(button);
  };
  if (s.kind === "org") {
    for (const [i, [, roles]] of s.groups.entries()) {
      const tr = body.insertRow();
      if (!i) {
        namedCell(tr, 0);
        tr.cells[0].rowSpan = s.groups.length;
      }
      namedCell(tr, i + 1);
      const cell = tr.insertCell();
      cell.dataset.links = String(i);
      cell.textContent = roles.join("、") || "—";
    }
    return wrapper;
  }
  const order = [...new Set(layout.nodes.map((b) => b.id))];
  for (const id of order) {
    const edges = layout.edges.filter((e) => e.from === id);
    if (!edges.length && layout.edges.some((e) => e.to === id)) continue;
    if (!edges.length) {
      const tr = body.insertRow();
      namedCell(tr, id);
      const cell = tr.insertCell();
      cell.colSpan = 2;
      cell.textContent = "没有连线";
    }
    for (const [i, e] of edges.entries()) {
      const tr = body.insertRow();
      if (!i) {
        namedCell(tr, e.from);
        tr.cells[0].rowSpan = edges.length;
      }
      const relation = tr.insertCell();
      relation.className = "flow-verb";
      relation.dataset.links = String(e.index);
      relation.textContent = e.note || "→";
      namedCell(tr, e.to);
    }
  }
  return wrapper;
}

// A wide reporting structure and its operating links need different scales.
// Keep the original IDs on both parts so selecting a team also traces its work.
function combinedMap(s, plan) {
  if (
    plan.mode !== "grouped-graph" ||
    s.nodes.length < 10 ||
    !/公司|团队|组织|协作|部门|岗位|职能|分工|CEO|organization|department/iu.test(
      [s.title, ...s.nodes].join(" "),
    )
  )
    return null;
  const roots = s.nodes.flatMap((_, id) => (plan.edges.some((e) => e.to === id) ? [] : [id]));
  if (roots.length !== 1) return null;
  const root = roots[0],
    leads = plan.edges.filter((e) => e.from === root);
  const rest = plan.edges.filter((e) => e.from !== root);
  if (
    leads.length < 4 ||
    leads.length > 12 ||
    leads.some((e) => e.note) ||
    new Set(leads.map((e) => e.to)).size !== leads.length ||
    !rest.length
  )
    return null;
  const ids = [root, ...leads.map((e) => e.to)];
  const names = ids.map((id) => s.nodes[id]);
  const chart = organizationMap(
    {
      kind: "org",
      title: s.title,
      root: names[0],
      groups: names.slice(1).map((name) => [name, []]),
      shares: [],
      nodes: names,
    },
    plan.width,
  );
  for (const node of chart.querySelectorAll("[data-flow-node]"))
    node.dataset.flowNode = String(ids[Number(node.dataset.flowNode)]);
  for (const line of chart.querySelectorAll("[data-links]"))
    line.dataset.links = line.dataset.links
      .split(" ")
      .map((i) => leads[Number(i)].index)
      .join(" ");
  const map = html("div", "combined-map");
  const head = html("div", "org-shares-heading");
  head.append(html("strong", null, "协作关系"), html("span", null, rest.length + " 条"));
  const list = relationTable(s, { nodes: rest.map((e) => ({ id: e.from })), edges: rest });
  map.append(chart, head, list);
  return map;
}

function describeLinks(s, id) {
  if (s.kind === "org" && id > 0) return [s.root, ...s.groups[id - 1][1]].join("，");
  return s.edges
    .filter(([a, b]) => a === id || b === id)
    .map(([a, b, note]) => s.nodes[a] + (note ? " " + note + " " : " → ") + s.nodes[b])
    .join("，");
}

// Keep selection per mounted figure only. Neither hover, zoom nor switching to the
// reading view sends a new question or changes the stored answer.
function prepareFlow(stage, head, zoom) {
  const org = stage.spec.kind === "org";
  const s = org
    ? {
        ...stage.spec,
        nodes: [stage.spec.root, ...stage.spec.groups.map(([name]) => name)],
        edges: stage.spec.groups.map((_, i) => [0, i + 1, ""]),
      }
    : stage.spec;
  const legend = html("small", "flow-relation");
  const key = svg("svg", { viewBox: "0 0 24 12", width: 24, height: 12, "aria-hidden": "true" });
  key.append(
    svg("path", {
      d: "M1 6H23M18 2L23 6L18 10",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.25,
    }),
  );
  legend.append(key, html("span"));
  const toggle = html("button", "figure-tool flow-toggle");
  toggle.type = "button";
  toggle.title = "查看关系清单";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.setAttribute("aria-pressed", "false");
  toggle.innerHTML =
    '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="flow-list-icon" d="M3 5h1m3 0h10M3 10h1m3 0h10M3 15h1m3 0h10"/><path class="flow-map-icon" d="M7 2h6v4H7ZM2 14h6v4H2Zm10 0h6v4h-6ZM10 6v4m-5 4v-4h10v4"/></svg>';
  const live = html("span", "flow-sr");
  live.setAttribute("role", "status");
  zoom.before(toggle);
  stage.after(live);
  let list = false,
    selected = null,
    current = null;
  function highlight() {
    const related = new Set(),
      incident = new Set();
    if (selected !== null) {
      s.edges.forEach(([from, to], index) => {
        if (from !== selected && to !== selected) return;
        related.add(from);
        related.add(to);
        incident.add(index);
      });
    }
    for (const node of stage.querySelectorAll("[data-flow-node]")) {
      const id = Number(node.dataset.flowNode);
      node.setAttribute("aria-pressed", String(id === selected));
      node.classList.toggle("is-related", id !== selected && related.has(id));
      node.classList.toggle("is-dim", selected !== null && !related.has(id));
    }
    for (const part of stage.querySelectorAll("[data-links]")) {
      const active = part.dataset.links.split(" ").some((k) => incident.has(Number(k)));
      part.classList.toggle("is-active", active);
      part.classList.toggle("is-dim", selected !== null && !active);
    }
  }
  const available = () => [...stage.querySelectorAll("[data-flow-node]")];
  function rove(node, focus = false) {
    current = Number(node.dataset.flowNode);
    for (const b of available()) b.setAttribute("tabindex", b === node ? "0" : "-1");
    if (focus) node.focus({ preventScroll: true });
  }
  function select(id) {
    selected = id === selected ? null : id;
    live.textContent =
      selected === null
        ? "已显示所有关系"
        : describeLinks(s, selected) || s.nodes[selected] + "没有连线";
    highlight();
  }
  stage.addEventListener("click", (e) => {
    const b = e.target.closest("[data-flow-node]");
    if (b) {
      rove(b);
      select(Number(b.dataset.flowNode));
    } else if (selected !== null) select(null);
  });
  stage.addEventListener("keydown", (e) => {
    const b = e.target.closest("[data-flow-node]");
    if (!b || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === "Escape" && selected !== null) {
      e.preventDefault();
      e.stopPropagation();
      select(null);
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && !list) {
      e.preventDefault();
      if (!e.repeat) select(Number(b.dataset.flowNode));
      return;
    }
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const buttons = available(),
      index = buttons.indexOf(b);
    let next;
    if (e.key === "Home" || e.key === "End") next = e.key === "Home" ? buttons[0] : buttons.at(-1);
    else {
      const axis = e.key === "ArrowLeft" || e.key === "ArrowRight" ? "x" : "y";
      const sign = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
      const center = (el) => {
        const box = el.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const here = center(b);
      let score = Infinity;
      for (const target of buttons) {
        const p = center(target),
          distance = (p[axis] - here[axis]) * sign;
        if (distance < 1) continue;
        const off = axis === "x" ? Math.abs(p.y - here.y) : Math.abs(p.x - here.x);
        const cost = distance + off * 2;
        if (cost < score) {
          score = cost;
          next = target;
        }
      }
      next ??= buttons[index + sign];
    }
    if (next) {
      rove(next, true);
      next.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });
  toggle.onclick = () => {
    const scroll = stage.closest(".figure-zoom,#scroll") || document.scrollingElement;
    const top = scroll.scrollTop;
    list = !list;
    toggle.setAttribute("aria-pressed", String(list));
    toggle.title = list ? "查看关系图" : "查看关系清单";
    toggle.setAttribute("aria-label", toggle.title);
    stage.draw(true);
    stage.firstElementChild?.classList.add("flow-switch");
    // In WebKit switching back from the table may temporarily collapse the stage.
    scroll.scrollTop = top;
  };
  stage.drawFlow = (w) => {
    const restore = stage.contains(document.activeElement);
    const plan = org ? { legend: "" } : flowLayout(s, w, textWidth);
    const showLegend = !list && Boolean(plan.legend);
    if (showLegend) toggle.before(legend);
    else legend.remove();
    const toolsWidth = stage.closest(".figure-zoom") ? 194 : 148;
    head.classList.toggle(
      "legend-below",
      showLegend && textWidth(figureTitle(s), 15) + textWidth(plan.legend, 13) + toolsWidth > w,
    );
    legend.lastElementChild.textContent = plan.legend;
    const visual = list
      ? relationTable(s, plan)
      : org
        ? organizationMap(s, w)
        : combinedMap(s, plan) || graph(s, plan);
    stage.replaceChildren(visual);
    const buttons = available();
    for (const node of buttons)
      node.setAttribute("aria-description", describeLinks(s, Number(node.dataset.flowNode)));
    rove(buttons.find((b) => Number(b.dataset.flowNode) === current) || buttons[0], restore);
    highlight();
  };
}

function scene(s, w) {
  const bounds = [];
  for (const [op, x, y, u, v] of s.parts) {
    if (op === "poly" || op === "path") bounds.push(...x);
    else if (op === "arc" || op === "circle") bounds.push([x - u, y - u], [x + u, y + u]);
    else if (op === "rect") bounds.push([x, y], [x + u, y + v]);
    else if (["line", "arrow", "dash"].includes(op)) bounds.push([x, y], [u, v]);
    else bounds.push([x, y]);
  }
  const xs = bounds.map((p) => p[0]),
    ys = bounds.map((p) => p[1]),
    xmin = Math.min(...xs),
    ymin = Math.min(...ys);
  const dx = Math.max(1, Math.max(...xs) - xmin),
    dy = Math.max(1, Math.max(...ys) - ymin);
  const scale = Math.min((w - 54) / dx, (w < 420 ? 235 : 268) / dy, 10);
  const h = Math.max(108, dy * scale + 50),
    X = (x) => w / 2 + (x - xmin - dx / 2) * scale,
    Y = (y) => h / 2 + (y - ymin - dy / 2) * scale;
  const { el, arrow } = frame(w, h, s),
    notes = [],
    segments = [];
  const note = (x, y, label) => {
    if (label) notes.push([x, y, label]);
  };
  const layer = {
    poly: 0,
    circle: 0,
    rect: 0,
    line: 1,
    path: 1,
    dash: 1,
    arc: 1,
    arrow: 2,
    dot: 3,
    text: 4,
  };
  const sorted = [...s.parts].sort((a, b) => layer[a[0]] - layer[b[0]]);
  for (const [op, x, y, u, v, t] of sorted) {
    if (["line", "arrow", "dash"].includes(op)) {
      const x1 = X(x),
        y1 = Y(y),
        x2 = X(u),
        y2 = Y(v);
      segments.push([x1, y1, x2, y2]);
      line(
        el,
        x1,
        y1,
        x2,
        y2,
        op === "arrow" ? "figure-vector" : "figure-edge",
        op === "arrow" ? { "marker-end": arrow } : op === "dash" ? { "stroke-dasharray": "5 5" } : {},
      );
      const a = Math.atan2(y2 - y1, x2 - x1);
      if (op === "arrow") note(...point(x2, y2, 14, a), t);
      else note(...point((x1 + x2) / 2, (y1 + y2) / 2, 13, a - Math.PI / 2), t);
    } else if (op === "circle") {
      el.append(svg("circle", { cx: X(x), cy: Y(y), r: u * scale, class: "figure-shape" }));
      note(X(x), Y(y), v);
    } else if (op === "rect") {
      el.append(
        svg("rect", {
          x: X(x),
          y: Y(y),
          width: u * scale,
          height: v * scale,
          rx: 4,
          class: "figure-shape",
        }),
      );
      note(X(x + u / 2), Y(y + v / 2), t);
    } else if (op === "dot") {
      el.append(svg("circle", { cx: X(x), cy: Y(y), r: 3.3, class: "figure-dot" }));
      note(X(x) + 9, Y(y) - 12, u);
    } else if (op === "text") note(X(x), Y(y), u);
    else if (op === "poly" || op === "path") {
      const pts = x.map(([px, py]) => [X(px), Y(py)]);
      if (op === "poly") polygon(el, pts, "figure-shape");
      else
        el.append(
          svg("polyline", { points: pts.map((p) => p.join(",")).join(" "), class: "figure-edge" }),
        );
      if (op === "poly") pts.push(pts[0]);
      for (let i = 1; i < pts.length; i++) segments.push([...pts[i - 1], ...pts[i]]);
    } else if (op === "arc") arc(el, X(x), Y(y), u * scale, rad(v), rad(t));
  }
  const annotate = labelLayer(el, w, h, [], segments);
  for (const n of notes) annotate(...n);
  return el;
}
function bars(s) {
  const box = html("div", "figure-bars"),
    min = Math.min(0, ...s.data.map((d) => d[1])),
    max = Math.max(0, ...s.data.map((d) => d[1])),
    span = max - min || 1;
  for (const [label, value] of s.data) {
    const row = html("div", "figure-bar-row");
    const field = html("span", "figure-track"),
      bar = html("i", "figure-bar"),
      zero = html("i", "figure-zero");
    zero.style.left = (-min / span) * 100 + "%";
    if (value < 0) bar.classList.add("negative");
    bar.style.left = ((Math.min(0, value) - min) / span) * 100 + "%";
    bar.style.width = (Math.abs(value) / span) * 100 + "%";
    field.append(zero, bar);
    row.append(
      html("span", "figure-bar-label", label),
      field,
      html("span", "figure-number", fmt(value) + (s.unit ? " " + s.unit : "")),
    );
    box.append(row);
  }
  return box;
}
function step(span, target) {
  const raw = span / target,
    mag = 10 ** Math.floor(Math.log10(raw)),
    r = raw / mag;
  return (r > 5 ? 10 : r > 2 ? 5 : r > 1 ? 2 : 1) * mag;
}
// Use the same geometry for points A, B and E and their curves. The long-run
// curve stays vertical regardless of the sampling resolution or screen width.
function phillipsChart(s, stage, w) {
  const mode = stage.phillipsMode;
  const shift = mode === "overview" || mode === "shift";
  const points = mode === "overview" || mode === "demand";
  const h = clamp(Math.round(w * 0.51), 250, 340);
  const { el, arrow } = frame(w, h, s);
  el.classList.add("phillips-graph");
  el.dataset.view = mode;
  const numerical = s.expectedInflation !== null;
  const x0 = numerical ? clamp(textWidth(s.expectedInflation + "%", 12) + 14, 42, w * 0.25) : 20;
  const right = w - 10,
    top = 33,
    bottom = h - 45;
  const plotHeight = bottom - top,
    leftEnd = x0 + (w < 370 ? 10 : 25),
    rightEnd = right - (w < 370 ? 54 : 70);
  const u = (leftEnd + rightEnd) / 2;
  const down = s.direction === "down";
  const change = (down ? 1 : -1) * 0.235 * plotHeight;
  const equilibrium = top + (down ? 0.402 : 0.598) * plotHeight;
  const bend = numerical ? 0 : 0.23;
  const X = (t) => leftEnd + t * (rightEnd - leftEnd);
  const Y = (t, dy = 0) =>
    equilibrium + dy + plotHeight * (0.54 * (t - 0.5) - bend * (t - 0.5) * (t - 0.5));
  function curve(dy, cls, name) {
    const y0 = Y(0, dy),
      y1 = Y(1, dy);
    const control = 2 * Y(0.5, dy) - (y0 + y1) / 2;
    el.append(
      svg("path", {
        d: "M" + leftEnd + " " + y0 + " Q" + u + " " + control + " " + rightEnd + " " + y1,
        class: "pc-curve " + cls,
      }),
    );
    textAt(el, rightEnd + 7, y1, name, "pc-symbol " + cls + "-label", "start");
  }
  function pointAt(t, dy, name, dx, labelDy, muted = false) {
    const x = X(t),
      y = Y(t, dy);
    el.append(
      svg("circle", {
        cx: x,
        cy: y,
        r: 4,
        class: "pc-point" + (muted ? " is-muted" : ""),
        "data-point": name,
      }),
    );
    textAt(el, x + dx, y + labelDy, name, "pc-point-label");
  }
  function guide(y, value) {
    if (value === null) return;
    line(el, x0, y, u, y, "pc-guide");
    textAt(el, x0 - 7, y, value + "%", "pc-guide-label", "end");
  }
  line(el, x0, bottom, right, bottom, "pc-axis", { "marker-end": arrow });
  line(el, x0, bottom, x0, top - 5, "pc-axis", { "marker-end": arrow });
  textAt(el, 3, 11, "通胀率 (%)", "pc-axis-label", "start");
  textAt(el, right, bottom + 23, "失业率 (%)", "pc-axis-label", "end");
  guide(equilibrium, s.expectedInflation);
  if (shift) guide(equilibrium + change, s.newExpectedInflation);
  line(el, u, top - 2, u, bottom, "pc-long");
  textAt(el, u, 11, "LRPC", "pc-symbol");
  line(el, u, bottom - 2, u, bottom + 4, "pc-axis");
  const rate = s.naturalRate === null ? "u*" : "u* = " + s.naturalRate + "%";
  textAt(el, u, bottom + 23, rate, "pc-natural");
  if (shift) {
    curve(change, "pc-after", "SRPC₂");
    const t = 0.87,
      dir = Math.sign(change);
    line(el, X(t), Y(t) + 4 * dir, X(t), Y(t, change) - 4 * dir, "pc-shift", { "marker-end": arrow });
  }
  curve(0, "pc-before", shift ? "SRPC₁" : "SRPC");
  if (points) {
    pointAt(0.215, 0, "A", -10, 14);
    pointAt(0.745, 0, "B", -9, 15);
  }
  pointAt(0.5, 0, "E", 12, -13, mode === "demand");
  if (mode === "shift" && s.cause !== "supply") pointAt(0.5, change, "E′", 13, -13);
  if (mode === "demand") {
    const a = down ? 0.29 : 0.67,
      b = down ? 0.415 : 0.55;
    line(el, X(a), Y(a), X(b), Y(b), "pc-motion", { "marker-end": arrow });
  }
  const summary = phillipsNote(s, mode);
  // Only replay the change when a reader chooses a view, never on resize or zoom.
  stage.playChange = () => {
    if (document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches || !el.animate) return;
    const timing = { duration: 800, easing: "cubic-bezier(.3,0,.2,1)" };
    if (mode === "demand") {
      const spot = svg("circle", {
        cx: 0,
        cy: 0,
        r: 5.25,
        class: "pc-point pc-traveler",
        "aria-hidden": "true",
      });
      el.append(spot);
      const frames = Array.from({ length: 25 }, (_, i) => {
        const t = down ? 0.215 + (0.53 * i) / 24 : 0.745 - (0.53 * i) / 24;
        return { transform: "translate(" + X(t) + "px," + Y(t) + "px)" };
      });
      const movement = spot.animate(frames, timing);
      movement.finished.then(
        () => spot.remove(),
        () => spot.remove(),
      );
    } else if (mode === "shift") {
      for (const line of el.querySelectorAll(".pc-after,.pc-after-label")) {
        line.animate(
          [
            { transform: "translateY(" + -change + "px)", opacity: 0.22 },
            { transform: "translateY(0)", opacity: 1 },
          ],
          timing,
        );
      }
      for (const mark of el.querySelectorAll("[data-point='E′'],[data-point='E′'] + text")) {
        mark.animate([{ opacity: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], timing);
      }
    }
  };
  el.querySelector("desc").textContent = summary;
  el.setAttribute("aria-label", "菲利普斯曲线，横轴失业率，纵轴通胀率。" + summary);
  return el;
}

const phillipsViews = [
  ["overview", "总览"],
  ["demand", "沿线移动"],
  ["shift", "曲线移动"],
  ["longrun", "长期均衡"],
];
function phillipsNote(s, mode) {
  const down = s.direction === "down";
  if (mode === "demand")
    return down
      ? "A → B　总需求减少，失业率上升、通胀率下降。经济沿原来的短期曲线移动。"
      : "B → A　总需求增加，失业率下降、通胀率上升。经济沿原来的短期曲线移动。";
  if (mode === "shift" && s.cause === "supply")
    return down
      ? "有利供给冲击使短期曲线向左下移动，短期内通胀率和失业率都可能下降。"
      : "不利供给冲击使短期曲线向右上移动，短期内通胀率和失业率都可能上升。";
  if (mode === "shift")
    return down
      ? "预期通胀率下降时，同一失业率对应更低的通胀率，短期曲线从 SRPC₁ 下移到 SRPC₂。"
      : "预期通胀率上升时，同一失业率对应更高的通胀率，短期曲线从 SRPC₁ 上移到 SRPC₂。";
  if (mode === "longrun")
    return "E 是短期与长期曲线的交点。此时失业率等于自然失业率 u*，实际通胀率等于预期通胀率。";
  const cause =
    s.cause === "supply"
      ? down
        ? "有利供给冲击"
        : "不利供给冲击"
      : "预期通胀率" + (down ? "下降" : "上升");
  return "A、B 在同一条短期曲线上。虚线是" + cause + "后的短期曲线，竖线标出自然失业率 u*。";
}
function setupPhillips(fig, stage) {
  const s = stage.spec;
  stage.phillipsMode = s.mode;
  const controls = html("div", "pc-controls");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "切换菲利普斯曲线讲解");
  const note = html("p", "pc-note", phillipsNote(s, s.mode));
  note.setAttribute("aria-live", "polite");
  const buttons = phillipsViews.map(([key, name], i) => {
    const btn = html("button", "pc-view", name);
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(key === s.mode));
    btn.onclick = () => {
      if (stage.phillipsMode === key) return;
      const scroll = stage.closest(".figure-zoom,#scroll") || document.scrollingElement;
      const pos = scroll.scrollTop;
      stage.phillipsMode = key;
      for (const other of buttons) other.setAttribute("aria-pressed", String(other === btn));
      stage.draw(true);
      stage.firstElementChild?.classList.add("pc-switch");
      stage.playChange?.();
      note.textContent = phillipsNote(s, key);
      scroll.scrollTop = pos;
    };
    btn.onkeydown = (event) => {
      const keys = {
        ArrowRight: (i + 1) % buttons.length,
        ArrowLeft: (i + buttons.length - 1) % buttons.length,
        Home: 0,
        End: buttons.length - 1,
      };
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      const next = buttons[keys[event.key]];
      next.focus({ preventScroll: true });
      next.click();
    };
    return btn;
  });
  controls.append(...buttons);
  fig.append(controls, note);
}

function plot(s, stage, w) {
  const series = stage.series;
  if (!series.length) return html("p", "figure-fallback", "无法解析这个函数表达式。");
  const [x0, x1] = s.x,
    a = stage.parameter ?? s.a?.[2] ?? 1,
    h = Math.min(270, Math.max(185, w * 0.48));
  const { el } = frame(w, h, s),
    left = 52,
    right = w - 21,
    top = 16,
    bottom = h - 32,
    N = Math.max(180, Math.min(420, Math.floor(w)));
  const xs = (i) => x0 + (i * (x1 - x0)) / N;
  const points = series.map((it) => Array.from({ length: N + 1 }, (_, i) => it.fn(xs(i), a)));
  const vals = points
    .flat()
    .filter((n) => Number.isFinite(n) && Math.abs(n) < 1e100)
    .sort((a, b) => a - b);
  if (!vals.length) return html("p", "figure-fallback", "这个区间内没有可绘制的实数值。");
  let [lo, hi] = s.y || [
    vals[Math.floor((vals.length - 1) * 0.02)],
    vals[Math.ceil((vals.length - 1) * 0.98)],
  ];
  if (!s.y) {
    if (lo === hi) {
      const d = Math.max(1, Math.abs(lo) * 0.1);
      lo -= d;
      hi += d;
    }
    if (s.a && stage.range && lo >= stage.range[0] && hi <= stage.range[1]) {
      [lo, hi] = stage.range;
    } else if (s.a) {
      lo = Math.min(lo, stage.range?.[0] ?? lo);
      hi = Math.max(hi, stage.range?.[1] ?? hi);
      stage.range = [lo, hi];
    }
    const pad = (hi - lo) * 0.12;
    lo -= pad;
    hi += pad;
  }
  const X = (x) => left + ((x - x0) / (x1 - x0)) * (right - left),
    Y = (y) => bottom - ((y - lo) / (hi - lo)) * (bottom - top);
  const sx = step(x1 - x0, w > 420 ? 6 : 3),
    sy = step(hi - lo, 4);
  for (let j = 0; j < 12; j++) {
    const x = (Math.ceil(x0 / sx) + j) * sx;
    if (x > x1) break;
    line(el, X(x), top, X(x), bottom, "figure-grid");
    el.append(
      svg("text", { x: X(x), y: bottom + 21, "text-anchor": "middle", class: "figure-tick" }, fmt(x)),
    );
  }
  for (let j = 0; j < 12; j++) {
    const y = (Math.ceil(lo / sy) + j) * sy;
    if (y > hi) break;
    line(el, left, Y(y), right, Y(y), "figure-grid");
    el.append(
      svg("text", { x: left - 9, y: Y(y) + 2, "text-anchor": "end", class: "figure-tick" }, fmt(y)),
    );
  }
  if (x0 <= 0 && x1 >= 0) line(el, X(0), top, X(0), bottom, "figure-axis");
  if (lo <= 0 && hi >= 0) line(el, left, Y(0), right, Y(0), "figure-axis");
  points.forEach((list, k) => {
    let d = "",
      prev = null;
    list.forEach((y, i) => {
      if (!Number.isFinite(y) || y < lo || y > hi) {
        prev = null;
        return;
      }
      const py = Y(y);
      d +=
        (prev === null || Math.abs(py - prev) > (bottom - top) * 0.72 ? " M" : " L") +
        X(xs(i)).toFixed(2) +
        " " +
        py.toFixed(2);
      prev = py;
    });
    el.append(svg("path", { d, class: "figure-curve curve-" + k }));
  });
  if (!s.a) {
    const x = stage.parameter ?? (x0 + x1) / 2;
    line(el, X(x), top, X(x), bottom, "figure-cursor");
    for (const it of series) {
      const y = it.fn(x, a);
      if (y >= lo && y <= hi)
        el.append(svg("circle", { cx: X(x), cy: Y(y), r: 3, class: "figure-dot" }));
    }
  }
  return el;
}
// Draw all forces relative to the body's centre. The surface, its normal and the
// tangent use the same angle, so the diagram stays consistent at any screen width.
function forcePanel(body, s) {
  const incline = body.type === "incline";
  const panel = html("section", "force-panel");
  const title = incline ? (body.angle ? "斜面上的物块" : "水平面上的物块") : "悬挂的小球";
  const w = 302,
    h = 222;
  const { el, arrow } = frame(w, h, s);
  el.setAttribute("aria-label", title);
  el.querySelector("title").textContent = title;
  const keys = [];
  const origin = [151, 109];
  let gravityLabel = [origin[0] + 19, origin[1] + 60];
  let gravity = 69;
  const vector = (end, symbol, name, where) => {
    const group = svg("g", { class: "force-arrow", "data-force": symbol });
    line(group, ...origin, ...end, "figure-vector", { "marker-end": arrow });
    textAt(group, ...where, symbol, "force-symbol");
    el.append(group);
    keys.push({ symbol, name, group });
  };
  if (incline) {
    const a = rad(body.angle),
      dir = body.rise === "right" ? 1 : -1;
    const tangent = [dir * Math.cos(a), -Math.sin(a)],
      normal = [-dir * Math.sin(a), -Math.cos(a)];
    const along = (p, d, v) => [p[0] + d * v[0], p[1] + d * v[1]];
    const contact = along(origin, -16, normal);
    const half = Math.min(122, 78 / Math.max(0.001, Math.sin(a)));
    const foot = along(contact, -half, tangent),
      peak = along(contact, half, tangent);
    const corner = [peak[0], foot[1]];
    if (Math.abs(foot[1] - origin[1] - gravity) < 9) gravity = foot[1] - origin[1] - 10;
    gravityLabel = [origin[0] + dir * 21, Math.abs(foot[1] - 164) < 13 ? 185 : 164];
    if (body.angle > 0) {
      polygon(el, [foot, peak, corner], "force-ramp");
      line(el, ...foot, ...corner, "force-guide");
      line(el, ...corner, ...peak, "force-guide");
    }
    line(el, ...foot, ...peak, "force-surface");
    for (let d = -half + 5; d < half - 4; d += 8) {
      const p = along(contact, d, tangent);
      line(el, ...p, ...along(along(p, -4, normal), 3, tangent), "force-hatch");
    }
    if (body.angle >= 9 && body.angle <= 78) {
      const base = dir > 0 ? 0 : Math.PI;
      arc(el, ...foot, 25, base, base - dir * a);
      const mark = point(...foot, 40, base - (dir * a) / 2);
      textAt(
        el,
        ...mark,
        s.legacy || body.angle < 25 || body.angle > 54 ? "θ" : fmt(body.angle) + "°",
        "force-angle-label",
      );
    }
    const [cx, cy] = origin;
    el.append(
      svg("rect", {
        x: cx - 23,
        y: cy - 16,
        width: 46,
        height: 32,
        rx: 2.5,
        transform: "rotate(" + -dir * body.angle + " " + cx + " " + cy + ")",
        class: "force-object",
      }),
    );
    const balanced = body.static && body.friction === "up";
    const top = along(origin, balanced ? Math.max(7, gravity * Math.cos(a)) : 72, normal);
    vector(
      top,
      "N",
      "支持力",
      along(origin, Math.max(36, Math.hypot(top[0] - cx, top[1] - cy) + 14), normal),
    );
    if (body.friction !== "none" && !(balanced && body.angle === 0)) {
      const sign = body.friction === "up" ? 1 : -1;
      const len = balanced ? Math.max(7, gravity * Math.sin(a)) : 69;
      const friction = along(origin, sign * len, tangent);
      vector(friction, "f", "摩擦力", along(origin, sign * Math.max(37, len + 15), tangent));
    }
  } else {
    // Rope is drawn through the ball's centre, from the same anchor that defines T.
    const a = rad(body.angle),
      dx = Math.sin(a),
      dy = -Math.cos(a);
    const length = Math.min(89 / Math.max(0.001, Math.abs(dy)), 112 / Math.max(0.001, Math.abs(dx)));
    const move = (d) => [origin[0] + dx * d, origin[1] + dy * d];
    const [ax, ay] = move(length);
    const xmin = clamp(ax - 50, 8, w - 108);
    for (let offset = 3; offset < 100; offset += 7)
      line(el, xmin + offset, ay - 5, xmin + offset - 3, ay, "force-hatch");
    line(el, xmin, ay, xmin + 100, ay, "force-surface");
    line(el, ax, ay, ...origin, "force-string");
    el.append(svg("circle", { cx: ax, cy: ay, r: 3, class: "force-anchor" }));
    el.append(svg("circle", { cx: origin[0], cy: origin[1], r: 21, class: "force-object" }));
    const tip = move(69);
    vector(tip, "T", "拉力", [tip[0] + 16 * Math.cos(a), tip[1] + 16 * Math.sin(a) + 2]);
  }
  vector([origin[0], origin[1] + gravity], "mg", "重力", gravityLabel);
  el.append(svg("circle", { cx: origin[0], cy: origin[1], r: 3.4, class: "force-origin" }));
  const legend = html("div", "force-legend");
  function select(symbol) {
    for (const entry of keys) {
      entry.group.classList.toggle("is-muted", Boolean(symbol && entry.symbol !== symbol));
      entry.button.setAttribute("aria-pressed", String(entry.symbol === symbol));
    }
  }
  for (const entry of keys.sort((a, b) => Number(b.symbol === "mg") - Number(a.symbol === "mg"))) {
    const button = html("button", "force-key");
    button.type = "button";
    button.title = "突出显示" + entry.name;
    button.setAttribute("aria-pressed", "false");
    button.append(html("i", null, entry.symbol), document.createTextNode(entry.name));
    entry.button = button;
    button.addEventListener("click", () =>
      select(button.getAttribute("aria-pressed") === "true" ? null : entry.symbol),
    );
    legend.append(button);
  }
  el.querySelector("desc").textContent =
    keys.map((e) => e.symbol + " " + e.name).join("，") +
    (incline ? "；支持力与接触面垂直" : "；拉力沿绳指向悬点");
  const heading = html("h4", "force-title", title);
  if (incline && body.angle && !s.legacy && (body.angle < 25 || body.angle > 54))
    heading.append(document.createTextNode(" · " + fmt(body.angle) + "°"));
  panel.append(heading, el, legend);
  return panel;
}
function forceDiagram(s) {
  const grid = html("div", "force-layout");
  for (const body of s.bodies) grid.append(forcePanel(body, s));
  return grid;
}

function refraction(s, stage, w) {
  const angle = stage.parameter ?? s.angle,
    theta = rad(angle);
  const sinR = (s.n[0] / s.n[1]) * Math.sin(theta),
    internal = sinR > 1 + 1e-12;
  const beta = internal ? theta : Math.asin(Math.min(1, sinR));
  const h = clamp(w * 0.48, 232, 288),
    cx = w / 2,
    cy = h / 2;
  const { el, arrow } = frame(w, h, s);
  el.append(svg("rect", { x: 0, y: cy, width: w, height: h - cy, rx: 2, class: "figure-medium" }));
  line(el, 0, cy, w, cy, "figure-axis");
  line(el, cx, 9, cx, h - 9, "figure-guide");
  const segments = [
    [cx, 9, cx, h - 9],
    [0, cy, w, cy],
  ];
  const labels = [];
  const ray = (angle, direction, incident) => {
    const dx = Math.sin(angle) * (incident ? -1 : 1),
      dy = direction * Math.cos(angle);
    const distance = Math.min((cx - 15) / (Math.abs(dx) || 1e-6), (cy - 24) / (Math.abs(dy) || 1e-6));
    const position = (f) => [cx + dx * distance * f, cy + dy * distance * f];
    const end = position(1);
    if (incident) {
      line(el, ...end, ...position(0.53), "figure-ray", { "marker-end": arrow });
      line(el, ...position(0.53), cx, cy, "figure-ray");
    } else line(el, cx, cy, ...end, "figure-ray", { "marker-end": arrow });
    segments.push([cx, cy, ...end]);
    const [x, y] = position(0.7);
    labels.push([
      x + (incident ? -28 : 28),
      y + (direction > 0 ? -8 : 8),
      incident ? "入射光" : internal ? "反射光" : "折射光",
    ]);
  };
  ray(theta, -1, true);
  ray(beta, internal ? -1 : 1, false);
  arc(el, cx, cy, 26, -Math.PI / 2, -Math.PI / 2 - theta);
  arc(
    el,
    cx,
    cy,
    26,
    internal ? -Math.PI / 2 : Math.PI / 2,
    internal ? beta - Math.PI / 2 : Math.PI / 2 - beta,
  );
  el.append(svg("circle", { cx, cy, r: 3, class: "figure-dot" }));
  const annotate = labelLayer(el, w, h, [], segments);
  for (const i of [0, 1]) {
    const label = s.media[i] + "   n = " + fmt(s.n[i]);
    annotate(
      Math.min(82, textWidth(label) / 2 + 12),
      i === 0 ? 15 : h - 15,
      label,
      "figure-medium-label",
    );
  }
  annotate(cx + 25, 14, "法线", "figure-medium-label");
  for (const note of labels) annotate(...note);
  stage.readout = (internal ? "全反射，反射角 " : "折射角 ") + fmt((beta * 180) / Math.PI) + "°";
  el.querySelector("desc").textContent =
    s.media[0] + "射向" + s.media[1] + "，入射角 " + fmt(angle) + "°；" + stage.readout;
  return el;
}
function triangle(s, w) {
  const [a, b, c] = s.sides;
  const xx = (b * b + c * c - a * a) / (2 * c),
    yy = Math.sqrt(Math.max(0, b * b - xx * xx));
  const xmin = Math.min(0, xx),
    xmax = Math.max(c, xx);
  const unitWidth = textWidth(fmt(Math.max(...s.sides)) + s.unit);
  const scale = Math.min(
    (w - Math.min(w * 0.45, Math.max(72, unitWidth + 42))) / (xmax - xmin),
    202 / (yy || 1),
  );
  const h = Math.max(126, yy * scale + 64);
  const shift = (w - (xmax - xmin) * scale) / 2 - xmin * scale;
  const points = [
    [shift, h - 34],
    [shift + c * scale, h - 34],
    [shift + xx * scale, h - 34 - yy * scale],
  ];
  const { el } = frame(w, h, s);
  polygon(el, points, "figure-shape");
  const middle = [
    (points[0][0] + points[1][0] + points[2][0]) / 3,
    (points[0][1] + points[1][1] + points[2][1]) / 3,
  ];
  const segments = points.map((p, i) => [...p, ...points[(i + 1) % 3]]);
  const annotate = labelLayer(el, w, h, [], segments);
  points.forEach(([x, y], i) => {
    const [px, py] = points[(i + 1) % 3],
      [qx, qy] = points[(i + 2) % 3];
    const u = [px - x, py - y],
      v = [qx - x, qy - y],
      l = Math.hypot(...u),
      m = Math.hypot(...v);
    if (l >= 26 && m >= 26 && Math.abs(u[0] * v[0] + u[1] * v[1]) < l * m * 0.00001) {
      const k = Math.min(13, l / 5, m / 5),
        u1 = u.map((n) => (n * k) / l),
        v1 = v.map((n) => (n * k) / m);
      el.append(
        svg("polyline", {
          points: [
            [x + u1[0], y + u1[1]],
            [x + u1[0] + v1[0], y + u1[1] + v1[1]],
            [x + v1[0], y + v1[1]],
          ]
            .map((p) => p.join(","))
            .join(" "),
          class: "figure-angle",
        }),
      );
    }
    const alpha = Math.atan2(y - middle[1], x - middle[0]);
    el.append(svg("circle", { cx: x, cy: y, r: 2.5, class: "figure-dot" }));
    annotate(...point(x, y, 16, alpha), ["A", "B", "C"][i], "figure-vertex");
  });
  segments.forEach(([x, y, px, py], i) => {
    const a = Math.atan2(py - y, px - x) + Math.PI / 2;
    const value = fmt(s.sides[(i + 2) % 3]) + (s.unit ? " " + s.unit : "");
    annotate(...point((x + px) / 2, (y + py) / 2, 15, a), value, "figure-measure");
  });
  return el;
}
function vectors(s, w) {
  const h = clamp(w * 0.48, 195, 268),
    extX = [0, ...s.data.map((v) => v[1])],
    extY = [0, ...s.data.map((v) => v[2])];
  const minX = Math.min(...extX),
    maxX = Math.max(...extX),
    minY = Math.min(...extY),
    maxY = Math.max(...extY);
  const margin = Math.min(w * 0.24, Math.max(37, ...s.data.map((v) => textWidth(v[0]) / 2 + 10)));
  const scale = Math.min((w - margin * 2) / (maxX - minX || 1e-12), (h - 65) / (maxY - minY || 1e-12));
  const cx = w / 2 - ((minX + maxX) * scale) / 2,
    cy = h / 2 + ((minY + maxY) * scale) / 2;
  const { el, arrow } = frame(w, h, s),
    segments = [];
  line(el, 7, cy, w - 7, cy, "figure-grid");
  line(el, cx, 7, cx, h - 7, "figure-grid");
  for (const [i, [, x, y]] of s.data.entries()) {
    const tx = cx + x * scale,
      ty = cy - y * scale;
    if (x || y) line(el, cx, cy, tx, ty, "figure-curve curve-" + i, { "marker-end": arrow });
    segments.push([cx, cy, tx, ty]);
  }
  el.append(svg("circle", { cx, cy, r: 3, class: "figure-dot" }));
  const annotate = labelLayer(el, w, h, [], segments);
  for (const [i, [name, x, y]] of s.data.entries()) {
    const [, , tx, ty] = segments[i];
    annotate(tx + (x === 0 ? 16 : 0), ty + (y >= 0 ? -15 : 15), name);
  }
  return el;
}
class DrawingStage extends HTMLElement {
  connectedCallback() {
    if (!this.spec) return;
    if (this.clientWidth) this.draw();
    this.observer ??= new ResizeObserver(() => {
      // The SVG's height can change with its width. Commit that height outside
      // the current ResizeObserver pass, including when a dialog opens.
      if (this.redraw) return;
      this.redraw = requestAnimationFrame(() => {
        this.redraw = null;
        if (this.isConnected && this.clientWidth) this.draw();
      });
    });
    this.observer.observe(this);
  }
  disconnectedCallback() {
    this.observer?.disconnect();
    if (this.redraw) cancelAnimationFrame(this.redraw);
    this.redraw = null;
  }
  draw(force = false) {
    if (!this.spec) return;
    // Keep the diagram's viewBox stable so enlarging a graph also enlarges the type.
    const zoomGraph =
      ["flow", "cycle", "org", "phillips"].includes(this.spec.kind) && this.closest(".figure-zoom");
    const w = Math.max(200, Math.min(zoomGraph ? 690 : 850, Math.floor(this.clientWidth || 440)));
    if (!force && this.width === w) return;
    this.width = w;
    const s = this.spec;
    if (this.drawFlow) return this.drawFlow(w);
    if (s.kind === "phillips") {
      this.replaceChildren(phillipsChart(s, this, w));
      return;
    }
    this.replaceChildren(
      s.kind === "refraction"
        ? refraction(s, this, w)
        : s.kind === "triangle"
          ? triangle(s, w)
          : s.kind === "vectors"
            ? vectors(s, w)
            : s.kind === "scene"
              ? scene(s, w)
              : s.kind === "plot"
                ? plot(s, this, w)
                : html("p", "figure-fallback", "暂不支持此图示"),
    );
  }
}
if (!customElements.get("aichat-drawing")) customElements.define("aichat-drawing", DrawingStage);
function setupControls(figure, stage, head) {
  const s = stage.spec;
  const optical = s.kind === "refraction";
  if (s.kind === "plot") {
    stage.series = s.f.map((expr) => ({ expr, fn: compileExpression(expr) })).filter((item) => item.fn);
    if (!stage.series.length) {
      stage.replaceWith(html("p", "figure-fallback", "无法解析函数表达式：" + s.f.join("，")));
      return;
    }
    const legend = html("div", "figure-legend");
    stage.series.forEach(({ expr }, i) => {
      const item = html("span");
      item.append(
        html("i", "curve-" + i),
        document.createTextNode(
          "y = " +
            expr
              .replace(/\^2(?![\d.])/g, "²")
              .replace(/\^3(?![\d.])/g, "³")
              .replace(/\*/g, "·"),
        ),
      );
      legend.append(item);
    });
    head.after(legend);
  }
  const control = html("label", "figure-control"),
    slider = html("input"),
    output = html("output");
  const [min, max] = optical ? [0, Math.max(89, s.angle)] : s.a || s.x;
  slider.type = "range";
  slider.min = min;
  slider.max = max;
  slider.step = optical ? 0.1 : (max - min) / 200;
  slider.value = String(optical ? s.angle : (s.a?.[2] ?? (min + max) / 2));
  slider.setAttribute("aria-label", optical ? "调节入射角" : s.a ? "调整参数 a" : "查看横坐标 x");
  const name = optical ? "入射角" : s.a ? "参数 a" : "横坐标 x";
  const update = () => {
    const n = Number(slider.value);
    slider.style.setProperty("--slider-fill", ((n - min) / (max - min)) * 100 + "%");
    stage.parameter = n;
    stage.draw(true);
    if (optical) output.textContent = fmt(n) + "°　" + stage.readout;
    else {
      const results = s.a ? "" : "　y = " + stage.series.map((it) => fmt(it.fn(n, 1))).join(" / ");
      output.textContent = (s.a ? "a" : "x") + " = " + Number(n.toPrecision(5)) + results;
    }
    slider.setAttribute("aria-valuetext", output.textContent);
  };
  control.append(html("span", null, name), slider, output);
  figure.append(control);
  slider.oninput = update;
  update();
}
function addSaveButton(figure, trigger) {
  if (figure.querySelector(".figure-fallback")) return () => {};
  const button = html("button", "figure-tool figure-save");
  const status = html("small", "export-status");
  status.setAttribute("role", "status");
  button.type = "button";
  button.title = "保存为 PNG";
  button.setAttribute("aria-label", button.title);
  button.innerHTML =
    '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="save-icon" d="M10 2v10m-4-4 4 4 4-4M3 12v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4"/><path class="saved-icon" d="m4 10 4 4 8-9"/></svg>';
  let timer;
  button.onclick = async () => {
    if (button.hasAttribute("aria-busy")) return;
    clearTimeout(timer);
    button.setAttribute("aria-busy", "true");
    button.classList.remove("is-saved");
    status.textContent = "";
    try {
      const { saveFigure } = await import("./figure-export.js?v=20261213b");
      await saveFigure(figure, figure.querySelector(".figure-head > span").textContent);
      button.classList.add("is-saved");
      status.textContent = "已生成图片";
    } catch {
      status.textContent = "图片生成失败，请重试";
    } finally {
      button.removeAttribute("aria-busy");
      timer = setTimeout(() => {
        button.classList.remove("is-saved");
        status.textContent = "";
      }, 2000);
    }
  };
  trigger.before(status, button);
  return () => {
    clearTimeout(timer);
    status.remove();
    button.remove();
  };
}

function populate(fig, head, zoom, s) {
  if (s.kind === "phillips")
    zoom.before(
      html(
        "small",
        "pc-tag",
        s.naturalRate !== null || s.expectedInflation !== null ? "示例数值" : "AP 宏观经济",
      ),
    );
  if (s.kind === "forces") fig.append(forceDiagram(s));
  else if (s.kind === "bars") fig.append(bars(s));
  else {
    const stage = document.createElement("aichat-drawing");
    stage.spec = s;
    fig.append(stage);
    if (s.kind === "phillips") setupPhillips(fig, stage);
    if (s.nodes || s.kind === "org") prepareFlow(stage, head, zoom);
    if (s.kind === "org" && s.shares.length) fig.append(organizationShares(s));
    if (s.kind === "plot" || s.kind === "refraction") setupControls(fig, stage, head);
  }
}

export function buildFigure(s) {
  return figureFrame(s, populate, addSaveButton);
}
