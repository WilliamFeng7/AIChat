import { parseFigureData } from "./figure-input.mjs?v=20261230a";
import {
  asksForPhillips,
  describePhillips,
  phillipsFromPlot,
  phillipsFromScene,
  phillipsGuide,
  phillipsSpec,
} from "./phillips.mjs?v=20261230a";
import {
  organization,
  organizationFromScene,
  executiveChart,
  organizationLines,
  organizationSummary,
} from "./organization.mjs?v=20261230a";
import {
  editableSvg,
  editingArt,
  maxSvgChars,
  startsSvg,
  svgEnd,
  svgGuide,
  svgSpec,
  wantsArtwork,
  wantsMotion,
} from "./svg-spec.mjs?v=20261230a";
export { wantsArtwork };
function recentSvg(messages) {
  return messages.slice(-8).findLast((m) => m.role === "assistant" && /<svg\b/i.test(m.content || ""));
}
// Shared by the transcript renderer and outbound context preparation.
export const maxFlowNodes = 32;
export const maxFlowEdges = 48;
const teachingGuide =
  "Answer in the user's language. Draw when asked or helpful. For an interactive diagram use one valid JSON object per \x60\x60\x60figure fence with double-quoted keys and short labels. For any drawing that does not fit, use a \x60\x60\x60svg fence with complete native SVG and viewBox. Never echo diagram summaries. If only a diagram is requested, return the block alone.";
const orgGuide =
  'For departments and roles use org. List each department exactly once (up to 12) and check the count. No coordinates. Only include shares:[[name,percent]] for supplied or verified figures, with sources. Do not invent percentages.\n```figure\n{"kind":"org","title":"团队分工","root":"负责人","groups":[["产品",["产品经理","数据分析"]],["技术",["前端","后端"]]]}\n```';
const graphGuide =
  'Use flow with zero-based numeric indices. Omit edges for simple chains. Use cycle only for a closed loop. Split complex processes by topic.\n```figure\n{"kind":"flow","title":"分工","nodes":["团队","设计","研发"],"edges":[[0,1,"协调"],[0,2,"协调"]]}\n```';
const forceGuide =
  'Free-body diagrams: {"kind":"forces","bodies":[{"type":"incline","angle":30,"rise":"right","friction":"up","static":true},{"type":"hanging","angle":0}]}. Include only requested bodies (1–2). Slope degrees from horizontal; rise left/right, friction up/down/none opposing slip tendency. Use static:true only for equilibrium. Hanging angle is from vertical toward anchor (+right), 0 at rest. Count actual forces per body: rough incline at rest has THREE (mg,N,f), simple suspended ball TWO (mg,T). Never combine their counts or add force components as separate forces.';

