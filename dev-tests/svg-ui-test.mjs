// Use only with the private test server and mock provider started by run.sh.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { testSession } from "./session.mjs";
import { customQuestion } from "./svg-fixture.mjs";

const { TEST_BASE: base, TEST_MOCK: mock, TEST_CODE: code, UI_SCREENSHOT_DIR: folder } = process.env;
if (!base || !mock || !process.env.TEST_DATA_DIR) throw new Error("需要独立测试站点");
const engine = process.env.ART_ENGINE || "chromium";
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await pw[engine].launch(
  engine === "chromium" ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {},
);
const errors = [],
  requests = [];
async function start(trial) {
  const ctx = await browser.newContext({
    viewport: trial ? { width: 375, height: 812 } : { width: 1260, height: 880 },
    isMobile: trial,
    hasTouch: trial,
    colorScheme: trial ? "dark" : "light",
    reducedMotion: "reduce",
  });
  if (!trial) {
    const auth = await testSession(base, code, "插图回归" + Math.random().toString(36).slice(2, 9));
    const token = /aichat_session=([^;]+)/.exec(auth.cookie)[1];
    await ctx.addCookies([{ name: "aichat_session", value: token, url: base }]);
    const write = await fetch(base + "/api/store", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "merge",
        conversations: [],
        settings: { theme: "light", activeProviderId: "server", activeModel: "mock-model" },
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
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.url().includes("blocked.invalid/") && /^https?:/.test(r.url())) requests.push(r.url());
  });
  await page.goto(base + "/chat");
  if (trial) await page.getByRole("button", { name: "试用 3 轮对话" }).click();
  else await page.locator("#boot-loading").waitFor({ state: "hidden" });
  return page;
}
async function ask(page, trial, q) {
  const input = trial ? page.getByRole("textbox", { name: "试用消息" }) : page.locator("#input");
  const send = trial
    ? page.getByRole("button", { name: "发送", exact: true })
    : page.locator("#btn-send");
  await input.fill(q);
  await send.click();
}
async function providerBody(question) {
  const items = await (await fetch(mock + "/__requests")).json();
  const data = items.filter((it) => it.url === "/v1/chat/completions").map((it) => JSON.parse(it.body));
  const request = data.find(
    (it) => it.messages?.filter((m) => m.role === "user").at(-1)?.content === question,
  );
  assert.ok(request, "missing mock request");
  return request;
}
async function save(page, kind) {
  const requested = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存为 " + kind }).click();
  const file = await requested;
  assert.equal(file.suggestedFilename(), "山脊与河谷." + kind.toLowerCase());
  const data = await readFile(await file.path());
  if (kind === "PNG") {
    assert.equal(data.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.equal(data.readUInt32BE(16), 3200);
    assert.equal(data.readUInt32BE(20), 1600);
    assert.ok(data.length > 30000);
  } else {
    const xml = data.toString();
    assert.match(xml, /viewBox="0 0 640 320"/);
    assert.match(xml, /<linearGradient/);
    assert.match(xml, /clip-path="url\(#cut\)"/);
    assert.match(xml, /marker-end="url\(#pin\)"/);
    assert.equal(xml.match(/<use href="#pine"/g)?.length, 4);
    assert.match(xml, /font-size="18px"/);
    assert.doesNotMatch(xml, /<style|<script|溪流位于低处|@import|xlink/);
  }
}

async function saved(page) {
  // The history save is debounced. Wait for its acknowledgement before navigating away.
  await page.locator("#thread .reply-live").waitFor({ state: "detached" });
  await page.waitForFunction(
    () => !Object.keys(localStorage).some((k) => k.endsWith(".cgpt.pendingPush")),
  );
}
async function exercise(page, trial) {
  await page.evaluate((trial) => {
    const thread = document.querySelector(trial ? "#turns" : "#thread");
    window.phases = { pending: false, source: false };
    window.watcher = new MutationObserver(() => {
      window.phases.pending ||= !!thread.querySelector(".figure-pending");
      window.phases.source ||= /<svg|viewBox|<path|<linearGradient|\x60{3}/.test(thread.textContent);
    });
    window.watcher.observe(thread, {
      subtree: true,
      characterData: true,
      childList: true,
      attributes: true,
    });
  }, trial);
  await ask(page, trial, customQuestion);
  const card = page.locator('.teaching-figure[data-kind="svg"]').first();
  const img = card.locator("img.art-image");
  await img.evaluate((e) => e.decode());
  await page.getByText("两侧山坡向河谷汇合。", { exact: true }).waitFor();
  if (trial) await page.getByText("剩余 2 轮", { exact: true }).waitFor();
  else await page.locator("#thread .reply-live").waitFor({ state: "detached" });
  assert.deepEqual(
    await page.evaluate(() => {
      window.watcher.disconnect();
      return window.phases;
    }),
    { pending: true, source: false },
  );
  const resources = await page.evaluate(() =>
    performance.getEntriesByType("resource").map((item) => new URL(item.name).pathname),
  );
  assert.ok(resources.includes("/assets/svg-view.js"));
  assert.ok(
    !resources.includes("/assets/figure-renderer.js") && !resources.includes("/assets/flow-layout.mjs"),
  );
  const request = await providerBody(customQuestion);
  assert.match(
    request.messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join(""),
    /<svg/,
  );
  if (trial) assert.equal(request.max_tokens, 4096);
  assert.match(await img.getAttribute("alt"), /山脊.*河谷/);
  assert.equal(await card.locator("svg#cut,defs,path#pine").count(), 0);
  const pixels = await img.evaluate((image) => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 320;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, 640, 320);
    const at = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    return [at(22, 18), at(435, 95), at(114, 201), at(0, 0)];
  });
  assert.equal(pixels[0][3], 255);
  assert.deepEqual(pixels[1], [255, 248, 219, 255]);
  assert.deepEqual(pixels[2], [41, 74, 61, 255]);
  assert.equal(pixels[3][3], 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (folder)
    await card.screenshot({ path: join(folder, "svg-" + (trial ? "mobile" : "desktop") + ".png") });
  if (trial) await img.tap();
  else {
    await card.locator(".figure-expand").focus();
    await page.keyboard.press("Enter");
  }
  const dialog = page.locator(".figure-zoom[open]");
  await dialog.waitFor();
  assert.equal(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), true);
  if (folder)
    await dialog.screenshot({
      path: join(folder, "svg-expanded-" + (trial ? "mobile" : "desktop") + ".png"),
    });
  await dialog.getByRole("button", { name: "放大图形" }).click();
  await page.keyboard.press("=");
  assert.equal(await dialog.locator(".art-reset").innerText(), "200%");
  const viewport = dialog.locator(".art-viewport");
  const pos = await viewport.evaluate((e) => [e.clientWidth, e.scrollWidth, e.scrollLeft]);
  assert.ok(pos[1] > 1.4 * pos[0] && pos[2] > 0, JSON.stringify(pos));
  if (!trial) {
    await save(page, "SVG");
    await save(page, "PNG");
    const box = await viewport.boundingBox();
    await page.mouse.move(box.x + 55, box.y + 42);
    await page.mouse.down();
    await page.mouse.move(box.x + 112, box.y + 42, { steps: 6 });
    await page.mouse.up();
    assert.ok((await viewport.evaluate((e) => e.scrollLeft)) < pos[2]);
  }
  await dialog.locator(".art-reset").click();
  assert.equal(await dialog.locator(".art-reset").innerText(), "100%");
  if (trial) {
    await page.setViewportSize({ width: 812, height: 375 });
    await page.evaluate(() => (document.documentElement.style.fontSize = "175%"));
    assert.equal(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), true);
    await dialog.locator(".figure-expand").tap();
  } else await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await img.waitFor();
  assert.equal(await card.locator(".art-scale").count(), 0);
  assert.equal(await img.evaluate((e) => e.style.width), "");
  if (!trial) await saved(page);
  await page.reload();
  if (!trial) {
    await page.locator("#boot-loading").waitFor({ state: "hidden" });
    if (!(await card.count())) await page.locator(".history-item .item-btn").first().click();
  }
  await img.evaluate((e) => e.decode());
  assert.equal(await page.locator("img.art-image").count(), 1);
  if (!trial) {
    const edit = "保留山脊的位置，给刚才的图加上一轮红日";
    await ask(page, false, edit);
    await page.getByText("Hello from mock upstream. Done.", { exact: true }).waitFor();
    const revision = await providerBody(edit);
    assert.ok(
      revision.messages.some((m) => m.role === "assistant" && m.content.includes("<linearGradient")),
    );
  } else {
    const q = "解释一下这张图";
    await ask(page, true, q);
    await page.getByText("剩余 1 轮", { exact: true }).waitFor();
    const summary = (await providerBody(q)).messages.find((m) => m.role === "assistant")?.content;
    assert.match(summary, /山脊与河谷/);
    assert.doesNotMatch(summary, /viewBox|linearGradient/);
  }
}

