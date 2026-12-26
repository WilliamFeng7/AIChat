import { accountProvider, managedId } from "../../managed-providers";
import { requireAccount } from "../../accounts";
import { ApiPath } from "@/app/constant";
import { NextRequest } from "next/server";
import { handle as openaiHandler } from "../../openai";
import { handle as azureHandler } from "../../azure";
import { handle as googleHandler } from "../../google";
import { handle as anthropicHandler } from "../../anthropic";
import { handle as baiduHandler } from "../../baidu";
import { handle as bytedanceHandler } from "../../bytedance";
import { handle as alibabaHandler } from "../../alibaba";
import { handle as moonshotHandler } from "../../moonshot";
import { handle as stabilityHandler } from "../../stability";
import { handle as iflytekHandler } from "../../iflytek";
import { handle as deepseekHandler } from "../../deepseek";
import { handle as siliconflowHandler } from "../../siliconflow";
import { handle as xaiHandler } from "../../xai";
import { handle as chatglmHandler } from "../../glm";
import { handle as ai302Handler } from "../../302ai";

// Site-funded credentials are limited to the operations exposed by the chat client.
function hostedOperation(method: string, route: string) {
  if (method === "GET") return /^(?:v[0-9]+(?:beta)?\/)?models(?:\/[\w.-]+)?$/.test(route);
  if (method !== "POST") return false;
  return /^(?:(?:api\/)?v[0-9]+\/)?(?:chat\/completions|responses|audio\/speech|images\/generations|messages(?:\/count_tokens)?|complete)$/.test(route)
    || /^v1beta\/models\/[\w.-]+:(?:generateContent|streamGenerateContent|countTokens)$/.test(route)
    || /^deployments\/[\w.-]+\/(?:chat\/completions|images\/generations)$/.test(route)
    || /^rpc\/2\.0\/ai_custom\/v1\/wenxinworkshop\/chat\/[\w.-]+$/.test(route)
    || /^api\/paas\/v4\/chat\/completions$/.test(route)
    || /^v1\/services\/aigc\/(?:text|multimodal)-generation\/generation$/.test(route)
    || /^v1\/generation\/[\w.-]+\/(?:text-to-image|image-to-image)$/.test(route)
    || /^v2beta\/stable-image\/generate\/(?:core|sd3|ultra)$/.test(route);
}

async function handle(
  req: NextRequest,
  context: { params: Promise<{ provider: string; path: string[] }> },
) {
  const account = await requireAccount(req);
  if (account instanceof Response) return account;
  const params = await context.params;
  const managedRef = req.headers.get("x-aichat-provider");
  if (managedId(managedRef)) {
    const provider = await accountProvider(account.id, managedRef);
    const route = params.path.join("/");
    if (!provider || params.provider !== "openai" || !["v1/chat/completions","v1/models"].includes(route)) {
      return Response.json({ error: "未授权使用此服务商操作" }, { status: 403 });
    }
    req.headers.set("Authorization", "Bearer " + provider.apiKey);
    req.headers.set("x-override-base-url", provider.baseURL);
  }
  const hasUserKey = /^Bearer (?!nk-)\S+/i.test(req.headers.get("authorization") || "");
  if (!hasUserKey && !hostedOperation(req.method, params.path.join("/"))) {
    return Response.json({ error: "站点密钥仅支持聊天和模型接口" }, { status: 403 });
  }
  const apiPath = `/api/${params.provider}`;
  console.log(`[${params.provider} Route] params `, params);
  switch (apiPath) {
    case ApiPath.Azure:
      return azureHandler(req, { params });
    case ApiPath.Google:
      return googleHandler(req, { params });
    case ApiPath.Anthropic:
      return anthropicHandler(req, { params });
    case ApiPath.Baidu:
      return baiduHandler(req, { params });
    case ApiPath.ByteDance:
      return bytedanceHandler(req, { params });
    case ApiPath.Alibaba:
      return alibabaHandler(req, { params });
    // case ApiPath.Tencent: using "/api/tencent"
    case ApiPath.Moonshot:
      return moonshotHandler(req, { params });
    case ApiPath.Stability:
      return stabilityHandler(req, { params });
    case ApiPath.Iflytek:
      return iflytekHandler(req, { params });
    case ApiPath.DeepSeek:
      return deepseekHandler(req, { params });
    case ApiPath.XAI:
      return xaiHandler(req, { params });
    case ApiPath.ChatGLM:
      return chatglmHandler(req, { params });
    case ApiPath.SiliconFlow:
      return siliconflowHandler(req, { params });
    case ApiPath.OpenAI:
      return openaiHandler(req, { params });
    case ApiPath["302.AI"]:
      return ai302Handler(req, { params });
    default:
      return Response.json({ error: "未知服务商" }, { status: 404 });
  }
}

export const GET = handle;
export const POST = handle;

export const runtime = "nodejs";
export const preferredRegion = [
  "arn1",
  "bom1",
  "cdg1",
  "cle1",
  "cpt1",
  "dub1",
  "fra1",
  "gru1",
  "hnd1",
  "iad1",
  "icn1",
  "kix1",
  "lhr1",
  "pdx1",
  "sfo1",
  "sin1",
  "syd1",
];
