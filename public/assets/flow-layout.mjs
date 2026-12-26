// Work in CSS pixels. The caller supplies font metrics so layout can also be tested without a DOM.
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const sameNote = (edges) =>
  edges.length > 1 && edges[0].note && edges.every((e) => e.note === edges[0].note) ? edges[0].note : "";
const lineHeight = 19;
const noteHeight = 16;
const wordBreaks =
  typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;

// Minimize ragged lines while keeping Chinese words, punctuation and Latin identifiers together.
function wrap(text, width, px, measure) {
  text = text.replace(/\s+/gu, " ").trim();
  if (!text) return [];
  if (measure(text, px) <= width) return [text];
  const chars = Array.from(text),
    n = chars.length;
  const breaks = new Set(wordBreaks ? Array.from(wordBreaks.segment(text), (part) => part.index) : []);
  const cost = Array(n + 1).fill(Infinity),
    next = [];
  let offset = text.length;
  cost[n] = 0;
  for (let i = n - 1; i >= 0; i--) {
    offset -= chars[i].length;
    let part = "",
      pos = offset;
    for (let j = i + 1; j <= n; j++) {
      part += chars[j - 1];
      pos += chars[j - 1].length;
      const line = part.trim();
      if (!line) continue;
      const length = measure(line, px);
      if (length > width && j > i + 1) break;
      const slack = (width - length) / width;
      let score = cost[j] + 1 + slack * slack;
      if (j < n) {
        if (/[，、。；！？：）】,.;!?)\]/]/u.test(chars[j]) || /[(（【\[]/u.test(chars[j - 1]))
          score += 6;
        else if (/[a-z0-9_-]/i.test(chars[j - 1]) && /[a-z0-9_-]/i.test(chars[j])) score += 3;
        else if (wordBreaks && !breaks.has(pos)) score += 0.38;
        if (/[/、，]/u.test(chars[j - 1])) score -= 0.18;
      }
      if (j === n && j - i === 1 && n > 2) score += 0.9;
      if (score < cost[i]) {
        cost[i] = score;
        next[i] = j;
      }
    }
  }
  const lines = [];
  for (let i = 0; i < n;) {
    const end = next[i] || i + 1;
    const value = chars.slice(i, end).join("").trim();
    if (value) lines.push(value);
    i = end;
  }
  return lines;
}

// The input order is not necessarily the direction of travel. Recover it from the actual edges.
export function flowTopology(s) {
  const ids = s.nodes.map((_, i) => i);
  const outgoing = ids.map(() => []),
    incoming = ids.map(() => []);
  const edges = s.edges.map(([from, to, note], index) => {
    const edge = { from, to, note: note || "", index };
    outgoing[from].push(edge);
    incoming[to].push(edge);
    return edge;
  });
  const counters = incoming.map((group) => group.length);
  const roots = ids.filter((i) => !counters[i]);
  const order = [...roots],
    depth = ids.map(() => 0);
  for (const id of order) {
    for (const { to } of outgoing[id]) {
      depth[to] = Math.max(depth[to], depth[id] + 1);
      if (--counters[to] === 0) order.push(to);
    }
  }
  const acyclic = order.length === ids.length;
  const rows = acyclic
    ? Array.from({ length: Math.max(...depth) + 1 }, (_, d) => order.filter((n) => depth[n] === d))
    : [];
  const chain = acyclic && edges.length === ids.length - 1 && rows.length === ids.length;
  const tree = acyclic && roots.length === 1 && edges.length === ids.length - 1;
  const ring = [];
  if (!acyclic && ids.every((i) => incoming[i].length === 1 && outgoing[i].length === 1)) {
    let id = 0;
    do {
      ring.push(id);
      id = outgoing[id][0].to;
    } while (id !== 0);
  }
  return {
    ids,
    edges,
    outgoing,
    incoming,
    roots,
    order,
    depth,
    rows,
    chain,
    tree,
    cycle: ring.length === ids.length ? ring : null,
  };
}

