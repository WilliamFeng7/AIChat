import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { testSession } from "./session.mjs";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.TEST_BASE,
  folder = process.env.UI_SCREENSHOT_DIR;
const auth = await testSession(base, process.env.TEST_CODE, "讲解界面");
const fence = String.fromCharCode(96).repeat(3);
const draw = (s) => fence + "figure\n" + JSON.stringify(s) + "\n" + fence;
const optic = process.env.REAL_LESSON_FILE
  ? JSON.parse(await readFile(process.env.REAL_LESSON_FILE, "utf8"))
  : {
      question: "空气中的光进入水中会怎样？",
      answer:
        "光线靠近法线。\n\n" +
        draw({
          kind: "refraction",
          title: "光从空气斜射入水",
          n: [1, 1.33],
          media: ["空气", "水"],
          angle: 45,
        }),
    };
const searched = process.env.REAL_SEARCH_FILE
  ? JSON.parse(await readFile(process.env.REAL_SEARCH_FILE, "utf8"))
  : {
      question: "查阅课程来源",
      answer: "资料已核实。",
      search: {
        steps: [
          {
            id: "a",
            status: "done",
            queries: ["物理 教学"],
            sources: [{ title: "课程资料", url: "https://example.org/physics" }],
          },
        ],
        citations: [],
      },
    };
const pairs = (q, a, search) => [
  { role: "user", content: q },
  { role: "assistant", content: a, model: "mock-model", ...(search ? { search } : {}) },
];
const graphs = [
  { kind: "plot", title: "抛物线的开口", f: ["a*x^2", "x"], x: [-3, 3], y: [-4, 6], a: [-2, 2, 1] },
  {
    kind: "bars",
    title: "温度差",
    data: [
      ["甲", -2],
      ["乙", 5],
    ],
    unit: "°C",
  },
  {
    kind: "flow",
    title: "水的相变",
    nodes: ["冰", "水", "水蒸气"],
    edges: [
      [0, 1, "熔化"],
      [1, 2, "汽化"],
    ],
  },
  {
    kind: "vectors",
    title: "两个分力",
    data: [
      ["水平分力", 2, 0],
      ["竖直分力", 0, 3],
    ],
    unit: "N",
  },
  { kind: "cycle", title: "水循环", nodes: ["蒸发", "凝结", "降水", "汇集"] },
  { kind: "triangle", title: "直角三角形", sides: [3, 4, 5] },
  {
    kind: "scene",
    title: "空间示意",
    parts: [
      ["dash", 50, 8, 50, 58],
      ["rect", 20, 30, 22, 12, "物体"],
      ["arrow", 42, 36, 80, 36, "拉力"],
    ],
  },
];
const c = (id, title, messages) => ({
  id,
  title,
  titleManual: true,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  messages,
  providerId: "server",
  model: "mock-model",
});
const hierarchy = {
  kind: "flow",
  nodes: [
    "全国课程教学工作会议",
    "课程委员会",
    "教研机构及其办公室",
    "教材编辑中心",
    "语文组",
    "数学组",
    "理科综合项目组",
    "信息技术项目组",
    "跨学科实践组/综合研究项目组",
  ],
  edges: [
    [0, 1, "选举"],
    [1, 2, "选举"],
    [2, 3, "管理"],
    [3, 4, "组织并指导"],
    [3, 5, "组织"],
    [3, 6, "组织"],
    [3, 7, "指导"],
    [3, 8, "指导"],
  ],
};
const ranked =
  '[图：流程图；节点：["初级课程","中级课程","高级课程","综合实践"]；边：[["初级课程","中级课程","进阶"],["中级课程","高级课程","进阶"],["高级课程","综合实践","进阶"]]；]';
