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
    settings, providers, imageIds: [], memory: { enabled: false, version: 2, files: {} },
  };
  let releaseSync;
  const syncGate = new Promise((resolve) => { releaseSync = resolve; });
  let request;
  await page.addInitScript(({ conversations, settings, providers }) => {
    localStorage.setItem("cgpt.conversations.v1", JSON.stringify(conversations));
    localStorage.setItem("cgpt.settings.v1", JSON.stringify(settings));
    localStorage.setItem("cgpt.providers.v1", JSON.stringify(providers));
    localStorage.setItem("cgpt.currentId", "a");
    localStorage.setItem("cgpt.authOk", "1");
  }, { conversations, settings, providers });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const json = (data) => route.fulfill({ json: data });
    if (url.pathname === "/api/account") return json({ account: null });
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
    assert.equal(await page.locator("#thread .msg-assistant .bubble").last().innerText(), "Partial reply");
    assert.equal(request.providerId, "a");
    assert.equal(request.model, "model-a");
    assert.equal(request.convId === "a", !startNewChat);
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
