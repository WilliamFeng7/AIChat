import { NextResponse } from "next/server";
import { requestJson, DataLimitError } from "../limits";
import { accountResponse, changeAccount, errorResponse, identity, isSameSiteWrite } from "../accounts";

export async function GET(req: Request) {
  const { account, expired } = await identity(req);
  return accountResponse(req, account, expired ? "" : undefined);
}

export async function POST(req: Request) {
  if (!isSameSiteWrite(req)) return errorResponse("请求来源无效", 403);
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return errorResponse("请求体必须是 JSON", 415);
  }
  let body: unknown;
  try {
    body = await requestJson(req, 16384);
  } catch (err) {
    if (err instanceof DataLimitError) return NextResponse.json({ error: err.message }, { status: 413 });
    return errorResponse("请求体必须是 JSON", 400);
  }
  return changeAccount(req, body);
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
