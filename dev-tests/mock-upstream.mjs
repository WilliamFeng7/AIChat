// 模拟上游 LLM API（OpenAI 兼容 SSE），带调试日志
import http from "http";
import { customQuestion, landscape } from "./svg-fixture.mjs";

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
    if (req.url === "/test-search") {
      const q=JSON.parse(body).query;
      setTimeout(()=>{
        res.setHeader("content-type","application/json");
        res.end(JSON.stringify({results:[{title:"课程资料",url:"https://lessons.example.org/ref",content:"测试检索摘要：" + q}]}));
      },420); return;
    }
    if (req.url === "/v1/usage") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ remaining: 12.5, unit: "USD", quota: { used: 7.5, limit: 20 } })); return;
    }
    if (req.url === "/v1/models") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "mock-model" }, { id: "mock-vision" }] }));
      return;
    }
    // Responses 协议端点（Codex 中转）：回 Responses SSE 事件流
    if (req.url === "/v1/messages" || req.url.includes(":streamGenerateContent")) {
      const pieces = req.url === "/v1/messages" ? [
        {type:"content_block_start",index:0,content_block:{type:"redacted_thinking",data:"hidden-fixture"}},
        {type:"content_block_delta",index:1,delta:{type:"thinking_delta",thinking:"示例说明"}},
        {type:"content_block_delta",index:1,delta:{type:"signature_delta",signature:"signature-fixture"}},
        {type:"content_block_delta",index:2,delta:{type:"text_delta",text:"模型的回答"}},
      ] : [
        {candidates:[{content:{parts:[{thought:true,text:"示例摘要",thoughtSignature:"signature-fixture"}]}}]},
        {candidates:[{content:{parts:[{text:"模型的回答"}]},finishReason:"STOP"}]},
      ];
      res.writeHead(200,{"Content-Type":"text/event-stream"});
      for(const data of pieces) res.write("data: "+JSON.stringify(data)+"\n\n");
      res.end("data: [DONE]\n\n");
      return;
    }
    if (req.url.startsWith("/v1/responses")) {
      let j = {};
      try { j = JSON.parse(body || "{}"); } catch {}
      if (j.model==="summary-unsupported" && j.reasoning?.summary) {
        res.writeHead(400,{"Content-Type":"application/json"});
        res.end(JSON.stringify({error:{message:"Unsupported parameter: reasoning.summary"}}));
        return;
      }
      if (j.model==="final-summary" || j.model==="summary-unsupported") {
        const summary = {type:"reasoning",encrypted_content:"hidden-fixture",summary:[{type:"summary_text",text:"示例摘要"}]};
        const message = {type:"message",role:"assistant",content:[{type:"output_text",text:"模型的回答"}]};
        res.writeHead(200,{"Content-Type":"application/json"});
        res.end(JSON.stringify({output:j.model==="final-summary"?[summary,message]:[message]}));
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`event: response.created\ndata: ${JSON.stringify({ type: "response.created" })}\n\n`);
      res.write(`event: response.reasoning_summary_text.delta\ndata: ${JSON.stringify({ type: "response.reasoning_summary_text.delta", delta: "thinking..." })}\n\n`);
      res.write("data: " + JSON.stringify({type:"response.reasoning_summary_text.done",text:"thinking..."}) + "\n\n");
      res.write("data: " + JSON.stringify({type:"response.output_item.done",item:{type:"reasoning",encrypted_content:"hidden-fixture",summary:[{type:"summary_text",text:"thinking..."}]}}) + "\n\n");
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
      const question = j.messages?.filter(m=>m.role==="user").at(-1)?.content;
      if (question === "TEST-CONTEXT" || question === "TEST-RATE-LIMIT") {
        res.writeHead(question === "TEST-CONTEXT" ? 400 : 429, {"Content-Type":"application/json"});
        res.end(JSON.stringify({error:{message:question === "TEST-CONTEXT" ?
          "context_length_exceeded: private-request-content" : "Too many requests"}}));
        return;
      }
      if (question === "TEST-CONNECTION-LOST") {
        res.writeHead(200, {"Content-Type":"text/event-stream"});
        res.write("data: " + JSON.stringify({ choices:[{delta:{content:"已收到的段落"}}] }) + "\n\n");
        setTimeout(()=>res.destroy(),100);
        return;
      }
      const terminalExamples = new Map([
        ["TEST-VISIBLE-REFUSAL", { delta:{ refusal:"服务商返回的说明" },finish_reason:"stop" }],
        ["TEST-PARTS", { delta:{content:[{type:"text",text:"分段"},{type:"reasoning",text:"private"},{type:"output_text",text:"正文"}]},finish_reason:"stop" }],
        ["TEST-FILTERED", { delta:{},finish_reason:"content_filter" }],
        ["TEST-LENGTH", { delta:{content:"部分内容"},finish_reason:"length" }],
      ]);
      if (terminalExamples.has(question)) {
        res.writeHead(200, {"Content-Type":"text/event-stream"});
        res.end("data: "+JSON.stringify({choices:[terminalExamples.get(question)]})+"\n\ndata: [DONE]\n\n");
        return;
      }
      if (j.messages?.some(m => typeof m.content === "string" && m.content.includes("GATEWAY-FALLBACK-TEST"))) {
        if (j.tools?.length) {
          res.writeHead(400,{"Content-Type":"application/json"}); res.end(JSON.stringify({error:{message:"function tools not supported"}})); return;
        }
        const looked=j.messages.some(m=>typeof m.content==="string" && m.content.startsWith("Search tool output:"));
        const content=looked?"已取得课程资料。":'SEARCH_WEB {"query":"模拟课程资料","reason":"核对教材"}';
        res.writeHead(200,{"Content-Type":"text/event-stream"});
        for (const piece of [content.slice(0,3),content.slice(3)])res.write("data: "+JSON.stringify({choices:[{delta:{content:piece}}]})+"\n\n");
        res.end("data: [DONE]\n\n");return;
      }
      if (question === customQuestion) {
        const parts = ["这张剖面图中，", "溪流位于低处。\n\n", "`", "``s", "vg\n<",
          landscape.slice(1, 102), landscape.slice(102, 536), landscape.slice(536),
          "\n``", "`\n", "\n两侧山坡向河谷汇合。"];
        res.writeHead(200, {"Content-Type":"text/event-stream"});
        const timer = setInterval(() => {
          if (res.destroyed || !parts.length) {
            clearInterval(timer);
            if (!res.destroyed) res.end("data: [DONE]\n\n");
          } else res.write("data: " + JSON.stringify({choices:[{delta:{content:parts.shift()}}]}) + "\n\n");
        }, 80);
        return;
      }
      if (question === "STREAM-LESSON 斜面受力") {
        const fence = String.fromCharCode(96).repeat(3);
        const parts = [
          { reasoning_content:"本图展示两种受力情形。", reasoning_details:[{type:"reasoning.encrypted",data:"draft-geometry-only"}] },
          { reasoning_content:"斜面物块有三个力，" },
          { reasoning_content:"静止的悬球有两个力。" },
          { content:"先看两种受力。\n\n" },
          { content:fence+"fi" },
          { content:'gure\n{"kind":"forces","title":"物体受力","bodies":[' },
          { content:'{"type":"incline","angle":30,"friction":"up","static":true},' },
          { content:'{"type":"hanging","angle":0}]}\n'+fence+'\n' },
          { content:'\n物块受三个力，' }, { content:'悬球受两个力。' }
        ];
        res.writeHead(200, {"Content-Type":"text/event-stream"});
        let i=0;
        const timer=setInterval(()=>{
          if (res.destroyed) return clearInterval(timer);
          if (i===parts.length) { clearInterval(timer); res.end("data: [DONE]\n\n"); return; }
          res.write("data: "+JSON.stringify({choices:[{delta:parts[i++]}]})+"\n\n");
        },135);
        return;
      }
      if (typeof question==="string" && question.includes("LESSON-TEST")) {
        const fixture = {kind:"flow",title:"水的状态变化",nodes:["冰","水","水蒸气"],edges:[[0,1,"熔化"],[1,2,"汽化"]],caption:"沿箭头读出吸热后的状态变化。"};
        const fence=String.fromCharCode(96).repeat(3);
        const answer="观察水受热的过程。\n\n"+fence+"figure\n"+JSON.stringify(fixture)+"\n"+fence+"\n\n冰先熔化为水，水再汽化。";
        const wantsSearch=question.includes("SEARCH"),hasResult=j.messages.some(m=>m.role==="tool");
        const call={id:"call_course",type:"function",function:{name:"search_web",arguments:JSON.stringify({query:"水的相变 教学",reason:"核对相变名称"})}};
        if(j.stream===false){
          res.setHeader("content-type","application/json");
          res.end(JSON.stringify({choices:[{message:wantsSearch&&!hasResult?{role:"assistant",content:null,tool_calls:[call]}:{role:"assistant",content:answer}}]}));
        }else{
          res.writeHead(200,{"Content-Type":"text/event-stream"});
          const emit=delta=>res.write("data: "+JSON.stringify({choices:[{delta}]})+"\n\n");
          if(wantsSearch&&!hasResult){
            emit({tool_calls:[{index:0,id:call.id,type:"function",function:{name:"search_web",arguments:call.function.arguments.slice(0,13)}}]});
            emit({tool_calls:[{index:0,function:{arguments:call.function.arguments.slice(13)}}]});
          }else{emit({content:answer.slice(0,24)});emit({content:answer.slice(24)});}
          res.end("data: [DONE]\n\n");
        }return;
      }
      const text = JSON.stringify(j.messages || []);
      if (text.includes("FAILTEST")) {
        res.statusCode = 401;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: { message: "invalid api key (mock)" } }));
        return;
      }
      if (j.stream === false) {
        res.setHeader("content-type", "application/json");
        setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: "Mock reply " + j.messages.filter(m=>m.role!=="system").length } }] })), 70);
        return;
      }
      if (j.max_tokens === 1200) {
        const message="Mock reply " + j.messages.filter(m=>m.role!=="system").length;
        res.writeHead(200,{"Content-Type":"text/event-stream"});
        setTimeout(()=>res.end("data: "+JSON.stringify({choices:[{delta:{content:message}}]})+"\n\ndata: [DONE]\n\n"),70);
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
