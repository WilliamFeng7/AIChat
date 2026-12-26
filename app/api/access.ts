import { NextResponse } from "next/server";
import { getServerSideConfig } from "../config/server";
import md5 from "spark-md5";
import { ACCESS_CODE_PREFIX } from "../constant";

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
  return Boolean(code && serverConfig.codes.has(md5.hash(code).trim()));
}

export function accessDenied() {
  return NextResponse.json(
    { error: "创建账号需要正确的注册邀请码", needCode: true },
    { status: 401 },
  );
}
