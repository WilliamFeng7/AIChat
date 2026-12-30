import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";
import {
  answerForCopy,
  answerParts,
  compactAnswer,
  compactHistory,
  figureGuide,
  figureSpec,
  summarizeFigure,
} from "../public/assets/figure-spec.mjs";
import { compileExpression } from "../public/assets/plot-expression.mjs";
import { testSession } from "./session.mjs";
const base = process.env.TEST_BASE,
  mock = process.env.TEST_MOCK;
const headers = await testSession(base, process.env.TEST_CODE, "讲解回归");
const api = (route, body, h = headers) =>
  fetch(base + route, {
    method: body ? "POST" : "GET",
    headers: { ...h, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
const fence = String.fromCharCode(96).repeat(3);
const spec = { kind: "flow", title: "状态变化", nodes: ["甲", "乙"], edges: [[0, 1, "加热"]] };
const fig = fence + "figure\n" + JSON.stringify(spec) + "\n" + fence;
assert.equal(answerParts(fig)[0].figure.title, spec.title);
assert.equal(answerParts(fig.slice(0, -3), true).at(-1).pending, true);
assert.equal(answerParts(fig.slice(0, -3)).at(-1).figure.title, spec.title);
assert.equal(answerParts(fig.slice(0, -3) + "保留的解释").at(-1).text, "保留的解释");
assert.equal(answerParts(fence + 'plot\n{"f":["x^2"]}\n' + fence)[0].figure.kind, "plot");
assert.equal(answerParts(fence + 'json\n{"hello":true}\n' + fence)[0].text.includes("hello"), true);
assert.equal(
  answerParts(fence + "x\n" + fig + "\n" + fence).some((p) => p.figure),
  false,
);
assert.equal(figureSpec({ kind: "triangle", sides: [1, 2, 6] }), null);
assert.deepEqual(figureSpec({ kind: "refraction", n: [1, 1.33], angle: 45 }).n, [1, 1.33]);
assert.match(compactAnswer(fig), /甲→乙/);
assert.match(
  summarizeFigure(
    figureSpec({
      kind: "flow",
      nodes: ["部门", "设计组", "研发组"],
      edges: [
        [0, 1, "管理"],
        [0, 2, "协调"],
      ],
    }),
  ),
  /部门→设计组\(管理\)、研发组\(协调\)/,
);
assert.ok(!compactAnswer(fig).includes('"nodes"'));
const bracketFlow =
  '[图：流程图；节点：["正职","副职","组长","组员"]；边：[["正职","副职","高于"],["副职","组长","高于"],["组长","组员","高于"]]；]';
const decoded = answerParts(bracketFlow)[0].figure;
const namesAndIds = {
  kind: "flowchart",
  title: "课程编排",
  nodes: [
    { id: "read", label: "阅读" },
    { id: "write", label: "写作" },
    { id: "review", name: "复盘" },
  ],
  links: [
    { source: "read", target: "write", label: "练习" },
    { from: "write", to: "review" },
  ],
};
assert.deepEqual(figureSpec(namesAndIds).edges, [
  [0, 1, "练习"],
  [1, 2, ""],
]);
assert.equal(
  figureSpec({
    ...namesAndIds,
    nodes: [
      { id: 1, label: "同名" },
      { id: "1", label: "同名" },
    ],
  }),
  null,
);
assert.equal(figureSpec({ ...namesAndIds, links: [{ from: "read", to: "unlisted" }] }), null);
assert.equal(figureSpec({ ...namesAndIds, links: [{ from: "read", to: "阅读" }] }), null);
assert.equal(figureSpec({ kind: "hierarchy", nodes: ["甲", "乙"] }), null);
const asJson = fence + "json\n" + JSON.stringify(namesAndIds) + "\n" + fence;
assert.equal(answerParts(asJson)[0].figure.title, namesAndIds.title);
const example = fence + 'json\n{"type":"tree","title":"普通代码","nodes":[1]}\n' + fence;
assert.equal(answerForCopy(example), example);
assert.equal(
  answerForCopy("开头\n" + asJson + "\n文末"),
  "开头\n【课程编排】\n阅读 —练习→ 写作\n写作 → 复盘\n文末",
);
assert.doesNotMatch(answerForCopy(bracketFlow), /节点：|边：|\[图：/);
const detailed = {
  kind: "flow",
  title: "十组分工",
  nodes: Array.from({ length: 10 }, (_, i) => "名称很长的分组 " + i),
  edges: Array.from({ length: 9 }, (_, i) => [0, i + 1, "协作任务 " + (i + 1)]),
};
const detailedText = fence + "figure\n" + JSON.stringify(detailed) + "\n" + fence;
assert.match(answerForCopy(detailedText), /协作任务 9/);
assert.match(compactAnswer(detailedText, 4096), /协作任务 9/);
assert.ok(compactAnswer(detailedText).length < 200);
assert.deepEqual(decoded.edges, [
  [0, 1, "高于"],
  [1, 2, "高于"],
  [2, 3, "高于"],
]);
assert.equal(decoded.nodes.length, 4);
assert.deepEqual(figureSpec({ kind: "flow", nodes: ["甲", "乙"], edges: [["甲", "乙"]] }).edges, [
  [0, 1, ""],
]);
assert.equal(figureSpec({ kind: "flow", nodes: ["甲", "甲", "乙"], edges: [["甲", "乙"]] }), null);
assert.equal(
  answerParts(bracketFlow.replace('"正职","副职","高于"', '"无此人","副职","高于"'))[0].invalid,
  true,
);
assert.match(compactAnswer(bracketFlow), /正职→副职/);
assert.doesNotMatch(
  compactHistory([{ role: "assistant", content: bracketFlow }])[0].content,
  /节点：|边：|\[图：/,
);
assert.match(figureGuide([{ role: "user", content: "画出部门层级关系" }]), /numeric indices/);
assert.doesNotMatch(
  figureGuide([{ role: "user", content: "画出部门层级关系" }]),
  /parts on|triangle:|refraction:/,
);
assert.match(figureGuide([{ role: "user", content: "流程图和函数曲线图对照" }]), /plot:/);
const mixed = "前文\n" + bracketFlow + "\n\n后文\n" + fig;
const pieces = answerParts(mixed);
assert.deepEqual(
  pieces.map((p) => p.figure?.kind || p.text),
  ["前文\n", "flow", "\n后文\n", "flow"],
);
assert.equal(mixed.slice(pieces[2].from, pieces[2].from + pieces[2].text.length), pieces[2].text);
assert.equal(answerParts(bracketFlow.slice(0, -1), true)[0].pending, true);
assert.equal(answerParts(bracketFlow.slice(0, -1) + "\n后面的说明").at(-1).text, "后面的说明");
assert.equal(answerParts('【图:流程图;节点:["甲]","乙"];\n边:[[0,1]];】')[0].figure.nodes[0], "甲]");
for (const literal of [
  "[图：普通链接](https://example.org)",
  fence + "text\n" + bracketFlow + "\n" + fence,
]) {
  assert.deepEqual(answerParts(literal), [{ text: literal, from: 0 }]);
}
const physicsGuide = figureGuide([{ role: "user", content: "帮我画受力示意图" }]);
assert.match(physicsGuide, /"kind":"forces"/);
assert.ok(!figureGuide([{ role: "user", content: "你好" }]).includes('"kind":"forces"'));
const previousDiagram = [
  { role: "user", content: "斜面上物块的受力" },
  { role: "assistant", content: "[图：斜面]" },
];
const nextGuide = (content) => figureGuide([...previousDiagram, { role: "user", content }]);
assert.match(nextGuide("把这张图改成 45 度"), /"kind":"forces"/);
assert.doesNotMatch(nextGuide("画出水循环的流程图"), /"kind":"forces"/);
assert.match(nextGuide("画出圆和它的切线"), /<svg\b/);
assert.equal(figureSpec({ kind: "forces", bodies: [{ type: "incline", angle: 93 }] }), null);
assert.equal(figureSpec({ kind: "forces", bodies: [{ type: "hanging", angle: 0 }] }).bodies.length, 1);
const oldDrawing = {
  kind: "scene",
  title: "受力分析示例",
  parts: [
    [
      "poly",
      [
        [5, 56],
        [49, 56],
        [5, 18],
      ],
    ],
    ["rect", 20, 30, 12, 10],
    ["circle", 80, 32, 6],
    ["arrow", 26, 35, 26, 48, "mg"],
    ["arrow", 26, 35, 35, 25, "N"],
    ["arrow", 26, 35, 16, 26, "f"],
    ["arrow", 80, 32, 85, 20, "T"],
    ["arrow", 80, 32, 80, 46, "mg"],
  ],
};
const upgraded = figureSpec(oldDrawing);
assert.equal(upgraded.kind, "forces");
assert.equal(upgraded.bodies[0].rise, "left");
assert.equal(upgraded.bodies[0].friction, "up");
assert.ok(upgraded.bodies[1].angle > 0);
assert.doesNotMatch(summarizeFigure(upgraded), /°/, "a sketch does not specify a numeric angle");
assert.equal(
  figureSpec({ ...oldDrawing, parts: [...oldDrawing.parts, ["text", 63, 10, "其他说明"]] }).kind,
  "scene",
);
for (const block of [
  fig,
  asJson,
  fig.replace("figure", "figure-json"),
  fig.replace("figure", "json figure"),
  fig.replace("figure", "figure json"),
  fig.replaceAll(fence, "~~~~"),
  bracketFlow,
]) {
  for (let end = 1; end < block.length; end++) {
    const visible = answerParts(block.slice(0, end), true)
      .map((p) => p.text || "")
      .join("");
    assert.equal(visible, "", "partial figure markup must never be printed");
  }
}
assert.equal(compileExpression("-x^2")(3), -9);
assert.equal(compileExpression("2(x+1)+a*x")(2, 3), 12);
assert.equal(compileExpression("2^3^2")(0), 512);
assert.equal(compileExpression("window.alert(1)"), null);
assert.equal(compileExpression("sqrt(x-10)")(14), 2);
console.log(
  "  PASS  concise figure/history format, legacy plots, bounded arithmetic and geometry validation",
);

const sourceHistory = [
  {
    role: "assistant",
    content: fig,
    search: {
      steps: [
        {
          queries: ["教材"],
          sources: [{ url: "https://example.org/book", content: "suppressed excerpt" }],
        },
      ],
    },
  },
  { role: "user", content: "刚才参考了什么来源？" },
];
const recalled = compactHistory(sourceHistory)[0].content;
assert.ok(
  recalled.includes("https://example.org/book") &&
    !recalled.includes("suppressed excerpt") &&
    !recalled.includes('"edges"'),
);
const dir = path.join(process.env.TEST_DATA_DIR, "teaching-modules");
await mkdir(dir, { recursive: true });
for (const file of ["limits", "web-research", "search-calls"]) {
  const src = await readFile(new URL("../app/api/" + file + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  await writeFile(path.join(dir, file + ".js"), outputText);
}
const require = createRequire(import.meta.url),
  { SearchActivity } = require(path.join(dir, "web-research.js"));
const { toolMode, declareTools, FunctionCalls } = require(path.join(dir, "search-calls.js"));
assert.equal(
  toolMode("openai", "https://api.deepseek.com/v1/chat/completions", "deepseek-flash"),
  "deepseek",
);
assert.equal(declareTools("openai", "deepseek", {}).tools[0].type, "deepseek_web_search");
assert.equal(declareTools("openai_responses", "responses", {}).tools[0].type, "web_search");
const trace = new SearchActivity(() => {});
const native = { id: "srv-1", index: 0, action: { type: "search", queries: ["官方资料"] } };
trace.receiveDeepSeek({
  choices: [{ delta: {}, server_tool_event: { type: "call_started", step: 0, call: native } }],
});
assert.equal(trace.trace.steps[0].status, "searching");
trace.receiveDeepSeek({
  choices: [
    {
      message: {
        server_tool_calls: [
          {
            index: 0,
            calls: [
              {
                ...native,
                status: "completed",
                sources: [
                  { url: "https://example.org", title: "资料" },
                  { url: "javascript:void(0)", title: "bad" },
                ],
              },
            ],
          },
        ],
        annotations: [
          {
            type: "url_citation",
            url_citation: { url: "https://example.org", title: "资料", start_index: 1, end_index: 3 },
          },
        ],
      },
    },
  ],
});
assert.equal(trace.trace.steps.length, 1);
assert.equal(trace.trace.steps[0].sources.length, 1);
assert.equal(trace.trace.citations.length, 1);
const oa = new SearchActivity(() => {});
oa.receiveResponses({
  type: "response.output_item.done",
  item: {
    type: "web_search_call",
    id: "oa-1",
    status: "completed",
    action: { type: "search", query: "物理", sources: [{ url: "https://example.org/optics" }] },
  },
});
assert.equal(oa.trace.steps[0].queries[0], "物理");
for (const type of ["google", "anthropic", "openai_responses"]) {
  const fc = new FunctionCalls(type);
  const args = { query: "资料" };
  if (type === "google")
    fc.accept({
      candidates: [
        {
          content: {
            parts: [
              {
                functionCall: { id: "s", name: "search_web", args },
                thoughtSignature: "signed-fixture",
              },
            ],
          },
        },
      ],
    });
  if (type === "anthropic") {
    fc.accept({
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "s", name: "search_web", input: {} },
    });
    fc.accept({
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: JSON.stringify(args) },
    });
  }
  if (type === "openai_responses")
    fc.accept({
      type: "response.output_item.done",
      item: { type: "function_call", call_id: "s", name: "search_web", arguments: JSON.stringify(args) },
    });
  assert.equal(fc.calls.size, 1);
  const call = [...fc.calls.values()][0];
  assert.deepEqual(JSON.parse(call.args), args);
  call.result = "result-fixture";
  assert.ok(
    JSON.stringify(fc.continue({ messages: [], input: [], contents: [] }, "", "")).includes(
      "result-fixture",
    ),
  );
}
console.log("  PASS  native search events, safe citations and protocol-specific tool continuations");

const convId = "lesson-" + randomUUID();
async function generate(messages, extra = {}) {
  const body = {
    convId,
    requestId: randomUUID(),
    model: "mock-model",
    providerId: "server",
    conv: { id: convId, title: "教学测试", updatedAt: Date.now(), messages },
    ...extra,
  };
  assert.equal((await api("/api/gen", body)).status, 200);
  const r = await api("/api/gen?convId=" + convId + "&scope=" + headers["X-AIChat-Scope"]);
  const frames = (await r.text())
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
  assert.equal(frames.at(-1)?.status, "done");
  return {
    last: frames.at(-1),
    search: frames
      .map((f) => f.searchInfo)
      .filter(Boolean)
      .at(-1),
  };
}
const q = { role: "user", content: "LESSON-TEST SEARCH" };
const result = await generate([q]);
assert.equal(answerParts(result.last.content).find((p) => p.figure).figure.kind, "flow");
assert.equal(result.search.steps[0].queries[0], "水的相变 教学");
assert.equal(result.search.steps[0].sources[0].title, "课程资料");
const saved = (await (await api("/api/store?conv=" + convId)).json()).conv;
assert.equal(saved.messages.at(-1).search.steps[0].status, "done");
assert.equal(JSON.stringify(saved.messages.at(-1).search).includes("测试检索摘要"), false);
await fetch(mock + "/__requests");
const next = await generate([...saved.messages, { role: "user", content: "继续讲刚才的图" }], {
  searchInfo: { query: "伪造查询" },
});
assert.equal(next.search, undefined);
const sent = await (await fetch(mock + "/__requests")).json();
const upstream = sent.filter((r) => r.url.includes("chat/completions")).map((r) => JSON.parse(r.body));
assert.equal(upstream.length, 1);
const history = upstream[0].messages.find((m) => m.role === "assistant").content;
assert.ok(
  history.includes("水的状态变化") && !history.includes('"edges"') && !history.includes("测试检索摘要"),
);
const trial = await api("/api/trial", { action: "start" }, {});
const trialAuth = { cookie: trial.headers.getSetCookie()[0].split(";")[0] };
const trialAnswer = await (
  await api("/api/trial", { action: "send", id: randomUUID(), message: "LESSON-TEST SEARCH" }, trialAuth)
).json();
assert.equal(trialAnswer.remaining, 2);
assert.equal(trialAnswer.turns[0].search.steps[0].sources[0].title, "课程资料");
assert.equal(
  (await (await api("/api/trial", null, trialAuth)).json()).turns[0].answer,
  trialAnswer.turns[0].answer,
);
console.log("  PASS  automatic search, SSE, saved sources, compact follow-up and trial accounting");

const compat = await generate([{ role: "user", content: "GATEWAY-FALLBACK-TEST" }]);
assert.equal(compat.last.content, "已取得课程资料。");
assert.equal(compat.search.steps[0].queries[0], "模拟课程资料");
console.log("  PASS  search on a gateway that rejects function declarations");

const streamingId = "stream-" + randomUUID();
const question = "STREAM-LESSON 斜面受力";
const streamRequest = {
  model: "mock-model",
  providerId: "server",
  convId: streamingId,
  requestId: randomUUID(),
  conv: {
    id: streamingId,
    title: "流式图文",
    messages: [{ role: "user", content: question }],
    updatedAt: Date.now(),
  },
};
assert.equal((await api("/api/gen", streamRequest)).status, 200);
const route = "/api/gen?stream=delta&convId=" + streamingId + "&scope=" + headers["X-AIChat-Scope"];
async function packets() {
  const response = await api(route);
  return (await response.text())
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)));
}
const events = await packets();
assert.ok(events.length >= 3);
assert.equal(events.at(-1).status, "done");
assert.ok(events.some((e) => e.thinking));
assert.ok(events.some((e) => e.delta));
assert.ok(!JSON.stringify(events).includes("draft-geometry-only"));
const notes = "本图展示两种受力情形。斜面物块有三个力，静止的悬球有两个力。";
let streamedNotes = events[0].reasoning;
let joined = events[0].content;
for (const event of events.slice(1, -1)) {
  assert.equal(event.offset, joined.length);
  joined += event.delta;
  assert.equal(event.reasoningOffset, streamedNotes.length);
  streamedNotes += event.reasoningDelta;
}
assert.ok(events.at(-1).content.startsWith(joined));
assert.equal(streamedNotes, notes);
assert.equal(events.at(-1).reasoning, notes);
assert.ok(events.at(-1).reasoningMs >= 0);
assert.equal(events.at(-1).thinking, false);
assert.ok(!events.at(-1).content.includes(notes));
assert.equal((await packets())[0].reasoning, notes);
assert.equal((await packets())[0].content, events.at(-1).content);
const historyRecord = await (await api("/api/store?conv=" + streamingId)).json();
assert.equal(historyRecord.conv.messages.at(-1).content, events.at(-1).content);
assert.ok(!JSON.stringify(historyRecord).includes("draft-geometry-only"));
assert.equal(historyRecord.conv.messages.at(-1).reasoning, notes);
const streamed = await api(
  "/api/trial",
  { action: "send", message: question, id: randomUUID() },
  { ...trialAuth, Accept: "application/x-ndjson" },
);
assert.match(streamed.headers.get("content-type"), /ndjson/);
const trialEvents = (await streamed.text())
  .trim()
  .split("\n")
  .map((row) => JSON.parse(row));
assert.ok(trialEvents.filter((e) => e.delta).length >= 3);
const paid = trialEvents.at(-1).done;
assert.equal(paid.remaining, 1);
assert.equal(trialEvents.map((e) => e.delta || "").join(""), paid.turns.at(-1).answer);
assert.ok(!JSON.stringify(trialEvents).includes("draft-geometry-only"));
assert.equal(trialEvents.map(e=>e.reasoningDelta||"").join(""), notes);
assert.equal(paid.turns.at(-1).reasoning, notes);
assert.equal((await (await api("/api/trial",null,trialAuth)).json()).turns.at(-1).reasoning, notes);
console.log(
  "  PASS  streaming snapshots, offset integrity, figure markers, trial state and reconnection",
);
