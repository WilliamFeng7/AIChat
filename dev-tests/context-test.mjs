import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import {
  estimateTokens,
  fitRange,
  fileTokens,
  fileAllowance,
  requestBudget,
  outgoingFile,
  outgoingText,
  rangeOf,
} from "../public/assets/context-budget.mjs";

const file = {
  name: "lecture.txt",
  kind: "text",
  id: "doc",
  text: "首段只在本地\n\n" + "章节 🔭 abc\n".repeat(26000) + "最后一句",
};
const limit = 65536;
const full = requestBudget({ text: "讲一下", files: [file], limit });
assert.ok(full.available < 0);
assert.equal(full.reserve, 4096);
assert.equal(outgoingFile(file).text, file.text);
const room = full.available + fileTokens(file);
file.range = fitRange(file, room, file.text.length, true);
const tail = outgoingFile(file);
assert.match(tail.text, /最后一句$/);
assert.doesNotMatch(tail.text, /首段只在本地/);
assert.equal(tail.size, tail.text.length);
assert.equal(tail.tokens, estimateTokens(tail.text));
assert.match(tail.excerpt, /节选/);
assert.ok(!("range" in tail));
assert.ok(requestBudget({ text: "讲一下", files: [file], limit }).available >= 0);
assert.ok(!outgoingText(file).includes("\uFFFD"));
assert.ok(file.text.startsWith("首段只在本地"));
assert.deepEqual(rangeOf({ text: "a🦉b" }, 2, 2), { start: 1, end: 3 });
assert.equal(fitRange(file, 12), null);
let start = 0,
  parts = [];
while (start < file.text.length) {
  const r = fitRange(file, 3800, start);
  assert.equal(r.start, start);
  assert.ok(r.end > r.start);
  const chunk = file.text.slice(r.start, r.end);
  assert.doesNotMatch(chunk, /^[\udc00-\udfff]|[\ud800-\udbff]$/);
  assert.ok(estimateTokens(outgoingText({ ...file, range: r })) <= 3800);
  parts.push(chunk);
  start = r.end;
}
assert.equal(parts.join(""), file.text);
assert.ok(parts.length >= 10);
const many = [
  { text: "保留这份", name: "short.txt" },
  { text: "甲".repeat(120000), name: "first.txt" },
  { text: "乙".repeat(180000), name: "last.txt" },
];
for (const f of many.slice(1)) {
  const before = requestBudget({ limit, files: many });
  const available = fileAllowance(many, f, before.available);
  assert.ok(available > 29000 && available < 31000);
  f.range = fitRange(f, available);
}
assert.equal(outgoingText(many[0]), "保留这份");
assert.ok(requestBudget({ limit, files: many }).available >= 0);
const tooLarge = { text: "界".repeat(14 * 1024 * 1024), name: "large.txt" };
assert.match(requestBudget({ limit, files: [tooLarge] }).blocked, /40 MiB/);
tooLarge.range = fitRange(tooLarge, 4000);
assert.equal(requestBudget({ limit, files: [tooLarge] }).blocked, "");

const text = "细节";
const plot =
  '<svg viewBox="0 0 120 120"><title>几何</title><path d="M10 20' + "L2 3 ".repeat(1000) + '"/></svg>';
const messages = [
  { role: "user", content: "画出几何图" },
  { role: "assistant", content: "\x60\x60\x60svg\n" + plot + "\n\x60\x60\x60" },
];
const simple = requestBudget({ messages, text, limit });
const edit = requestBudget({ messages, text: "给刚才的图加上标记", limit });
assert.ok(edit.history > simple.history + 1000);
messages.push({ role: "user", content: "新一轮", attachments: [{ tokens: 3456 }], images: [{}] });
const more = requestBudget({ messages, text, photos: 1, limit });
assert.ok(more.history > simple.history + 3456);
const stripped = requestBudget({ messages, text, photos: 1, limit, ignorePhotos: true });
assert.equal(more.used - stripped.used, 2200);
console.log(
  "  PASS  full draft, bounded excerpts, Unicode boundaries, images, prompt reserve and compacted SVG context",
);

const source = await readFile(new URL("../app/api/provider-failure.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
});
const { describeFailure } = await import(
  "data:text/javascript;base64," + Buffer.from(outputText).toString("base64")
);
const error = (code) =>
  new Error("private.example/session", { cause: { errors: [{ code, message: "sensitive-url" }] } });
for (const [code, kind] of [
  ["ENOTFOUND", /解析/],
  ["EAI_AGAIN", /解析/],
  ["ECONNREFUSED", /连接/],
  ["CERT_HAS_EXPIRED", /安全连接/],
  ["UND_ERR_CONNECT_TIMEOUT", /超时/],
  ["ECONNRESET", /中断/],
  ["ERR_UNKNOWN", /连接/],
]) {
  const outcome = describeFailure(error(code), { managed: true });
  assert.match(outcome.title, kind);
  assert.doesNotMatch(JSON.stringify(outcome), /private\.example|sensitive-url/);
}
assert.match(
  describeFailure(
    new Error("fetch failed", {
      cause: {
        code: "ECONNRESET",
        message: "Client network socket disconnected before secure TLS connection was established",
      },
    }),
  ).title,
  /安全连接/,
);
assert.match(describeFailure(new Error("context_length_exceeded"), { status: 400 }).title, /输入过长/);
assert.match(describeFailure(error(""), { partial: true }).hint, /已保留/);
assert.match(describeFailure(error(""), { timeout: true }).title, /生成超时/);
assert.match(describeFailure(error(""), { status: 429 }).title, /限流/);
assert.doesNotMatch(
  JSON.stringify(describeFailure(error(""), { status: 401, managed: true })),
  /private\.example/,
);
console.log(
  "  PASS  provider errors distinguish resolution, TLS, network, context and rate limits without echoing connection details",
);