async function animation(page) {
  await page.evaluate(async () => {
    const { buildFigure } = await import("/assets/svg-view.js?v=20261213b");
    const { figureSpec } = await import("/assets/figure-spec.mjs?v=20261213b");
    const svg =
      '<svg viewBox="0 0 320 140"><title>往复运动</title><g>' +
      '<animateTransform attributeName="transform" type="translate" dur="1.4s" values="0 0;190 0;0 0" repeatCount="indefinite"/>' +
      '<circle cx="60" cy="70" r="30"><animate attributeName="opacity" values="1;0.7;1" dur="2s" repeatCount="indefinite"/>' +
      '<animate attributeName="href" values="a;b" dur="1s"/><set attributeName="onload" to="alert(1)"/></circle></g></svg>';
    const item = buildFigure(figureSpec({ kind: "svg", svg }));
    item.id = "motion-test";
    document.body.appendChild(item);
    Object.assign(item.style, {
      position: "fixed",
      top: "100px",
      left: "15px",
      width: "340px",
      zIndex: 999999,
    });
  });
  const figure = page.locator("#motion-test");
  const img = figure.locator("img");
  const source = async () =>
    img.evaluate(async (el) => {
      await el.decode();
      return decodeURIComponent(el.src);
    });
  assert.doesNotMatch(await source(), /<animate/);
  await figure.getByRole("button", { name: "播放动画" }).click();
  const active = await source();
  assert.match(active, /<animateTransform/);
  assert.match(active, /<animate attributeName="opacity"/);
  assert.doesNotMatch(active, /onload|href|alert|<set/);
  const first = await img.screenshot({ animations: "allow" });
  await page.waitForTimeout(340);
  const second = await img.screenshot({ animations: "allow" });
  assert.notDeepEqual(first, second);
  await figure.getByRole("button", { name: "显示静态图" }).click();
  assert.doesNotMatch(await source(), /<animate/);
  await figure.evaluate((el) => el.remove());
}

