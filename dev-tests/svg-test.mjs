import assert from "node:assert/strict";
import {
  answerParts,
  answerForCopy,
  compactAnswer,
  compactHistory,
  figureGuide,
  figureSpec,
  summarizeFigure,
} from "../public/assets/figure-spec.mjs";
import { maxSvgChars } from "../public/assets/svg-spec.mjs";

const code = "\x60\x60\x60";
const svg =
  '<svg viewBox="-2 0 100 80"><title>花 &amp; 叶</title><desc>叶脉的走向</desc>' +
  '<!--</svg>--><svg x="1"><path d="M2 4 Q6 8 10 12"/></svg><text>叶<tspan>柄</tspan></text></svg>';
const wrap = (lang, body = svg, f = code) => f + lang + "\n" + body + "\n" + f;
const user = (content) => ({ role: "user", content });
const assistant = (content) => ({ role: "assistant", content });
const cases = [
  wrap("svg"),
  wrap("SVG", svg, "~~~"),
  wrap("figure"),
  wrap("xml"),
  wrap(""),
  svg,
  wrap("", "svg\n" + svg),
  wrap("figure", JSON.stringify({ kind: "svg", svg })),
  wrap("json", JSON.stringify({ kind: "svg", source: svg })),
  '<?xml version="1.0"?>\n' + svg,
  wrap("svg", svg).replaceAll("\n", "\r\n"),
];
for (const input of cases) {
  const full = "前文🌿\n" + input + "\n看图。";
  const parts = answerParts(full);
  assert.equal(parts.length, 3, input);
  assert.equal(parts[1].figure?.kind, "svg", input);
  assert.equal(parts[1].figure.title, "花 & 叶");
  assert.equal(parts[2].from, full.indexOf("看图。"));
  assert.equal(parts[2].text, "看图。");
  for (const visible of [compactAnswer(full), answerForCopy(full)]) {
    assert.match(visible, /前文🌿[\s\S]*花 & 叶[\s\S]*叶柄[\s\S]*看图。/u);
    assert.doesNotMatch(visible, /svg|viewBox|<path|<!--|M2 4/);
  }
  for (let i = 0; i <= full.length; i++) {
    const list = answerParts(full.slice(0, i), true);
    assert.ok(list.filter((p) => p.figure).length <= 1);
    const prose = list.map((p) => p.text || "").join("");
    assert.doesNotMatch(prose, /<svg|<title|<path|viewBox|M2 4|\x60|~~~|<\?xml/i, input + " @ " + i);
  }
}
assert.equal(answerParts(code + "svg\n" + svg + "\n说明")[1].text, "说明");
assert.equal(answerParts(code + "svg\n" + svg + code + "\n说明")[1].text, "说明");
assert.equal(
  figureSpec({ kind: "svg", svg: '<!-- figure --><svg aria-label="星轨"><circle r="2"/></svg>' }).title,
  "星轨",
);
assert.equal(answerParts(code + "svg\n<svg><path")[0].pending, true);
assert.equal(answerParts(wrap("svg", "<svg><g>"))[0].pending, true);
assert.equal(answerParts(wrap("svg", "<svg>" + "a".repeat(maxSvgChars) + "</svg>"))[0].invalid, true);
assert.equal(answerParts(wrap("svg", "foo"))[0].invalid, true);
assert.equal(answerParts(wrap("svg", "<svg></svg><script>bad()</script>"))[0].invalid, true);
assert.equal(answerParts(Array(6).fill(wrap("svg")).join("\n")).filter((p) => p.figure).length, 4);
assert.equal(figureSpec({ kind: "svg", svg: "<script/>" }), null);
assert.equal(figureSpec({ kind: "svg", svg, title: "结构" }).title, "结构");
assert.equal(summarizeFigure(figureSpec({ kind: "svg", svg })), "花 & 叶；叶脉的走向；叶柄");
for (const v of [
  wrap("html"),
  wrap("text"),
  wrap("xml", "<book/>"),
  wrap("markdown", wrap("svg"), code + code),
  "示例 " + code + svg + code,
]) {
  assert.deepEqual(answerParts(v), [{ text: v, from: 0 }]);
}
const log = [user("画叶片"), assistant(wrap("svg"))];
for (const question of [
  "解释一下这张图",
  "这张图有什么含义",
  "今天天气怎么样",
  "画另一张图，展示新月",
]) {
  const summary = compactHistory([...log, user(question)])[1].content;
  assert.doesNotMatch(summary, /viewBox/, question);
  assert.match(summary, /叶柄/);
}
const edit = [...log, user("把刚才的图改成绿色，再加一片叶子")];
const request = compactHistory(compactHistory(edit, false));
assert.match(request[1].content, /<path/);
assert.match(figureGuide(request), /<svg/);
assert.match(
  compactHistory([
    ...log,
    user("上一张是什么意思"),
    assistant("这是植物的一部分。"),
    user("给刚才的图加上叶尖"),
  ])[1].content,
  /<path/,
);
assert.doesNotMatch(compactHistory([...log, user("再画一张独立的天文动图")])[1].content, /<path/);
assert.match(figureGuide([user("演示一颗行星的公转动画")]), /animateMotion/);
assert.doesNotMatch(
  compactHistory([...edit, assistant(wrap("svg")), user("加上标题")])[1].content,
  /<svg/,
);
assert.doesNotMatch(
  compactHistory([assistant(wrap("svg", svg.replace("<path", "<script/> <path"))), edit[2]])[0].content,
  /<svg/,
);
for (const question of [
  "画出一幅日食的示意图",
  "画一只猫",
  "画一张滑轮组的受力图",
  "画出宏观经济 AD-AS 曲线",
  "画一个极简徽标",
  "画一条供需曲线，别用函数",
  "draw a sunflower",
  "画一种自然界的水循环示意图",
  "用 SVG 画公司组织架构图",
  "用SVG画菲利普斯曲线",
  "draw a lighthouse at sunset",
]) {
  const prompt = figureGuide([user(question)]);
  assert.match(prompt, /<svg[^>]*viewBox/, question);
  assert.doesNotMatch(prompt, /100×64|"kind":"plot"/, question);
}
assert.match(figureGuide([user("画函数 y=x² 的图像")]), /"kind":"plot"/);
assert.match(figureGuide([user("宏观经济菲利普斯曲线")]), /"kind":"phillips"/);
assert.ok(figureGuide([user("你好")]).length < 300);
console.log(
  "  PASS  native SVG blocks, incremental delivery, text labels, history, revision context and custom diagrams",
);
