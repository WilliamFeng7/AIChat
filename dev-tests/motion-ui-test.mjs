import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { testSession } from "./session.mjs";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.TEST_BASE;
const auth = await testSession(base, process.env.TEST_CODE, "动效回归");
const entries = Array.from({ length: 20 }, (_, i) => [
  { role: "user", id: "q" + i, content: "第 " + (i + 1) + " 个问题" },
  {
    role: "assistant",
    content: "这是一份用于检查阅读位置的课堂笔记。\n\n".repeat(4).trim(),
    reasoning: "示例推理",
  },
]).flat();
const conv = {
  id: "motion-notes",
  title: "课堂笔记",
  createdAt: Date.now(),
  updatedAt: Date.now(),
  titleManual: true,
  providerId: "server",
  model: "mock-model",
  messages: entries,
};
const res = await fetch(base + "/api/store", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({
    mode: "merge",
    conversations: [conv],
    currentId: conv.id,
    settings: { theme: "dark", activeProviderId: "server", activeModel: "mock-model" },
    memory: { enabled: false },
    providers: [
      {
        id: "server",
        name: "测试模型",
        type: "openai",
        apiKey: "",
        models: [{ id: "mock-model", enabled: true }],
      },
    ],
  }),
});
assert.equal(res.status, 200);
// Two devices can pin different conversations and later submit an older settings snapshot.
const savePins = (historyPins) =>
  fetch(base + "/api/store", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "merge",
      settings: { theme: "dark", activeProviderId: "server", activeModel: "mock-model", historyPins },
    }),
  });