async function geometry(page) {
  const result = await page.evaluate(async () => {
    const { prepareSvg } = await import("/assets/svg-art.js");
    const { conversationTurns } = await import("/assets/history.js");
    const graph =
      '<svg viewBox="0 0 400 240"><title>曲线交点</title>' +
      '<path d="M50 180Q200 120 350 60"/><path d="M50 60L350 180"/>' +
      '<line x1="40" y1="125" x2="232" y2="125"/><line x1="232" y1="125" x2="232" y2="210"/>' +
      '<circle r="4" cx="232" cy="125"/><text x="239" y="130">E</text></svg>';
    const orbit =
      '<svg viewBox="0 0 400 240"><title>公转轨道</title>' +
      '<g><circle cx="312" cy="120" r="13"/><animateMotion dur="10s" repeatCount="indefinite" ' +
      'path="M312,120 A112,75 0 1,1 88,120 A112,75 0 1,1 312,120"/></g></svg>';
    const art = prepareSvg(orbit);
    const turn = conversationTurns({
      messages: [
        { role: "user", content: "一个图" },
        { role: "assistant", content: graph },
      ],
    })[0];
    const paper = prepareSvg(
      '<svg viewBox="0 0 80 40" style="background:#202020"><text fill="white">A</text></svg>',
    );
    const fixed = prepareSvg(
      "<svg width=320 height=200><rect x=6 y=9 width=210 height=40 fill=#888><circle cx=60 cy=160 r=12></svg>",
    );
    const rail = prepareSvg(
      '<svg><defs><path id="route" d="M20,40 L100,80"/></defs><circle r="5"><animateMotion dur="6s"><mpath href="#route"/></animateMotion></circle></svg>',
    );
    return {
      fixed: fixed.xml,
      rail: rail.xml,
      xml: art.xml,
      poster: art.still,
      cross: prepareSvg(graph).xml,
      paper: paper.xml,
      number: prepareSvg(graph.replace(">E</text>", ">0.2</text>")).xml,
      turn,
    };
  });
  assert.match(result.xml, /cx="0" cy="0"/);
  assert.match(result.fixed, /viewBox="0 0 320 200"/);
  assert.match(result.fixed, /fill="#888"/);
  assert.match(result.rail, /<animateMotion path="M20,40 L100,80"/);
  assert.match(result.poster, /cx="312" cy="120"/);
  assert.doesNotMatch(result.poster, /animateMotion/);
  assert.match(result.cross, /cx="200" cy="120"/);
  assert.match(result.cross, /x2="200" y2="120"/);
  assert.match(result.number, /cx="232" cy="125"/);
  assert.match(result.paper, /<rect [^>]*fill="#202020"/);
  assert.deepEqual(result.turn.figures, ["曲线交点"]);
  assert.match(result.turn.searchable, /曲线交点/);
  assert.doesNotMatch(result.turn.searchable, /viewBox/);
}

