import { NextRequest } from "next/server";
import { getServerSideConfig } from "../config/server";
import { checkOverrideUrl, sameProviderBase } from "./safeurl";
import { ACCESS_CODE_PREFIX, ModelProvider, ANTHROPIC_BASE_URL, GEMINI_BASE_URL, OPENAI_BASE_URL } from "../constant";

export function auth(req: NextRequest, modelProvider: ModelProvider) {
  const authToken = req.headers.get("Authorization") ?? "";

  // check if it is openai api key or user token
  const nativeKey = modelProvider === ModelProvider.GeminiPro ? req.headers.get("x-goog-api-key") : modelProvider === ModelProvider.Claude ? req.headers.get("x-api-key") : "";
  const token = (nativeKey || authToken).replace(/^Bearer\s+/i, "").trim();
  const apiKey = token.startsWith(ACCESS_CODE_PREFIX) ? "" : token;

  const serverConfig = getServerSideConfig();
  // Account authentication happens at both route entry points. Site access codes
  // are registration credentials and must never be sent to a provider.
  if (apiKey) req.headers.set("Authorization", "Bearer " + apiKey);
  else req.headers.delete("Authorization");

  if (apiKey && [ModelProvider.Ernie, ModelProvider.Hunyuan].includes(modelProvider)) {
    return { error: true, msg: "此服务商使用站点签名凭据", status: 400 };
  }
  if (serverConfig.hideUserApiKey && !!apiKey) {
    return {
      error: true,
      msg: "you are not allowed to access with your own api key",
    };
  }

  const override = req.headers.get("x-override-base-url");
  if (!apiKey && override) {
    const unsafe = checkOverrideUrl(override);
    if (unsafe) return { error: true, msg: unsafe, status: 400 };
    const expected = modelProvider === ModelProvider.Claude
      ? serverConfig.anthropicUrl || serverConfig.baseUrl || ANTHROPIC_BASE_URL
      : modelProvider === ModelProvider.GeminiPro
        ? serverConfig.googleUrl || GEMINI_BASE_URL
        : req.nextUrl.pathname.startsWith("/api/azure/") ? serverConfig.azureUrl || "" : serverConfig.baseUrl || OPENAI_BASE_URL;
    if (!sameProviderBase(override, expected)) return { error: true, msg: "自定义服务商需要单独填写 API Key", status: 401 };
  }

  if (apiKey && !override) {
    const canonical = modelProvider === ModelProvider.Claude ? ANTHROPIC_BASE_URL
      : modelProvider === ModelProvider.GeminiPro ? GEMINI_BASE_URL
      : modelProvider === ModelProvider.GPT && !req.nextUrl.pathname.startsWith("/api/azure/") ? OPENAI_BASE_URL : "";
    if (canonical) req.headers.set("x-override-base-url", canonical);
  }
  // Site-funded requests resolve their credentials independently of the incoming headers.
  if (!apiKey) {
    let systemApiKey: string | undefined;

    switch (modelProvider) {
      case ModelProvider.Stability:
        systemApiKey = serverConfig.stabilityApiKey;
        break;
      case ModelProvider.GeminiPro:
        systemApiKey = serverConfig.googleApiKey;
        break;
      case ModelProvider.Claude:
        systemApiKey = serverConfig.anthropicApiKey;
        break;
      case ModelProvider.Doubao:
        systemApiKey = serverConfig.bytedanceApiKey;
        break;
      case ModelProvider.Hunyuan:
        if (!serverConfig.tencentSecretId || !serverConfig.tencentSecretKey) return { error: true, msg: "服务商凭据尚未配置", status: 503 };
        return { error: false };
      case ModelProvider.Ernie:
        systemApiKey = serverConfig.baiduApiKey;
        break;
      case ModelProvider.Qwen:
        systemApiKey = serverConfig.alibabaApiKey;
        break;
      case ModelProvider.Moonshot:
        systemApiKey = serverConfig.moonshotApiKey;
        break;
      case ModelProvider.Iflytek:
        if (serverConfig.iflytekApiKey && serverConfig.iflytekApiSecret) systemApiKey = serverConfig.iflytekApiKey + ":" + serverConfig.iflytekApiSecret;
        break;
      case ModelProvider.DeepSeek:
        systemApiKey = serverConfig.deepseekApiKey;
        break;
      case ModelProvider.XAI:
        systemApiKey = serverConfig.xaiApiKey;
        break;
      case ModelProvider.ChatGLM:
        systemApiKey = serverConfig.chatglmApiKey;
        break;
      case ModelProvider.SiliconFlow:
        systemApiKey = serverConfig.siliconFlowApiKey;
        break;
      case ModelProvider["302.AI"]:
        systemApiKey = serverConfig.ai302ApiKey;
        break;
      case ModelProvider.GPT:
        if (req.nextUrl.pathname.startsWith("/api/azure/")) {
          systemApiKey = serverConfig.azureApiKey;
        } else {
          systemApiKey = serverConfig.apiKey;
        }
    }

    if (systemApiKey) {
      console.log("[Auth] use system api key");
      req.headers.set("Authorization", `Bearer ${systemApiKey}`);
    } else {
      return { error: true, msg: "服务商凭据尚未配置", status: 503 };
    }
  } else {
    console.log("[Auth] use user api key");
  }

  return {
    error: false,
  };
}
