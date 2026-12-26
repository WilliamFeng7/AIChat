// Run against dev-tests/run.sh's isolated application and mock provider.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.TEST_BASE;
if (!base || !process.env.TEST_DATA_DIR) throw new Error("需要临时测试站点");
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
const capture = async (page, name) => {
  if (process.env.UI_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.UI_SCREENSHOT_DIR,name + ".png")});
};
try {
  const ctx = await browser.newContext({viewport:{width:1360,height:850}, colorScheme:"light"});
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", err => errors.push(err.message));
  await page.goto(base + "/chat");
  await page.getByRole("heading",{name:"登录账号"}).waitFor();
  await capture(page,"login-desktop");
  await page.getByRole("button",{name:"创建账号"}).click();
  await page.getByLabel("用户名").fill("界面回归");
  await page.getByLabel("密码",{exact:true}).fill("fixture-ui-password");
  await page.getByLabel("注册邀请码").fill(process.env.TEST_CODE);
  await page.getByRole("button",{name:"创建账号",exact:true}).click();
  await page.waitForURL("**/chat");
  await page.getByRole("button",{name:/界面回归/}).waitFor();
  await page.locator("#boot-loading").waitFor({state:"hidden"});
  await capture(page,"chat-desktop");
  await page.getByRole("button",{name:/界面回归/}).click();
  await page.getByRole("button",{name:"退出登录"}).click();
  await page.getByRole("heading",{name:"登录账号"}).waitFor();
  await page.getByLabel("用户名").fill("界面回归");
  await page.getByLabel("密码",{exact:true}).fill("fixture-ui-password");
  await page.getByRole("button",{name:"登录",exact:true}).click();
  await page.waitForURL("**/chat"); await ctx.close();
  const phone = await browser.newContext({viewport:{width:375,height:812},colorScheme:"dark",reducedMotion:"reduce"});
  const mobile = await phone.newPage(); mobile.on("pageerror",err => errors.push(err.message));
  await mobile.goto(base);
  await mobile.getByRole("heading",{name:"登录账号"}).waitFor();
  await capture(mobile,"login-mobile-dark");
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mobile.setViewportSize({width:812,height:375});
  await mobile.evaluate(() => document.documentElement.style.fontSize = "175%");
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mobile.setViewportSize({width:375,height:812});
  await mobile.getByRole("button",{name:"试用 3 轮对话"}).click();
  for (const [turn, remaining] of [["第一轮",2],["LESSON-TEST SEARCH",1],["最后一个问题",0]]) {
    if (remaining === 1) await mobile.evaluate(() => {
      document.addEventListener("submit", () => { window.pendingTrialRow = document.querySelector("#turns .trial-pending"); }, {once:true});
    });
    await mobile.getByRole("textbox",{name:"试用消息"}).fill(turn);
    await mobile.getByRole("button",{name:"发送",exact:true}).click();
    await mobile.getByText("剩余 " + remaining + " 轮",{exact:true}).waitFor();
    if (remaining === 1) {
      assert.ok(await mobile.evaluate(() => window.pendingTrialRow && window.pendingTrialRow === document.querySelector("#turns [data-turn]:last-child")));
      await mobile.locator("#turns .teaching-figure").waitFor();
      await mobile.locator("#turns .web-activity summary").click();
      await mobile.getByRole("link",{name:"课程资料"}).waitFor();
      await mobile.reload();
      await mobile.locator("#turns .teaching-figure").waitFor();
    }
    if (remaining === 2) { await mobile.reload(); await mobile.getByText("Mock reply 1",{exact:true}).waitFor(); }
  }
  await mobile.getByRole("link",{name:"登录继续"}).waitFor();
  await capture(mobile,"trial-mobile");
  assert.deepEqual(errors,[]);
  console.log("  PASS  login first, registration, logout, login, mobile layout and three multi-turn replies");
} finally { await browser.close(); }