export function flowLayout(s, w, textWidth) {
  const g = flowTopology(s);
  const cache = new Map();
  const measure = (t, px = 14) => {
    const key = px + " " + t;
    if (!cache.has(key)) cache.set(key, textWidth(t, px));
    return cache.get(key);
  };
  const split = (t, width, px = 14) => wrap(t, Math.max(px, width), px, measure);
  const pad = w < 410 ? 3 : 8,
    space = w - 2 * pad;
  const nodes = [],
    links = [],
    labels = [];
  const box = (id, x, width, tone = "", meta = null) => {
    const lines = split(s.nodes[id], width - 22);
    const noteLines = meta ? split(meta.note, width - 20, 12) : [];
    const height = Math.max(
      44,
      lines.length * lineHeight + 16 + (noteLines.length ? noteLines.length * noteHeight + 3 : 0),
    );
    const b = { id, x, width, height, tone, lines, noteLines, meta: meta?.index, cx: x + width / 2 };
    nodes.push(b);
    return b;
  };
  const place = (b, y) => {
    b.y = y;
    b.bottom = y + b.height;
    b.cy = y + b.height / 2;
    return b;
  };
  // A shared cable belongs to all of the edges that run along it. Keep that association
  // through rendering so a selected branch can be followed back to the correct junction.
  const idsOf = (edges) => (Array.isArray(edges) ? edges : [edges]).map((e) => e.index);
  function wire(edges, points, arrow = false) {
    if (points.length >= 2) links.push({ edges: idsOf(edges), points, arrow });
  }
  function caption(edges, lines, x, y, anchor = "middle") {
    if (lines.length) labels.push({ edges: idsOf(edges), lines, x, y, anchor });
  }
  function vertical(edge, x, start, end, lines, anchor = "side") {
    if (lines.length && anchor === "break") {
      const gap = (lines.length * noteHeight) / 2 + 3;
      const mid = (start + end) / 2,
        dir = Math.sign(end - start);
      wire(edge, [
        [x, start],
        [x, mid - dir * gap],
      ]);
      wire(
        edge,
        [
          [x, mid + dir * gap],
          [x, end],
        ],
        true,
      );
      caption(edge, lines, x, mid);
    } else {
      wire(
        edge,
        [
          [x, start],
          [x, end],
        ],
        true,
      );
      caption(edge, lines, x + 10, (start + end) / 2, "start");
    }
  }
  // Split the stroke around the label, even if the backdrop changes on zoom or selection.
  function horizontal(edge, y, start, end, lines) {
    const mid = (start + end) / 2,
      dir = Math.sign(end - start);
    if (lines.length) {
      const half = Math.max(...lines.map((t) => measure(t, 12))) / 2 + 6;
      wire(edge, [
        [start, y],
        [mid - dir * half, y],
      ]);
      caption(edge, lines, mid, y);
      start = mid + dir * half;
    }
    wire(
      edge,
      [
        [start, y],
        [end, y],
      ],
      true,
    );
  }
  function finish(mode, height, legend = "") {
    return {
      width: w,
      height: Math.ceil(height + 8),
      mode,
      nodes,
      links,
      labels,
      legend,
      edges: g.edges,
    };
  }

  function pathOrCycle(order, loop) {
    const n = order.length;
    const transitions = order.map((i) => g.outgoing[i][0]).filter(Boolean);
    const common = loop ? "" : sameNote(transitions);
    const legend = common && measure(common, 12) <= Math.min(92, w * 0.3) ? common : "";
    const longest = Math.max(...order.map((id) => measure(s.nodes[id])));
    const noteWidth = Math.max(0, ...transitions.map((e) => measure(e.note, 12)));
    const gap = legend ? 44 : Math.max(38, noteWidth + 35);
    const minBox = clamp(longest + 24, 76, 166);
    const cols = loop ? Math.ceil(n / 2) : n;
    const available = (space - (cols - 1) * gap) / cols;
    if (!loop && n <= 5 && minBox <= available && longest <= 150) {
      const width = Math.min(available, Math.max(144, minBox));
      const step = Math.min(gap + 12, (space - n * width) / (n - 1));
      const offset = (w - n * width - (n - 1) * step) / 2;
      const boxes = order.map((id, i) => box(id, offset + i * (width + step), width));
      const height = Math.max(...boxes.map((b) => b.height));
      for (const [i, b] of boxes.entries()) {
        place(b, 8 + (height - b.height) / 2);
        if (!i) continue;
        const prev = boxes[i - 1],
          e = transitions[i - 1];
        horizontal(
          e,
          b.cy,
          prev.x + prev.width + 2,
          b.x - 4,
          legend ? [] : split(e.note, step - 33, 12),
        );
      }
      return finish("linear-graph is-wide", 8 + height, legend);
    }
    if (loop && n === 2) {
      const channel = clamp(noteWidth + 40, 68, space * 0.36);
      const width = Math.min(208, (space - channel) / 2);
      const lines = transitions.map((e) => split(e.note, channel - 32, 12));
      const pair = order.map((id, i) =>
        box(id, w / 2 + (i ? channel / 2 : -channel / 2 - width), width),
      );
      const step = Math.max(28, ...lines.map((l) => l.length * noteHeight + 8));
      const height = Math.max(...pair.map((b) => b.height), step * 2 + 6);
      for (const b of pair) {
        b.height = height;
        place(b, 8);
      }
      const l = pair[0].x + width,
        r = pair[1].x,
        y = pair[0].cy;
      horizontal(transitions[0], y - step / 2, l + 2, r - 4, lines[0]);
      horizontal(transitions[1], y + step / 2, r - 2, l + 4, lines[1]);
      return finish("cycle-graph pair-graph", height + 8);
    }
    if (loop && n >= 4 && n <= 8 && minBox <= available && longest <= 150) {
      // A clockwise loop with a straight return row gives every label its own space.
      const width = Math.min(available, Math.max(minBox, 158));
      const span = Math.min(space, cols * width + (cols - 1) * Math.max(gap, 108));
      const start = (w - span) / 2;
      const row = (part, reverse) => {
        const step = (span - width) / (part.length - 1);
        return part.map((id, i) => box(id, start + (reverse ? part.length - i - 1 : i) * step, width));
      };
      const top = row(order.slice(0, cols), false),
        bottom = row(order.slice(cols), true);
      const height = Math.max(...nodes.map((b) => b.height));
      const down = transitions[cols - 1],
        up = transitions.at(-1);
      const dn = split(down.note, width - 8, 12),
        un = split(up.note, width - 8, 12);
      const linkGap = Math.max(56, 34 + Math.max(dn.length, un.length) * noteHeight);
      for (const [k, group] of [top, bottom].entries()) {
        for (const [i, b] of group.entries()) {
          place(b, 8 + k * (height + linkGap) + (height - b.height) / 2);
          if (!i) continue;
          const prev = group[i - 1],
            edge = g.outgoing[prev.id][0];
          const x1 = k ? prev.x - 2 : prev.x + width + 2,
            x2 = k ? b.x + width + 4 : b.x - 4;
          horizontal(edge, b.cy, x1, x2, split(edge.note, Math.abs(x2 - x1) - 25, 12));
        }
      }
      vertical(down, top.at(-1).cx, top.at(-1).bottom + 2, bottom[0].y - 4, dn, "break");
      vertical(up, bottom.at(-1).cx, bottom.at(-1).y - 2, top[0].bottom + 4, un, "break");
      return finish("cycle-graph is-wide", 8 + height * 2 + linkGap);
    }
    const backspace = loop ? clamp(noteWidth + 28, 44, space * 0.35) : 0;
    const width = Math.min(space - backspace, Math.max(224, longest + 30, Math.min(space, 292)));
    const x = (w - width + backspace) / 2;
    let y = 8;
    const forward = [];
    for (const [i, id] of order.entries()) {
      const b = box(id, x, width);
      if (i) {
        const edge = transitions[i - 1];
        const lines = legend ? [] : split(edge.note, width / 2 - 15, 12);
        const gap = Math.max(30, lines.length * noteHeight + 14);
        vertical(edge, b.cx, y + 2, y + gap - 4, lines);
        y += gap;
      }
      place(b, y);
      forward.push(b);
      y = b.bottom;
    }
    if (loop) {
      const edge = transitions.at(-1),
        a = forward.at(-1),
        b = forward[0];
      const left = x - backspace / 2;
      const lines = split(edge.note, backspace - 8, 12);
      const mid = (a.cy + b.cy) / 2;
      const blank = lines.length ? (lines.length * noteHeight) / 2 + 4 : 0;
      wire(edge, [
        [x - 1, a.cy],
        [left, a.cy],
        [left, mid + blank],
      ]);
      caption(edge, lines, left, mid);
      wire(
        edge,
        [
          [left, mid - blank],
          [left, b.cy],
          [x - 4, b.cy],
        ],
        true,
      );
    }
    return finish((loop ? "cycle-graph" : "linear-graph") + " is-stacked", y, legend);
  }

  // Split the shared trunk at each junction. A segment is only active when one of
  // the routes actually passing through it is active.
  function trunk(start, branches, point) {
    const stops = [...new Set([start, ...branches.map((b) => b.at)])].sort((a, b) => a - b);
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1],
        b = stops[i];
      const edges = branches.filter((p) => (start <= a ? p.at >= b : p.at <= a)).map((p) => p.edge);
      if (edges.length) wire(edges, [point(a), point(b)]);
    }
  }
  function fanDown(parent, children, y) {
    const edges = children.map((b) => g.incoming[b.id][0]);
    const common = sameNote(edges);
    const note = split(common, Math.min(space / 2 - 16, 180), 12);
    const stems = edges.map((e, i) => (common ? [] : split(e.note, children[i].width - 8, 12)));
    const bus = y + Math.max(16, note.length * noteHeight + 12);
    const nextTop =
      bus + Math.max(20, ...stems.map((lines) => (lines.length ? lines.length * noteHeight + 32 : 0)));
    wire(edges, [
      [parent.cx, y + 1],
      [parent.cx, bus],
    ]);
    caption(edges, note, parent.cx + 10, (bus + y) / 2, "start");
    trunk(
      parent.cx,
      children.map((b, i) => ({ at: b.cx, edge: edges[i] })),
      (x) => [x, bus],
    );
    children.forEach((b, i) => vertical(edges[i], b.cx, bus, nextTop - 4, stems[i], "break"));
    return nextTop;
  }

  // One incoming path followed by a fan-out. The existing two-column reading order is
  // preserved, including when the model declares its edges in a different order.
  function branchGraph() {
    const compact = w < 516;
    const spine = g.rows.slice(0, -1).flat(),
      hub = spine.at(-1);
    const leaves = g.rows.at(-1);
    const edges = g.outgoing[hub];
    const longest = Math.max(0, ...edges.map((e) => measure(e.note, 12)));
    const lane = compact ? clamp(longest + 40, 52, space * 0.4) : clamp(space * 0.21, 100, 158);
    const stem = compact ? 12 : clamp(space * 0.06, 26, 46);
    const free = space - lane - stem,
      mainWidth = compact ? space : Math.round(free * 0.47);
    const rail = pad + (compact ? 0 : mainWidth) + stem,
      right = rail + lane;
    function column(ids, x, width, branch) {
      const rows = ids.map((id, i) => {
        const b = box(id, x, width, id === hub ? "hub" : "");
        const edge = g.incoming[id][0];
        b.edge = edge;
        b.label = split(edge?.note || "", branch ? lane - 36 : width / 2 - 16, 12);
        if (branch) b.height = Math.max(b.height, b.label.length * noteHeight + 14);
        b.gap =
          i === 0
            ? 0
            : branch
              ? compact
                ? 9
                : 14
              : Math.max(compact ? 30 : 38, b.label.length * noteHeight + 14);
        return b;
      });
      return { rows, height: rows.reduce((sum, b) => sum + b.height + b.gap, 0) };
    }
    const left = column(spine, pad, mainWidth, false);
    const rightCol = column(leaves, right, w - pad - right, true);
    const height = compact ? left.height + 20 + rightCol.height : Math.max(left.height, rightCol.height);
    function distribute(col, top, maxGap) {
      const spare = compact ? 0 : height - col.height;
      const gaps = col.rows.length - 1;
      const extra = gaps ? Math.min(maxGap, spare / gaps) : 0;
      let y = 8 + top + (spare - gaps * extra) / 2;
      for (const [i, b] of col.rows.entries()) {
        place(b, y + b.gap + (i ? extra : 0));
        y = b.bottom;
      }
    }
    distribute(left, 0, 24);
    distribute(rightCol, compact ? left.height + 20 : 0, 36);
    for (const [i, b] of left.rows.entries()) {
      if (i) vertical(b.edge, b.cx, left.rows[i - 1].bottom + 2, b.y - 4, b.label);
    }
    const parent = left.rows.at(-1),
      start = compact ? parent.bottom + 1 : parent.cy;
    if (!compact)
      wire(edges, [
        [pad + mainWidth, start],
        [rail, start],
      ]);
    trunk(
      start,
      rightCol.rows.map((b) => ({ edge: b.edge, at: b.cy })),
      (y) => [rail, y],
    );
    for (const b of rightCol.rows) horizontal(b.edge, b.cy, rail, b.x - 4, b.label);
    return finish("branch-graph " + (compact ? "is-stacked" : "is-wide"), 8 + height);
  }

  // On narrow screens, align a level of groups with its leaves in short rows. Both
  // columns keep normal-size type and a 44px minimum target, even for long names.
  function foldedGroups(root, groups) {
    const header = place(box(root, pad, space, "hub"), 8);
    const shared = sameNote(groups),
      title = split(shared, space - 36, 12);
    const spine = pad + 10,
      left = pad + 25;
    let top = header.bottom + Math.max(14, title.length * noteHeight + 8);
    caption(groups, title, spine + 9, (top + header.bottom) / 2, "start");
    const maxLabel = Math.max(
      0,
      ...groups.flatMap((e) => g.outgoing[e.to]).map((e) => measure(e.note, 12)),
    );
    const inside = maxLabel + 36 > Math.min(84, space * 0.23);
    const lane = inside || !maxLabel ? 23 : maxLabel + 36;
    const gap = 9,
      free = w - pad - left - lane - gap;
    const splitAt = left + Math.floor(free * 0.48);
    const rail = splitAt + gap,
      right = rail + lane;
    const branches = [];
    for (const edge of groups) {
      const children = g.outgoing[edge.to];
      const parent = box(
        edge.to,
        left,
        children.length ? splitAt - left : space - 25,
        "group",
        shared ? null : edge,
      );
      const leaves = children.map((e) => box(e.to, right, w - pad - right, "leaf", inside ? e : null));
      const total = leaves.reduce((sum, b) => sum + b.height + 8, 0) - 8;
      const height = Math.max(total, parent.height);
      place(parent, top + (height - parent.height) / 2);
      wire(
        edge,
        [
          [spine, parent.cy],
          [left - 3, parent.cy],
        ],
        true,
      );
      branches.push({ at: parent.cy, edge });
      if (children.length) {
        let y = top + (height - total) / 2;
        for (const [index, b] of leaves.entries()) {
          place(b, y);
          const e = children[index];
          horizontal(e, b.cy, rail, right - 4, inside ? [] : split(e.note, lane - 32, 12));
          y = b.bottom + 8;
        }
        wire(children, [
          [splitAt + 1, parent.cy],
          [rail, parent.cy],
        ]);
        trunk(
          parent.cy,
          leaves.map((b, i) => ({ at: b.cy, edge: children[i] })),
          (y) => [rail, y],
        );
      }
      top += height + 10;
    }
    trunk(header.bottom + 1, branches, (y) => [spine, y]);
    return finish("outline-graph is-folded", top - 10);
  }

  // Arrange nested subtrees by parent rather than cramming every leaf onto the same row.
  // Within a group, use an indented reading order so the parent-to-child run stays clear.
  function treeGraph() {
    const root = g.roots[0];
    const groups = g.outgoing[root];
    const gap = 16;
    const colWidth = (space - (groups.length - 1) * gap) / groups.length;
    const maxDepth = g.rows.length - 1;
    if (space - maxDepth * 14 < 72) return groupedGraph();
    const inColumns =
      groups.length >= 2 && groups.length <= 4 && colWidth >= 156 + 20 * Math.max(0, maxDepth - 2);
    if (!inColumns && groups.length >= 2 && maxDepth === 2 && space >= 245)
      return foldedGroups(root, groups);
    const indent = clamp(
      Math.floor(((inColumns ? colWidth : space) - 109) / (maxDepth - (inColumns ? 1 : 0))),
      14,
      26,
    );
    const base = box(
      root,
      inColumns ? w / 2 - Math.min(270, space * 0.62) / 2 : pad,
      inColumns ? Math.min(270, space * 0.62) : space,
      "hub",
    );
    place(base, 8);
    function expand(parent) {
      const edges = g.outgoing[parent.id];
      if (!edges.length) return parent.bottom;
      const same = sameNote(edges);
      const note = split(same, parent.width - indent - 18, 12);
      const x = parent.x + indent,
        rail = parent.x + Math.min(12, indent * 0.42);
      let y = parent.bottom + (same ? note.length * noteHeight + 13 : 9);
      if (same) caption(edges, note, rail + 9, (parent.bottom + y) / 2, "start");
      const joins = [];
      for (const edge of edges) {
        const leaf = g.outgoing[edge.to].length === 0;
        const child = box(
          edge.to,
          x,
          parent.width - indent,
          leaf ? "leaf" : "group",
          same ? null : edge,
        );
        place(child, y);
        joins.push({ at: child.cy, edge });
        wire(
          edge,
          [
            [rail, child.cy],
            [x - 3, child.cy],
          ],
          true,
        );
        y = expand(child) + 8;
      }
      trunk(parent.bottom + 1, joins, (yy) => [rail, yy]);
      return y - 8;
    }
    if (!inColumns) return finish("outline-graph is-stacked", expand(base));
    const headers = groups.map((e, i) => box(e.to, pad + i * (colWidth + gap), colWidth, "group"));
    const top = fanDown(base, headers, base.bottom);
    const uniform = Math.max(...headers.map((h) => h.height));
    for (const h of headers) {
      h.height = uniform;
      place(h, top);
    }
    return finish("outline-graph is-wide", Math.max(...headers.map(expand)));
  }

  function layeredGraph() {
    let bottom = 8,
      prev = [];
    for (const row of g.rows) {
      const gap = w < 420 ? 12 : 24;
      const width = Math.min(
        row.length === 1 ? 270 : 244,
        (space - gap * (row.length - 1)) / row.length,
      );
      const left = (w - width * row.length - gap * (row.length - 1)) / 2;
      const boxes = row.map((id, i) => box(id, left + i * (width + gap), width));
      const height = Math.max(...boxes.map((b) => b.height));
      let top = bottom;
      if (prev.length === 1 && boxes.length > 1) top = fanDown(prev[0], boxes, bottom);
      else if (prev.length > 1 && boxes.length === 1) {
        const target = boxes[0],
          edges = prev.map((b) => g.outgoing[b.id][0]);
        const lines = edges.map((e, i) => split(e.note, prev[i].width - 8, 12));
        const rail =
          bottom + Math.max(18, ...lines.map((l) => (l.length ? l.length * noteHeight + 28 : 0)));
        top = rail + 20;
        for (const [i, b] of prev.entries()) {
          const edge = edges[i],
            label = lines[i];
          const mid = (bottom + rail) / 2;
          const blank = label.length ? (label.length * noteHeight) / 2 + 4 : 0;
          const x = target.x + ((i + 1) * target.width) / (prev.length + 1);
          if (label.length) {
            wire(edge, [
              [b.cx, bottom + 2],
              [b.cx, mid - blank],
            ]);
            caption(edge, label, b.cx, mid);
          }
          wire(
            edge,
            [
              [b.cx, label.length ? mid + blank : bottom + 2],
              [b.cx, rail],
              [x, rail],
              [x, top - 4],
            ],
            true,
          );
        }
      } else if (prev.length) {
        const edges = boxes.map((b) => g.incoming[b.id][0]);
        const multi = boxes.length > 1;
        const lines = edges.map((e, i) =>
          split(e.note, multi ? boxes[i].width - 8 : boxes[i].width / 2 - 16, 12),
        );
        top = bottom + Math.max(30, ...lines.map((l) => l.length * noteHeight + (multi ? 34 : 14)));
        boxes.forEach((b, i) =>
          vertical(edges[i], b.cx, bottom + 2, top - 4, lines[i], multi ? "break" : "side"),
        );
      }
      for (const b of boxes) {
        b.height = height;
        place(b, top);
      }
      bottom = top + height;
      prev = boxes;
    }
    return finish("layered-graph", bottom);
  }

  // Dense graphs, return paths and multiple parents can make arrows run through other
  // nodes. Group those links by source, aligning every verb with its actual destination.
  function groupedGraph() {
    const noteWidth = Math.max(0, ...g.edges.map((edge) => measure(edge.note, 12)));
    const channel = clamp(noteWidth + 50, space * 0.2, space * 0.32);
    const stem = clamp(space * 0.036, 12, 24);
    const width = (space - channel - stem) / 2;
    const rail = pad + width + stem,
      right = rail + channel;
    let y = 8;
    const rules = [];
    const sequence = g.order.length === g.ids.length ? g.order : g.ids;
    for (const id of sequence) {
      const edges = g.outgoing[id];
      if (!edges.length && g.incoming[id].length) continue;
      if (y > 8) {
        rules.push(y + 7);
        y += 14;
      }
      const main = box(id, pad, edges.length ? width : space, "source");
      const group = edges.map((edge) => {
        const inset = measure(edge.note, 12) > channel - 32;
        const target = box(edge.to, right, width, "target", inset ? edge : null);
        return { edge, target, lines: inset ? [] : split(edge.note, channel - 32, 12) };
      });
      const rows = group.reduce((sum, row) => sum + row.target.height + 6, 0) - 6;
      const height = Math.max(main.height, rows);
      place(main, y + (height - main.height) / 2);
      let top = y + (height - rows) / 2;
      for (const row of group) {
        place(row.target, top);
        top = row.target.bottom + 6;
      }
      if (group.length) {
        wire(edges, [
          [pad + width + 1, main.cy],
          [rail, main.cy],
        ]);
        trunk(
          main.cy,
          group.map((row) => ({ edge: row.edge, at: row.target.cy })),
          (yy) => [rail, yy],
        );
        for (const row of group) horizontal(row.edge, row.target.cy, rail, right - 4, row.lines);
      }
      y += height;
    }
    return { ...finish("grouped-graph", y), rules };
  }
  function canLayer() {
    if (!g.rows.length || g.rows.some((row) => row.length * 106 > space + 12)) return false;
    if (g.edges.some((e) => g.depth[e.to] !== g.depth[e.from] + 1)) return false;
    for (let i = 1; i < g.rows.length; i++) {
      const a = g.rows[i - 1],
        b = g.rows[i];
      if (a.length === 1 && b.length === 1 && g.incoming[b[0]].length === 1) continue;
      if (a.length === 1 && g.outgoing[a[0]].length === b.length) continue;
      if (b.length === 1 && a.every((id) => g.outgoing[id].length === 1)) continue;
      if (
        a.length !== b.length ||
        !a.every((id, k) => g.outgoing[id].length === 1 && g.outgoing[id][0].to === b[k])
      )
        return false;
    }
    return true;
  }
  if (g.chain) return pathOrCycle(g.order, false);
  if (g.cycle) return pathOrCycle(g.cycle, true);
  if (g.tree) {
    if (g.rows.slice(0, -1).every((row) => row.length === 1)) return branchGraph();
    return treeGraph();
  }
  if (canLayer()) return layeredGraph();
  return groupedGraph();
}
