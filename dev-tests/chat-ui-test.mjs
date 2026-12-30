// Optional browser regression: install Playwright in your test environment, then run
// node dev-tests/chat-ui-test.mjs. PLAYWRIGHT_MODULE can point to a separate installation.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
const publicRoot = new URL("../public/", import.meta.url);
const providers = ["a", "b"].map((id) => ({
  id, name: "Provider " + id, type: "openai", models: [{ id: "model-" + id, enabled: true }],
}));
const deepSeek = {
  id: "ds-fixture", name: "DeepSeek", baseURL: "https://api.deepseek.com/v1", type: "openai",
  models: [{id:"deepseek-flash", enabled:true}, {id:"deepseek-v4-pro", enabled:true}],
};
const conversations = providers.map((p) => ({
  id: p.id, providerId: p.id, model: p.models[0].id, title: "Chat " + p.id,
  updatedAt: 10, createdAt: 10, titleManual: true, memoryCursor: 2,
  messages: [{ role: "user", content: "Original question" }, { role: "assistant", content: "Original answer" }],
}));
const settings = { activeProviderId: "b", activeModel: "model-b", defaultModel: "a::model-a" };
const origin = "http://127.0.0.1:3197";

async function runCase(startNewChat) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 780 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const snapshot = {
    currentId: "b", conversations: structuredClone(conversations), updatedAt: 50,
    settings, providers: [...providers, deepSeek], imageIds: [], memory: { enabled: false, version: 2, files: {} },
  };
  let releaseSync;
  const syncGate = new Promise((resolve) => { releaseSync = resolve; });
  let request;
  await page.addInitScript(({ conversations, settings, providers }) => {
    localStorage.setItem("cgpt.account.ui-fixture.cgpt.conversations.v1", JSON.stringify(conversations));
    localStorage.setItem("cgpt.account.ui-fixture.cgpt.settings.v1", JSON.stringify(settings));
    localStorage.setItem("cgpt.account.ui-fixture.cgpt.providers.v1", JSON.stringify(providers));
    localStorage.setItem("cgpt.account.ui-fixture.cgpt.currentId", "a");
    localStorage.setItem("cgpt.account.ui-fixture.cgpt.authOk", "1");
  }, { conversations, settings, providers: [...providers, deepSeek] });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const json = (data) => route.fulfill({ json: data });
    if (url.pathname === "/api/account") return json({ account: {id:"ui-fixture", username:"测试用户"} });
    if (url.pathname === "/api/config") return json({ needCode: false, defaultModel: "model-a" });
    if (url.pathname === "/api/store") {
      if (url.searchParams.has("light")) { await syncGate; return json(snapshot); }
      if (url.searchParams.has("conv")) return json({ conv: snapshot.conversations.find(c => c.id === url.searchParams.get("conv")) });
      return json({ updatedAt: snapshot.updatedAt });
    }
    if (url.pathname === "/api/gen") {
      if (url.searchParams.has("active")) return json([]);
      if (route.request().method() === "POST") {
        request = route.request().postDataJSON();
        const updated = structuredClone(request.conv);
        updated.messages.push({ role: "assistant", content: "Partial reply", model: request.model });
        updated.updatedAt++;
        snapshot.conversations = snapshot.conversations.filter(c => c.id !== updated.id).concat(updated);
        return json({ ok: true });
      }
      const packet = {
        requestId: request.requestId, model: request.model, providerId: request.providerId,
        status: "error", content: "Partial reply", error: { status: 503, message: "Upstream unavailable" },
      };
      return route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify(packet) + "\n\n" });
    }
    if (url.pathname.startsWith("/api/")) return json({});
    const file = new URL(url.pathname === "/" ? "index.html" : "." + url.pathname, publicRoot);
    const mime = /\.m?js$/.test(file.pathname) ? "application/javascript" : file.pathname.endsWith(".css") ? "text/css" : "text/html";
    try { await route.fulfill({ contentType: mime, body: await readFile(file) }); }
    catch { await route.fulfill({ status: 404 }); }
  });
  try {
    await page.goto(origin);
    await page.waitForFunction(() => document.querySelector("#model-name").textContent === "model-a");
    if (startNewChat) await page.locator("#btn-new-chat").click();
    releaseSync();
    await page.waitForResponse(r => r.url().includes("/api/gen?active=1"));
    assert.equal(await page.locator("#model-name").textContent(), "model-a");
    if (startNewChat) {
      assert.equal(await page.locator("#thread .msg").count(), 0);
    } else {
      assert.equal(await page.locator("#thread .msg-assistant .msg-model").count(), 0);
    }
    await page.locator("#input").fill("Follow up");
    await page.locator("#btn-send").click();
    const error = page.locator("#thread .msg-error");
    await error.waitFor();
    // Allow the 80ms markdown render scheduled by the terminal snapshot to run.
    await page.waitForTimeout(200);
    assert.match(await error.textContent(), /Upstream unavailable/);
    await error.getByRole("button",{name:"切换模型"}).click();
    assert.equal(await page.locator("#model-btn").getAttribute("aria-expanded"),"true");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#thread .msg-assistant .bubble").last().innerText(), "Partial reply");
    assert.equal(request.providerId, "a");
    assert.equal(request.model, "model-a");
    assert.equal(request.convId === "a", !startNewChat);
    if (startNewChat) {
      await page.locator("#model-btn").click();
      await page.locator("#model-menu .menu-item").filter({hasText:"DEEPSEEK V4.1 FLASH"}).click();
      assert.equal(await page.locator("#model-name").textContent(), "DEEPSEEK V4.1 FLASH");
      await page.setViewportSize({width:375,height:780});
      // The responsive drawer closes on the breakpoint change, including during layout animation.
      await page.locator("#sidebar.collapsed[inert]").waitFor({state:"attached"});
      assert.equal(await page.locator("#btn-open-sidebar").getAttribute("aria-expanded"),"false");
      await page.locator("#effort-btn").click();
      const effort = page.getByRole("menu",{name:"思考力度"});
      assert.equal(await effort.locator(".menu-title").textContent(), "DEEPSEEK V4.1 FLASH");
      assert.deepEqual(await effort.locator("button > span").allTextContents(), ["默认","NONE","LOW","HIGH","MAX"]);
      const bounds = await effort.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 375 && bounds.y >= 0);
      if (process.env.UI_SCREENSHOT_DIR) await effort.screenshot({path:process.env.UI_SCREENSHOT_DIR + "/effort-menu.png"});
      await effort.locator('[data-effort="low"]').click();
      assert.equal(await page.locator("#effort-label").textContent(), "思考：LOW");
      await page.locator("#effort-btn").focus();
      await page.keyboard.press("ArrowDown");
      assert.equal(await effort.locator('[aria-checked="true"]').getAttribute("data-effort"), "low");
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#effort-btn").getAttribute("aria-expanded"), "false");
      await page.locator("#input").fill("Verify the selected model and effort.");
      const sent = page.waitForRequest(r => r.url().endsWith("/api/gen") && r.method() === "POST");
      await page.locator("#btn-send").click();
      const payload = (await sent).postDataJSON();
      assert.deepEqual([payload.model,payload.effort], ["deepseek-flash","low"]);
      console.log("PASS uppercase DeepSeek menu, mobile bounds, keyboard selection and lowercase request IDs");
    }
    assert.deepEqual(pageErrors, []);
  } finally {
    releaseSync();
    await context.close();
  }
}

try {
  await runCase(false);
  console.log("PASS local conversation model survives sync from another device; partial reply and error remain visible");
  await runCase(true);
  console.log("PASS a new chat selected while syncing keeps its default model and stays open");
} finally {
  await browser.close();
}
