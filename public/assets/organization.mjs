// Shared semantic format for position charts. Roles belong to a department;
// staffing estimates are independent because they can cover several departments.
const short = (value, max = 48) =>
  typeof value === "string" && [...value.trim()].length <= max ? value.trim() : "";
const named = (item) => short(typeof item === "string" ? item : (item?.name ?? item?.label));
const percent = "(?:100(?:\\.0+)?|\\d{1,2}(?:\\.\\d+)?)";
const percentValue = new RegExp(
  "^\\s*(约|≈|~)?\\s*(" + percent + ")\\s*%?\\s*(?:[–—~～至到-]\\s*(" + percent + ")\\s*%?)?\\s*$",
  "u",
);
const tenths = "零一二三四五六七八九十";

function readShare(entry) {
  const [label, raw] = Array.isArray(entry)
    ? entry
    : [entry?.name ?? entry?.label, entry?.value ?? entry?.percent];
  const name = short(label, 32);
  if (!name || (typeof raw !== "string" && typeof raw !== "number")) return null;
  const value = String(raw)
    .replace(/％/g, "%")
    .replace(/两/gu, "二")
    .replace(
      /([一二三四五六七八九十])(?:至|到)?([一二三四五六七八九十])?成(半)?/gu,
      (_, first, second, half) =>
        String(tenths.indexOf(first) * 10 + (half ? 5 : 0)) +
        (second ? "–" + tenths.indexOf(second) * 10 : "") +
        "%",
    );
  const match = percentValue.exec(value);
  if (!match) return null;
  const lo = Number(match[2]),
    hi = Number(match[3] ?? match[2]);
  if (hi < lo) return null;
  return { name, lo, hi, approx: Boolean(match[1]) || lo !== hi };
}

export function shareLabel(share) {
  return (share.approx ? "约 " : "") + share.lo + (share.hi === share.lo ? "" : "–" + share.hi) + "%";
}
export function organization(raw) {
  const root = named(raw.root ?? raw.lead);
  const input = raw.groups ?? raw.departments;
  if (!root || !Array.isArray(input) || !input.length || input.length > 24) return null;
  const departments = new Map();
  for (const row of input) {
    const [name, roles = []] = Array.isArray(row) ? row : [named(row), row?.roles ?? row?.jobs];
    if (!short(name, 32) || !Array.isArray(roles) || roles.length > 8) return null;
    const labels = roles.map(named);
    if (labels.some((t) => !t)) return null;
    const title = name.trim();
    const distinct = new Set([...(departments.get(title) || []), ...labels]);
    if (distinct.size > 8) return null;
    departments.set(title, [...distinct]);
  }
  const groups = Array.from(departments);
  if (groups.length > 12) return null;
  const inputShares = raw.shares ?? raw.percentages ?? [];
  // A bad secondary metric should never blank a usable position diagram.
  const parsed =
    Array.isArray(inputShares) && inputShares.length <= 12 ? inputShares.map(readShare) : [null];
  const invalid = parsed.some((v) => !v);
  const shares = invalid ? [] : parsed;
  const caption = [
    short(raw.caption, 260),
    invalid && "原回复中的占比数据不完整或超出范围，已保留部门和岗位。",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    kind: "org",
    title:
      short(raw.title || raw.subject, 80) ||
      (/^(CEO|总经理|总裁|首席执行官)$/iu.test(root) ? "公司职位分布" : "组织架构"),
    root,
    groups,
    shares,
    caption,
  };
}

// Some older chart replies used a one-level flow with an executive and
// unlabelled links to named C-suite roles. Reuse the same departmental layout.
export function executiveChart(flow) {
  if (
    flow.kind !== "flow" ||
    flow.nodes.length < 3 ||
    flow.nodes.length > 13 ||
    flow.edges.length !== flow.nodes.length - 1
  )
    return null;
  const root = flow.nodes.findIndex((name) => /^(?:CEO|首席执行官)$/iu.test(name));
  if (root < 0 || flow.edges.some(([from, , note]) => from !== root || note)) return null;
  if (new Set(flow.edges.map(([, to]) => to)).size !== flow.edges.length) return null;
  const groups = [];
  for (const [, to] of flow.edges) {
    const match = /^(C[A-Z]{1,4}O)(?:\s+(.+))?$/.exec(flow.nodes[to]);
    if (!match) return null;
    groups.push([match[1], match[2] ? [match[2]] : []]);
  }
  if (new Set(groups.map(([title]) => title)).size !== groups.length) return null;
  return organization({
    title: flow.title || "高管汇报关系",
    root: flow.nodes[root],
    groups,
    caption: flow.caption,
  });
}

export function organizationLines(s) {
  const lines = [s.root + " → " + s.groups.map(([name]) => name).join("、")];
  for (const [name, roles] of s.groups) if (roles.length) lines.push(name + " · " + roles.join("、"));
  if (s.shares.length)
    lines.push("人员占比　" + s.shares.map((v) => v.name + " " + shareLabel(v)).join("，"));
  return lines;
}