export function figureGuide(messages) {
  const turns = messages.slice(-3).map((m) =>
    String(m.content || "")
      .split("【附件：", 1)[0]
      .slice(0, 1200),
  );
  const question = turns.at(-1) || "";
  const custom =
    /(?:\bsvg\b|svg图|矢量(?:图标|插画|画)|自由绘制|手绘|插画|写实|线稿|剖面|立体图|剪影|概念图|自由画|侧视图|俯视图|等轴测|海报|illustration|isometric|cross.section)/iu.test(
      question,
    );
  const edit = editingArt(question) && !!recentSvg(messages);
  if (custom || edit || wantsMotion(question)) return svgGuide(question, edit);
  if (asksForPhillips(messages)) return phillipsGuide(question);
  const orgTopic =
    /职位图|职位分布|岗位图|岗位分布|高管架构|公司(?:的)?(?:职位|岗位|部门|架构|组织)|组织架构|部门分布|部门分工|人员分布|人员构成|职能线|岗位结构|组织结构图|组织图|org(?:anization(?:al)?)? chart|staffing breakdown/iu;
  const asksAgain =
    /图呢|图[在哪]|没(?:有|出来|看到|显示|画).*图|图.*(?:没|不完整|失败|画不出)|补[个张]?图|重画|更?详细一点|具体一点|重新生成|这张图|where.{0,15}(?:chart|diagram)/iu.test(
      question,
    );
  const previousTopic =
    asksAgain &&
    messages
      .slice(-9, -1)
      .reverse()
      .find(
        (m) =>
          m.role === "user" &&
          /图|布局|职位|职能|架构|岗位|组织|部门|流程|chart|diagram/iu.test(m.content || "") &&
          (m.content || "").length >= 6 &&
          !/图示未生成|图呢|没有图|看不到图/u.test(m.content),
      );
  if (orgTopic.test(question) || (asksAgain && orgTopic.test(previousTopic?.content || ""))) {
    const process = /流程|协作|运转|运作|怎么做|workflow/iu.test(question);
    return [
      teachingGuide,
      orgGuide,
      process && "Show the operational workflow as a separate figure.",
      process && graphGuide,
    ]
      .filter(Boolean)
      .join("\n");
  }
  // Carry over a topic only on a follow-up. A previous diagram should not constrain a new task.
  const followUp =
    /上[一面个]|刚才|之前|这[张幅个两]|那[张幅个两]|继续|重画|再画|换成|改成|previous|above|redraw|continue/iu.test(
      question,
    );
  const recent =
    followUp || asksAgain ? turns.join(" ") + (previousTopic?.content?.slice(0, 800) || "") : question;
  const mechanics =
    /受力|自由体|力学|摩擦力|斜面|物块|绳球|悬挂|单摆|悬球|牛顿|force diagram|free.body|incline|friction|pendulum|tension|\bfbd\b/iu.test(
      recent,
    );
  const takeaways = [];
  // Offer only a fitting interactive schema. Subject matter, style and arbitrary
  // geometry stay open-ended; the renderer also accepts the older scene records.
  if (
    mechanics &&
    /受力|自由体|斜面|悬挂|悬球|物块|incline|hanging|free.body|force diagram|\bfbd\b/iu.test(recent) &&
    !/其他|滑轮|外力|力矩|系统|弹簧|多物体|电场|复合|转动|pulley|spring|torque/iu.test(recent)
  )
    takeaways.push(forceGuide);
  const mathematical =
    /函数|导数|抛物线|正弦|余弦|\by\s*=|f\s*\(\s*x\s*\)|\b(?:math|function|derivative|polynomial|sin|cos|tan)\b/iu.test(
      recent,
    ) &&
    !/不是数学|(?:别|无须|不要|无需|不用).{0,5}(?:公式|函数|数字)|no (?:function|numbers|formula)/iu.test(
      question,
    );
  if (mathematical)
    takeaways.push(
      'Math plot: {"kind":"plot","f":["x^2"],"x":[-3,3]}. Choose a window containing key points. Use a fixed y range for comparisons.',
    );
  const hierarchy =
    /层级|层次|组织[架结]构|上下级|职务|级别|隶属|分工|关系图|树状图|hierarch|org chart/iu.test(recent);
  const isFlow =
    hierarchy ||
    /流程|循环图|分支图|步骤图|\b(?:flowchart|flow chart|workflow|cycle diagram)\b/iu.test(recent);
  if (/柱状|条形图|柱形|bar chart|bar graph/i.test(recent))
    takeaways.push(
      'Bars: {"kind":"bars","data":[["A",2]],"unit":"m"}. Compare like units. Use supplied or verified numbers.',
    );
  if (/三角形|勾股|triangle|pythagor/iu.test(recent))
    takeaways.push(
      'Triangle by side lengths: {"kind":"triangle","sides":[3,4,5]}. Use one unit. Put c opposite C, the hypotenuse for a right angle at C.',
    );
  if (/折射|全反射|refraction|snell/iu.test(recent))
    takeaways.push(
      'Single interface: {"kind":"refraction","n":[1,1.33],"angle":45}. Order media by travel. Measure the incident angle from the normal.',
    );
  if (/向量|矢量(?:合成|分解|相加)|\bvectors?\b/iu.test(recent))
    takeaways.push(
      'Vectors: {"kind":"vectors","data":[["F",2,1]]}. Use Cartesian components with y upward and a shared origin.',
    );
  if (isFlow) {
    takeaways.push(
      graphGuide,
      hierarchy
        ? "Use one precise verb per link. Rank alone does not imply reporting or appointment."
        : "Label paths with their actual conditions. Keep explanation outside nodes.",
    );
  }
  if (takeaways.length) return [teachingGuide, ...takeaways].join("\n");
  if (wantsArtwork(recent) || mechanics) return svgGuide(question);
  return "Use the user's language. When an illustration helps, draw a self-contained native SVG with viewBox and title inside a \x60\x60\x60svg fence. No external resources, scripts or HTML. Keep source examples in html fences.";
}
const label = (v, max = 72) => (typeof v === "string" ? [...v.trim()].slice(0, max).join("") : "");
const numeric = (v) => typeof v === "number" && Number.isFinite(v);
function forceBody(raw) {
  if (!raw || typeof raw !== "object") return null;
  const type = raw.type;
  const angle = raw.angle ?? (type === "hanging" ? 0 : 30);
  if (!numeric(angle) || Math.abs(angle) > 89) return null;
  if (type === "hanging") return { type, angle };
  if (type !== "incline" || angle < 0) return null;
  const friction = raw.friction ?? "none";
  const rise = raw.rise ?? "right";
  if (!["up", "down", "none"].includes(friction) || !["left", "right"].includes(rise)) return null;
  return { type, angle, friction, rise, static: raw.static === true };
}

