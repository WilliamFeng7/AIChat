import { providerFetch } from "./outbound";
import { getServerSideConfig } from "@/app/config/server";
import {
  ANTHROPIC_BASE_URL,
  Anthropic,
  ApiPath,
  ServiceProvider,
  ModelProvider,
} from "@/app/constant";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "./auth";
import { isModelNotavailableInServer } from "@/app/utils/model";
import { cloudflareAIGatewayUrl } from "@/app/utils/cloudflare";
import { checkOverrideUrl, providerResponseHeaders } from "./safeurl";
import { normalizeAnthropicBody } from "./ccswitch/normalize";
import { readProviderName, sendWithRectify } from "./ccswitch/relay";

const ALLOWD_PATH = new Set([
  Anthropic.ChatPath,
  Anthropic.ChatPath1,
  "v1/models",
]);

export async function handle(
  req: NextRequest,
  { params }: { params: { path: string[] } },
) {
  console.log("[Anthropic Route] params ", params);

  if (req.method === "OPTIONS") {
    return NextResponse.json({ body: "OK" }, { status: 200 });
  }

  const subpath = params.path.join("/");

  if (!ALLOWD_PATH.has(subpath)) {
    console.log("[Anthropic Route] forbidden path ", subpath);
    return NextResponse.json(
      {
        error: true,
        msg: "you are not allowed to request " + subpath,
      },
      {
        status: 403,
      },
    );
  }

  const authResult = auth(req, ModelProvider.Claude);
  if (authResult.error) {
    return NextResponse.json(authResult, {
      status: authResult.status || 401,
    });
  }

  try {
    const response = await request(req);
    return response;
  } catch (e) {
    console.error("[Anthropic] ", e);
    return NextResponse.json({ error: "服务商请求失败" }, { status: 502 });
  }
}

const serverConfig = getServerSideConfig();

async function request(req: NextRequest) {
  const controller = new AbortController();

  let authHeaderName = "x-api-key";
  let authValue =
    req.headers.get(authHeaderName) ||
    req.headers.get("Authorization")?.replaceAll("Bearer ", "").trim() ||
    serverConfig.anthropicApiKey ||
    "";

  let path = `${req.nextUrl.pathname}`.replaceAll(ApiPath.Anthropic, "");

  const override = req.headers.get("x-override-base-url");
  const overrideErr = checkOverrideUrl(override);
  if (overrideErr) {
    return NextResponse.json({ error: true, message: overrideErr }, { status: 400 });
  }

  let baseUrl =
    override ||
    serverConfig.anthropicUrl ||
    serverConfig.baseUrl ||
    ANTHROPIC_BASE_URL;

  if (!baseUrl.startsWith("http")) {
    baseUrl = `https://${baseUrl}`;
  }

  if (baseUrl.endsWith("/")) {
    baseUrl = baseUrl.slice(0, -1);
  }

  // 接口地址自适应：用户填的地址可能带 /v1 后缀，而 path 自带版本前缀，裁掉避免拼出 /v1/v1
  baseUrl = baseUrl.replace(/\/v\d+(beta)?$/i, "");

  console.log("[Proxy] ", path);
  console.log("[Base Url]", baseUrl);

  const timeoutId = setTimeout(
    () => {
      controller.abort();
    },
    10 * 60 * 1000,
  );

  // try rebuild url, when using cloudflare ai gateway in server
  const fetchUrl = cloudflareAIGatewayUrl(`${baseUrl}${path}`);

  const fetchOptions: RequestInit = {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "anthropic-dangerous-direct-browser-access": "true",
      [authHeaderName]: authValue,
      "anthropic-version":
        req.headers.get("anthropic-version") ||
        serverConfig.anthropicApiVersion ||
        Anthropic.Vision,
    },
    method: req.method,
    body: req.body,
    redirect: "manual",
    // @ts-ignore
    duplex: "half",
    signal: controller.signal,
  };

  // 请求体整流（cc-switch 移植）：thinking 形态按模型族分流，adaptive / legacy 不能混发。
  // 需要缓冲请求体——整流和「报错后重写重试」都要求能重新序列化，流式 body 只能读一次。
  let jsonBody: any = null;
  if (req.method === "POST" && req.body) {
    try {
      const clonedBody = await req.text();
      fetchOptions.body = clonedBody;
      jsonBody = JSON.parse(clonedBody);

      // #1815 try to refuse some request to some models
      if (
        serverConfig.customModels &&
        isModelNotavailableInServer(
          serverConfig.customModels,
          jsonBody?.model as string,
          ServiceProvider.Anthropic as string,
        )
      ) {
        return NextResponse.json(
          {
            error: true,
            message: `you are not allowed to use ${jsonBody?.model} model`,
          },
          {
            status: 403,
          },
        );
      }

      normalizeAnthropicBody(jsonBody, {
        name: readProviderName(req),
        baseUrl,
      });
      fetchOptions.body = JSON.stringify(jsonBody);
    } catch (e) {
      console.error(`[Anthropic] body normalize`, e);
      jsonBody = null;
    }
  }

  // console.log("[Anthropic request]", fetchOptions.headers, req.method);
  try {
    const res = jsonBody
      ? await sendWithRectify(fetchUrl, fetchOptions, jsonBody, "anthropic")
      : await providerFetch(fetchUrl, fetchOptions);

    // console.log(
    //   "[Anthropic response]",
    //   res.status,
    //   "   ",
    //   res.headers,
    //   res.url,
    // );
    // to prevent browser prompt for credentials
    const newHeaders = providerResponseHeaders(res);
    // to disable nginx buffering
    newHeaders.set("X-Accel-Buffering", "no");

    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: newHeaders,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}
