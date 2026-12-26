import { testSession } from "./session.mjs";
// 并发压力测试：验证 store.json 写锁在高并发下不丢数据
const BASE = process.env.TEST_BASE || "http://127.0.0.1:3199";
const CODE = process.env.TEST_CODE || "test-access-code";
const AUTH = await testSession(BASE, CODE, "并发回归");
const JSONH = { "Content-Type": "application/json" };
const uid = () => Math.random().toString(36).slice(2, 10);
const jpost = (p, b) => fetch(BASE + p, { method: "POST", headers: { ...JSONH, ...AUTH }, body: JSON.stringify(b), signal: AbortSignal.timeout(30000) }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
const jget = (p) => fetch(BASE + p, { headers: AUTH, signal: AbortSignal.timeout(30000) }).then(async (r) => r.json());

(async () => {
  let ok = true;
  // N 路并发 merge：模拟多窗口/多设备同时推送
  for (const N of [10, 20, 30]) {
    const convs = Array.from({ length: N }, (_, i) => ({
      id: `stress-${N}-${i}-` + uid(), title: "T" + i, updatedAt: Date.now(),
      messages: [{ role: "user", content: "s" + i }],
    }));
    const rs = await Promise.all(convs.map((c) => jpost("/api/store", { mode: "merge", conversations: [c] })));
    const bad = rs.filter((r) => r.status !== 200).length;
    const store = await jget("/api/store?light=1");
    const lost = convs.filter((c) => !store.conversations.some((x) => x.id === c.id)).length;
    const pass = bad === 0 && lost === 0;
    ok = ok && pass;
    console.log(`${N} 路并发 merge → 非200响应: ${bad}, 丢失会话: ${lost}`, pass ? "PASS" : "FAIL");
  }
  console.log(ok ? "\n压力测试全部通过" : "\n压力测试存在失败");
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
