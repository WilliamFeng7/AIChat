import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { testSession } from "./session.mjs";
const base = process.env.TEST_BASE;
const post = (route, body, headers = {}) => fetch(base + route, {
  method: "POST", headers: { "Content-Type":"application/json", ...headers }, body: JSON.stringify(body),
});
const start = await post("/api/trial", {action:"start"});
assert.equal(start.status, 200);
assert.equal((await start.json()).remaining, 3);
const cookie = start.headers.getSetCookie()[0].split(";")[0], guest = {cookie};
const send = message => ({action:"send", id:randomUUID(), message});
for (const path of ["/api/store","/api/gen?active=1","/api/openai/v1/models","/api/tencent"]) {
  assert.equal((await fetch(base + path, {headers:guest})).status, 401, path);
}
for (const path of ["/api/models","/api/probe","/api/search","/api/balance"]) assert.equal((await post(path, {}, guest)).status, 401, path);
assert.equal((await post("/api/trial", send("FAILTEST"), guest)).status, 502);
const status = async () => (await fetch(base + "/api/trial", {headers:guest})).json();
assert.equal((await status()).remaining, 3);
const first = send("第一轮");
const firstResponses = await Promise.all([post("/api/trial",first,guest),post("/api/trial",first,guest)]);
assert.equal(firstResponses.filter(r => r.ok).length >= 1, true);
assert.equal((await (await post("/api/trial",first,guest)).json()).remaining, 2);
assert.equal((await (await post("/api/trial",{action:"start"},guest)).json()).remaining, 2);
const second = await (await post("/api/trial",send("继续"),guest)).json();
assert.equal(second.turns[1].answer, "Mock reply 3");
const last = await Promise.all([post("/api/trial",send("最后一轮"),guest),post("/api/trial",send("另一个标签页"),guest)]);
assert.equal(last.filter(r => r.ok).length, 1);
assert.equal((await post("/api/trial", send("第四轮"), guest)).status, 429);
assert.deepEqual([(await status()).remaining, (await status()).turns.length], [0,3]);
const newGuest = await (await post("/api/trial", {action:"start"})).json();
assert.deepEqual([newGuest.remaining, newGuest.turns.length], [3,0]);
console.log("  PASS  trial isolation, history, refund, retry, concurrent last turn, reload and fresh browser");
const owner = await testSession(base, process.env.TEST_CODE, "余额测试");
const stranger = await testSession(base, process.env.TEST_CODE, "另一账号");
await post("/api/store",{mode:"merge",providers:[{id:"relay",type:"openai",baseURL:process.env.TEST_MOCK + "/v1",apiKey:"fixture-balance-key",balanceFormat:"sub2api"}]},owner);
const result = await post("/api/balance",{providerId:"relay"},owner);
assert.equal(result.status,200);
const data = await result.json();
assert.deepEqual([data.rows[0].remaining,data.rows[0].used,data.rows[0].total,data.rows[0].unit],[12.5,7.5,20,"USD"]);
assert.equal(JSON.stringify(data).includes("fixture-balance-key"),false);
assert.equal((await post("/api/balance",{providerId:"relay"},stranger)).status,404);
assert.equal((await post("/api/balance",{providerId:"server"},owner)).status,400);
console.log("  PASS  saved-provider balance, currency, owner isolation and hosted-key isolation");


const { default: ts } = await import("typescript");
const { readFile } = await import("node:fs/promises");
const adapters = await readFile(new URL("../app/api/ccswitch/usage.ts",import.meta.url),"utf8");
const { outputText } = ts.transpileModule(adapters,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}});
const { balanceEndpoint,parseBalance } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
for (const [url,body,expected] of [
  ["https://api.deepseek.com/v1",{balance_infos:[{currency:"CNY",total_balance:"0"},{currency:"USD",total_balance:"4.20"}]},[[0,"CNY"],[4.2,"USD"]]],
  ["https://api.stepfun.com",{balance:"5.30"},[[5.3,"CNY"]]],
  ["https://api.siliconflow.com",{data:{totalBalance:"9"}},[[9,"USD"]]],
  ["https://openrouter.ai/api/v1",{data:{total_credits:12,total_usage:3.25}},[[8.75,"USD"]]],
  ["https://api.novita.ai",{availableBalance:16000},[[1.6,"USD"]]],
  ["https://api.xiaomimimo.com",{balance_infos:[{total_available:12,frozen_balance:2,currency:"CNY"}]},[[10,"CNY"]]],
  ["https://api.kimi.ai/coding",{usages:{limit_7d:{used_ratio:0.25}}},[[75,"%"]]],
]) {
  assert.deepEqual(parseBalance(balanceEndpoint(url),body).map(r => [r.remaining,r.unit]),expected,url);
}
assert.deepEqual(parseBalance(balanceEndpoint("https://openrouter.ai"),{data:{total_usage:0}}),[]);
assert.equal(balanceEndpoint("https://example.org/api.deepseek.com"),undefined);
assert.equal(balanceEndpoint("https://api.kimi.ai/coding").url,"https://api.kimi.ai/coding/v1/usages");
assert.equal(parseBalance(balanceEndpoint("https://example.org/v1","sub2api"),{remaining:-1})[0].unlimited,true);
console.log("  PASS  six official balance formats, regional Kimi quota and relay unlimited plan");

const { writeFile } = await import("node:fs/promises");
const { join, basename } = await import("node:path");
assert.ok(basename(process.env.TEST_DATA_DIR).startsWith("aichat-test."));
const managedKey = "mock-private-provider-key", ref = "managed-fixture";
await writeFile(join(process.env.TEST_DATA_DIR, "managed-providers.json"), JSON.stringify({
  providers: [{ id:ref, name:"Fixture", type:"openai", apiKey:managedKey, baseURL:process.env.TEST_MOCK,
    accounts:[owner["X-AIChat-Scope"]], models:[{id:"mock-model",enabled:true}], defaultModel:"mock-model", balanceFormat:"sub2api" }],
  trial:{providerId:ref,model:"mock-model"},
}),{mode:0o600});
const readStore = headers => fetch(base+"/api/store?light=1",{headers}).then(r=>r.json());
const metadata = await readStore(owner);
assert.equal(metadata.providers.find(p=>p.id===ref).apiKey,"");
assert.equal(JSON.stringify(metadata).includes(managedKey),false);
assert.equal((await readStore(stranger)).providers?.some(p=>p.id===ref) || false,false);
assert.equal((await post("/api/models",{providerId:ref},stranger)).status,403);
assert.equal((await post("/api/models",{providerId:ref},owner)).status,200);
assert.equal((await post("/api/balance",{providerId:ref},owner)).status,200);
assert.equal((await post("/api/balance",{providerId:ref},stranger)).status,404);
const relay = await post("/api/openai/v1/chat/completions", {model:"mock-model",stream:false,messages:[{role:"user",content:"test"}]}, {...owner,"x-aichat-provider":ref});
assert.equal(relay.status,200);
assert.ok((await (await fetch(process.env.TEST_MOCK+"/__requests")).json()).some(r=>r.auth==="Bearer "+managedKey && r.url.includes("chat/completions")));
console.log("  PASS  server-held provider metadata, model/balance access and credential-bound relay");
