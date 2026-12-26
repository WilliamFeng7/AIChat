// Layout invariants without a browser. The UI suite also checks real text measurements.
import assert from "node:assert/strict";
import { flowLayout } from "../public/assets/flow-layout.mjs";
import { figureSpec } from "../public/assets/figure-spec.mjs";

const metrics = (value, px) =>
  Math.ceil([...value].reduce((n, c) => n + (/[\x00-\x7f]/.test(c) ? 0.58 : 1), 0) * px);
const hit = (a, b) =>
  a.x + 1 < b.x + b.width &&
  b.x + 1 < a.x + a.width &&
  a.y + 1 < b.y + b.height &&
  b.y + 1 < a.y + a.height;
function check(s, width) {
  const result = flowLayout(s, width, metrics);
  const { nodes, links, labels, height } = result;
  assert.ok(height > 0 && Number.isFinite(height));
  assert.deepEqual(new Set(nodes.map((n) => n.id)), new Set(s.nodes.keys()));
  assert.deepEqual(new Set(links.flatMap((line) => line.edges)), new Set(s.edges.keys()));
  const measured = labels.map((l) => {
    const span = Math.max(...l.lines.map((t) => metrics(t, 12)));
    return {
      x: l.x - (l.anchor === "middle" ? span / 2 : 0),
      width: span,
      y: l.y - l.lines.length * 8,
      height: l.lines.length * 16,
    };
  });
  const boxes = [...nodes, ...measured];
  for (const [i, b] of boxes.entries()) {
    assert.ok(
      b.x >= -1 && b.y >= -1 && b.x + b.width <= width + 1 && b.y + b.height <= height + 1,
      "outside figure",
    );
    assert.ok(!boxes.slice(i + 1).some((other) => hit(b, other)), "overlapping rectangles");
  }
  for (const n of nodes) {
    assert.equal(n.lines.join("").replace(/\s/g, ""), s.nodes[n.id].replace(/\s/g, ""));
    assert.ok(n.lines.every((line) => metrics(line, 14) <= n.width - 1));
    assert.ok(n.height >= 44);
  }
  for (const edge of links) {
    for (let i = 1; i < edge.points.length; i++) {
      const [x, y] = edge.points[i - 1],
        [x2, y2] = edge.points[i];
      assert.ok(x === x2 || y === y2);
      const segment = {
        x: Math.min(x, x2),
        y: Math.min(y, y2),
        width: Math.abs(x - x2),
        height: Math.abs(y - y2),
      };
      assert.ok(!boxes.some((b) => hit(b, segment)), "connection passes through a label or node");
    }
  }
  return result;
}

const examples = [
  {
    nodes: ["第一步", "第三步", "第二步"],
    edges: [
      [2, 1, "完成"],
      [0, 2, "完成"],
    ],
  },
  {
    nodes: [
      "运营总监",
      "研发部门",
      "设计部门",
      "品牌与文化团队",
      "平台技术与设施组",
      "用户体验与研究",
      "项目管理",
      "质量与进度跟踪",
      "线上和线下的体验测试",
      "资料归档",
    ],
    edges: [
      [0, 3, "统筹"],
      [0, 2, "统筹"],
      [0, 1, "统筹"],
      [1, 4, "研发"],
      [1, 7, "调试"],
      [2, 5, "规划"],
      [2, 8, "测试"],
      [3, 6, "负责"],
      [3, 9, "负责"],
    ],
  },
  {
    nodes: ["输入整数", "能被二整除吗？", "偶数", "奇数", "输出"],
    edges: [
      [0, 1],
      [1, 2, "能"],
      [1, 3, "不能"],
      [2, 4],
      [3, 4],
    ],
  },
  {
    nodes: ["液态水", "水蒸气"],
    edges: [
      [0, 1, "汽化"],
      [1, 0, "液化"],
    ],
  },
  { kind: "cycle", nodes: ["蒸发", "凝结", "降水", "汇入海洋"] },
  {
    nodes: ["主编", "初审", "复核", "提交修改", "准备发布"],
    edges: [
      [0, 1, "交稿"],
      [1, 2, "通过"],
      [2, 3, "意见"],
      [3, 1, "复核"],
      [2, 4, "定稿"],
    ],
  },
  {
    nodes: ["采集", "分析", "验证", "发布", "复核"],
    edges: [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [0, 4, "确认"],
      [1, 4],
      [2, 4],
    ],
  },
  { nodes: ["A", "B", "C"], edges: [] },
];
let checks = 0;
for (const width of [200, 251, 268, 320, 370, 478, 515, 516, 680, 780]) {
  for (const data of examples) {
    const s = figureSpec({ kind: "flow", ...data });
    const plan = check(s, width);
    if (data === examples[0]) {
      assert.equal(plan.legend, "完成");
      assert.deepEqual(
        plan.nodes.map((n) => n.id),
        [0, 2, 1],
      );
    }
    if (data === examples[1] && width === 320) assert.ok(plan.height < 610);
    checks++;
  }
}
console.log("  PASS  " + checks + " responsive layouts, intact labels and non-overlapping connectors");
