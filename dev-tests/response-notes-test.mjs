import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { testSession } from "./session.mjs";
const { TEST_BASE: base, TEST_MOCK: mock, TEST_CODE: code } = process.env;
if (!base || !mock || !process.env.TEST_DATA_DIR) throw Error("Run against the isolated test app.");
const auth = await testSession(base, code, "思考接口" + randomUUID().slice(0, 6));
const api = (route, data, headers = auth) =>
  fetch(base + "/api/" + route, {
    method: data ? "POST" : "GET",
    headers: { ...headers, ...(data ? { "Content-Type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
const requests = async () =>
  (await (await fetch(mock + "/__requests")).json())
    .filter((x) => x.url !== "/__requests")
    .map((x) => JSON.parse(x.body || "{}"));
async function generate(type, model, effort = "default", question = "演示", opts = {}) {
  const id = randomUUID();
  const run = await api("gen", {
    convId: id,
    inline: true,
    requestId: randomUUID(),
    providerId: "demo",
    provider: { type, baseURL: mock, apiKey: "fixture-only" },
    model,
    effort,
    messages: [{ role: "user", content: question }],
    ...opts,
  });
  assert.equal(run.status, 200);
  const stream = await api("gen?convId=" + id + "&stream=delta&scope=" + auth["X-AIChat-Scope"]);
  const frames = (await stream.text())
    .split("\n")
    .filter((s) => s.startsWith("data: "))
    .map((s) => JSON.parse(s.slice(6)));
  const final = frames.at(-1);
  assert.equal(final.status, "done", final.error?.message);
  assert.doesNotMatch(JSON.stringify(frames), /hidden-fixture|signature-fixture|draft-geometry-only/);
  return final;
}
await requests();
const streamed = await generate("openai_responses", "mock-responses");
assert.equal(streamed.reasoning, "thinking...");
assert.equal(streamed.reasoningKind, "summary");
assert.equal((await requests())[0].reasoning.summary, "auto");
const final = await generate("openai_responses", "final-summary");
assert.equal(final.reasoning, "示例摘要");
assert.equal(final.content, "模型的回答");
await requests();
const fallback = await generate("openai_responses", "summary-unsupported", "high");
assert.equal(fallback.reasoning, "");
assert.equal(fallback.content, "模型的回答");
const passes = await requests();
assert.equal(passes.length, 2);
assert.equal(passes[0].reasoning.summary, "auto");
assert.equal(passes[1].reasoning.summary, undefined);
assert.equal(passes[1].reasoning.effort, passes[0].reasoning.effort);
const off = await generate("openai_responses", "mock-responses", "none");
assert.equal(off.reasoning, "");
assert.equal((await requests())[0].reasoning?.summary, undefined);
const anthropic = await generate("anthropic", "claude-mock");
assert.equal(anthropic.reasoning, "示例说明");
assert.equal(anthropic.content, "模型的回答");
await requests();
const google = await generate("google", "gemini-2.5-flash");
assert.equal(google.reasoning, "示例摘要");
assert.equal(google.content, "模型的回答");
assert.equal((await requests())[0].generationConfig.thinkingConfig.includeThoughts, true);
const noNotes = await generate("openai", "mock-model");
assert.equal(noNotes.reasoning, "");
const oldNotes = "display-only-field";
await requests();
await generate("openai", "mock-model", "default", "继续", {
  messages: [
    { role: "user", content: "问题" },
    { role: "assistant", content: "答复", reasoning: oldNotes },
    { role: "user", content: "继续" },
  ],
});
assert.ok(!JSON.stringify(await requests()).includes(oldNotes));
const stored = await (await api("store?light=1")).json();
assert.ok(!stored.conversations?.length, "inline replies must remain ephemeral");
console.log(
  "  PASS  displayable provider fields, final summaries, no duplicate text, signature exclusion, unsupported-summary fallback and NONE",
);
