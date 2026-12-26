import { NextResponse } from "next/server";
import { requireAccount } from "../accounts";
import { queryWeb } from "../web-research";
import { requestJson } from "../limits";

// Compatibility entry for existing clients. New conversations call search on the server.
export async function POST(req: Request) {
  const account = await requireAccount(req);
  if (account instanceof Response) return account;
  if (!process.env.TAVILY_API_KEY) return NextResponse.json({error:"搜索服务尚未配置"},{status:500});
  const body = await requestJson(req,4096).catch(()=>null);
  if(typeof body?.query!=="string"||!body.query.trim())return NextResponse.json({error:"请填写搜索词"},{status:400});
  try {const results=await queryWeb(body.query,req.signal);return NextResponse.json({query:body.query.slice(0,128),results},{headers:{"Cache-Control":"private, no-store"}});}
  catch {return NextResponse.json({error:"搜索服务暂时不可用"},{status:502});}
}
export const runtime="nodejs";
export const dynamic="force-dynamic";