// Older paired free-body sketches stored literal geometry. Infer only the unambiguous
// triangle/block and suspended sphere combination, without rewriting the saved reply.
function legacyForces(spec) {
  const parts = spec.parts;
  const arrows = parts.filter((p) => p[0] === "arrow");
  if (arrows.length !== 5 || !/受力|自由体|free.body/i.test(spec.title + spec.caption)) return null;
  const ramp = parts.find((p) => p[0] === "poly" && p[1].length === 3);
  const ball = parts.find((p) => p[0] === "circle");
  const box = parts.find((p) => p[0] === "rect" || (p[0] === "poly" && p[1].length === 4));
  if (!ramp || !ball || !box || parts.filter((p) => p[0] === "circle").length !== 1) return null;
  if (parts.some((p) => p[0] === "text" && !/^[θϴα]$/.test(p[3]))) return null;
  const force = (re) => arrows.find((p) => re.test(p[5]));
  const tension = force(/^(T|拉力|张力)$/i),
    friction = force(/^(f|摩擦力)$/i);
  if (
    !tension ||
    !friction ||
    !force(/^(N|支持力)$/i) ||
    arrows.filter((p) => /^mg$|重力/i.test(p[5])).length !== 2
  )
    return null;
  const [top, left, right] = [...ramp[1]].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  if (Math.abs(left[1] - right[1]) > 0.5 || left[0] === right[0] || top[1] >= left[1]) return null;
  const toDegrees = (dy, dx) => (Math.atan2(dy, dx) * 180) / Math.PI;
  const rise = top[0] < (left[0] + right[0]) / 2 ? "left" : "right";
  const foot = rise === "left" ? right : left;
  const angle = toDegrees(foot[1] - top[1], Math.abs(foot[0] - top[0]));
  const tilt = toDegrees(tension[3] - tension[1], tension[2] - tension[4]);
  if (Math.abs(tilt) > 89 || angle > 89) return null;
  const incline = { type: "incline", angle, rise, friction: friction[4] < friction[2] ? "up" : "down" };
  const hanging = { type: "hanging", angle: tilt };
  const repeatedLegend = spec.caption.split(/[；;]/).every((entry) => {
    const fields = entry.split(/[：:]/);
    return (
      fields.length === 2 &&
      fields[1].split(/[、，,]/).every((symbol) => /^(?:mg|N|f|T)$/.test(symbol.trim()))
    );
  });
  const caption = repeatedLegend ? "" : spec.caption;
  return {
    kind: "forces",
    title: spec.title,
    caption,
    legacy: true,
    bodies: ball[1] > (left[0] + right[0]) / 2 ? [incline, hanging] : [hanging, incline],
  };
}
const range = (v) =>
  Array.isArray(v) &&
  v.length >= 2 &&
  v.slice(0, 2).every(numeric) &&
  v[0] < v[1] &&
  Math.max(Math.abs(v[0]), Math.abs(v[1])) <= 1e6 &&
  v[1] - v[0] >= 1e-6
    ? v.slice(0, 2)
    : null;
