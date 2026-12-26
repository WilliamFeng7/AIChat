import assert from "node:assert/strict";
import {
  answerForCopy,
  answerParts,
  compactAnswer,
  compactHistory,
  figureGuide,
  figureSpec,
} from "../public/assets/figure-spec.mjs";
import { parseFigureData } from "../public/assets/figure-input.mjs";
import { asksForPhillips } from "../public/assets/phillips.mjs";
const fence = String.fromCharCode(96).repeat(3);
const wrap = (body, lang = "figure") => [fence + lang, body, fence].join("\n");
const math = { kind: "plot", x: [2, 10], y: [0, 12], f: ["6-1.2*(x-5)", "9-1.2*(x-5)", "1000*(x-5)+5"] };
const old = wrap(JSON.stringify(math)) + "\n\n横轴失业率，纵轴通胀率。短期菲利普斯曲线向下倾斜。";
const sketch = wrap(
  '{"kind":"scene","parts":[[arrow,10,54,90,54],[line|dash,50,8,50,54],[text,10,6,"通胀率"],[text,52,5,"LRPC"],[text,70,40,"SRPC₁"]]}',
);
const lines = wrap(
  "kind: scene\nparts: [\n [line,50,12,50,52],\n [dot,36,21], [text,10,8,π 通胀率],\n [text,84,58,u 失业率], [text,52,14,LRPC], [text,81,48,SRPC₁], [text,47,57,u*]\n]",
);
const flow = wrap('flow\nnodes:["总需求增加","失业率下降","通胀率上升"]\nedges:[[0,1],[0,2]]');
const org = wrap(
  "figure\nkind: flow\nnodes: [CEO, CFO 财务, COO 运营, CTO 技术]\nedges: [[0,1],[0,2],[0,3]]",
  "",
);
const direct = wrap('{"kind":"phillips"}');
const restored = answerParts(old)[0].figure;
assert.equal(restored.kind, "phillips");
assert.equal(restored.naturalRate, 5);
assert.equal(restored.expectedInflation, 6);
assert.equal(restored.newExpectedInflation, 9);
assert.equal(answerParts(wrap(JSON.stringify(math)))[0].figure.kind, "plot");
assert.equal(answerParts(wrap(JSON.stringify(math)), false, true)[0].figure.kind, "phillips");
assert.equal(
  answerParts(wrap(JSON.stringify({ ...math, f: ["x", "x^2"] })) + "\n说明菲利普斯曲线")[0].figure.kind,
  "plot",
);
assert.equal(figureSpec({ kind: "phillips", naturalRate: "5%" }).naturalRate, 5);
assert.equal(figureSpec({ kind: "phillips", naturalRate: 999 }).naturalRate, null);
assert.equal(
  figureSpec({ kind: "phillips", expectedInflation: 4, newExpectedInflation: 2 }).direction,
  "down",
);
for (const text of [old, sketch, lines, direct]) {
  assert.equal(answerParts(text)[0].figure.kind, "phillips");
  assert.match(answerForCopy(text), /失业率/);
  assert.doesNotMatch(compactAnswer(text), /1000\*|kind:|\[arrow|nodes:/);
}
for (const [block, kind] of [
  [old, "phillips"],
  [sketch, "phillips"],
  [lines, "phillips"],
  [flow, "flow"],
  [org, "org"],
  [direct, "phillips"],
]) {
  assert.equal(answerParts(block)[0].figure.kind, kind);
  for (let i = 1; i <= block.length; i++) {
    const items = answerParts(block.slice(0, i), true, kind === "phillips");
    assert.ok(
      items.every(
        (p) =>
          !p.invalid &&
          p.figure?.kind !== "plot" &&
          !/\x60{3}|kind:|nodes:|parts:|\[arrow,/.test(p.text || ""),
      ),
      "no math UI or raw drawing commands in a partial stream",
    );
  }
}
const codeExample = wrap("const n = 4;\nconsole.log(n);", "js");
assert.equal(answerParts(codeExample)[0].text, codeExample);
assert.equal(answerParts(wrap("ordinary code", ""))[0].text, wrap("ordinary code", ""));
assert.equal(
  answerParts(wrap("kind: flow\nnodes: [a,b]", "json"))[0].text,
  wrap("kind: flow\nnodes: [a,b]", "json"),
);
for (const bad of [
  "kind: flow\nconstructor: hello",
  "kind: flow\nnodes: [X, <script>]",
  "kind: flow\nnodes: [x, y",
  "kind: flow\nnodes: [x, y]\nnodes: [z]",
  "kind: flow\nnodes:" + "[".repeat(12) + "]".repeat(12),
  " ".repeat(8201),
])
  assert.throws(() => parseFigureData(bad));
assert.equal(answerParts(wrap("kind: scene\nparts: [[run,10,10]]"))[0].invalid, true);
const user = (content) => ({ role: "user", content });
const assistant = (content) => ({ role: "assistant", content });
for (const q of [
  "宏观经济 飞利浦曲线",
  "宏观经济 飞利润曲线",
  "AP macro Phillips curve",
  "SRPC 和 LRPC",
  "菲利普斯曲线",
]) {
  const guide = figureGuide([user(q)]);
  assert.match(guide, /"kind":"phillips"/);
  assert.doesNotMatch(guide, /"kind":"plot"|1000\*|line\|dash/);
}
const history = [
  user("宏观经济 飞利浦曲线"),
  assistant(old),
  user("不是数学啊 这个是解释AP宏观经济的"),
  assistant(sketch),
];
for (const q of ["重新画图", "图示的格式有误，无法读取。", "都说了不是数学啊"])
  assert.match(figureGuide(compactHistory([...history, user(q)])), /"kind":"phillips"/);
assert.match(figureGuide([...history, user("画公司CEO职位图")]), /"kind":"org"/);
for (const q of [
  "给我画二次函数",
  "换成组织架构图",
  "飞利浦显示器",
  "写一个 RPC 服务",
  "画一张拉弗曲线",
])
  assert.equal(asksForPhillips([...history, user(q)]), false);
assert.match(figureGuide([user("菲利普斯曲线上总需求减少")]), /"direction":"down"/);
assert.match(figureGuide([user("菲利普斯曲线上的不利供给冲击")]), /"cause":"supply"/);
console.log(
  "  PASS  AP macro intent, short and long run chart data, old sketches, strict code samples and partial frames",
);
