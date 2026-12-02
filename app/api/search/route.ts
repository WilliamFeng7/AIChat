import { NextResponse } from "next/server";
import { checkAccess, accessDenied } from "../access";

/**
 * 联网搜索（Tavily）
 * Key 只放在服务端环境变量 TAVILY_API_KEY，不下发到前端。
 * POST { query } → { query, results: [{ title, url, content }] }
 */
const TAVILY_API_KEY = process.env.TAVILY_API_KEY || "";

export async function POST(req: Request) {
  if (!checkAccess(req)) return accessDenied();
  if (!TAVILY_API_KEY) {
    return NextResponse.json({ error: "服务器未配置 TAVILY_API_KEY" }, { status: 500 });
  }
  let query = "";
  try {
    query = String((await req.json())?.query || "").trim();
  } catch {}
  if (!query) {
    return NextResponse.json({ error: "query 不能为空" }, { status: 400 });
  }

  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: TAVILY_API_KEY,
        query,
        max_results: 6,
        search_depth: "advanced", // 深度检索：更准但稍慢，超时放宽到 20s
        include_answer: true,     // Tavily 综合摘要，给模型做参考
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const text = await res.text();
      return NextResponse.json(
        { error: `Tavily 请求失败（HTTP ${res.status}）: ${text.slice(0, 200)}` },
        { status: 502 },
      );
    }
    const data = await res.json();
    const results = (data.results || []).slice(0, 6).map((r: any) => ({
      title: String(r.title || ""),
      url: String(r.url || ""),
      content: String(r.content || "").slice(0, 800),
    }));
    return NextResponse.json({
      query,
      answer: typeof data.answer === "string" ? data.answer.slice(0, 1200) : "",
      results,
    });
  } catch (e) {
    return NextResponse.json({ error: `搜索请求异常: ${String(e).slice(0, 200)}` }, { status: 502 });
  }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
