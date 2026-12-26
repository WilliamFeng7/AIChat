import assert from "node:assert/strict";
export async function testSession(base, code, username) {
  const res = await fetch(base + "/api/account", {
    method: "POST", headers: { "Content-Type":"application/json", Authorization:"Bearer nk-" + code },
    body: JSON.stringify({ action:"register", username, password:"test-only-password" }),
  });
  assert.equal(res.status, 200);
  const { account } = await res.json();
  return { cookie: res.headers.getSetCookie().map(v => v.split(";")[0]).join("; "), "X-AIChat-Scope":account.id };
}
