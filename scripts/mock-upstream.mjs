#!/usr/bin/env node
/* Mock OpenAI-compatible upstream for verification. Listens on 3399. */
import http from "node:http";

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      let parsed = {};
      try { parsed = JSON.parse(body); } catch {}
      const model = parsed.model || "mock-model";
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      const reasoningChunks = ["用户在打招呼。", "这是一个简单的问候，", "我应该友好回应并附上代码示例。"];
      const chunks = ["你好", "！我是", " mock 上游", "。\n\n```js\nconsole.log('ok')\n```", "\n\n这是**流式**输出测试。"];
      let i = 0;
      const total = reasoningChunks.length + chunks.length;
      const timer = setInterval(() => {
        if (i < total) {
          const isReasoning = i < reasoningChunks.length;
          const piece = isReasoning ? reasoningChunks[i] : chunks[i - reasoningChunks.length];
          const delta = isReasoning ? { reasoning_content: piece } : { content: piece };
          res.write(`data: ${JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", created: Date.now() / 1000 | 0, model, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
          i++;
        } else {
          res.write(`data: ${JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", created: Date.now() / 1000 | 0, model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
          res.write("data: [DONE]\n\n");
          clearInterval(timer);
          res.end();
        }
      }, 60);
    });
    return;
  }
  if (req.method === "GET" && req.url === "/v1/models") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [
      { id: "mock-gpt-4o", object: "model", root: "mock-gpt-4o" },
      { id: "mock-gpt-4o-mini", object: "model", root: "mock-gpt-4o-mini" },
      { id: "mock-gpt-3.5", object: "model", root: "mock-gpt-3.5" },
    ] }));
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(3399, () => console.log("mock upstream on http://localhost:3399"));
