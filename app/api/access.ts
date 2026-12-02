import { NextResponse } from "next/server";
import { getServerSideConfig } from "../config/server";
import md5 from "spark-md5";
import { ACCESS_CODE_PREFIX } from "../constant";

/**
 * 自建路由（/api/gen、/api/store、/api/search）的访问码校验。
 * NextChat 自带 auth 只保护 [provider]/[...path] 代理路由，这里补齐其余入口。
 * 校验顺序：Authorization: Bearer nk-<code>（或裸 code）→ cookie cgpt_auth（存 md5 值）。
 * cookie 是给 EventSource 用的——它不能带自定义 header，GET /api/gen 快照流靠它通过。
 */

const COOKIE_NAME = "cgpt_auth";

export function readCookie(req: Request, name: string): string {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      try { return decodeURIComponent(rest.join("=")); } catch { return ""; }
    }
  }
  return "";
}

function extractCode(req: Request): string {
  let token = (req.headers.get("Authorization") ?? "")
    .trim()
    .replace(/^Bearer\s+/i, "")
    .trim();
  if (token.startsWith(ACCESS_CODE_PREFIX)) {
    token = token.slice(ACCESS_CODE_PREFIX.length);
  }
  return token;
}

/** true = 放行；false = 拒绝（路由里配 accessDenied() 返回 401） */
export function checkAccess(req: Request): boolean {
  const serverConfig = getServerSideConfig();
  if (!serverConfig.needCode) return true;

  const code = extractCode(req);
  if (code && serverConfig.codes.has(md5.hash(code).trim())) return true;

  // EventSource 等无法带 header 的场景：md5 后的 code 存 cookie 兜底
  const cookieHash = readCookie(req, COOKIE_NAME);
  if (cookieHash && serverConfig.codes.has(cookieHash)) return true;

  return false;
}

export function accessDenied() {
  return NextResponse.json(
    { error: "需要访问码：请在右上角「设置 → 通用 → 访问码」里填写", needCode: true },
    { status: 401 },
  );
}

/** header 校验通过的响应顺手种下 cookie，之后 EventSource 自动凭 cookie 通过 */
export function withAuthCookie<T extends NextResponse>(res: T, req: Request): T {
  const serverConfig = getServerSideConfig();
  if (!serverConfig.needCode) return res;
  const code = extractCode(req);
  if (code && serverConfig.codes.has(md5.hash(code).trim())) {
    res.cookies.set(COOKIE_NAME, md5.hash(code).trim(), {
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
      sameSite: "lax",
      secure: new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https",
      httpOnly: true,
    });
  }
  return res;
}
