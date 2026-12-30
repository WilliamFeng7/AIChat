// Only provider messages already scrubbed by teachingCompletion may be surfaced.
// Transport errors can contain a URL, credentials or request body: classify by
// code and avoid forwarding raw socket details to the browser.
export type GenerationFailure = {
  status: number;
  title?: string;
  message: string;
  hint?: string;
};

function networkCode(error: unknown): string {
  const queue: any[] = [error];
  let fallback = "";
  for (let i = 0; i < queue.length && i < 8; i++) {
    const item = queue[i];
    if (!item || typeof item !== "object") continue;
    const code = String(item.code || "");
    if (code && code !== "ERR_NETWORK") fallback ||= code;
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") return code;
    if (code === "ECONNRESET" && /before secure TLS connection was established/.test(item.message || ""))
      return "TLS_HANDSHAKE";
    if (item.cause) queue.push(item.cause);
    if (Array.isArray(item.errors)) queue.push(...item.errors.slice(0, 4));
  }
  return fallback;
}

export function describeFailure(
  error: unknown,
  {
    status,
    timeout,
    partial,
    managed,
  }: { status?: number; timeout?: boolean; partial?: boolean; managed?: boolean } = {},
): GenerationFailure {
  const message = error instanceof Error ? error.message : "";
  const change = managed
    ? "切换模型，或联系管理员检查服务商配置。"
    : "请在模型设置中检查服务地址，或切换模型。";
  const recovery = partial ? "已保留收到的文字，可重新生成。" : "请稍后重试，或切换模型。";
  if (timeout)
    return {
      status: 504,
      title: "生成超时",
      message: "本轮生成超过 10 分钟，已停止等待。",
      hint: recovery,
    };
  if (status !== undefined) {
    if (
      status === 413 ||
      /context[_ -]length[_ -]exceeded|maximum context length|context window (?:size )?(?:exceeded|limit)|too many (?:input )?tokens|input (?:is )?too long|prompt (?:is )?too long|上下文.{0,12}(?:超出|过长|超过)/i.test(
        message,
      )
    ) {
      return {
        status,
        title: "本轮输入过长",
        message: "服务商拒绝了本轮输入，附件和历史消息都会占用上下文。",
        hint: "可切换到上下文更大的模型，或在新对话中缩小附件范围。",
      };
    }
    if (status === 429)
      return {
        status,
        title: "模型服务限流",
        message: "本轮请求过于频繁，或当前可用额度不足。",
        hint: "请稍后重试，或检查服务商余额。",
      };
    if (status === 401 || status === 403)
      return {
        status,
        title: "模型访问受限",
        message: managed ? "当前服务商未授权本次请求。" : message.slice(0, 600),
        hint: managed ? change : "请在设置中检查 API Key 和模型权限。",
      };
    if (status === 404)
      return {
        status,
        title: "模型或接口不存在",
        message: "服务商未找到所选模型或请求地址。",
        hint: change,
      };
    if (status >= 500 && !/^(?:模型|本次输出|回复|未收到|搜索)/.test(message))
      return {
        status,
        title: "模型服务暂时不可用",
        message: "服务商未能完成本次请求。",
        hint: recovery,
      };
    return { status, message: message.slice(0, 600) || "模型服务未能完成回复。" };
  }
  const code = networkCode(error);
  if (code === "ENOTFOUND" || code === "EAI_AGAIN")
    return {
      status: 0,
      title: "模型地址无法解析",
      message: "服务器未能解析服务商域名，地址可能已变更或暂时不可用。",
      hint: change,
    };
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code))
    return {
      status: 0,
      title: "无法建立安全连接",
      message: "与模型服务建立加密连接时出错，请检查地址是否有效、证书是否正常。",
      hint: change,
    };
  if (/TIMEOUT|ETIMEDOUT/.test(code))
    return {
      status: 0,
      title: "模型服务响应超时",
      message: "等待模型服务响应的时间过长。",
      hint: recovery,
    };
  if (code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH")
    return {
      status: 0,
      title: "无法连接模型服务",
      message: "服务器无法连上服务商，请检查服务是否在线。",
      hint: change,
    };
  if (partial || code === "ECONNRESET" || code === "UND_ERR_SOCKET")
    return {
      status: 0,
      title: "模型连接中断",
      message: "与服务商的连接提前关闭，本轮回复未完成。",
      hint: recovery,
    };
  if (error instanceof SyntaxError)
    return {
      status: 502,
      title: "模型回复格式异常",
      message: "服务商返回了无法读取的内容。",
      hint: change,
    };
  return {
    status: 0,
    title: "无法连接模型服务",
    message: "未收到有效回复，无法确认服务商是否已处理本轮消息。",
    hint: change,
  };
}
