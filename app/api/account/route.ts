import { withAuthCookie } from "../access";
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
    body = await req.json();
  } catch {
    return errorResponse("请求体必须是 JSON", 400);
  }
  const response = await changeAccount(req, body);
  return response.ok ? withAuthCookie(response, req) : response;
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