const editorial = {
  kind: "flow",
  title: "校刊编辑部分工",
  nodes: [
    "主编",
    "文字组",
    "视觉组",
    "发行组",
    "采访",
    "专题写作",
    "插图",
    "版面设计",
    "印刷",
    "线上发布",
  ],
  edges: [
    [0, 1, "统筹"],
    [0, 2, "统筹"],
    [0, 3, "统筹"],
    [1, 4, "负责"],
    [1, 5, "负责"],
    [2, 6, "负责"],
    [2, 7, "负责"],
    [3, 8, "负责"],
    [3, 9, "负责"],
  ],
};
const chats = [
  c("lesson-ui", "你好", pairs(optic.question, optic.answer)),
  c("tools-ui", "其他教学图", [
    ...pairs("第一组", graphs.slice(0, 4).map(draw).join("\n\n")),
    ...pairs("第二组", graphs.slice(4).map(draw).join("\n\n")),
  ]),
  c("web-ui", "查阅来源", pairs(searched.question, searched.answer, searched.search)),
  c("macro-ui", "AP 宏观经济", [
    ...pairs(
      "宏观经济 飞利浦曲线",
      draw({ kind: "plot", f: ["6-1.2*(x-5)", "9-1.2*(x-5)", "1000*(x-5)+5"], x: [2, 10], y: [0, 12] }) +
        "\n短期菲利普斯曲线",
    ),
    ...pairs(
      "再画一次",
      fence +
        'figure\n{"kind":"scene","parts":[[line|dash,50,10,50,55],[text,12,5,"通胀率"],[text,80,39,"SRPC"],[text,50,6,"LRPC"]]}\n' +
        fence,
    ),
    ...pairs("画出 SRPC 和 LRPC", draw({ kind: "phillips" })),
  ]),
  c(
    "tree-ui",
    "教学组织",
    pairs("画出课程分工", ranked + "\n\n补充说明\n\n" + draw(hierarchy) + "\n\n" + draw(editorial)),
  ),
];
const write = await fetch(base + "/api/store", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({
    mode: "merge",
    conversations: chats,
    currentId: "lesson-ui",
    settings: { theme: "dark", activeProviderId: "server", activeModel: "mock-model" },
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
assert.equal(write.status, 200);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
const errors = [];
async function context(size, touch = false) {
  const ctx = await browser.newContext({
    viewport: size,
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  const token = /aichat_session=([^;]+)/.exec(auth.cookie)[1];
  await ctx.addCookies([{ name: "aichat_session", value: token, url: base }]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/chat");
  await page.locator("#boot-loading").waitFor({ state: "hidden" });
  return { ctx, page };
}
async function checkPhillips(page, narrow) {
  await page.locator('.history-item[data-conversation="macro-ui"] .item-btn').click();
  const cards = page.locator('.teaching-figure[data-kind="phillips"]');
  await cards.nth(2).waitFor();
  assert.equal(await cards.count(), 3);
  assert.equal(await page.locator("#thread .answer-notice, #thread .figure-control").count(), 0);
  assert.doesNotMatch(await page.locator("#thread").innerText(), /1445|1000\*|函数图像|横坐标/);
  assert.match(await cards.first().innerText(), /u\* = 5%/);
  const card = cards.last();
  for (const [mode, name] of [
    ["overview", "总览"],
    ["demand", "沿线移动"],
    ["shift", "曲线移动"],
    ["longrun", "长期均衡"],
  ]) {
    const control = card.getByRole("button", { name, exact: true });
    if (narrow) await control.tap();
    else await control.click();
    assert.equal(await control.getAttribute("aria-pressed"), "true");
    const graph = card.locator('svg.phillips-graph[data-view="' + mode + '"]');
    const measured = await graph.evaluate((el) => {
      const lr = el.querySelector(".pc-long"),
        e = el.querySelector('[data-point="E"]'),
        eq = Number(e.getAttribute("cx"));
      const texts = [...el.querySelectorAll("text")].map((t) => t.getBoundingClientRect());
      const bounds = el.getBoundingClientRect();
      return {
        vertical:
          lr.x1.baseVal.value === lr.x2.baseVal.value && Math.abs(lr.x1.baseVal.value - eq) < 0.02,
        shift: !!el.querySelector(".pc-after"),
        points: el.querySelectorAll("[data-point]").length,
        overflow: texts.some(
          (a) =>
            a.left < bounds.left - 1 ||
            a.right > bounds.right + 1 ||
            a.top < bounds.top - 1 ||
            a.bottom > bounds.bottom + 1,
        ),
        overlap: texts.some((a, i) =>
          texts
            .slice(i + 1)
            .some(
              (b) => a.x + 1 < b.right && b.x + 1 < a.right && a.y + 1 < b.bottom && b.y + 1 < a.bottom,
            ),
        ),
      };
    });
    assert.deepEqual(measured, {
      vertical: true,
      shift: mode === "overview" || mode === "shift",
      points: mode === "longrun" ? 1 : mode === "shift" ? 2 : 3,
      overflow: false,
      overlap: false,
    });
  }
  await card.getByRole("button", { name: "长期均衡" }).press("ArrowLeft");
  const button = card.getByRole("button", { name: "曲线移动" });
  assert.equal(await button.getAttribute("aria-pressed"), "true");
  await card.locator(".figure-expand").click();
  const modal = page.locator("dialog.figure-zoom[open]");
  await modal.locator('svg.phillips-graph[data-view="shift"]').waitFor();
  await page.keyboard.press("Escape");
  await button.waitFor();
  assert.equal(await button.getAttribute("aria-pressed"), "true");
}
async function checkTree(page, narrow) {
  await page.locator('.history-item[data-conversation="tree-ui"] .item-btn').click();
  const tree = page.locator(narrow ? ".branch-graph.is-stacked" : ".branch-graph.is-wide");
  await tree.waitFor({ timeout: 5000 });
  assert.equal(await tree.locator("rect.figure-node").count(), 9);
  assert.equal(await tree.locator("path.figure-link[marker-end]").count(), 8);
  assert.equal(await page.locator(".linear-graph rect.figure-node").count(), 4);
  assert.equal(await page.locator(".flow-relation").innerText(), "进阶");
  const body = await page.locator("#thread").innerText();
  assert.match(body, /补充说明/);
  assert.doesNotMatch(body, /节点：|边：|\[图：/);
  const metrics = await tree.evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    const text = [...svg.querySelectorAll("text")].map((t) => t.getBoundingClientRect());
    const clipped = text.some(
      (r) =>
        r.left < box.left - 1 ||
        r.right > box.right + 1 ||
        r.top < box.top - 1 ||
        r.bottom > box.bottom + 1,
    );
    const collide = text.some((r, i) =>
      text
        .slice(i + 1)
        .some((b) => r.x < b.right - 1 && b.x < r.right - 1 && r.y < b.bottom - 1 && b.y < r.bottom - 1),
    );
    const labels = [...svg.querySelectorAll(".branch-node")].map((g) => g.textContent);
    const edges = [...svg.querySelectorAll("text.figure-edge-label")].map((t) => t.textContent);
    return { clipped, collide, labels, edges };
  });
  assert.deepEqual(metrics.labels, hierarchy.nodes);
  assert.deepEqual(
    metrics.edges,
    hierarchy.edges.map((e) => e[2]),
  );
  assert.ok(!metrics.clipped && !metrics.collide);
  const card = page.locator(".teaching-figure").filter({ hasText: editorial.title });
  const diagram = card.locator(narrow ? ".is-folded" : ".outline-graph.is-wide");
  await diagram.waitFor();
  assert.equal(await diagram.locator(".flow-node").count(), 10);
  const visual = diagram.getByRole("button", { name: "视觉组", exact: true });
  if (narrow) {
    assert.ok((await card.boundingBox()).height < 550);
    await visual.tap();
  } else {
    await visual.focus();
    await page.keyboard.press("Enter");
  }
  assert.equal(await visual.getAttribute("aria-pressed"), "true");
  assert.deepEqual(await diagram.locator(".is-related").allTextContents(), ["主编", "插图", "版面设计"]);
  assert.equal(await diagram.locator(".figure-link.is-active[marker-end]").count(), 3);
  await card.getByRole("button", { name: "查看关系清单" }).click();
  const table = card.getByRole("table");
  assert.equal(await table.locator("tbody tr").count(), 9);
  assert.equal(await table.locator("button[aria-pressed=true]").count(), 2);
  await card.getByRole("button", { name: "查看关系图" }).click();
  assert.equal(await visual.getAttribute("aria-pressed"), "true");
  await card.getByRole("button", { name: /放大图示/ }).click();
  const modal = page.locator("dialog.figure-zoom[open]");
  await modal.waitFor();
  assert.equal(await modal.locator(".flow-node[aria-pressed=true]").textContent(), "视觉组");
  const saved = page.waitForEvent("download", { timeout: 7000 });
  await modal.getByRole("button", { name: "保存为 PNG" }).click();
  const file = await saved;
  assert.equal(file.suggestedFilename(), editorial.title + ".png");
  const png = await readFile(await file.path());
  assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
  assert.ok(png.readUInt32BE(16) > 900 && png.readUInt32BE(20) > 400 && png.length > 10000);
  assert.equal(await page.locator(".figure-print").count(), 0);
  await page.keyboard.press("Escape");
  await visual.waitFor();
  assert.equal(await visual.getAttribute("aria-pressed"), "true");
  await visual.focus();
  await page.keyboard.press("Escape");
  assert.equal(await visual.getAttribute("aria-pressed"), "false");
  await page.keyboard.press("Home");
  assert.equal(await diagram.locator(":focus").textContent(), "主编");
  if (!narrow) {
    await page.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text) => {
            window.copiedAnswer = text;
          },
        },
      }),
    );
    await page.locator(".msg-assistant").last().hover();
    await page.locator(".msg-assistant .act-copy").last().click();
    const copied = await page.evaluate(() => window.copiedAnswer);
    assert.match(copied, /视觉组 —负责→ 插图、版面设计/);
    assert.match(copied, /补充说明/);
    assert.doesNotMatch(copied, /节点：|边：|\x60{3}figure|"edges"/);
    // A completed follow-up reconciles the saved messages without resetting this chart.
    await visual.click();
    await page.locator("#input").fill("STREAM-LESSON 斜面受力");
    await page.locator("#btn-send").click();
    await page.locator("#thread").getByText("物块受三个力，悬球受两个力。").waitFor();
    await page.locator("#thread .reply-live").waitFor({ state: "detached" });
    assert.equal(await visual.getAttribute("aria-pressed"), "true");
  }
}
try {
  if (folder) await mkdir(folder, { recursive: true });
  const { ctx, page } = await context({ width: 1200, height: 830 });
  await page.locator('.history-item[data-conversation="lesson-ui"] .item-btn').click();
  const fig = page.locator(".teaching-figure").first();
  const angle = fig.getByRole("slider", { name: "调节入射角" });
  await angle.waitFor();
  assert.match(await fig.locator("output").innerText(), /32\.1/);
  if (folder) await fig.screenshot({ path: path.join(folder, "teaching-refraction.png") });
  await angle.focus();
  await angle.press("ArrowRight");
  assert.match(await fig.locator("output").innerText(), /45\.1/);
  const item = page.locator('.history-item[data-conversation="lesson-ui"]'),
    more = item.locator(".history-more");
  await item.hover();
  const t = await item.locator(".item-btn").boundingBox(),
    m = await more.boundingBox();
  assert.ok(t.x + t.width <= m.x + 1);
  await more.click();
  const menu = page.getByRole("menu", { name: "对话操作" });
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), [
    "置顶对话",
    "重命名",
    "复制对话",
    "导出 Markdown",
    "删除对话",
  ]);
  if (folder) {
    const box = await menu.boundingBox(),
      row = await item.boundingBox(),
      sidebar = await page.locator("#sidebar").boundingBox();
    await page.screenshot({
      path: path.join(folder, "history-actions.png"),
      clip: {
        x: sidebar.x + 5,
        y: row.y - 32,
        width: sidebar.width - 10,
        height: box.y + box.height - row.y + 75,
      },
    });
  }
  await page.keyboard.press("Escape");
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  const savedPin = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/store") &&
      r.request().method() === "POST" &&
      r.request().postDataJSON()?.settings?.historyPins?.["lesson-ui"]?.pinned,
  );
  await more.click();
  await page.getByRole("menuitem", { name: "置顶对话" }).click();
  await savedPin;
  assert.equal(await page.locator("#history .history-label").first().innerText(), "已置顶");
  // Force a late initial sync after the user has opened a menu and moved a slider.
  let releaseStore;
  const gate = new Promise((resolve) => {
    releaseStore = resolve;
  });
  await page.route(
    "**/api/store?light=1",
    async (route) => {
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await page.reload();
  await page.locator("#history .history-label").filter({ hasText: "已置顶" }).waitFor();
  await angle.press("ArrowRight");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value) => {
          window.copiedTranscript = value;
        },
      },
    }),
  );
  await more.click();
  const resumed = page.waitForResponse((r) => r.url().includes("/api/gen?active=1"), { timeout: 8000 });
  releaseStore();
  await resumed;
  assert.ok(await menu.isVisible());
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  assert.match(await fig.locator("output").innerText(), /45\.1/);
  await page.getByRole("menuitem", { name: "复制对话" }).click();
  await more.click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "导出 Markdown" }).click();
  const downloaded = await downloading;
  assert.equal(downloaded.suggestedFilename(), "你好.md");
  const exported = await readFile(await downloaded.path(), "utf8");
  assert.equal(await page.evaluate(() => window.copiedTranscript), exported);
  assert.ok(exported.includes(optic.question) && exported.includes(optic.answer));
  await more.click();
  await page.getByRole("menuitem", { name: "取消置顶" }).click();
  await page.locator("#btn-close-sidebar").click();
  await page.keyboard.press("Control+k");
  assert.ok(await page.locator("#search-input").evaluate((el) => document.activeElement === el));
  await page.locator("#search-input").fill("查阅来源");
  await page.locator('.history-item[data-conversation="web-ui"]').waitFor();
  await page.locator("#search-input").fill("水的相变");
  const diagramMatch = page.locator('.history-item[data-conversation="tools-ui"] .history-result small');
  await diagramMatch.waitFor({ timeout: 3000 });
  const snippet = await diagramMatch.innerText();
  assert.match(snippet, /图示 · 水的相变/);
  assert.doesNotMatch(snippet, /"kind"|"edges"|"title"|`{3}/);
  await page.locator("#search-input").fill("");
  await more.click();
  await page.getByRole("menuitem", { name: "重命名" }).click();
  await page.getByRole("textbox", { name: "对话名称" }).fill("已重命名");
  await page.keyboard.press("Enter");
  await item.locator(".item-btn").getByText("已重命名").waitFor();
  await page.locator('.history-item[data-conversation="tools-ui"] .item-btn').click();
  await page.getByRole("slider", { name: "调整参数 a" }).waitFor();
  assert.equal(await page.locator(".teaching-figure").count(), 7);
  const parameter = page.getByRole("slider", { name: "调整参数 a" });
  await parameter.focus();
  await parameter.press("Home");
  assert.match(await parameter.locator("..").locator("output").innerText(), /-2/);
  await page.locator('.history-item[data-conversation="web-ui"] .item-btn').click();
  const details = page.locator(".web-activity");
  await details.locator("summary").click();
  assert.ok((await details.locator("a").count()) >= 1);
  assert.ok(await details.innerText().then((t) => t.includes(searched.search.steps[0].queries[0])));
  if (folder) {
    await details.locator("summary").click();
    const bubble = page.locator(".msg-assistant").last();
    await bubble.screenshot({ path: path.join(folder, "teaching-search-answer.png") });
  }
  assert.equal(await page.locator("#btn-search,#set-websearch").count(), 0);
  await page.locator("#btn-new-chat").click();
  await page.locator("#input").fill("STREAM-LESSON 斜面受力");
  await page.evaluate(() => {
    const thread = document.querySelector("#thread");
    const samples = (window.lessonPhases = { thinking: false, painting: false, raw: false });
    window.lessonObserver = new MutationObserver(() => {
      samples.thinking ||= !!thread.querySelector(".thinking-panel[open][data-active] .thinking-text");
      samples.painting ||= !!thread.querySelector(".figure-pending");
      samples.raw ||= /draft-geometry-only|"kind"|`{3}/.test(thread.textContent);
    });
    window.lessonObserver.observe(thread, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
  });
  await page.locator("#btn-send").click();
  const paired = page.locator(".teaching-figure[data-kind=forces]");
  await paired.waitFor({ timeout: 8500 });
  await page.locator("#thread").getByText("物块受三个力，悬球受两个力。").waitFor();
  const phases = await page.evaluate(() => {
    window.lessonObserver.disconnect();
    return window.lessonPhases;
  });
  assert.deepEqual(phases, { thinking: true, painting: true, raw: false });
  const notes = page.locator("#thread .thinking-panel");
  await notes.locator(".thinking-text").waitFor();
  assert.match(await notes.innerText(),/本图展示两种受力情形/);
  assert.doesNotMatch(await page.locator("#thread .msg-assistant .bubble").innerText(),/本图展示两种受力情形/);
  await notes.locator("summary").click();
  await notes.locator(".thinking-text").waitFor({state:"hidden"});
  await notes.locator("summary").click();
  assert.equal(await paired.locator(".force-panel").count(), 2);
  assert.equal(await paired.locator(".force-arrow").count(), 5);
  const weight = paired.locator(".force-panel").first().getByRole("button", { name: /重力/ });
  await weight.click();
  assert.equal(await paired.locator(".force-arrow.is-muted").count(), 2);
  await paired.getByRole("button", { name: /放大图示/ }).click();
  await page.locator("dialog.figure-zoom[open]").waitFor();
  await page.keyboard.press("Escape");
  await paired.waitFor();
  assert.equal(await weight.getAttribute("aria-pressed"), "true");
  await page.reload();
  await paired.waitFor();
  await checkPhillips(page, false);
  await checkTree(page, false);
  await page.locator("#search-input").fill("高级课程");
  const preview = await page
    .locator('.history-item[data-conversation="tree-ui"] .history-result small')
    .innerText();
  assert.match(preview, /高级课程/);
  assert.doesNotMatch(preview, /节点：|边：|\[\[/);
  console.log(
    "  PASS  progressive figure reveal, no draft markup, diagram zoom, highlighting and history restoration",
  );
  await ctx.close();
  const mobile = await context({ width: 375, height: 780 }, true);
  await mobile.page.locator("#btn-open-sidebar").click();
  const touch = mobile.page.locator(".history-more").first();
  assert.ok((await touch.boundingBox()).width >= 44);
  await touch.click();
  await mobile.page.getByRole("menuitem", { name: "删除对话" }).waitFor();
  await mobile.page.keyboard.press("Escape");
  await mobile.page.locator('.history-item[data-conversation="lesson-ui"] .item-btn').click();
  const mobileFig = mobile.page.locator(".teaching-figure").first();
  await mobileFig.locator("svg[role=img]").waitFor();
  await mobile.page.locator("#btn-open-sidebar").click();
  await checkPhillips(mobile.page, true);
  await mobile.page.locator("#btn-open-sidebar").click();
  await checkTree(mobile.page, true);
  assert.ok(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log(
    "  PASS  interactive Phillips views, keyboard and touch, stable equilibrium, zoom and mobile labels",
  );
  console.log(
    "  PASS  named edges, compact flow search and responsive nine-node hierarchy without overlap",
  );
  console.log(
    "  PASS  eight visual layouts, accessible sliders, query/source disclosure, desktop menu and touch sidebar",
  );
} finally {
  await browser.close();
}
