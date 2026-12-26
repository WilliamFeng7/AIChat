import assert from "node:assert/strict";
import {
  answerForCopy,
  answerParts,
  compactAnswer,
  compactHistory,
  figureGuide,
  figureSpec,
} from "../public/assets/figure-spec.mjs";
import { shareLabel } from "../public/assets/organization.mjs";
import { flowLayout } from "../public/assets/flow-layout.mjs";
import { mergeHistorySnapshot } from "../public/assets/conversation-tools.mjs";
const fence = String.fromCharCode(96).repeat(3);
const block = (data) => fence + "figure\n" + JSON.stringify(data) + "\n" + fence;
const roles = [
  ["技术", ["后端", "运维"]],
  ["产品", ["产品经理"]],
  ["运营", ["内容运营"]],
];
const scene = {
  kind: "scene",
  subject: "公司职位分布",
  items: [
    ["circle", 50, 6, 3.2, "CEO"],
    ["line", 50, 9.2, 15, 20],
    ["line", 50, 9.2, 50, 20],
    ["line", 50, 9.2, 85, 20],
    ["rect", 9, 20, 12, 6, "技术"],
    ["text", 15, 32, "后端"],
    ["text", 15, 40, "运维"],
    ["rect", 44, 20, 12, 6, "产品"],
    ["text", 50, 32, "产品经理"],
    ["rect", 79, 20, 12, 6, "运营"],
    ["text", 85, 32, "内容运营"],
    ["text", 50, 56, "常规配比：技术约四到五成，产品约两成，运营约两成半"],
  ],
};
const shown = figureSpec(scene);
assert.equal(shown.kind, "org");
assert.deepEqual(shown.groups, roles);
assert.deepEqual(shown.shares.map(shareLabel), ["约 40–50%", "约 20%", "约 25%"]);
const diagram = {
  kind: "scene",
  parts: [
    ["rect", 43, 5, 14, 8],
    ["text", 50, 9, "CEO"],
    [
      "path",
      [
        [50, 13],
        [50, 17],
        [20, 17],
        [20, 22],
      ],
    ],
    [
      "path",
      [
        [50, 13],
        [50, 17],
        [80, 17],
        [80, 22],
      ],
    ],
    ["rect", 13, 22, 14, 10],
    ["text", 20, 27, "技术"],
    ["rect", 73, 22, 14, 10],
    ["text", 80, 27, "产品"],
    ["line", 20, 32, 20, 40],
    ["line", 80, 32, 80, 40],
    ["rect", 13, 40, 14, 10],
    ["text", 20, 45, "研发"],
    ["rect", 73, 40, 14, 10],
    ["text", 80, 45, "需求"],
    ["text", 50, 56, "人数占比：技术约45% 产品设计约15%"],
    ["text", 50, 61, "运营市场约25% 职能约10%"],
  ],
};
const boxes = figureSpec(diagram);
assert.equal(boxes.kind, "org");
assert.deepEqual(boxes.groups, [
  ["技术", ["研发"]],
  ["产品", ["需求"]],
]);
assert.equal(
  boxes.shares.reduce((sum, share) => sum + share.lo, 0),
  95,
);
assert.equal(
  figureSpec({ ...diagram, parts: diagram.parts.filter((p) => p[0] !== "line") }).kind,
  "scene",
);
assert.equal(
  figureSpec({ kind: "scene", subject: "圆", items: [["circle", 40, 25, 10]] }).kind,
  "scene",
);
assert.equal(figureSpec({ kind: "org", root: "CEO", groups: [...roles, ...roles] }).groups.length, 3);
const outOfRange = figureSpec({ kind: "org", root: "CEO", groups: roles, shares: [["占比", 102]] });
assert.deepEqual(outOfRange.groups, roles);
assert.deepEqual(outOfRange.shares, []);
assert.match(outOfRange.caption, /占比/);
assert.equal(
  figureSpec({
    kind: "org",
    root: "CEO",
    groups: Array(13)
      .fill(null)
      .map((_, i) => ["组" + i]),
  }),
  null,
);
const summary = "图示 · 互联网公司典型职位结构：CEO 下设研发、产品、设计三条线，各线再细分岗位";
assert.deepEqual(
  answerParts(summary)[0].figure.groups.map((g) => g[0]),
  ["研发", "产品", "设计"],
);
assert.equal(answerParts("图示 · 另一种解释")[0].text, "图示 · 另一种解释");
assert.equal(answerParts(fence + "text\n" + summary + "\n" + fence).length, 1);
const wide = {
  kind: "flow",
  title: "多部门协作流程",
  nodes: Array.from({ length: 12 }, (_, i) => "步骤" + i),
};
wide.edges = Array.from({ length: 17 }, (_, i) => [
  wide.nodes[i % 12],
  wide.nodes[(i + (i < 12 ? 1 : 3)) % 12],
  "关系" + i,
]);
const mixed = answerParts(block(wide))[0].figure;
assert.equal(mixed.nodes.length, 12);
assert.equal(mixed.edges.length, 17);
for (const w of [240, 320, 540, 690]) {
  const plan = flowLayout(mixed, w, (t, px = 14) => Array.from(t).length * px);
  assert.deepEqual(new Set(plan.links.flatMap((link) => link.edges)), new Set(mixed.edges.keys()));
}
const over = answerParts(block({ ...wide, nodes: Array.from({ length: 33 }, (_, i) => "项" + i) }))[0];
assert.match(over.issue, /分组/);
for (const item of [block(diagram), block(scene), block(wide)]) {
  for (let end = 1; end < item.length; end++)
    assert.ok(!answerParts(item.slice(0, end), true).some((p) => p.text?.trim()));
  assert.ok(!answerParts(item).some((p) => p.invalid || p.pending));
  assert.ok(answerParts(item.slice(0, -3))[0].figure);
  assert.doesNotMatch(answerForCopy(item), /"items"|"parts"|"edges"/);
}
assert.match(answerForCopy(block(scene)), /运维/);
assert.match(compactAnswer(block(diagram)), /产品/);
const messages = [
  { role: "user", content: "一个互联网公司的职位分布图" },
  { role: "assistant", content: summary },
  { role: "user", content: "图呢" },
  { role: "assistant", content: block(scene) },
  { role: "user", content: "什么鬼啊 我图呢" },
  { role: "assistant", content: block(diagram) },
];
for (const end of [1, 3, 5]) {
  const guide = figureGuide(compactHistory(messages.slice(0, end)));
  assert.match(guide, /"kind":"org"/);
  assert.doesNotMatch(guide, /100×64/);
}
assert.match(
  figureGuide([...messages, { role: "user", content: "详细一点，到底如何运转" }]),
  /"kind":"flow"/,
);
assert.doesNotMatch(
  figureGuide([...messages, { role: "user", content: "画一个二次函数图" }]),
  /"kind":"org"/,
);
const original = { id: "a", messages, updatedAt: 100 };
const remote = { ...original, updatedAt: 110, title: "新标题" };
assert.equal(mergeHistorySnapshot([original], { conversations: [remote] }, [], new Set())[0], remote);
assert.equal(
  mergeHistorySnapshot([original], { conversations: [remote] }, [], new Set(["a"]))[0],
  original,
);
assert.deepEqual(
  mergeHistorySnapshot([original], { conversations: [], deleted: { a: 101 } }, [], new Set()),
  [],
);
assert.deepEqual(
  mergeHistorySnapshot([], { conversations: [original] }, [{ id: "a", ts: 100 }], new Set()),
  [],
);
console.log(
  "  PASS  grouped positions, legacy drawings, follow-up diagrams, headcount ranges, large charts and history merge",
);
