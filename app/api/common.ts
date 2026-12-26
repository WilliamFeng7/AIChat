import { providerFetch } from "./outbound";
import { NextRequest, NextResponse } from "next/server";
import { getServerSideConfig } from "../config/server";
import { OPENAI_BASE_URL, ServiceProvider } from "../constant";
import { cloudflareAIGatewayUrl } from "../utils/cloudflare";
import { getModelProvider, isModelNotavailableInServer } from "../utils/model";
import { checkOverrideUrl, providerResponseHeaders } from "./safeurl";
import { normalizeOpenAIBody, normalizeResponsesBody } from "./ccswitch/normalize";
import { readProviderName, sendWithRectify } from "./ccswitch/relay";

const serverConfig = getServerSideConfig();

export async function requestOpenai(req: NextRequest) {
  const controller = new AbortController();

  const isAzure = req.nextUrl.pathname.startsWith("/api/azure/");

  var authValue,
    authHeaderName = "";
  if (isAzure) {
    authValue =
      req.headers
        .get("Authorization")
        ?.trim()
        .replaceAll("Bearer ", "")
        .trim() ?? "";

    authHeaderName = "api-key";
  } else {
    authValue = req.headers.get("Authorization") ?? "";
    authHeaderName = "Authorization";
  }

  let path = `${req.nextUrl.pathname}`.replaceAll("/api/openai/", "");

  // 客户端可控的代理目标先过安全校验（服务端配置的 baseUrl 不在此列）
  const override = req.headers.get("x-override-base-url");
  const overrideErr = checkOverrideUrl(override);
  if (overrideErr) {
    return NextResponse.json({ error: true, message: overrideErr }, { status: 400 });
  }

  let baseUrl =
    override ||
    (isAzure ? serverConfig.azureUrl : serverConfig.baseUrl) ||
    OPENAI_BASE_URL;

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

  if (isAzure) {
    const azureApiVersion =
      req?.nextUrl?.searchParams?.get("api-version") ||
      serverConfig.azureApiVersion;
    baseUrl = baseUrl.split("/deployments").shift() as string;
    path = `${req.nextUrl.pathname.replaceAll(
      "/api/azure/",
      "",
    )}?api-version=${azureApiVersion}`;

    // Forward compatibility:
    // if display_name(deployment_name) not set, and '{deploy-id}' in AZURE_URL
    // then using default '{deploy-id}'
    if (serverConfig.customModels && serverConfig.azureUrl) {
      const modelName = path.split("/")[1];
      let realDeployName = "";
      serverConfig.customModels
        .split(",")
        .filter((v) => !!v && !v.startsWith("-") && v.includes(modelName))
        .forEach((m) => {
          const [fullName, displayName] = m.split("=");
          const [_, providerName] = getModelProvider(fullName);
          if (providerName === "azure" && !displayName) {
            const [_, deployId] = (serverConfig?.azureUrl ?? "").split(
              "deployments/",
            );
            if (deployId) {
              realDeployName = deployId;
            }
          }
        });
      if (realDeployName) {
        console.log("[Replace with DeployId", realDeployName);
        path = path.replaceAll(modelName, realDeployName);
      }
    }
  }

  const fetchUrl = cloudflareAIGatewayUrl(`${baseUrl}/${path}`);
  console.log("fetchUrl", fetchUrl);
  const fetchOptions: RequestInit = {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      [authHeaderName]: authValue,
      ...(serverConfig.openaiOrgId && {
        "OpenAI-Organization": serverConfig.openaiOrgId,
      }),
    },
    method: req.method,
    body: req.body,
    // to fix #2485: https://stackoverflow.com/questions/55920957/cloudflare-worker-typeerror-one-time-use-body
    redirect: "manual",
    // @ts-ignore
    duplex: "half",
    signal: controller.signal,
  };

  // 请求体整流（cc-switch 移植）：reasoning_effort 不是通用参数——千问走 enable_thinking、
  // Kimi/GLM 走 thinking、OpenRouter 走 reasoning.effort、OpenCode Zen 走逐模型钳制的
  // reasoning_effort。这里按「平台 × 模型」翻译成该上游真正认的形态。
  // 需要缓冲请求体：整流和「报错后重写重试」都要求能重新序列化。
  let jsonBody: any = null;
  if (req.method === "POST" && req.body) {
    try {
      const clonedBody = await req.text();
      fetchOptions.body = clonedBody;
      jsonBody = JSON.parse(clonedBody);

      // #1815 try to refuse gpt4 request
      if (
        serverConfig.customModels &&
        isModelNotavailableInServer(
          serverConfig.customModels,
          jsonBody?.model as string,
          [
            ServiceProvider.OpenAI,
            ServiceProvider.Azure,
            jsonBody?.model as string, // support provider-unspecified model
          ],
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

      if (!isAzure) {
        const identity = { name: readProviderName(req), baseUrl };
        // /v1/responses 与 /v1/chat/completions 是两套完全不同的请求形态
        if (path.includes("responses")) normalizeResponsesBody(jsonBody, identity);
        else normalizeOpenAIBody(jsonBody, identity);
      }
      fetchOptions.body = JSON.stringify(jsonBody);
    } catch (e) {
      console.error("[OpenAI] body normalize", e);
      jsonBody = null;
    }
  }

  try {
    const res = jsonBody
      ? await sendWithRectify(fetchUrl, fetchOptions, jsonBody, "openai")
      : await providerFetch(fetchUrl, fetchOptions);

    // Extract the OpenAI-Organization header from the response
    const openaiOrganizationHeader = res.headers.get("OpenAI-Organization");

    // Check if serverConfig.openaiOrgId is defined and not an empty string
    if (serverConfig.openaiOrgId && serverConfig.openaiOrgId.trim() !== "") {
      // If openaiOrganizationHeader is present, log it; otherwise, log that the header is not present
      console.log("[Org ID]", openaiOrganizationHeader);
    } else {
      console.log("[Org ID] is not set up.");
    }

    // to prevent browser prompt for credentials
    const newHeaders = providerResponseHeaders(res);
    // to disable nginx buffering
    newHeaders.set("X-Accel-Buffering", "no");

    // Conditionally delete the OpenAI-Organization header from the response if [Org ID] is undefined or empty (not setup in ENV)
    // Also, this is to prevent the header from being sent to the client
    if (!serverConfig.openaiOrgId || serverConfig.openaiOrgId.trim() === "") {
      newHeaders.delete("OpenAI-Organization");
    }

    // The latest version of the OpenAI API forced the content-encoding to be "br" in json response
    // So if the streaming is disabled, we need to remove the content-encoding header
    // Because Vercel uses gzip to compress the response, if we don't remove the content-encoding header
    // The browser will try to decode the response with brotli and fail
    newHeaders.delete("content-encoding");

    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: newHeaders,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}