function scenePart(part) {
  if (!Array.isArray(part)) return null;
  const [operation, ...v] = part;
  const op = operation === "line|dash" ? "dash" : operation;
  if (typeof op !== "string") return null;
  if (op === "poly" || op === "path") {
    const pts = v[0];
    if (
      !Array.isArray(pts) ||
      pts.length < (op === "poly" ? 3 : 2) ||
      pts.length > 32 ||
      !pts.every(
        (p) => Array.isArray(p) && p.length === 2 && p.every((n) => numeric(n) && Math.abs(n) <= 150),
      )
    )
      return null;
    return [op, pts];
  }
  const count = { line: 4, dash: 4, arrow: 4, circle: 3, dot: 2, rect: 4, text: 2, arc: 5 };
  if (!Object.hasOwn(count, op)) return null;
  const n = count[op],
    vals = v.slice(0, n);
  if (
    vals.length !== n ||
    !vals.every((x, i) => numeric(x) && Math.abs(x) <= (op === "arc" && i >= 3 ? 720 : 150))
  )
    return null;
  if (
    ((op === "circle" || op === "arc") && vals[2] <= 0) ||
    (op === "rect" && (vals[2] <= 0 || vals[3] <= 0))
  )
    return null;
  const note = label(v[n], op === "text" ? 140 : 48);
  if (op === "text" && !note) return null;
  return [op, ...vals, ...(note ? [note] : [])];
}
export function figureSpec(raw, legacy = false) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const sourceKind = legacy ? "plot" : label(raw.kind || raw.type).toLowerCase();
  const kind = ["flowchart", "hierarchy", "tree"].includes(sourceKind) ? "flow" : sourceKind;
  const spec = { kind, title: label(raw.title || raw.subject, 80), caption: label(raw.caption, 260) };
  if (kind === "svg") return svgSpec(raw.svg ?? raw.source ?? raw.content ?? raw.code ?? raw.data, spec);
  if (["phillips", "phillips_curve", "phillips-curve"].includes(kind)) return phillipsSpec(raw);
  if (
    ["org", "orgchart", "organization", "org_chart"].includes(sourceKind) ||
    (raw.groups && sourceKind === "hierarchy")
  )
    return organization(raw);
  if (kind === "forces") {
    if (!Array.isArray(raw.bodies) || raw.bodies.length < 1 || raw.bodies.length > 2) return null;
    spec.bodies = raw.bodies.map(forceBody);
    return spec.bodies.every(Boolean) ? spec : null;
  }
  if (kind === "flow" || kind === "cycle") {
    if (!Array.isArray(raw.nodes) || raw.nodes.length < 2 || raw.nodes.length > maxFlowNodes)
      return null;
    const ids = new Map();
    for (const [i, n] of raw.nodes.entries()) {
      if (typeof n === "string" || n?.id == null) continue;
      if (typeof n.id !== "string" && !Number.isSafeInteger(n.id)) return null;
      const id = String(n.id).trim();
      if (!id || id.length > 64 || ids.has(id)) return null;
      ids.set(id, i);
    }
    spec.nodes = raw.nodes.map((n) => label(typeof n === "string" ? n : (n?.label ?? n?.name), 40));
    if (spec.nodes.some((s) => !s)) return null;
    // Only explicit IDs, exact unique names and valid array positions can resolve a link.
    function nodeIndex(value) {
      if (typeof value !== "string" && !Number.isSafeInteger(value)) return -1;
      const name = String(value).trim();
      if (ids.has(name)) return ids.get(name);
      if (typeof value === "string" && spec.nodes.includes(name)) {
        const index = spec.nodes.indexOf(name);
        return index === spec.nodes.lastIndexOf(name) ? index : -1;
      }
      return /^(?:0|[1-9][0-9]?)$/.test(name) && Number(name) < spec.nodes.length ? Number(name) : -1;
    }
    const edges = raw.edges ?? raw.links;
    if (edges == null) {
      if (sourceKind === "hierarchy" || sourceKind === "tree") return null;
      spec.edges = spec.nodes.slice(1).map((_, i) => [i, i + 1, ""]);
      if (kind === "cycle") spec.edges.push([spec.nodes.length - 1, 0, ""]);
      return spec;
    }
    if (!Array.isArray(edges) || edges.length > maxFlowEdges) return null;
    spec.edges = edges.map((e) => {
      const [a, b, verb] = Array.isArray(e) ? e : [e?.from ?? e?.source, e?.to ?? e?.target, e?.label];
      const from = nodeIndex(a),
        to = nodeIndex(b);
      return from < 0 || to < 0 || from === to ? null : [from, to, label(verb, 24)];
    });
    return spec.edges.some((e) => !e) ? null : executiveChart(spec) || spec;
  }
  if (kind === "bars") {
    if (!Array.isArray(raw.data) || !raw.data.length || raw.data.length > 10) return null;
    spec.data = raw.data.map((d) =>
      Array.isArray(d) && label(d[0], 42) && numeric(d[1]) && Math.abs(d[1]) <= 1e15
        ? [label(d[0], 42), d[1]]
        : null,
    );
    spec.unit = label(raw.unit, 16);
    return spec.data.some((d) => !d) ? null : spec;
  }
  if (kind === "plot") {
    if (!Array.isArray(raw.f) || !raw.f.length || raw.f.length > 4) return null;
    spec.f = raw.f.map((f) => label(f, 120));
    if (spec.f.some((f) => !f)) return null;
    spec.x = range(raw.x) || [-10, 10];
    spec.y = range(raw.y);
    const a = range(raw.a);
    spec.a = a
      ? [...a, numeric(raw.a[2]) ? Math.min(a[1], Math.max(a[0], raw.a[2])) : (a[0] + a[1]) / 2]
      : null;
    return spec;
  }
  if (kind === "refraction") {
    if (
      !Array.isArray(raw.n) ||
      raw.n.length !== 2 ||
      !raw.n.every((v) => numeric(v) && v > 0 && v <= 20) ||
      !numeric(raw.angle) ||
      raw.angle < 0 ||
      raw.angle >= 90
    )
      return null;
    spec.n = raw.n;
    spec.angle = raw.angle;
    spec.media = [label(raw.media?.[0], 24) || "介质 1", label(raw.media?.[1], 24) || "介质 2"];
    return spec;
  }
  if (kind === "triangle") {
    if (
      !Array.isArray(raw.sides) ||
      raw.sides.length !== 3 ||
      !raw.sides.every((v) => numeric(v) && v > 0 && v <= 1e6)
    )
      return null;
    const [a, b, c] = [...raw.sides].sort((u, v) => u - v);
    if (a + b <= c) return null;
    spec.sides = raw.sides;
    spec.unit = label(raw.unit, 12);
    return spec;
  }
  if (kind === "vectors") {
    if (!Array.isArray(raw.data) || !raw.data.length || raw.data.length > 6) return null;
    spec.data = raw.data.map((v) =>
      Array.isArray(v) &&
      label(v[0], 24) &&
      numeric(v[1]) &&
      numeric(v[2]) &&
      Math.max(Math.abs(v[1]), Math.abs(v[2])) <= 1e12
        ? [label(v[0], 24), v[1], v[2]]
        : null,
    );
    spec.unit = label(raw.unit, 12);
    return spec.data.some((v) => !v) ? null : spec;
  }
  if (kind === "scene") {
    const parts = raw.parts ?? raw.items;
    if (!Array.isArray(parts) || !parts.length || parts.length > 96) return null;
    spec.parts = parts.map(scenePart);
    return spec.parts.some((p) => !p)
      ? null
      : phillipsFromScene(spec) || legacyForces(spec) || organizationFromScene(spec) || spec;
  }
  return null;
}
const figureNames = {
  svg: "插图",
  phillips: "菲利普斯曲线",
  org: "组织架构",
  flow: "流程图",
  cycle: "循环图",
  bars: "数值对比",
  plot: "函数图像",
  scene: "示意图",
  refraction: "光的折射",
  triangle: "三角形",
  vectors: "矢量图",
  forces: "受力分析",
};
export function figureTitle(s) {
  if (!s.title && s.kind === "flow") {
    if (s.nodes.every((name) => /职务$/u.test(name))) return "职务层级";
    if (new Set(s.edges.map(([from]) => from)).size < s.edges.length) return "关系图";
  }
  return s.title || figureNames[s.kind];
}

