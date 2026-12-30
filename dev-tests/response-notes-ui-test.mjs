import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import { testSession } from "./session.mjs";
const { TEST_BASE: base, TEST_MOCK: mock, TEST_CODE: code, UI_SCREENSHOT_DIR: folder } = process.env;
if (!base || !mock || !process.env.TEST_DATA_DIR) throw Error("Use the isolated test server.");
const engine = process.env.NOTES_ENGINE || "chromium";
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const auth = await testSession(base, code, "说明" + randomUUID().slice(0, 6));
const model = "mock-model",
  providerId = "server",
  now = Date.now();
const question = "STREAM-LESSON 斜面受力";
const preview = "本图展示两种受力情形。斜面物块有三个力，静止的悬球有两个力。";
const user = (content) => ({ role: "user", content });
const answer = (content, extra = {}) => ({ role: "assistant", model, providerId, content, ...extra });
const conv = (id, title, messages) => ({
  id,
  title,
  titleManual: true,
  createdAt: now,
  updatedAt: now,
  model,
  providerId,
  messages,
  memoryCursor: messages.length,
});
const examples = [
  conv("physics", "物理课堂", [user("我们来看一下静力学。"), answer("可以从物体的受力情况开始。")]),
  conv("fractions", "数学课堂", [
    user("写一个分数相加的例子。"),
    answer("四分之一加上四分之一，等于二分之一。", {
      reasoning: "同分母分数的相加规则：分母不变，分子相加。",
      reasoningKind: "summary",
      reasoningMs: 2450,
    }),
  ]),
  conv("escaped", "纯文本显示", [
    user("测试纯文本"),
    answer("正常回答", {
      reasoning: '<img src="https://blocked.invalid/text"> <svg onload="alert(1)"/>',
      reasoningMs: 1300,
    }),
  ]),
];
const store = await fetch(base + "/api/store", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({
    mode: "merge",
    conversations: examples,
    currentId: "physics",
    settings: { theme: "light", activeProviderId: providerId, activeModel: model },
    providers: [
      {
        id: providerId,
        type: "openai",
        apiKey: "",
        name: "演示",
        models: [{ id: model, displayName: "示例模型", enabled: true, ctx: 65536 }],
      },
    ],
    memory: { enabled: false },
  }),
});
assert.equal(store.status, 200);
const browser = await pw[engine].launch(
  engine === "chromium" ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {},
);
const errors = [];
const watch = (p) => {
  p.setDefaultTimeout(11000);
  p.on("pageerror", (e) => errors.push(e.message));
};
const capture = async (name, el) => {
  if (folder) await el.screenshot({ path: join(folder, name + ".png") });
};
try {
  const ctx = await browser.newContext({
    viewport: { width: 1180, height: 880 },
    reducedMotion: "reduce",
  });
  await ctx.addCookies([
    { name: "aichat_session", value: /aichat_session=([^;]+)/.exec(auth.cookie)[1], url: base },
  ]);
  const page = await ctx.newPage();
  watch(page);
  const loaded = async (reload = false) => {
    const ready = page.waitForResponse((r) => r.url().includes("/api/gen?active"));
    if (reload) await page.reload();
    else await page.goto(base + "/chat");
    await ready;
    await page.locator("#boot-loading").waitFor({ state: "hidden" });
  };
  const jump = (id) => page.locator('.history-item[data-conversation="' + id + '"] .item-btn').click();
  await loaded();
  const plain = page.locator(".msg-assistant .thinking-panel");
  assert.equal(await plain.count(), 0);
  await jump("fractions");
  assert.match(await plain.locator("summary").innerText(), /模型摘要.*2 秒/);
  assert.equal(await plain.locator(".thinking-text").isVisible(), false);
  await plain.locator("summary").press("Enter");
  assert.match(await plain.innerText(), /同分母分数/);
  await capture("notes-summary", page.locator(".msg-assistant").last());
  await jump("escaped");
  await plain.locator("summary").click();
  assert.match(await plain.locator(".thinking-text").textContent(), /<img/);
  assert.equal(await plain.locator("img,svg,script").count(), 0);
  await jump("physics");
  await page.locator("#input").fill(question);
  await page.locator("#btn-send").click();
  await page.locator(".thinking-panel[open][data-active]").waitFor();
  await jump("fractions");
  await jump("physics");
  await page.locator("#thread").getByText("物块受三个力，悬球受两个力。").waitFor();
  await page.locator("#thread .reply-live").waitFor({ state: "detached" });
  assert.equal(await plain.locator(".thinking-text").textContent(), preview);
  assert.equal(await plain.count(), 1);
  if (!(await plain.locator(".thinking-text").isVisible())) await plain.locator("summary").click();
  assert.doesNotMatch(await page.locator(".msg-assistant .bubble").last().innerText(), /本图展示两种/);
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => (window.copied = text) },
    }),
  );
  await page.locator(".msg-assistant").last().hover();
  await page.locator(".msg-assistant .act-copy").last().click();
  const copied = await page.evaluate(() => window.copied);
  assert.match(copied, /物块受三个力/);
  assert.ok(!copied.includes(preview));
  await page.waitForFunction(
    () => !Object.keys(localStorage).some((k) => k.endsWith(".cgpt.pendingPush")),
  );
  await loaded(true);
  if (!(await plain.count())) await jump("physics");
  await plain.waitFor();
  assert.ok(!(await plain.locator(".thinking-text").isVisible()));
  await plain.locator("summary").click();
  assert.equal(await plain.locator(".thinking-text").innerText(), preview);
  const packetChecks = await page.evaluate(async () => {
    const { applyReplyFrame } = await import("/assets/response-notes.js");
    const run = { content: "", reasoning: "" };
    const one = applyReplyFrame(run, { status: "running", content: "A", reasoning: "B" });
    const bad = applyReplyFrame(run, {
      status: "running",
      delta: "x",
      offset: 1,
      reasoningDelta: "wrong",
      reasoningOffset: 5,
    });
    const changed = run.content !== "A" || run.reasoning !== "B";
    const two = applyReplyFrame(run, {
      status: "running",
      delta: "C",
      offset: 1,
      reasoningDelta: "D",
      reasoningOffset: 1,
    });
    const three = applyReplyFrame(run, { status: "done", content: "AC", reasoning: "BD" });
    return [one, bad, changed, two, three, run.content, run.reasoning, run.thinking];
  });
  assert.deepEqual(packetChecks, [true, false, false, true, true, "AC", "BD", false]);
  // Stop while the provider has sent notes but no answer. The visible part
  // must survive reload without exposing an empty copy action.
  await page.locator("#btn-new-chat").click();
  await page.locator("#input").fill(question);
  await page.locator("#btn-send").click();
  await page.locator(".thinking-panel[open][data-active]").waitFor();
  await page.locator("#btn-stop").click();
  await page.locator(".incomplete-reply").filter({ hasText: "已停止生成" }).waitFor();
  const kept = await plain.locator(".thinking-text").textContent();
  assert.ok(kept && preview.startsWith(kept));
  assert.equal(await page.locator("#thread .msg-assistant .act-copy").count(), 0);
  await page.waitForFunction(
    () => !Object.keys(localStorage).some((k) => k.endsWith(".cgpt.pendingPush")),
  );
  await loaded(true);
  await page.locator(".incomplete-reply").filter({ hasText: "已停止生成" }).waitFor();
  assert.equal(await plain.locator(".thinking-text").textContent(), kept);
  await ctx.close();
  const mobile = await browser.newContext({
    viewport: { width: 375, height: 810 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  const trial = await mobile.newPage();
  watch(trial);
  await trial.goto(base + "/");
  await trial.getByRole("button", { name: "试用 3 轮对话" }).tap();
  await trial.getByRole("textbox", { name: "试用消息" }).fill(question);
  await trial.getByRole("button", { name: "发送", exact: true }).tap();
  const panel = trial.locator("#turns .thinking-panel");
  await trial.locator("#turns .thinking-panel[open][data-active]").waitFor();
  await panel.locator("summary").tap();
  await trial.getByText("剩余 2 轮", { exact: true }).waitFor();
  assert.equal(await panel.locator(".thinking-text").isVisible(), false);
  await panel.locator("summary").tap();
  assert.equal(await panel.locator(".thinking-text").innerText(), preview);
  await trial.reload();
  await panel.waitFor();
  await panel.locator("summary").tap();
  assert.equal(await panel.locator(".thinking-text").innerText(), preview);
  assert.ok(await trial.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture("notes-mobile", panel);
  await mobile.close();
  assert.deepEqual(errors, []);
  console.log(
    "  PASS  " +
      engine +
      " visible notes, keyboard and touch, history and trial replay, independent offsets, safe rendering and answer-only copy",
  );
} finally {
  await browser.close();
}
