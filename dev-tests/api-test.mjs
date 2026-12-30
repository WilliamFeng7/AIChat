import { testSession } from "./session.mjs";
// 集成测试：打本地 next dev + mock 上游（可用环境变量覆盖）
const BASE = process.env.TEST_BASE || "http://127.0.0.1:3199";
const MOCK = process.env.TEST_MOCK || "http://127.0.0.1:3198";
const CODE = process.env.TEST_CODE || "test-access-code";
const AUTH = await testSession(BASE, CODE, "接口回归");
const JSONH = { "Content-Type": "application/json" };

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; failures.push(name + (extra ? ` [${extra}]` : "")); console.log(`  FAIL  ${name} ${extra}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jfetch(path, opts = {}) {
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(30000), ...opts });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data, headers: res.headers };
}

/** 消费 /api/gen 的 SSE 直到终态，返回最后一个快照 + 收到的事件数 */
async function consumeSSE(convId, cookie, timeoutMs = 20000) {
  const res = await fetch(`${BASE}/api/gen?convId=${encodeURIComponent(convId)}`, {
    headers: { ...AUTH, ...(cookie ? { cookie } : {}) },
  });
  if (!res.ok) return { error: `HTTP ${res.status}` };
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", last = null, events = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
      const line = frame.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      try { last = JSON.parse(line.slice(5).trim()); events++; } catch {}
      if (last && last.status !== "running") {
        try { await res.body.cancel(); } catch {}
        return { last, events };
      }
    }
  }
  try { await res.body.cancel(); } catch {}
  return { last, events, timedOut: true };
}

const uid = () => Math.random().toString(36).slice(2, 10);

// 清空 mock 记录的请求队列（在断言「哪条请求打到了上游」前调用，避免残留干扰）
const drainMock = () => fetch(MOCK + "/__requests").then((r) => r.json()).catch(() => []);

async function main() {
  await drainMock();
  console.log("== 1. 访问控制 ==");
  let r = await jfetch("/api/store");
  check("GET /api/store 无凭证 → 401", r.status === 401);
  r = await jfetch("/api/store?light=1", { headers: { Authorization: "Bearer nk-wrong-code" } });
  check("错误访问码 → 401", r.status === 401);
  r = await jfetch("/api/store?light=1", { headers: AUTH });
  const cookie = AUTH.cookie;
  check("个人账号可以读取自己的空间", r.status === 200);
  check("登录凭证为会话 cookie", cookie.startsWith("aichat_session="));
  r = await jfetch("/api/store?light=1&scope=" + AUTH["X-AIChat-Scope"], { headers: { cookie } });
  check("EventSource 可凭会话和工作区读取", r.status === 200);
  r = await jfetch("/api/gen?active=1", { headers: AUTH });
  check("GET /api/gen?active=1 → 200 且为空数组", r.status === 200 && Array.isArray(r.data) && r.data.length === 0);
  r = await jfetch("/api/search", { method: "POST", headers: JSONH, body: JSON.stringify({ query: "x" }) });
  check("POST /api/search 无凭证 → 401", r.status === 401);

  console.log("== 2. store 全量/按需读 ==");
  const convA = { id: "convA-" + uid(), title: "A", updatedAt: 1000, messages: [{ role: "user", content: "hello" }] };
  r = await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", settings: { theme: "dark" }, providers: [], conversations: [convA], images: { img1: "data:image/png;base64,AAA" } }) });
  check("merge 写入成功", r.status === 200 && r.data?.ok === true);
  r = await jfetch("/api/store", { headers: AUTH });
  check("全量读回含会话与图片", r.status === 200 && r.data?.conversations?.some((c) => c.id === convA.id) && r.data?.images?.img1?.includes("AAA"));
  r = await jfetch("/api/store?images=img1,nope", { headers: AUTH });
  check("?images= 按需取图（缺的不返回）", r.status === 200 && r.data?.images?.img1 && !("nope" in (r.data?.images || {})));
  r = await jfetch(`/api/store?conv=${convA.id}`, { headers: AUTH });
  check("?conv= 单会话读取", r.status === 200 && r.data?.conv?.id === convA.id);

  console.log("== 3. merge 语义（updatedAt / 墓碑 / 图片增删）==");
  r = await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [{ ...convA, updatedAt: 2000, messages: [{ role: "user", content: "NEWER" }] }] }) });
  let g = await jfetch(`/api/store?conv=${convA.id}`, { headers: AUTH });
  check("更新的快照覆盖旧的", g.data?.conv?.messages?.[0]?.content === "NEWER");
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [{ ...convA, updatedAt: 500, messages: [{ role: "user", content: "STALE" }] }] }) });
  g = await jfetch(`/api/store?conv=${convA.id}`, { headers: AUTH });
  check("旧快照不覆盖新数据", g.data?.conv?.messages?.[0]?.content === "NEWER");
  const tombTs = 2500;
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", deletedConvs: [{ id: convA.id, ts: tombTs }] }) });
  g = await jfetch(`/api/store?conv=${convA.id}`, { headers: AUTH });
  check("墓碑删除会话", g.data?.conv === null);
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [{ ...convA, updatedAt: 2000 }] }) });
  g = await jfetch(`/api/store?conv=${convA.id}`, { headers: AUTH });
  check("旧于墓碑的推送不复活会话", g.data?.conv === null);
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [{ ...convA, updatedAt: 3000 }] }) });
  g = await jfetch(`/api/store?conv=${convA.id}`, { headers: AUTH });
  check("新于墓碑的推送可复活会话", g.data?.conv?.id === convA.id);
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", images: { img2: "data:image/png;base64,BBB" }, deletedImages: ["img1"] }) });
  r = await jfetch("/api/store?images=img1,img2", { headers: AUTH });
  check("图片增量 upsert + 删除", !r.data?.images?.img1 && !!r.data?.images?.img2);

  console.log("== 4. 服务器端生成（/api/gen）==");
  const convG = { id: "convG-" + uid(), title: "G", updatedAt: Date.now(), messages: [{ role: "user", content: "say hi" }] };
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [convG] }) });
  const providerMock = { type: "openai", baseURL: MOCK, apiKey: "sk-client-test", models: [{ id: "mock-model" }] };
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: convG.id, conv: convG, provider: providerMock, providerId: "mock", model: "mock-model", effort: "default", systemPrompt: "sys" }) });
  check("POST /api/gen 启动成功", r.status === 200 && r.data?.ok === true);
  let sse = await consumeSSE(convG.id, cookie);
  check("SSE 快照流收到终态 done", sse.last?.status === "done", JSON.stringify(sse.last || sse));
  check("SSE 快照内容完整", sse.last?.content === "Hello from mock upstream. Done.", sse.last?.content);
  check("SSE usage 透传", sse.last?.usage?.prompt === 11 && sse.last?.usage?.completion === 7, JSON.stringify(sse.last?.usage));
  await sleep(300);
  g = await jfetch(`/api/store?conv=${convG.id}`, { headers: AUTH });
  const lastMsg = g.data?.conv?.messages?.at(-1);
  check("生成结果已写回 store（assistant）", lastMsg?.role === "assistant" && lastMsg?.content === "Hello from mock upstream. Done.");
  let upstreamReqs = await (await fetch(MOCK + "/__requests")).json();
  const chatReq = upstreamReqs.find((x) => x.url.includes("chat/completions"));
  check("客户端自带 Key 直通上游", chatReq?.auth === "Bearer sk-client-test", chatReq?.auth);
  check("systemPrompt 进请求体", chatReq && JSON.parse(chatReq.body).messages[0].role === "system");

  console.log("== 5. 服务器默认服务商（env 注入）==");
  const convD = { id: "convD-" + uid(), title: "D", updatedAt: Date.now(), messages: [{ role: "user", content: "default provider" }] };
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [convD] }) });
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: convD.id, conv: convD, model: "mock-model" }) });
  check("无 provider 时 POST /api/gen 成功", r.status === 200 && r.data?.ok === true, JSON.stringify(r.data));
  sse = await consumeSSE(convD.id, cookie);
  check("默认服务商生成完成", sse.last?.status === "done");
  upstreamReqs = await (await fetch(MOCK + "/__requests")).json();
  const dReq = upstreamReqs.find((x) => x.url.includes("chat/completions"));
  check("服务器 env Key 注入上游", dReq?.auth === "Bearer sk-server-dummy", dReq?.auth);

  console.log("== 6. 中断 / 409 并发 / 错误传播 ==");
  const convS = { id: "convS-" + uid(), title: "S", updatedAt: Date.now(), messages: [{ role: "user", content: "SLOWTEST please" }] };
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [convS] }) });
  await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: convS.id, conv: convS, provider: providerMock, model: "mock-model" }) });
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: convS.id, conv: convS, provider: providerMock, model: "mock-model" }) });
  check("同会话重复生成 → 409", r.status === 409);
  r = await jfetch("/api/gen?active=1", { headers: AUTH });
  check("active 列表含运行中任务", r.data?.some?.((x) => x.convId === convS.id));
  await sleep(400); // 让它先产出部分块
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ stop: true, convId: convS.id }) });
  check("stop 请求受理", r.status === 200);
  sse = await consumeSSE(convS.id, cookie);
  check("停止后终态 stopped", sse.last?.status === "stopped", sse.last?.status);
  await sleep(300);
  g = await jfetch(`/api/store?conv=${convS.id}`, { headers: AUTH });
  const sLast = g.data?.conv?.messages?.at(-1);
  check("中断的部分内容仍写回", sLast?.role === "assistant" && sLast.content.length > 0 && sLast.content.length < 30, JSON.stringify(sLast));

  check("停止生成的标记随回复保存", sLast?.interrupted === "stopped");

  for (const [prompt, title] of [["TEST-CONTEXT", "输入过长"], ["TEST-RATE-LIMIT", "限流"], ["TEST-CONNECTION-LOST", "中断"]]) {
    const id = "reason-" + uid();
    const conv = { id, title: "failure", updatedAt: Date.now(), messages: [{role:"user",content:prompt}] };
    await jfetch("/api/gen", {method:"POST", headers:{...JSONH,...AUTH}, body: JSON.stringify({convId:id,conv,provider:providerMock,model:"mock-model"})});
    const {last} = await consumeSSE(id,cookie);
    check("模型错误分类 "+prompt,last?.status==="error" && last.error?.title?.includes(title) && !!last.error.hint);
    if(prompt==="TEST-CONTEXT")check("超长错误不回显请求内容",!JSON.stringify(last).includes("private-request-content"));
    if(prompt==="TEST-CONNECTION-LOST"){
      const record=await jfetch("/api/store?conv="+id,{headers:AUTH});
      const reply=record.data?.conv?.messages?.at(-1);
      check("断开时原文和未完成标记同时保存",reply?.content==="已收到的段落" && reply?.interrupted==="error");
    }
  }

  const convE = { id: "convE-" + uid(), title: "E", updatedAt: Date.now(), messages: [{ role: "user", content: "FAILTEST" }] };
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [convE] }) });
  await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: convE.id, conv: convE, provider: providerMock, model: "mock-model" }) });
  sse = await consumeSSE(convE.id, cookie);
  check("上游 401 → 终态 error 且带状态码", sse.last?.status === "error" && sse.last?.error?.status === 401, JSON.stringify(sse.last));
  check("错误消息透传上游文案", String(sse.last?.error?.message || "").includes("invalid api key"));
  g = await jfetch(`/api/store?conv=${convE.id}`, { headers: AUTH });
  check("失败的生成不写 assistant 空消息", g.data?.conv?.messages?.length === 1);

  // Regeneration must not destroy the previous answer before the new one succeeds.
  const retry = (prompt) => ({
    id: "retry-" + uid(), title: "retry", updatedAt: Date.now(),
    messages: [{role:"user",content:prompt},{role:"assistant",content:"经过校对的原回复"}],
  });
  const badRetry = retry("FAILTEST"), goodRetry = retry("重试问题"), stopRetry = retry("STREAM-LESSON 斜面受力");
  await jfetch("/api/store", {method:"POST",headers:{...JSONH,...AUTH},
    body:JSON.stringify({mode:"merge",conversations:[badRetry,goodRetry,stopRetry]})});
  const rerun = conv => jfetch("/api/gen",{method:"POST",headers:{...JSONH,...AUTH},
    body:JSON.stringify({convId:conv.id,conv,replaceLast:true,provider:providerMock,model:"mock-model"})});
  const savedReplies = async conv => (await jfetch("/api/store?conv="+conv.id,{headers:AUTH})).data.conv.messages;
  await rerun(badRetry);
  await consumeSSE(badRetry.id,cookie);
  check("重新生成失败时原答复仍在",JSON.stringify(await savedReplies(badRetry))===JSON.stringify(badRetry.messages));
  await rerun(stopRetry);
  await sleep(390);
  await jfetch("/api/gen",{method:"POST",headers:{...JSONH,...AUTH},body:JSON.stringify({stop:true,convId:stopRetry.id})});
  await consumeSSE(stopRetry.id,cookie);
  check("停止重试不会用半段内容替换原答复",JSON.stringify(await savedReplies(stopRetry))===JSON.stringify(stopRetry.messages));
  await rerun(goodRetry);
  const doneRetry=await consumeSSE(goodRetry.id,cookie);
  const replaced=await savedReplies(goodRetry);
  check("重新生成成功只更新最后一轮",doneRetry.last.status==="done"&&replaced.length===2&&replaced.at(-1).content===doneRetry.last.content);
  check("过期的重试不能覆盖新答复",(await rerun(goodRetry)).status===412);

  for (const [question, status, result] of [
    ["TEST-VISIBLE-REFUSAL","done","服务商返回的说明"],
    ["TEST-PARTS","done","分段正文"],
    ["TEST-FILTERED","error","拦截"],
    ["TEST-LENGTH","error","长度上限"]
  ]) {
    const id="reply-format-"+uid();
    await jfetch("/api/gen",{method:"POST",headers:{...JSONH,...AUTH},body:JSON.stringify({convId:id,inline:true,
      provider:providerMock,model:"mock-model",messages:[{role:"user",content:question}]})});
    const {last}=await consumeSSE(id,cookie);
    check("回复格式 "+question,last?.status===status&&(status==="done"?last.content===result:last.error?.message?.includes(result)));
  }

  console.log("== 7. 无痕模式（inline）==");
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: "incog-" + uid(), inline: true, provider: providerMock, model: "mock-model", messages: [{ role: "user", content: "hi" }] }) });
  check("inline 生成启动", r.status === 200 && r.data?.ok === true);
  const before = (await jfetch("/api/store?light=1", { headers: AUTH })).data;
  check("inline 不落 store", !(before?.conversations || []).some((c) => String(c.id).startsWith("incog-")));

  console.log("== 8. 并发：多会话同时生成（writeBack/upsert 竞争）==");
  const N = 8;
  const convs = Array.from({ length: N }, (_, i) => ({ id: `race-${i}-` + uid(), title: "R" + i, updatedAt: Date.now(), messages: [{ role: "user", content: "race " + i }] }));
  await Promise.all(convs.map((c) => jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [c] }) })));
  const starts = await Promise.all(convs.map((c) => jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: c.id, conv: c, provider: providerMock, model: "mock-model" }) })));
  check("并发启动全部受理", starts.every((x) => x.status === 200), starts.map((x) => x.status).join(","));
  const finals = await Promise.all(convs.map((c) => consumeSSE(c.id, cookie, 30000)));
  check("并发生成全部完成", finals.every((f) => f.last?.status === "done"), finals.map((f) => f.last?.status).join(","));
  await sleep(500);
  const after = (await jfetch("/api/store?light=1", { headers: AUTH })).data;
  let lostUpsert = 0, lostWriteBack = 0;
  for (const c of convs) {
    const rc = (after?.conversations || []).find((x) => x.id === c.id);
    if (!rc) lostUpsert++;
    else if (!(rc.messages || []).some((m) => m.role === "assistant")) lostWriteBack++;
  }
  check("并发后无会话丢失（upsert）", lostUpsert === 0, `lost=${lostUpsert}`);
  check("并发后 assistant 消息无丢失（writeBack）", lostWriteBack === 0, `lost=${lostWriteBack}`);

  console.log("== 9. 并发：多端同时 merge 推送（丢更新检测）==");
  const M = 6;
  const mconvs = Array.from({ length: M }, (_, i) => ({ id: `m-${i}-` + uid(), title: "M" + i, updatedAt: Date.now(), messages: [{ role: "user", content: "m" + i }] }));
  await Promise.all(mconvs.map((c) => jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [c] }) })));
  const afterM = (await jfetch("/api/store?light=1", { headers: AUTH })).data;
  const missing = mconvs.filter((c) => !(afterM?.conversations || []).some((x) => x.id === c.id));
  check("并发 merge 无丢更新", missing.length === 0, `missing=${missing.map((c) => c.id).join("|")}`);

  console.log("== 10. 代理路由（原版 [provider]）==");
  await drainMock(); // 清掉前面生成测试打到 mock 的请求，只留本节的
  r = await jfetch("/api/openai/v1/chat/completions", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ model: "mock-model", stream: false, messages: [{ role: "user", content: "via proxy" }] }) });
  check("代理路由登录后可用", r.status === 200, `status=${r.status}`);
  upstreamReqs = await (await fetch(MOCK + "/__requests")).json();
  const pReq = upstreamReqs.find((x) => x.url.includes("chat/completions"));
  check("代理注入服务器系统 Key", pReq?.auth === "Bearer sk-server-dummy", pReq?.auth);
  r = await jfetch("/api/openai/v1/chat/completions", { method: "POST", headers: JSONH, body: JSON.stringify({ model: "x", messages: [] }) });
  check("代理路由无凭证 → 401", r.status === 401);
  r = await jfetch("/api/openai/v1/evil-path", { method: "POST", headers: { ...JSONH, ...AUTH }, body: "{}" });
  check("代理路由白名单外路径 → 403", r.status === 403);
  r = await jfetch("/api/anthropic/v1/models", { headers: { ...AUTH, "x-override-base-url": MOCK, Authorization: "Bearer sk-client-test" } });
  check("anthropic v1/models 已放行", r.status === 200 || r.status === 404, `status=${r.status}`); // mock 没有该 anthropic 路径，200/404 都算放行
  r = await jfetch("/api/config");
  check("/api/config 公开且只暴露安全字段", r.status === 200 && r.data?.needCode === true && !("code" in (r.data || {})) && !JSON.stringify(r.data).includes("sk-"));

  console.log("== 11. /api/search 兼容读取 ==");
  r = await jfetch("/api/search", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ query: "test" }) });
  check("搜索兼容入口返回模拟来源", r.status === 200 && r.data?.results?.[0]?.title === "课程资料", JSON.stringify(r.data));

  console.log("== 12. 安全加固（SSRF 守卫 + 白名单 + 过期快照合并）==");
  // SSRF：x-override-base-url 指向云元数据/非 http → 400（ENFORCE_SAFE_OVERRIDE=1 下生效）
  r = await jfetch("/api/openai/v1/chat/completions", { method: "POST", headers: { ...JSONH, ...AUTH, "x-override-base-url": "http://169.254.169.254/latest/meta-data/" }, body: JSON.stringify({ model: "mock-model", messages: [{ role: "user", content: "x" }] }) });
  check("代理目标=云元数据地址 → 400 拦截", r.status === 400, `status=${r.status}`);
  r = await jfetch("/api/openai/v1/chat/completions", { method: "POST", headers: { ...JSONH, ...AUTH, "x-override-base-url": "file:///etc/passwd" }, body: JSON.stringify({ model: "mock-model", messages: [{ role: "user", content: "x" }] }) });
  check("代理目标=非 http 协议 → 400 拦截", r.status === 400, `status=${r.status}`);
  // 回环地址（本地/局域网 LLM）仍需放行
  r = await jfetch("/api/openai/v1/models", { headers: { ...AUTH, "x-override-base-url": MOCK } });
  check("代理目标=回环地址仍放行", r.status === 200, `status=${r.status}`);
  // Google 子路径白名单
  r = await jfetch("/api/google/v1beta/evil-path", { method: "POST", headers: { ...JSONH, ...AUTH }, body: "{}" });
  check("google 白名单外路径 → 403", r.status === 403, `status=${r.status}`);

  // 过期快照前缀合并：快照旧于服务器但追加了新消息 → 新消息不丢
  const T1 = 100000, T2 = 200000;
  const cid = "stale-" + uid();
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [{ id: cid, title: "S", updatedAt: T1, messages: [{ role: "user", content: "msg-a" }] }] }) });
  // 另一窗口先 bump 了 updatedAt（消息没变）
  await jfetch("/api/store", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ mode: "merge", conversations: [{ id: cid, title: "S2", updatedAt: T2, messages: [{ role: "user", content: "msg-a" }] }] }) });
  await drainMock();
  // 本窗口拿的是旧快照（T1），但已追加 msg-b
  const staleSnap = { id: cid, title: "S", updatedAt: T1, messages: [{ role: "user", content: "msg-a" }, { role: "user", content: "msg-b" }] };
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: cid, conv: staleSnap, provider: { type: "openai", baseURL: MOCK, apiKey: "sk-x", models: [{ id: "mock-model" }] }, model: "mock-model" }) });
  check("过期快照生成启动", r.status === 200, `status=${r.status}`);
  sse = await consumeSSE(cid, cookie);
  check("过期快照生成完成", sse.last?.status === "done", sse.last?.status);
  const staleReqs = await (await fetch(MOCK + "/__requests")).json();
  const staleChat = staleReqs.find((x) => x.url.includes("chat/completions"));
  const sentTexts = staleChat ? JSON.parse(staleChat.body).messages.filter((m) => m.role === "user").map((m) => m.content) : [];
  check("过期快照的新消息未丢失（a+b 都进请求）", sentTexts.includes("msg-a") && sentTexts.includes("msg-b"), JSON.stringify(sentTexts));

  // ---------- 13. cc-switch 移植层：取模型 / 检测 / 参数整流 ----------
  console.log("== 13. cc-switch 移植层（/api/models、/api/probe、参数整流）==");

  // 取模型：走服务端候选列表（mock 提供 /v1/models）
  r = await jfetch("/api/models", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK, apiKey: "sk-x", type: "openai" }) });
  check("POST /api/models 取到模型列表", r.status === 200 && Array.isArray(r.data?.models) && r.data.models.length === 2, `status=${r.status} body=${JSON.stringify(r.data).slice(0, 160)}`);
  check("模型列表按 id 排序", r.data?.models?.[0]?.id === "mock-model", JSON.stringify(r.data?.models));

  // baseURL 带 /v1 后缀不应拼成 /v1/v1/models（cc-switch ends_with_version_segment）
  r = await jfetch("/api/models", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK + "/v1", apiKey: "sk-x", type: "openai" }) });
  check("baseURL 带 /v1 后缀仍能取到模型", r.status === 200 && r.data?.models?.length === 2, `status=${r.status} err=${r.data?.error}`);

  // 无访问码 → 401
  r = await jfetch("/api/models", { method: "POST", headers: JSONH, body: JSON.stringify({ baseURL: MOCK, apiKey: "sk-x" }) });
  check("/api/models 无访问码 → 401", r.status === 401, `status=${r.status}`);

  // SSRF 守卫：候选地址同样要过白名单
  r = await jfetch("/api/models", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: "http://169.254.169.254", apiKey: "sk-x", type: "openai" }) });
  check("/api/models 云元数据地址被拦截", r.status === 502 && /安全策略/.test(r.data?.error || ""), `status=${r.status} err=${r.data?.error}`);

  // 检测：连通性 + 档位形态 + 图片能力
  r = await jfetch("/api/probe", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK, type: "openai", name: "mock", model: "mock-model" }) });
  check("POST /api/probe 判定可达", r.status === 200 && r.data?.reach?.success === true, `status=${r.status} body=${JSON.stringify(r.data).slice(0, 200)}`);
  check("probe 返回档位映射表", !!r.data?.reasoning && typeof r.data.reasoning.supportsEffort === "boolean", JSON.stringify(r.data?.reasoning));
  check("未收录模型图片能力 fail-open（unknown）", r.data?.vision === "unknown", String(r.data?.vision));

  // 确认过的纯文本模型判为 unsupported
  r = await jfetch("/api/probe", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK, type: "openai", name: "mock", model: "qwen3-coder-plus" }) });
  check("纯文本名单内模型判为 unsupported", r.data?.vision === "unsupported", String(r.data?.vision));

  // 连不上的地址判为 failed（端口没人监听）
  r = await jfetch("/api/probe", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: "http://127.0.0.1:1", type: "openai", name: "dead", model: "x" }) });
  check("未授权的本机端口被拦截", r.status === 400);

  // OpenCode Zen：合法档位逐模型（目录数据来自 cc-switch 预设），低档向上钳到最近合法档
  r = await jfetch("/api/probe", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK + "/zen/go", type: "openai", name: "OpenCode Go", model: "deepseek-v4-pro" }) });
  check("zen 逐模型钳制：low→high、xhigh→max", r.data?.reasoning?.effortMap?.low === "high" && r.data?.reasoning?.effortMap?.xhigh === "max", JSON.stringify(r.data?.reasoning?.effortMap));
  r = await jfetch("/api/probe", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK + "/zen/go", type: "openai", name: "OpenCode Go", model: "kimi-k3" }) });
  check("zen 单档模型：所有档位都钳到 max", r.data?.reasoning?.effortMap?.low === "max" && r.data?.reasoning?.effortMap?.high === "max", JSON.stringify(r.data?.reasoning?.effortMap));
  r = await jfetch("/api/probe", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK + "/zen/go", type: "openai", name: "OpenCode Go", model: "unknown-model-xyz" }) });
  check("zen 无档位表 → 原值透传（fail-open）", r.data?.reasoning?.effortMap?.medium === "medium", JSON.stringify(r.data?.reasoning?.effortMap));

  // 参数整流：千问平台只认 enable_thinking，reasoning_effort 必须被翻译掉
  await drainMock();
  const qid = "qwen-" + uid();
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: qid, conv: { id: qid, title: "q", updatedAt: Date.now(), messages: [{ role: "user", content: "hi" }] }, provider: { type: "openai", name: "千问 · 阿里云", baseURL: MOCK, apiKey: "sk-x" }, model: "qwen3-max", effort: "high" }) });
  check("千问服务商生成启动", r.status === 200, `status=${r.status}`);
  sse = await consumeSSE(qid, cookie);
  check("千问服务商生成完成", sse.last?.status === "done", sse.last?.status);
  let sent = (await (await fetch(MOCK + "/__requests")).json()).find((x) => x.url.includes("chat/completions"));
  let sentBody = sent ? JSON.parse(sent.body) : {};
  check("千问：reasoning_effort 已被翻译掉", sentBody.reasoning_effort === undefined, JSON.stringify(sentBody).slice(0, 200));
  check("千问：改发 enable_thinking", sentBody.enable_thinking === true, JSON.stringify(sentBody).slice(0, 200));

  // 未知平台：档位原样透传（passthrough）
  await drainMock();
  const gid = "generic-" + uid();
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: gid, conv: { id: gid, title: "g", updatedAt: Date.now(), messages: [{ role: "user", content: "hi" }] }, provider: { type: "openai", name: "some-relay", baseURL: MOCK, apiKey: "sk-x" }, model: "mock-model", effort: "high" }) });
  sse = await consumeSSE(gid, cookie);
  check("未知平台生成完成", sse.last?.status === "done", sse.last?.status);
  sent = (await (await fetch(MOCK + "/__requests")).json()).find((x) => x.url.includes("chat/completions"));
  sentBody = sent ? JSON.parse(sent.body) : {};
  check("未知平台：reasoning_effort 原样透传", sentBody.reasoning_effort === "high", JSON.stringify(sentBody).slice(0, 200));
  check("不再凭空撑大 max_tokens", sentBody.max_tokens === undefined, String(sentBody.max_tokens));

  // ---------- 14. Codex 中转：Responses 协议 + 目录数据 ----------
  console.log("== 14. Codex 中转（Responses 协议 / 模型目录）==");

  // Responses 协议端到端：请求形态正确 + SSE 事件被正确解析
  await drainMock();
  const rid = "resp-" + uid();
  r = await jfetch("/api/gen", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ convId: rid, conv: { id: rid, title: "r", updatedAt: Date.now(), messages: [{ role: "user", content: "hi" }] }, provider: { type: "openai_responses", name: "some-codex-relay", baseURL: MOCK, apiKey: "sk-x" }, model: "gpt-5.6-sol", effort: "high", systemPrompt: "be brief" }) });
  check("Responses 供应商生成启动", r.status === 200, `status=${r.status}`);
  sse = await consumeSSE(rid, cookie);
  check("Responses 生成完成", sse.last?.status === "done", sse.last?.status);
  check("Responses output_text.delta 被拼成正文", (sse.last?.content || "").includes("Hello from responses mock."), JSON.stringify(sse.last?.content));
  check("Responses reasoning_summary 被当思考链", (sse.last?.reasoning || "").includes("thinking"), JSON.stringify(sse.last?.reasoning));
  check("Responses usage 被解析", sse.last?.usage?.prompt === 7 && sse.last?.usage?.completion === 4, JSON.stringify(sse.last?.usage));

  let sentResp = (await (await fetch(MOCK + "/__requests")).json()).find((x) => x.url.includes("/v1/responses"));
  let respBody = sentResp ? JSON.parse(sentResp.body) : {};
  check("Responses 打到 /v1/responses", !!sentResp, sentResp?.url);
  check("Responses 用 input 而非 messages", Array.isArray(respBody.input) && respBody.messages === undefined, JSON.stringify(Object.keys(respBody)));
  check("Responses system → instructions", respBody.instructions.includes("be brief"), String(respBody.instructions));
  check("Responses 档位写在 reasoning.effort", respBody.reasoning?.effort === "high" && respBody.reasoning_effort === undefined, JSON.stringify(respBody.reasoning));

  // 模型目录：cc-switch 预设自带的上下文窗口与合法档位
  r = await jfetch("/api/probe", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK + "/coding/v1", type: "openai_responses", name: "Kimi For Coding", model: "k3" }) });
  check("目录命中预设", r.data?.catalog?.preset === "Kimi For Coding", JSON.stringify(r.data?.catalog));
  check("目录带出上下文窗口", r.data?.catalog?.contextWindow === 1048576, String(r.data?.catalog?.contextWindow));
  check("目录带出合法档位", JSON.stringify(r.data?.catalog?.levels) === JSON.stringify(["low", "high", "max"]), JSON.stringify(r.data?.catalog?.levels));
  check("目录带出接口格式", r.data?.catalog?.apiFormat === "openai_responses", String(r.data?.catalog?.apiFormat));
  check("档位按目录钳制：medium→high", r.data?.reasoning?.effortMap?.medium === "high", JSON.stringify(r.data?.reasoning?.effortMap));

  // 预设显式声明的推理形态优先于按平台推断（SiliconFlow：推断说不吃 effort，预设说吃）
  r = await jfetch("/api/probe", { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify({ baseURL: MOCK + "/v1", type: "openai", name: "SiliconFlow", model: "deepseek-v3" }) });
  check("预设显式声明优先于推断", r.data?.reasoning?.supportsEffort === true && r.data?.reasoning?.thinkingParam === "enable_thinking", JSON.stringify(r.data?.reasoning));

  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  if (failures.length) process.exitCode = 1;
  if (failures.length) console.log("失败项：\n- " + failures.join("\n- "));
}

main().catch((e) => { console.error("测试脚本异常", e); process.exit(1); });