// Recover a previous textual summary only if it explicitly lists a leader and
// departments. Do not infer reporting relationships from ordinary paragraphs.
export function organizationSummary(line) {
  const match =
    /^图示\s*[·•]\s*([^：:\n]{1,70})[：:]\s*([^，,。\n]{1,32}?)\s*下设\s*([^，,。\n]+?)(?:[一二三四五六七八九十\d]+条(?:职能)?线)?(?:[，,]\s*各线再细分岗位)?[。.]?\s*$/u.exec(
      line,
    );
  if (!match || !/组织|结构|岗位|职位|职能|架构|部门/u.test(match[1])) return null;
  return organization({
    title: match[1],
    root: match[2],
    groups: match[3].split("、").map((s) => [s.trim(), []]),
  });
}

function splitStaffing(text) {
  const data = text.replace(
    /^(?:常规配比|人员占比|人数占比|人员配比|人数配比|参考占比|占比)\s*[：:]\s*/u,
    "",
  );
  const entries = data.split(/[\s，,、；;]+/u).filter(Boolean);
  const result = [];
  for (const cell of entries) {
    const match =
      /^([^0-9约≈~%]+?)(?:[：:])?((?:约|≈|~)?(?:[\d.]+(?:%?[–—~～至到-][\d.]+)?[%％]|[一二两三四五六七八九十至到]+成半?))$/u.exec(
        cell,
      );
    if (!match || !readShare([match[1], match[2]])) return null;
    result.push([match[1], match[2]]);
  }
  return result.length ? result : null;
}

// Old answers can describe the same hierarchy with labelled boxes or with
// separate "text" commands. Require actual connections and retain every label.
export function organizationFromScene(s) {
  if (!s.parts.every(([op]) => ["line", "path", "arrow", "rect", "circle", "text"].includes(op)))
    return null;
  const boxes = [],
    texts = [],
    wires = [];
  for (const [op, x, y, a, b, caption] of s.parts) {
    if (op === "text") texts.push({ x, y, label: a });
    else if (op === "rect")
      boxes.push({ x: x + a / 2, y: y + b / 2, rx: a / 2, ry: b / 2, label: caption });
    else if (op === "circle") boxes.push({ x, y, rx: a, ry: a, label: b });
    else if (op === "path") wires.push([x[0], x.at(-1)]);
    else if (caption) return null;
    else
      wires.push([
        [x, y],
        [a, b],
      ]);
  }
  if (boxes.length < 3 || wires.length < 2) return null;
  const contains = (box, [x, y]) =>
    Math.abs(x - box.x) <= box.rx + 0.65 && Math.abs(y - box.y) <= box.ry + 0.65;
  const loose = [];
  for (const t of texts) {
    const owner = boxes.find((box) => contains(box, [t.x, t.y]));
    if (!owner) loose.push(t);
    else if (!owner.label) owner.label = t.label;
    else return null;
  }
  const [root, ...rest] = boxes.sort((a, b) => a.y - b.y);
  if (
    boxes.some((b) => !b.label) ||
    !/CEO|CTO|总监|总经理|总裁|执行官|董事长|校长|负责人|组织|职位|岗位|部门|架构|总编|主编|director|manager/iu.test(
      root.label + s.title,
    )
  )
    return null;
  const children = (box) =>
    wires
      .filter(([a]) => contains(box, a))
      .map(([, b]) => boxes.find((t) => t.y > box.y && contains(t, b)));
  const branches = children(root);
  if (branches.length < 2 || branches.some((b) => !b) || new Set(branches).size !== branches.length)
    return null;
  branches.sort((a, b) => a.x - b.x);
  if (branches.some((b) => Math.abs(b.y - branches[0].y) > 2)) return null;
  const groups = branches.map((b) => [b.label, []]);
  const used = new Set(branches);
  for (const [i, b] of branches.entries()) {
    for (const role of children(b)) {
      if (!role || used.has(role)) return null;
      used.add(role);
      groups[i][1].push(role.label);
    }
  }
  if (used.size !== rest.length || wires.length !== rest.length) return null;
  const foot = [];
  for (const t of loose.sort((a, b) => a.y - b.y)) {
    if (t.y < branches[0].y) return null;
    if (foot.length || /(?:配比|占比)\s*[：:]/u.test(t.label)) foot.push(t.label);
    else {
      const i = branches.findIndex((b) => Math.abs(t.x - b.x) <= b.rx * 0.8);
      if (i < 0) return null;
      groups[i][1].push(t.label);
    }
  }
  const note = foot.join(" ");
  const shares = note ? splitStaffing(note) : [];
  return organization({
    title: s.title,
    root: root.label,
    groups,
    shares: shares || [],
    caption: [s.caption, !shares && note].filter(Boolean).join(" "),
  });
}