// List a shared source only once, so a wide fan-out keeps its last labels
// within the conversation history budget.
function flowSummary(s) {
  const groups = new Map();
  for (const [from, to, relation] of s.edges) {
    if (!groups.has(from)) groups.set(from, []);
    groups.get(from).push(s.nodes[to] + (relation ? "(" + relation + ")" : ""));
  }
  const isolated = s.nodes.filter((_, i) => !s.edges.some(([a, b]) => a === i || b === i));
  return [
    ...Array.from(groups, ([from, targets]) => s.nodes[from] + "→" + targets.join("、")),
    ...isolated,
  ].join("；");
}

export function summarizeFigure(s, limit = 175) {
  if (s.kind === "svg")
    return label([figureTitle(s), s.caption, s.labels.join("、")].filter(Boolean).join("；"), limit);
  if (s.kind === "phillips") return label(describePhillips(s), limit);
  if (s.kind === "org")
    return label([figureTitle(s), ...organizationLines(s), s.caption].filter(Boolean).join("；"), limit);
  if (s.kind === "forces") {
    const items = s.bodies.map((b) => {
      const degrees = Math.round(b.angle * 10) / 10 + "°";
      // A legacy sketch only indicates direction. Its pixel slope is not a given angle.
      if (b.type === "hanging") {
        const tilt = b.angle === 0 ? "竖直" : (b.angle > 0 ? "向右" : "向左") + "倾斜";
        return (
          "悬球受重力 mg、拉力 T，绳" + tilt + (b.angle && !s.legacy ? Math.abs(b.angle) + "°" : "")
        );
      }
      const surface = b.angle ? "斜面物块" : "水平面物块";
      const slope = b.angle
        ? "，向" + (b.rise === "left" ? "左" : "右") + "升高" + (s.legacy ? "" : degrees)
        : "";
      const horizontal = (b.rise === "right") === (b.friction === "up") ? "向右" : "向左";
      const direction = b.angle ? (b.friction === "up" ? "沿斜面向上" : "沿斜面向下") : horizontal;
      const friction =
        b.friction === "none" || (!b.angle && b.static && b.friction === "up")
          ? ""
          : "、摩擦力 f " + direction;
      return surface + (b.static ? "静止" : "") + slope + "，受重力 mg、支持力 N" + friction;
    });
    return label([figureTitle(s), ...items, s.caption].filter(Boolean).join("；"), limit);
  }
  const details =
    s.kind === "refraction"
      ? s.media[0] + " → " + s.media[1] + ", n=" + s.n.join("/") + ", θ=" + s.angle + "°"
      : s.kind === "triangle"
        ? "a,b,c=" + s.sides.join(",") + s.unit
        : s.kind === "vectors"
          ? s.data.map((v) => v[0] + "(" + v[1] + "," + v[2] + ")").join("、")
          : s.kind === "plot"
            ? s.f.join(", ") +
              ", x∈[" +
              s.x.join(",") +
              "]" +
              (s.a ? ", a∈[" + s.a.slice(0, 2).join(",") + "]" : "")
            : s.kind === "bars"
              ? s.data.map(([k, v]) => k + " " + v + s.unit).join("、")
              : s.nodes
                ? flowSummary(s)
                : s.parts
                    .map((p) => (typeof p.at(-1) === "string" ? p.at(-1) : ""))
                    .filter(Boolean)
                    .join("、");
  return label([figureTitle(s), details, s.caption].filter(Boolean).join("；"), limit);
}

// A copied answer is for reading. Keep the original stored message and Markdown export lossless.
function readableDiagram(s) {
  const title = figureTitle(s);
  const lines = ["【" + title + "】"];
  if (s.kind === "org") lines.push(...organizationLines(s));
  else if (s.nodes) {
    const rows = new Map();
    for (const [from, to, note] of s.edges) {
      const key = from + "/" + note;
      if (!rows.has(key)) rows.set(key, { from, note, targets: [] });
      rows.get(key).targets.push(s.nodes[to]);
    }
    for (const { from, note, targets } of rows.values()) {
      lines.push(s.nodes[from] + (note ? " —" + note + "→ " : " → ") + targets.join("、"));
    }
    for (const [i, name] of s.nodes.entries()) {
      if (!s.edges.some(([a, b]) => a === i || b === i)) lines.push(name);
    }
  } else if (s.kind === "bars") {
    for (const [name, value] of s.data) lines.push(name + "　" + value + (s.unit ? " " + s.unit : ""));
  } else {
    const summary = summarizeFigure({ ...s, caption: "" }, 4096).slice(title.length + 1);
    if (summary) lines.push(summary);
  }
  if (s.caption && s.caption !== title) lines.push(s.caption);
  return lines.join("\n");
}

