import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { testSession } from "./session.mjs";
import { landscape } from "./svg-fixture.mjs";
const { TEST_BASE: base, TEST_MOCK: mock, TEST_CODE: code, UI_SCREENSHOT_DIR: folder } = process.env;
if (!base || !mock || !process.env.TEST_DATA_DIR) throw Error("Use the isolated test launcher.");
const engine = process.env.WORKSPACE_ENGINE || "chromium";
const tools = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await tools[engine].launch(
  engine === "chromium" ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {},
);
const auth = await testSession(base, code, "预览" + Math.random().toString(36).slice(2, 8));
const user = (content) => ({ role: "user", content });
const bot = (content) => ({ role: "assistant", content, model: "mock-model", providerId: "server" });
const fence = "\x60\x60\x60";
const figure = (spec) => fence + "figure\n" + JSON.stringify(spec) + "\n" + fence;
const svg = fence + "svg\n" + landscape + "\n" + fence;
const now = Date.now();
const conversation = (id, title, messages, time) => ({
  id,
  title,
  titleManual: true,
  providerId: "server",
  model: "mock-model",
  messages,
  createdAt: now - time,
  updatedAt: now - time,
  memoryCursor: messages.length,
  lastUsage: { prompt: 455, completion: 336 },
});
const examples = [
  conversation(
    "terrain",
    "山地与河流",
    [
      user("用两张图说明地形"),
      bot(
        figure({ kind: "flow", title: "水的去向", nodes: ["降雨", "山坡", "溪流", "江河"] }) +
          "\n\n最后看山形。\n" +
          svg,
      ),
      ...Array.from({ length: 18 }, (_, i) => [
        user("第 " + (i + 2) + " 轮提问"),
        bot("后续说明"),
      ]).flat(),
    ],
    0,
  ),
  conversation(
    "market",
    "宏观经济学笔记",
    [user("就业和物价的关系"), bot(figure({ kind: "phillips", title: "菲利普斯曲线" }))],
    2000,
  ),
  conversation(
    "optics",
    "物理实验",
    [
      user("光线经过水面"),
      bot(figure({ kind: "refraction", title: "光的折射", n: [1, 1.33], angle: 48 })),
    ],
    3000,
  ),
  conversation(
    "graphs",
    "函数与向量",
    [
      user("比较几类曲线"),
      bot(figure({ kind: "plot", title: "二次函数", f: ["x^2", "-x^2"], x: [-4, 4] })),
      user("力的合成"),
      bot(
        figure({
          kind: "vectors",
          title: "力的合成",
          data: [
            ["A", 2, 1],
            ["B", -1, 3],
          ],
        }),
      ),
    ],
    4000,
  ),
  conversation(
    "series",
    "月度数据",
    Array.from({ length: 4 }, (_, i) => [
      user("比较数据"),
      bot(
        figure({
          kind: "bars",
          title: "第 " + (i + 1) + " 季度",
          data: [
            ["甲", 1],
            ["乙", 5],
          ],
        }),
      ),
    ]).flat(),
    5000,
  ),
];
const payload = {
  mode: "merge",
  currentId: "market",
  conversations: examples,
  providers: [
    {
      id: "server",
      name: "测试服务",
      type: "openai",
      apiKey: "",
      models: [{ id: "mock-model", enabled: true, ctx: 65536 }],
    },
  ],
  settings: { activeProviderId: "server", activeModel: "mock-model", theme: "light" },
  memory: { enabled: false },
};
const write = await fetch(base + "/api/store", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});
assert.equal(write.status, 200);
const errors = [];
const ctx = await browser.newContext({
  viewport: { width: 1190, height: 880 },
  reducedMotion: "reduce",
});
await ctx.addCookies([
  { name: "aichat_session", value: /aichat_session=([^;]+)/.exec(auth.cookie)[1], url: base },
]);
const page = await ctx.newPage();
page.setDefaultTimeout(12000);
page.on("pageerror", (e) => errors.push(e.message));
const capture = async (name, el = page) => {
  if (folder) await el.screenshot({ path: join(folder, name + ".png") });
};
const load = async (reload = false) => {
  const ready = page.waitForResponse((r) => r.url().includes("/api/gen?active=1"));
  if (reload) await page.reload();
  else await page.goto(base + "/chat");
  await ready;
  await page.locator("#boot-loading").waitFor({ state: "hidden" });
};
const requests = async () =>
  (await (await fetch(mock + "/__requests")).json())
    .filter((r) => r.url.includes("chat/completions"))
    .map((r) => JSON.parse(r.body));
const waitForSave = () =>
  page.waitForFunction(() => !Object.keys(localStorage).some((k) => k.endsWith(".cgpt.pendingPush")));
