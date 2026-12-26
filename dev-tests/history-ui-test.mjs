// Two independently rendered windows, one real local test account and the isolated mock model.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { testSession } from "./session.mjs";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.TEST_BASE;
if (!base || !process.env.TEST_DATA_DIR) throw new Error("Use dev-tests/run.sh");
const auth = await testSession(base, process.env.TEST_CODE, "历史同步");
const post = (body) =>
  fetch(base + "/api/store", {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ mode: "merge", ...body }),
  }).then((res) => assert.equal(res.status, 200));
const item = (id, title, createdAt, updatedAt) => ({
  id,
  title,
  updatedAt,
  createdAt,
  titleManual: true,
  providerId: "server",
  model: "mock-model",
  memoryCursor: 2,
  messages: [
    { role: "user", content: "提问" + id },
    { role: "assistant", content: "回答" + id },
  ],
});
const now = Date.now();
const recent = item("old", "今天又聊的旧话题", now - 20 * 86400000, now - 3000);
const fence = String.fromCharCode(96).repeat(3);
const org = {
  kind: "org",
  root: "CEO",
  title: "示例公司职位分布",
  groups: [
    ["技术", ["前端", "后端"]],
    ["产品", ["产品经理"]],
    ["设计", ["交互设计"]],
    ["运营", ["用户运营"]],
    ["市场", ["品牌"]],
    ["职能", ["财务"]],
  ],
  shares: [
    ["技术", "约45%"],
    ["产品设计", "约15%"],
    ["运营市场", "约25%"],
    ["职能", "约10%"],
  ],
};
recent.messages.push(
  { role: "user", content: "职位图呢", id: "org-test" },
  { role: "assistant", content: fence + "figure\n" + JSON.stringify(org) + "\n" + fence },
);
recent.memoryCursor = 4;
const other = item("other", "另一个话题", now - 86400000, now - 86400000);
await post({
  currentId: recent.id,
  settings: { activeProviderId: "server", activeModel: "mock-model" },
  providers: [
    { id: "server", name: "测试", type: "openai", models: [{ id: "mock-model", enabled: true }] },
  ],
  conversations: [other, recent],
  memory: { enabled: false },
});
const history = await fetch(base + "/api/store?history=1", { headers: auth });
const tag = history.headers.get("etag");
assert.ok(tag);
const body = await history.json();
assert.equal(body.conversations.length, 2);
for (const key of ["providers", "settings", "memory", "images", "currentId"]) assert.ok(!(key in body));
assert.equal(
  (await fetch(base + "/api/store?history=1", { headers: { ...auth, "If-None-Match": tag } })).status,
  304,
);
assert.equal(
  (
    await fetch(base + "/api/store?history=1", {
      headers: { ...auth, "X-AIChat-Scope": "different-account" },
    })
  ).status,
  409,
);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
const errors = [];
const context = async () => {
  const ctx = await browser.newContext({
    viewport: { width: 1140, height: 780 },
    reducedMotion: "reduce",
  });
  await ctx.addCookies([
    { url: base, name: "aichat_session", value: /aichat_session=([^;]+)/.exec(auth.cookie)[1] },
  ]);
  return ctx;
};
const open = async (ctx) => {
  const p = await ctx.newPage();
  p.setDefaultTimeout(7000);
  p.on("pageerror", (e) => errors.push(e.message));
  const ready = p.waitForResponse((r) => r.url().includes("/api/gen?active=1"));
  await p.goto(base + "/chat");
  await ready;
  await p.locator("#boot-loading").waitFor({ state: "hidden" });
  return p;
};
const count = (page, expected) =>
  page.waitForFunction(
    (n) => document.querySelector("#history-count").textContent === String(n),
    expected,
    { timeout: 7500 },
  );