async function isolation(page) {
  const results = await page.evaluate(async () => {
    const { prepareSvg, svgUrl } = await import("/assets/svg-art.js");
    const { renderAnswer } = await import("/assets/answer-view.js");
    const { renderMarkdown } = await import("/assets/answer-markdown.js");
    const blocked = "https://blocked.invalid/file";
    const sample =
      '<svg width="240" height="140" onload="alert(0)"><title>安全 & 清晰</title>' +
      "<style>@import url(" +
      blocked +
      ");.ink{fill:#434343;stroke:url(" +
      blocked +
      ")}</style>" +
      '<g><image href="' +
      blocked +
      '"/><foreignObject><img src="' +
      blocked +
      '"/></foreignObject>' +
      '<script>document.title="blocked"</script><a href="' +
      blocked +
      '"><rect width="20"/></a></g>' +
      '<use href="' +
      blocked +
      '"/><path d="M0 0L10 10" stroke="url(https://blocked.invalid)" onclick="alert(1)"/>' +
      '<circle class="ink" r="28" cx="35" cy="40" style="opacity:.7;filter:url(' +
      blocked +
      ');cursor:pointer"/>' +
      '<text x="15" y="90" font-size="18">A &amp; B</text></svg>';
    const art = prepareSvg(sample);
    const image = new Image();
    image.src = svgUrl(art.xml);
    await image.decode();
    const rejected = [
      "<svg><script>1</script></svg>",
      '<svg><image href="' + blocked + '"/></svg>',
      '<svg><defs><g id="loop"><use href="#loop"/></g></defs><use href="#loop"/></svg>',
      "<svg><g>" + "<g>".repeat(50) + "<rect/>" + "</g>".repeat(50) + "</g></svg>",
      '<svg viewBox="0 0 1 0"><rect/></svg>',
      "<svg><rect></svg>",
      '<svg><!ENTITY xx "bar"><text>&xx;</text></svg>',
      '<svg><path d="M100 100"/>' + "<circle/>".repeat(1500) + "</svg>",
    ].map((s) => {
      try {
        prepareSvg(s);
        return false;
      } catch {
        return true;
      }
    });
    const box = document.createElement("div");
    document.body.append(box);
    const answer = "看图。\n\x60\x60\x60svg\n" + sample + "\n\x60\x60\x60\n图后引用";
    renderAnswer(box, answer, renderMarkdown, {
      search: { citations: [{ url: "https://example.org/test", end: [...answer].length }] },
    });
    for (let i = 0; i < 100 && !box.querySelector("img"); i++)
      await new Promise((r) => setTimeout(r, 15));
    const link = box.querySelector("a")?.href;
    const body = box.innerText;
    const liveNodes = box.querySelectorAll(
      "svg use,svg image,svg circle,foreignObject,script,style",
    ).length;
    box.remove();
    const inline = renderMarkdown('测试 <svg><circle cx="10" cy="10" r="9"/></svg> 结束');
    return { xml: art.xml, rejected, link, body, liveNodes, inline };
  });
  assert.deepEqual(results.rejected, Array(8).fill(true));
  assert.match(results.xml, /viewBox="0 0 240 140"/);
  assert.match(results.xml, /fill="#434343"/);
  assert.match(results.xml, /安全 &amp; 清晰/);
  assert.doesNotMatch(
    results.xml,
    /onload|onclick|script|image|style|foreignObject|blocked|href|cursor/,
  );
  assert.doesNotMatch(results.inline, /<svg/);
  assert.equal(results.liveNodes, 0);
  assert.equal(results.link, "https://example.org/test");
  assert.doesNotMatch(results.body, /viewBox|<path|<svg|blocked/);
}

try {
  const page = await start(false);
  await exercise(page, false);
  await isolation(page);
  await geometry(page);
  await animation(page);
  await saved(page);
  await page.context().close();
  const mobile = await start(true);
  await exercise(mobile, true);
  await mobile.context().close();
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log(
    "  PASS  " +
      engine +
      " SVG streaming, real image pixels, zoom/pan, downloads, trial, history, context, isolation, geometry and animation",
  );
} finally {
  await browser.close();
}
