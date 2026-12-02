// 模拟上游 LLM API（OpenAI 兼容 SSE），带调试日志
import http from "http";

const requests = [];
process.on("uncaughtException", (e) => console.error("[mock] uncaughtException:", e));

const server = http.createServer((req, res) => {
  console.error(`[mock] ${req.method} ${req.url}`);
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    console.error(`[mock] body-end ${req.url} len=${body.length}`);
    requests.push({ method: req.method, url: req.url, auth: req.headers.authorization || "", body });

    if (req.url === "/__requests") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(requests.splice(0)));
      return;
    }
    if (req.url === "/v1/models") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "mock-model" }, { id: "mock-vision" }] }));
      return;
    }
    // Responses 协议端点（Codex 中转）：回 Responses SSE 事件流
    if (req.url.startsWith("/v1/responses")) {
      let j = {};
      try { j = JSON.parse(body || "{}"); } catch {}
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`event: response.created\ndata: ${JSON.stringify({ type: "response.created" })}\n\n`);
      res.write(`event: response.reasoning_summary_text.delta\ndata: ${JSON.stringify({ type: "response.reasoning_summary_text.delta", delta: "thinking..." })}\n\n`);
      for (const chunk of ["Hello ", "from ", "responses ", "mock."]) {
        res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: chunk })}\n\n`);
      }
      res.write(`event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { status: "completed", usage: { input_tokens: 7, output_tokens: 4 } } })}\n\n`);
      res.end();
      return;
    }

    if (req.url.startsWith("/v1/chat/completions")) {
      let j = {};
      try { j = JSON.parse(body || "{}"); } catch {}
      const text = JSON.stringify(j.messages || []);
      if (text.includes("FAILTEST")) {
        res.statusCode = 401;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: { message: "invalid api key (mock)" } }));
        return;
      }
      const slow = text.includes("SLOWTEST");
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      const chunks = ["Hello ", "from ", "mock ", "upstream", ". Done."];
      let i = 0;
      const iv = setInterval(() => {
        try {
          if (res.destroyed || res.writableEnded) { clearInterval(iv); return; }
          if (i < chunks.length) {
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i++] } }] })}\n\n`);
          } else {
            clearInterval(iv);
            res.write(`data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: 11, completion_tokens: 7 } })}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
            console.error(`[mock] stream-done slow=${slow}`);
          }
        } catch (e) {
          clearInterval(iv);
          console.error("[mock] interval error:", e.message);
        }
      }, slow ? 250 : 8);
      return;
    }
    res.statusCode = 404;
    res.end("not found");
  });
});

const PORT = Number(process.env.MOCK_PORT || 3198);
server.listen(PORT, () => console.log(`mock upstream ready on ${PORT}`));
