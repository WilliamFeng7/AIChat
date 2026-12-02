// Requires dev-tests/run.sh's temporary data directory and local mock upstream.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const base = process.env.TEST_BASE;
const dir = process.env.TEST_DATA_DIR;
const gate = { Authorization: `Bearer nk-${process.env.TEST_CODE}` };
const legacyImage = "data:image/png;base64,aW1hZ2U=";
const password = "test fixture only";
const conv = (label) => ({
  id: "same-id", title: label, updatedAt: 900,
  messages: [{ role: "user", content: label, images: [{ id: "photo", name: "prior.png" }],
    attachments: [{ id: "document", name: "prior.txt" }] }],
});
if (!dir || !path.basename(dir).startsWith("aichat-test.")) {
  throw new Error("Use dev-tests/run.sh to provide its temporary data volume");
}

async function request(route, headers = {}, body) {
  return fetch(base + route, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
}
async function ok(route, headers, body) {
  const response = await request(route, headers, body);
  assert.equal(response.status, 200, `${route} ${response.status}`);
  return response.json();
}
async function change(action, username, headers = gate) {
  const response = await request("/api/account", headers, { action, username, password });
  assert.equal(response.status, 200);
  const { account } = await response.json();
  const cookies = response.headers.getSetCookie();
  assert(cookies.some((c) => /aichat_session=.*HttpOnly/i.test(c)));
  return {
    account, cookies,
    headers: { cookie: cookies.map((c) => c.split(";")[0]).join("; "), "X-AIChat-Scope": account.id },
  };
}
async function stream(user, convId = "same-id") {
  const response = await request("/api/gen?convId=" + convId + "&scope=" + user.account.id, { cookie: user.headers.cookie });
  assert.equal(response.status, 200);
  const frames = (await response.text()).split("\n").filter((line) => line.startsWith("data: "));
  return JSON.parse(frames.at(-1).slice(6));
}
function generation(label, requestId) {
  return { convId: "same-id", conv: conv(label), model: "mock-model", providerId: "server", requestId };
}
function payload(name, image = name) {
  return { mode: "merge", settings: { theme: "dark", accessCode: "do not sync this" },
    providers: [{ id: name, apiKey: "test-" + name }],
    images: { photo: "data:image/png;base64," + Buffer.from(image).toString("base64"), document: name + " file" },
    conversations: [conv(name)], memory: { facts: [{ text: name }], updatedAt: 9 } };
}

if (process.argv.includes("--seed-legacy")) {
  // wx prevents an accidental overwrite should the runner ever hand us an existing volume.
  await fs.writeFile(path.join(dir, "store.json"), JSON.stringify({
    conversations: [conv("legacy")], memory: { facts: [{ text: "legacy" }] },
    images: { photo: legacyImage, document: "old text" }, providers: [{ id: "old", apiKey: "legacy-test-key" }],
  }), { flag: "wx" });
} else {
  const legacy = await ok("/api/store", gate);
  assert.equal(legacy.images.photo, legacyImage);
  assert.equal(legacy.conversations[0].messages[0].attachments[0].name, "prior.txt");
  assert.equal((await fs.readFile(path.join(dir, "images/photo"), "utf8")), legacyImage);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, "store.json"), "utf8")).images, undefined);
  assert.equal((await request("/api/account", {}, { action: "register", username: "made", password })).status, 401);
  assert.equal((await request("/api/account", { ...gate, origin: "https://wrong.example" }, { action: "register", username: "made", password })).status, 403);
  console.log("  PASS  site gate, legacy conversations and inline attachment migration");

  const a = await change("register", "用户甲");
  const b = await change("register", "用户乙");
  assert.notEqual(a.account.id, b.account.id);
  assert.deepEqual(await ok("/api/store?light=1", a.headers), { imageIds: [] });
  assert.equal((await request("/api/account", gate, { action: "register", username: "用户甲", password })).status, 409);
  assert.equal((await request("/api/account", gate, { action: "login", username: "用户甲", password: "wrong pass" })).status, 401);
  await Promise.all([ok("/api/store", a.headers, payload("A")), ok("/api/store", b.headers, payload("B"))]);
  await ok("/api/store", a.headers, { mode: "merge", memory: { facts: [{ text: "stale" }] } });
  for (const [user, label] of [[a, "A"], [b, "B"]]) {
    const snapshot = await ok("/api/store", user.headers);
    assert.equal(snapshot.providers[0].apiKey, "test-" + label);
    assert.equal(snapshot.memory.facts[0].text, label);
    assert.equal(snapshot.images.document, label + " file");
    assert.equal(snapshot.conversations[0].title, label);
    assert.equal(snapshot.settings.accessCode, undefined);
  }
  assert.equal((await request("/api/store", { ...a.headers, "X-AIChat-Scope": b.account.id }, payload("stale"))).status, 409);
  assert.equal((await request("/api/store", { cookie: a.headers.cookie }, payload("old tab"))).status, 409);
  assert.equal((await request("/api/store", { ...gate, "X-AIChat-Scope": a.account.id }, payload("no cookie"))).status, 409);
  console.log("  PASS  two accounts, same conversation and attachment IDs, personal memory, providers, stale tabs");

  const mergeNotes = (memory) => ok("/api/store", a.headers, { mode: "merge", memory }).then((result) => result.memory);
  const note = (id, text, updatedAt) => ({ id, text, updatedAt });
  const snapshot = await mergeNotes({ updatedAt: 20, personal: [note("abbr", "old"), note("name", "original", 20)] });
  assert.equal(snapshot.personal.length, 2); // Historical manual notes can lack timestamps.
  const phone = { ...snapshot, updatedAt: 32, personal: [note("name", "phone edit", 32), note("lang", "Chinese", 30)], personalDeleted: { abbr: 31 } };
  const laptop = { ...snapshot, updatedAt: 25, personal: [note("abbr", "old"), note("name", "laptop edit", 25), note("format", "brief", 24)] };
  await Promise.all([mergeNotes(phone), mergeNotes(laptop)]);
  const merged = await mergeNotes(laptop);
  assert.deepEqual(Object.fromEntries(merged.personal.map((n) => [n.id, n.text])),
    { name: "phone edit", lang: "Chinese", format: "brief" });
  assert.equal(merged.personalDeleted.abbr, 31);
  const tied = await mergeNotes({ updatedAt: 32, personal: [note("name", "zz second edit", 32)] });
  assert.equal(tied.personal.find((n) => n.id === "name").text, "zz second edit");
  assert.equal((await mergeNotes({ personalDeleted: { name: 32 } })).personal.some((n) => n.id === "name"), false);
  await mergeNotes({ updatedAt: 40, personalClearedAt: 40, personal: [note("new", "after clearing", 41)] });
  const afterClear = await mergeNotes(phone);
  assert.deepEqual(afterClear.personal, [note("new", "after clearing", 41)]);
  assert.equal(afterClear.personalClearedAt, 40);
  assert.equal((await ok("/api/store", b.headers)).memory.personal, undefined);
  assert.equal((await ok("/api/store", gate)).memory.personalDeleted, undefined);
  console.log("  PASS  concurrent devices merge separate notes, edits, delete, clear and old snapshots");

  const aRequest = generation("SLOWTEST", "first-request");
  aRequest.conv.messages.unshift({ role: "user", content: "old turn",
    images: [{ id: "old-inline-image", dataURL: legacyImage }],
    attachments: [{ id: "old-inline-text", name: "old.txt", text: "historical inline text" }] });
  const starts = await Promise.all([request("/api/gen", a.headers, aRequest), request("/api/gen", a.headers, aRequest)]);
  assert.deepEqual(starts.map((res) => res.status), [200, 200]);
  assert.equal((await request("/api/gen", a.headers, { ...aRequest, requestId: "different" })).status, 409);
  assert.deepEqual(await ok("/api/gen?active=1", b.headers), []);
  assert.equal((await stream(b)).status, "idle");
  await ok("/api/gen", b.headers, { stop: true, convId: "same-id" });
  await ok("/api/gen", b.headers, generation("B", "b-request"));
  const [aResult, bResult] = await Promise.all([stream(a), stream(b)]);
  assert.deepEqual([aResult.status, bResult.status], ["done", "done"]);
  assert.deepEqual([aResult.requestId, bResult.requestId], ["first-request", "b-request"]);
  await ok("/api/gen", a.headers, aRequest);
  for (const user of [a, b]) {
    const { conv: generated } = await ok("/api/store?conv=same-id", user.headers);
    const answers = generated.messages.filter((m) => m.role === "assistant");
    assert.equal(answers.length, 1);
    assert.equal(answers[0].model, "mock-model");
    assert.equal(answers[0].providerId, "server");
  }
  const requests = await (await fetch(process.env.TEST_MOCK + "/__requests")).json();
  const sent = requests.filter((r) => r.url.startsWith("/v1/chat/completions")).map((r) => JSON.parse(r.body));
  assert(sent.some((r) => JSON.stringify(r.messages).includes("A file") && JSON.stringify(r.messages).includes(payload("A").images.photo)));
  assert(sent.some((r) => JSON.stringify(r.messages).includes("historical inline text") && JSON.stringify(r.messages).includes(legacyImage)));
  assert(sent.some((r) => JSON.stringify(r.messages).includes("B file") && JSON.stringify(r.messages).includes(payload("B").images.photo)));
  console.log("  PASS  independent tasks, SSE, stop, same-request retries, original images sent to mock");

  const before = await ok("/api/store", a.headers);
  await ok("/api/gen", a.headers, { convId: "private", inline: true, model: "mock-model",
    messages: [{ role: "user", content: "SLOWTEST private turn" }], provider: { type: "openai" } });
  assert.deepEqual(await ok("/api/gen?active=1", a.headers), []);
  assert.equal((await stream(a, "private")).status, "done");
  assert.deepEqual(await ok("/api/store", a.headers), before);
  const fresh = await change("login", "用户甲");
  assert.equal((await ok("/api/account", fresh.headers)).account.id, a.account.id);
  assert.equal((await ok("/api/store?images=photo", fresh.headers)).images.photo, payload("A").images.photo);
  assert.equal((await request("/api/openai/v1/models", { cookie: fresh.headers.cookie })).status, 200);
  console.log("  PASS  incognito excluded from storage and discovery, new-browser login, cookie-only provider proxy");

  assert.equal((await request("/api/account", { ...fresh.headers, "X-AIChat-Scope": b.account.id }, { action: "logout" })).status, 409);
  await ok("/api/account", fresh.headers, { action: "logout" });
  const revoked = await request("/api/store", fresh.headers);
  assert.equal(revoked.status, 401);
  assert.equal((await revoked.json()).scopeChanged, true);
  const indexPath = path.join(dir, "accounts.json");
  const index = JSON.parse(await fs.readFile(indexPath, "utf8"));
  assert(!JSON.stringify(index).includes(password));
  const token = /aichat_session=([^;]+)/.exec(a.headers.cookie)[1];
  assert(!JSON.stringify(index).includes(token));
  const digest = createHash("sha256").update(token).digest("hex");
  index.sessions.find((s) => s.digest === digest).expires = Date.now() - 1000;
  await fs.writeFile(indexPath, JSON.stringify(index));
  assert.equal((await request("/api/gen?active=1", a.headers)).status, 401);
  assert.equal((await ok("/api/account", a.headers)).account, null);
  assert.equal((await ok("/api/store", gate)).images.photo, legacyImage);
  console.log("  PASS  logout revocation, expired session, original shared workspace preserved");
}