await Promise.all([
  savePins({ first: { pinned: true, at: 20 } }),
  savePins({ second: { pinned: true, at: 25 } }),
]);
await savePins({ first: { pinned: false, at: 30 } });
await savePins({ first: { pinned: true, at: 20 } });
const merged = await (await fetch(base + "/api/store?light=1", { headers: auth })).json();
assert.deepEqual(merged.settings.historyPins, {
  first: { pinned: false, at: 30 },
  second: { pinned: true, at: 25 },
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
const errors = [];
async function openApp(viewport, mobile = false) {
  const ctx = await browser.newContext({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "no-preference",
  });
  await ctx.addCookies([
    { name: "aichat_session", value: /aichat_session=([^;]+)/.exec(auth.cookie)[1], url: base },
  ]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/chat");
  await page.locator('#history [data-conversation="motion-notes"]').waitFor({ state: "attached" });
  await page.locator("#boot-loading").waitFor({ state: "hidden" });
  return { ctx, page };
}
try {
  const { ctx, page } = await openApp({ width: 980, height: 720 });
  const continuity = await page.evaluate(() => {
    const composer = document.querySelector("#composer"),
      sidebar = document.querySelector("#sidebar");
    const before = composer.getBoundingClientRect().x;
    document.querySelector("#btn-close-sidebar").click();
    return {
      inert: sidebar.inert,
      before,
      after: composer.getBoundingClientRect().x,
      moving: composer.getAnimations().some((a) => a.id === "chat-layout"),
      properties: getComputedStyle(sidebar).transitionProperty,
    };
  });
  assert.ok(continuity.inert && continuity.moving);
  assert.ok(Math.abs(continuity.before - continuity.after) < 6);
  assert.equal(continuity.properties, "transform");
  await page.evaluate(() => {
    document.querySelector("#btn-open-sidebar").click();
    document.querySelector("#btn-close-sidebar").click();
    document.querySelector("#btn-open-sidebar").click();
  });
  await page.waitForFunction(
    () =>
      !document.querySelector("#sidebar").inert &&
      !document.querySelector("#composer").getAnimations().length,
  );
  await page.locator("#btn-settings").click();
  await page.getByRole("dialog", { name: "设置" }).waitFor();
  await page.keyboard.press("Escape");
  assert.ok(
    await page
      .locator("#settings-modal")
      .evaluate((el) => el.inert && getComputedStyle(el).pointerEvents === "none"),
  );
  await page.locator("#effort-btn").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#effort-btn").getAttribute("aria-expanded"), "false");
  assert.ok(await page.locator("#effort-menu").evaluate((el) => el.inert));
  await page.locator("#btn-new-chat").click();
  await page.locator("#input").fill("SLOWTEST first");
  await page.locator("#btn-send").click();
  await page.waitForFunction(() => !!document.querySelector(".msg-user.enter"));
  assert.ok(await page.locator("#btn-send").evaluate((el) => el.inert));
  await page.waitForFunction(() => document.querySelector("#btn-stop").inert);
  const history = page.locator('.history-item[data-conversation="motion-notes"] .item-btn');
  await history.click();
  await page.locator("#input").fill("SLOWTEST while reading");
  await page.locator("#btn-send").click();
  await page.waitForFunction(() => !!document.querySelector(".msg-assistant .streaming-caret"));
  const position = await page.evaluate(() => {
    const scroll = document.querySelector("#scroll");
    window.motionLiveRow = document.querySelector(".streaming-caret").closest(".msg");
    scroll.scrollTop = 75;
    scroll.dispatchEvent(new Event("scroll"));
    return scroll.scrollHeight - scroll.clientHeight;
  });
  assert.ok(position > 500);
  await page.waitForFunction(() => document.querySelector("#btn-stop").inert);
  assert.ok(
    await page.evaluate(() => {
      const scroll = document.querySelector("#scroll");
      return (
        Math.abs(scroll.scrollTop - 75) < 4 &&
        window.motionLiveRow === document.querySelector("#thread .msg:last-child")
      );
    }),
  );
  const jump = page.getByRole("button", { name: "回到最新消息" });
  await jump.click();
  assert.ok(
    await page
      .locator("#scroll")
      .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight <= 2),
  );
  assert.ok(await page.locator("#jump-latest").evaluate((el) => el.inert));
  const details = await page.evaluate(async () => {
    const { replaceSearch } = await import("/assets/answer-view.js?v=20261202e");
    const row = document.querySelector("#thread .msg-assistant"),
      bubble = row.querySelector(".bubble");
    const trace = {
      steps: [
        {
          id: "a",
          queries: ["课程资料"],
          status: "searching",
          sources: [{ url: "https://example.org/1", title: "第一份资料" }],
        },
      ],
    };
    replaceSearch(row, bubble, trace);
    const notes = row.querySelector("details.thinking-panel");
    if (!notes || notes.open) return false;
    const box = row.querySelector("details.web-activity"),
      summary = box.querySelector("summary");
    summary.click();
    const anchor = box.querySelector("a");
    anchor.focus({ preventScroll: true });
    trace.steps[0].status = "done";
    trace.steps[0].sources.push({ url: "https://example.org/2", title: "第二份资料" });
    replaceSearch(row, bubble, trace);
    return (
      notes === row.querySelector("details.thinking-panel") && !notes.open &&
      box === row.querySelector("details.web-activity") &&
      box.open &&
      summary === box.querySelector("summary") &&
      document.activeElement === anchor &&
      box.querySelectorAll("a").length === 2
    );
  });
  assert.ok(details);
  await page.locator("#btn-close-sidebar").click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === "running"));
  await page.locator("#btn-open-sidebar").click();
  assert.equal(
    await page.locator("#sidebar").evaluate((el) => getComputedStyle(el).transitionDuration),
    "0s",
  );
  assert.equal(await page.locator("#composer").evaluate((el) => el.getAnimations().length), 0);
  await page.locator("#btn-incognito").click();
  const toast = page.locator("#toast-stack .toast").last();
  await toast.waitFor();
  assert.equal(await toast.evaluate((el) => getComputedStyle(el).pointerEvents), "none");
  await ctx.close();
  const phone = await openApp({ width: 375, height: 780 }, true);
  await phone.page.locator("#btn-open-sidebar").click();
  await phone.page.waitForFunction(
    () => getComputedStyle(document.querySelector("#backdrop")).opacity === "1",
  );
  await phone.page.locator("#btn-close-sidebar").click();
  assert.ok(
    await phone.page
      .locator("#backdrop")
      .evaluate((el) => getComputedStyle(el).pointerEvents === "none"),
  );
  await phone.page.waitForFunction(
    () => getComputedStyle(document.querySelector("#backdrop")).visibility === "hidden",
  );
  assert.ok(await phone.page.locator("#sidebar").evaluate((el) => el.inert));
  assert.deepEqual(errors, []);
  console.log(
    "  PASS  reversible layout motion, closed panels, stable streaming scroll and sources, reduced motion and mobile drawer",
  );
} finally {
  await browser.close();
}