try {
  const ctx = await context(),
    a = await open(ctx),
    b = await open(ctx);
  await count(b, 2);
  assert.equal(await b.locator(".history-item").first().getAttribute("data-conversation"), "old");
  assert.equal(await b.locator(".history-label").first().innerText(), "今天");
  await b.locator("#input").fill("要保留的草稿");
  await b.locator(".history-turns").click();
  assert.equal(await b.locator(".directory-item").count(), 2);
  assert.match(await b.locator(".directory-item").last().innerText(), /示例公司职位分布/);
  await b.locator("#directory-search").fill("交互设计");
  assert.equal(await b.locator(".directory-item").count(), 1);
  await b.getByRole("button", { name: /职位图呢/ }).click();
  await b.locator("#turn-directory").waitFor({ state: "hidden" });
  await b.locator(".msg-user.search-hit").getByText("职位图呢").waitFor();
  await b.locator("#search-input").fill("交互设计");
  await b
    .locator('.history-item[data-conversation="old"] .history-result small')
    .filter({ hasText: "交互设计" })
    .waitFor();
  await b.locator("#search-input").press("Escape");
  assert.equal(await b.evaluate(() => document.scrollingElement.scrollTop), 0);
  const diagram = b.locator('.teaching-figure[data-kind="org"]');
  assert.equal(await diagram.locator(".org-department").count(), 6);
  assert.equal(await diagram.locator(".org-stat").count(), 4);
  assert.ok(await diagram.getByText("合计约 95%").isVisible());
  await diagram.getByRole("button", { name: "设计", exact: true }).click();
  await diagram.getByRole("button", { name: "查看关系清单" }).click();
  assert.equal(await diagram.locator("tbody tr").count(), 6);
  await diagram.getByRole("button", { name: "查看关系图" }).click();
  assert.equal(
    await diagram.getByRole("button", { name: "设计", exact: true }).getAttribute("aria-pressed"),
    "true",
  );
  await a.locator("#btn-new-chat").click();
  await a.locator("#input").fill("STREAM-LESSON 斜面受力");
  await a.locator("#btn-send").click();
  await a.locator(".teaching-figure").waitFor();
  await a.locator(".reply-live").waitFor({ state: "detached" });
  await count(b, 3);
  const newest = await a.locator(".history-item.active").getAttribute("data-conversation");
  assert.equal(await b.locator(".history-item.active").getAttribute("data-conversation"), "old");
  assert.equal(await b.locator("#input").inputValue(), "要保留的草稿");
  await b.locator("#search-input").fill("不存在的条件");
  await b.getByText("清除筛选，查看全部").click();
  await count(b, 3);
  await b.locator("#filter-files").click();
  await b.getByText("没有含附件的对话").waitFor();
  await b.locator(".history-reset").click();
  await count(b, 3);
  await b.locator("#search-input").fill("悬球受两个力");
  await b.locator('.history-item[data-conversation="' + newest + '"] .item-btn').click();
  await b.locator(".teaching-figure").waitFor();
  await b.locator("#search-input").press("Escape");
  await count(b, 3);
  await b.locator('.history-item[data-conversation="old"] .item-btn').click();
  assert.equal(await b.locator("#input").inputValue(), "要保留的草稿");

  const device = await context(),
    fresh = await open(device);
  await count(fresh, 3);
  await fresh.route("**/api/store?history=1", (r) => r.fulfill({ status: 503, body: "unavailable" }));
  await fresh.locator("#refresh-history").click();
  await fresh.locator("#history-status").waitFor();
  await count(fresh, 3);
  await fresh.unroute("**/api/store?history=1");
  await post({ deletedConvs: [{ id: "other", ts: Date.now() }] });
  await fresh.locator("#refresh-history").click();
  await count(fresh, 2);
  await fresh.locator("#history-status").waitFor({ state: "hidden" });
  assert.equal(await fresh.locator('.history-item[data-conversation="other"]').count(), 0);
  const posted = b.waitForRequest((req) => req.method() === "POST" && req.url().endsWith("/api/gen"));
  const older = b.locator(".msg-assistant").first();
  await older.hover();
  await older.locator(".act-retry").click();
  const branch = (await posted).postDataJSON().conv;
  assert.notEqual(branch.id, recent.id);
  assert.deepEqual(
    branch.messages.map((m) => m.content),
    ["提问old"],
  );
  await b.locator(".reply-live").waitFor({ state: "detached" });
  await b.locator('.history-item[data-conversation="old"] .item-btn').click();
  assert.equal(await b.locator("#input").inputValue(), "要保留的草稿");
  await b.locator(".teaching-figure .org-chart").waitFor();
  const original = await (await fetch(base + "/api/store?conv=old", { headers: auth })).json();
  assert.deepEqual(original.conv.messages, recent.messages);
  await b.route("**/api/gen", (route) => route.fulfill({ status: 503, json: { error: "模拟中断" } }), {
    times: 1,
  });
  await b.locator(".msg-assistant").last().hover();
  await b.locator(".msg-assistant .act-retry").last().click();
  await b.getByText("模拟中断", { exact: true }).waitFor();
  assert.ok(await b.locator(".org-chart").isVisible());
  assert.equal(await b.locator("#input").inputValue(), "要保留的草稿");
  await post({
    conversations: [
      {
        ...other,
        id: "asset-holder",
        updatedAt: Date.now(),
        messages: [
          { role: "user", images: [{ id: "kept-photo" }], attachments: [{ id: "kept-notes" }] },
        ],
      },
    ],
    images: { "kept-photo": "photo", "kept-photo:t": "thumb", "kept-notes": "notes" },
  });
  await post({ deletedImages: ["kept-photo", "kept-photo:t", "kept-notes"] });
  const images = await (
    await fetch(base + "/api/store?images=kept-photo,kept-photo:t,kept-notes", { headers: auth })
  ).json();
  assert.deepEqual(images.images, {
    "kept-photo": "photo",
    "kept-photo:t": "thumb",
    "kept-notes": "notes",
  });
  assert.deepEqual(errors, []);
  console.log(
    "  PASS  two-window history, directory, recent order, private refresh, filter recovery, drafts, deletion, offline retry and isolated branches",
  );
} finally {
  await browser.close();
}