export function answerForCopy(text) {
  const parts = answerParts(text);
  if (parts.every((p) => p.text !== undefined)) return text;
  return parts
    .map((p, i) => {
      if (p.text !== undefined) return p.text;
      const prior = parts[i - 1]?.text;
      const before = i > 0 && !prior?.endsWith("\n") ? "\n" : "";
      const after = i < parts.length - 1 ? "\n" : "";
      return before + (p.figure ? readableDiagram(p.figure) : p.issue || "【图示未生成完整】") + after;
    })
    .join("");
}

// Recover a bracketed model response of the form [图：流程图；节点：[…]；边：[…]；].
// Read only standalone diagram records. A link, ordinary prose and fenced code stay literal.
function bracketedFlow(text, start, streaming) {
  const raw = text.slice(start, start + 8201);
  const head = /^[\[【]图[：:]\s*([^;；\n\]】]{1,80})[;；]\s*节点\s*[：:]\s*/u.exec(raw);
  if (!head) {
    if (
      streaming &&
      start + raw.length === text.length &&
      (/^[\[【](?:图)?$/u.test(raw) || /^[\[【]图[：:][^;；\n\]】]{0,80}(?:[;；]\s*节?点?)?$/u.test(raw))
    )
      return { end: text.length, prefix: true };
    return null;
  }
  // Bracket depth is outside quoted strings. Do not treat a ']' in a label as the end.
  let depth = 0,
    quoted = false,
    end = -1;
  for (let i = head[0].length; i < raw.length; i++) {
    const c = raw[i];
    if (quoted && c === "\\") {
      i++;
      continue;
    }
    if (quoted && c === "\n") return { end: start + i, invalid: true };
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "[") depth++;
    if (c === "]" || c === "】") {
      if (depth === 0) {
        end = i;
        break;
      }
      depth--;
    }
    // A broken diagram must not consume the following explanation.
    if (c === "\n" && /^[ \t]*(?:\r?\n|[^\s\[\]"【】,;；0-9边])/u.test(raw.slice(i + 1, i + 80)))
      return { end: start + i, invalid: true };
  }
  if (end < 0) {
    if (raw.length <= 8200) return { end: text.length, pending: true };
    const nextLine = text.indexOf("\n", start + 8200);
    return { end: nextLine < 0 ? text.length : nextLine, invalid: true };
  }
  const fields = raw
    .slice(head[0].length, end)
    .trim()
    .replace(/[;；]$/u, "");
  const parts = fields.split(/[;；]\s*边\s*[：:]/u);
  const title = head[1].trim();
  const kind = title === "循环图" ? "cycle" : "flow";
  let figure;
  try {
    if (parts.length <= 2)
      figure = figureSpec({
        kind,
        title: title === figureNames[kind] ? "" : title,
        nodes: JSON.parse(parts[0]),
        edges: parts.length === 2 ? JSON.parse(parts[1]) : undefined,
      });
  } catch {}
  return { end: start + end + 1, figure, invalid: !figure };
}

const drawingLanguages = ["svg", "figure", "figure json", "figure-json", "json figure", "plot"];
const drawingKeys = new Set([
  "svg",
  "groups",
  "root",
  "items",
  "subject",
  "kind",
  "type",
  "title",
  "caption",
  "nodes",
  "f",
  "data",
  "parts",
  "bodies",
  "sides",
  "n",
]);
function possibleDrawingJson(body) {
  const prefix = body.trimStart();
  if (!prefix) return true;
  if (prefix[0] !== "{" || body.length > maxSvgChars) return false;
  const key = /^\{\s*"([^"]*)"/.exec(prefix);
  if (!key) return prefix.length < 40;
  return drawingKeys.has(key[1]);
}

function drawingIssue(raw) {
  const nodes = raw?.nodes;
  if (Array.isArray(nodes)) {
    const labels = nodes
      .slice(0, maxFlowNodes)
      .map((node) => label(typeof node === "string" ? node : (node?.label ?? node?.name), 40))
      .filter(Boolean);
    const large = nodes.length > maxFlowNodes || (raw.edges ?? raw.links)?.length > maxFlowEdges;
    const message = large ? "图中关系过多，建议分组绘制。" : "图中有无法对应的节点或连线。";
    return labels.length
      ? message +
          "可识别的节点有" +
          labels.join("、") +
          (nodes.length > labels.length ? "等" : "") +
          "。"
      : message;
  }
  return "图示数据已收到，但格式无法识别。";
}

function svgPart(body) {
  if (body.length > maxSvgChars) return { invalid: true, issue: "这张图太大，请分成几张图绘制。" };
  const figure = svgSpec(body);
  if (figure) return { figure };
  if (startsSvg(body) && svgEnd(body, 0) < 0) return { pending: true };
  return { invalid: true, issue: "未找到完整的 SVG 图形，可以让模型重新绘制。" };
}

function readDrawing(body, lang) {
  if (lang === "svg" || (lang === "figure" && startsSvg(body))) return svgPart(body);
  let issue = body.length > 8200 ? "图示数据超过单图上限，请分组绘制。" : "图示的格式有误，无法读取。";
  // A JSON sample stays code unless it explicitly matches a complete diagram schema.
  if (body.length <= maxSvgChars + 2048) {
    try {
      const v = body.length > 8200 ? JSON.parse(body) : parseFigureData(body, lang !== "json");
      const legacyPlot = lang === "plot" || (lang === "json" && Array.isArray(v?.f));
      if (
        (body.length <= 8200 || v?.kind === "svg") &&
        (lang !== "json" || legacyPlot || typeof v?.kind === "string")
      ) {
        const figure = figureSpec(v, legacyPlot);
        if (figure) return { figure };
        if (body.length <= 8200) issue = drawingIssue(v);
      }
    } catch {}
  }
  return lang === "json" ? null : { invalid: true, issue };
}

// Some providers stop just after the JSON object. Recover a complete object and
// preserve following prose without guessing the contents of a truncated object.
function recoverDrawing(text, open) {
  let quoted = false,
    depth = 0;
  for (let i = open.body; i < Math.min(text.length, open.body + 8200); i++) {
    const c = text[i];
    if (quoted && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "{") depth++;
    if (c === "}" && --depth === 0) {
      try {
        const raw = parseFigureData(text.slice(open.body, i + 1));
        const figure = figureSpec(raw, open.lang === "plot");
        const rest = text.slice(i + 1);
        const closing = /^[ \t]*\r?\n(?:[ \t]*[\x60~]{1,2}(?:\r?\n|$))?/.exec(rest);
        return {
          figure,
          issue: figure ? null : drawingIssue(raw),
          end: i + 1 + (closing?.[0].length || 0),
        };
      } catch {
        return null;
      }
    }
  }
  return null;
}

// Match complete top-level Markdown fences, respecting longer outer code examples.
export function answerParts(text, streaming = false, phillipsPrompt = false) {
  text = String(text || "");
  const lines = /^([^\n]*)(?:\n|$)/gm;
  const parts = [];
  let open = null,
    cursor = 0,
    match,
    figures = 0;
  function emit(start, end, part) {
    if (start > cursor) parts.push({ text: text.slice(cursor, start), from: cursor });
    if (part && figures++ < 4) parts.push(part);
    cursor = end;
  }
  while ((match = lines.exec(text)) && match[0]) {
    const line = match[1].replace(/\r$/, "");
    // Some older replies put the language on the first line inside a bare fence.
    if (open?.lang === "" && open.body === match.index && /^(figure|svg)\s*$/i.test(line)) {
      open.lang = line.trim().toLowerCase();
      open.body = lines.lastIndex;
      continue;
    }
    // Some providers omit the Markdown fence. Only consume a standalone SVG,
    // never tags in a code sample, quoted text or an inline sentence.
    if (!open && /^ {0,3}</.test(line) && startsSvg(text.slice(match.index), streaming)) {
      const end = svgEnd(text, match.index);
      if (end < 0) {
        emit(match.index, text.length, { pending: true });
        break;
      }
      const after = end + (/^[ \t]*\r?\n/.exec(text.slice(end))?.[0].length || 0);
      emit(match.index, after, svgPart(text.slice(match.index, end)));
      lines.lastIndex = after;
      continue;
    }
    if (!open && line.startsWith("图示") && line.length < 520) {
      const figure = organizationSummary(line);
      if (figure && (!streaming || match[0].endsWith("\n"))) {
        if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index), from: cursor });
        if (figures++ < 4) parts.push({ figure });
        cursor = lines.lastIndex;
        continue;
      }
    }
    if (!open && /^ {0,3}[\[【](?:图|$)/u.test(line)) {
      const record = bracketedFlow(text, match.index + line.search(/\S/), streaming);
      if (record) {
        if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index), from: cursor });
        if (!record.prefix && figures++ < 4)
          parts.push(
            record.pending ? { pending: true } : { figure: record.figure, invalid: record.invalid },
          );
        cursor = record.end;
        if (text[cursor] === "\r") cursor++;
        if (text[cursor] === "\n") cursor++;
        lines.lastIndex = cursor;
        continue;
      }
    }
    const f = /^ {0,3}(\x60{3,}|~{3,})([^\n]*)$/.exec(line);
    if (!f) continue;
    if (!open) {
      const info = f[2].trim().toLowerCase();
      open = {
        mark: f[1][0],
        len: f[1].length,
        lang: ["figure json", "figure-json", "json figure"].includes(info) ? "figure" : info,
        from: match.index,
        body: lines.lastIndex,
      };
      continue;
    }
    if (f[1][0] !== open.mark || f[1].length < open.len || f[2].trim()) continue;
    const body = text.slice(open.body, match.index);
    if (["figure", "plot", "json", "svg"].includes(open.lang)) {
      const part = readDrawing(body, open.lang);
      if (part) emit(open.from, lines.lastIndex, part);
    } else if (["", "xml"].includes(open.lang) && startsSvg(body)) {
      emit(open.from, lines.lastIndex, svgPart(body));
    }
    open = null;
  }
  const body = open ? text.slice(open.body) : "";
  const waitingForSvg =
    open &&
    (open.lang === "svg" ||
      (["", "xml", "figure"].includes(open.lang) &&
        startsSvg(body, streaming) &&
        body.trimStart().startsWith("<")));
  const waitingForJson = open?.lang === "json" && streaming && possibleDrawingJson(body);
  const waitingForLabel =
    streaming &&
    open &&
    ((open.lang === "" &&
      ["figure", "svg"].some((lang) => lang.startsWith(body.trimStart().toLowerCase()))) ||
      (open.lang === "xml" && !body.trim()));
  if (waitingForSvg) {
    const end = !streaming ? svgEnd(text, open.body) : -1;
    const after =
      end < 0
        ? text.length
        : end +
          (/^[ \t]*(?:(?:\r?\n[ \t]*)?[\x60~]{1,})?(?:\r?\n|$)/.exec(text.slice(end))?.[0].length || 0);
    emit(open.from, after, end < 0 ? { pending: true } : svgPart(text.slice(open.body, end)));
  } else if (open && (["figure", "plot"].includes(open.lang) || waitingForJson || waitingForLabel)) {
    if (open.from > cursor) parts.push({ text: text.slice(cursor, open.from), from: cursor });
    const recovered = !streaming && figures < 4 ? recoverDrawing(text, open) : null;
    if (figures < 4 && !waitingForLabel)
      parts.push(
        recovered
          ? recovered.figure
            ? { figure: recovered.figure }
            : { invalid: true, issue: recovered.issue }
          : { pending: true },
      );
    cursor = recovered?.end ?? text.length;
  } else if (streaming && cursor < text.length) {
    // A split fence can briefly look like a code block before its language arrives.
    const start = text.lastIndexOf("\n") + 1;
    const line = text.slice(start).trimStart();
    const prefix = /^(?:`+|~+)\s*(.*)$/.exec(line);
    if (
      (!open || open.from === start) &&
      prefix &&
      [...drawingLanguages, "xml"].some((f) => f.startsWith(prefix[1].toLowerCase()))
    ) {
      if (start > cursor) parts.push({ text: text.slice(cursor, start), from: cursor });
      cursor = text.length;
    }
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), from: cursor });
  for (const p of parts) {
    if (p.figure?.kind === "plot") {
      const restored = phillipsFromPlot(p.figure, text, phillipsPrompt);
      if (restored) p.figure = restored;
      else if (streaming && phillipsFromPlot(p.figure, "", true)) {
        // An older model may name the economic diagram after the figure block.
        // Do not flash an unrelated function slider while that text is in flight.
        delete p.figure;
        p.pending = true;
      }
    }
  }
  return parts;
}
export function compactAnswer(text, limit = 175, forEdit = false) {
  if (
    !/^ {0,3}(?:<svg\b|<\?xml\b|图示\s*[·•]|[\[【]图[：:]|(?:\x60{3,}|~{3,})[ \t]*(?:\r?\n\s*(?:figure|svg|<svg|<\?xml)|figure|plot|json|svg|xml)\b)/im.test(
      text || "",
    )
  )
    return text || "";
  const parts = answerParts(text);
  const target = forEdit ? parts.findLast((p) => p.figure)?.figure : null;
  return parts
    .map((p) =>
      p.text !== undefined
        ? p.text
        : p.figure
          ? p.figure === target && editableSvg(p.figure)
            ? "\n\x60\x60\x60svg\n" + p.figure.svg + "\n\x60\x60\x60\n"
            : "\n图示 · " + summarizeFigure(p.figure, limit) + "\n"
          : "\n",
    )
    .join("");
}

// History size depends on the purpose of the new turn. The composer's local
// estimate and the request builder must use the same rules.
export function historyIntent(text = "") {
  return {
    edit: editingArt(String(text).split("【附件：", 1)[0]),
    sources: /来源|出处|引用|链接|查了什么|搜了什么|网站|sources?|citations?|links?/i.test(String(text)),
  };
}

// Include source pointers on a follow-up about references, without resending retrieved text.
export function compactHistory(messages, includeSources = true) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const intent = historyIntent(lastUser?.content || "");
  const edit = intent.edit ? recentSvg(messages) : null;
  const wantsSources = includeSources && intent.sources;
  const recent = wantsSources
    ? [...messages].reverse().find((m) => m.role === "assistant" && m.search)
    : null;
  return messages.map((m) => {
    if (m.role !== "assistant" || typeof m.content !== "string") return m;
    let content = compactAnswer(m.content, 175, m === edit);
    if (m === recent) {
      const steps = Array.isArray(m.search.steps)
        ? m.search.steps
        : [{ queries: [m.search.query], sources: m.search.results }];
      const queries = steps
        .flatMap((step) => (Array.isArray(step.queries) ? step.queries : []))
        .filter((q) => typeof q === "string")
        .slice(0, 3);
      const links = new Set();
      for (const source of steps.flatMap((step) => (Array.isArray(step.sources) ? step.sources : []))) {
        try {
          const url = new URL(source.url);
          if (
            ["http:", "https:"].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            url.href.length <= 400
          )
            links.add(url.href);
        } catch {}
        if (links.size >= 4) break;
      }
      content +=
        "\n[上次查询 " + queries.join(" / ").slice(0, 120) + "；来源 " + [...links].join(" ") + "]";
    }
    return { ...m, content };
  });
}