try {
  await load();
  await page.locator("#nav-gallery").click();
  const dialog = page.locator("#gallery[open]");
  await dialog.locator(".gallery-stage.ready").nth(3).waitFor();
  assert.equal(await dialog.locator(".gallery-card").count(), 8);
  assert.equal(await dialog.locator("#gallery-count").innerText(), "10 张");
  await capture("gallery", dialog);
  await dialog.locator("#gallery-next").click();
  assert.equal(await dialog.locator(".gallery-card").count(), 2);
  await dialog.locator("#gallery-prev").click();
  await dialog.locator("#gallery-query").fill("不存在的图示");
  await dialog.getByText("没有找到匹配的图示").waitFor();
  await dialog.locator("#gallery-query").fill("就业");
  await dialog.getByRole("button", { name: "放大查看 菲利普斯曲线" }).click();
  await page.locator(".figure-zoom[open] .phillips-graph").waitFor();
  await page.keyboard.press("Escape");
  await dialog.locator(".gallery-zoom:focus").waitFor();
  await dialog.locator("#gallery-query").fill("山脊 河谷");
  const open = dialog.getByRole("button", { name: "放大查看 山脊与河谷" });
  await open.click();
  await page.locator(".figure-zoom[open] .art-image").evaluate((e) => e.decode());
  await page.getByRole("button", { name: "关闭大图" }).click();
  await dialog.locator(".gallery-zoom:focus").waitFor();
  await dialog.getByRole("button", { name: /回到原对话 山地与河流/ }).click();
  await page.locator('#thread .answer-figure.search-hit [data-kind="svg"]').waitFor();
  assert.equal(await page.locator("#thread-title").textContent(), "山地与河流");
  assert.ok(
    await page
      .locator("#thread .answer-figure.search-hit")
      .evaluate((e) => e.getBoundingClientRect().top < innerHeight / 2),
  );
  console.log(
    "  PASS  searchable gallery with native and interactive previews, pagination, focus return and exact older message navigation",
  );
  await page.locator('.history-item[data-conversation="market"] .item-btn').click();
  const input = page.locator("#input");
  await input.fill("请概括选段中的结论");
  const marker = "最后一节的课堂讨论";
  const excluded = "未选择的开头不应发送";
  const doc =
    excluded +
    "\n\n" +
    "第一章 核心概念\n市场价格随供需关系而变化。短期内，家庭会根据收入预期调整消费，企业则会重新评估投资计划。\n\n".repeat(
      4100,
    ) +
    marker;
  await page
    .locator("#file-input")
    .setInputFiles({ name: "经济学课堂讲义.txt", mimeType: "text/plain", buffer: Buffer.from(doc) });
  const meter = page.locator("#ctx-usage"),
    panel = page.locator("#context-panel[open]");
  await page.locator("#budget-notice").waitFor();
  assert.match(await meter.getAttribute("title"), /65,536/);
  await capture("context-warning");
  await requests();
  await page.locator("#btn-send").click();
  await panel.waitFor();
  assert.match(await panel.locator("#budget-last").innerText(), /455.*336/);
  assert.equal(await panel.locator("#budget-end").inputValue(), String(doc.length));
  assert.equal((await requests()).length, 0);
  await panel.locator("#budget-tail").click();
  assert.match(await panel.locator("#budget-preview").innerText(), new RegExp(marker));
  const selectedStart = Number(await panel.locator("#budget-start").inputValue());
  assert.ok(selectedStart > 1);
  await panel.locator("#budget-prev").click();
  assert.equal(Number(await panel.locator("#budget-end").inputValue()), selectedStart - 1);
  await panel.locator("#budget-next").click();
  assert.equal(Number(await panel.locator("#budget-start").inputValue()), selectedStart);
  await page.keyboard.press("Escape");
  await page.locator(".file-open").click();
  assert.equal(await panel.locator("#budget-start").inputValue(), "1");
  await panel.locator("#budget-start").fill("0");
  assert.equal(await panel.locator("#budget-confirm").isDisabled(), true);
  await panel.locator("#budget-all").click();
  await panel.locator("#budget-tail").click();
  await capture("context-range", panel);
  await page.setViewportSize({ width: 375, height: 780 });
  assert.equal(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
  await capture("context-phone");
  await panel.locator("#budget-confirm").click();
  await page.locator("#budget-notice").waitFor({ state: "hidden" });
  await page.locator("#sidebar.collapsed").waitFor();
  assert.match(await page.locator(".file-open").innerText(), /节选/);
  await waitForSave();
  await load(true);
  await page.locator(".file-open").waitFor();
  assert.match(await page.locator(".file-open").innerText(), /节选/);
  assert.equal(await input.inputValue(), "请概括选段中的结论");
  await page.locator(".file-open").click();
  await panel.locator("#budget-all").click();
  assert.match(await panel.locator("#budget-preview").innerText(), new RegExp(excluded));
  await page.keyboard.press("Escape");
  await page.locator("#btn-send").click();
  await page.locator("#thread").getByText("Hello from mock upstream. Done.", { exact: true }).waitFor();
  const sent = await requests();
  const transfer = sent
    .flatMap((j) => j.messages || [])
    .find((m) => m.role === "user" && m.content?.includes(marker));
  assert.ok(transfer);
  assert.match(transfer.content, /【节选 /);
  assert.doesNotMatch(JSON.stringify(sent), new RegExp(excluded));
  await waitForSave();
  const saved = await (await fetch(base + "/api/store?conv=market", { headers: auth })).json();
  const file = saved.conv.messages.at(-2).attachments[0];
  assert.ok(file.tokens > 50000 && file.tokens < 65536);
  const attachment = await (
    await fetch(base + "/api/store?images=" + file.id, { headers: auth })
  ).text();
  assert.match(attachment, new RegExp(marker));
  assert.doesNotMatch(attachment, new RegExp(excluded));
  await load(true);
  await page.locator("#thread .msg-file-chip").last().click();
  await page.getByText("关闭", { exact: true }).filter({ visible: true }).first().click();
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.locator("#nav-gallery").click();
  await page.getByRole("button", { name: "关闭图示库" }).click();
  console.log(
    "  PASS  200k+ draft, budget and range checks, no implicit request, persistent excerpt, provider and stored attachment agree",
  );
  await page.locator("#btn-new-chat").click();
  await input.fill("TEST-LENGTH");
  await page.locator("#btn-send").click();
  await page.locator(".msg-error").filter({ hasText: "长度上限" }).waitFor();
  await waitForSave();
  await load(true);
  await page.locator("#thread .incomplete-reply").waitFor();
  await page.getByText("部分内容", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("  PASS  interrupted response remains marked as incomplete on reload (" + engine + ")");
} finally {
  await browser.close();
}
