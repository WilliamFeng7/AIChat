# AIChat Website — 项目交接文档

## 一、项目是什么

基于 NextChat（ChatGPT-Next-Web）二次开发的多服务商聊天网页。**前端被完全重写**为纯静态页面，Next.js 只用作 API 服务器 + 静态托管。

> **本文档不写任何真实凭据。** 服务器地址/密码、访问码、各家 API Key 一律只存在于密码管理器和服务器的环境变量里。下文所有 `<...>` 占位符请到那里取。

- 前端：`public/index.html` + `public/assets/app.js`（无框架 ES 模块，另有 identity.js、history.js）+ `public/assets/app.css`
- 后端：`app/api/` 下自建路由 + NextChat 原版代理路由
- 版本号机制：`index.html` 里 `app.js?v=20261201a` / `app.css?v=20261201a`，每次改前端递增防缓存

### 个人账号与共享空间（本地实现）

- 原部署的 `DATA_DIR/store.json` 和 `DATA_DIR/images/` 继续作为共享空间。新账号在 `DATA_DIR/users/<UUID>/` 有独立的会话、图片、供应商和记忆。注册从空白个人空间开始；旧数据不会被首个注册者领走。新界面可从侧栏底部登录，退出后回到共享空间。
- `GET /api/account` 返回当前身份；`POST /api/account` 接收 `register`、`login`、`logout`。站点访问码继续控制准入。账号密码经 scrypt 派生，账号索引和会话令牌摘要保存在 `accounts.json`；账号 cookie 为 HttpOnly。备份整站时需要保留整个持久卷。聊天界面的导出功能只导出当前空间的聊天数据。
- `/api/store` 与 `/api/gen` 根据服务端会话选择数据目录。新版 fetch 请求带 `X-AIChat-Scope`，EventSource 在 URL 带 `scope`；身份和作用域不一致时拒绝读写。未附 scope 的老客户端仍可使用原共享空间。后台任务按账号、会话区分；发起生成带 `requestId`，掉线恢复优先订阅任务或拉取已保存的单会话。
- 浏览器的个人缓存、图片库与草稿按账号区分。旧共享图片库沿用原库名，草稿使用独立数据库。手动记忆在侧栏「个人记忆」中管理，和自动整理的主题记忆一起用于普通对话；无痕模式跳过记忆，图片和文件只在本次页面内使用。
- 侧栏可用消息正文、图片名、附件名搜索，点结果会定位原消息。联网开关只影响当前对话，设置页控制默认值。每条新回复记录实际采用的模型。旧消息没有来源模型时保留原样。
- 服务器采用单个 Node 进程并挂载持久卷。正在运行的生成保存在进程内存；进程重启后，未完成的消息可由用户重新发起。项目未实现密码找回。

## 二、服务器与部署

- 服务器：`root@<服务器 IP>`（Ubuntu），密码见密码管理器
- 站点：`http://<服务器 IP>:4000`，Docker 容器名 `chatgpt-web`
- 构建上下文：`/opt/chatgpt-web/nextchat`；数据卷 `chatgpt-data:/app/data`（共享空间、账号索引和各账号子目录）
- 容器 env：`OPENAI_API_KEY`（阿里）、`BASE_URL=https://ws-<实例>.cn-beijing.maas.aliyuncs.com/compatible-mode`、`DEFAULT_MODEL=qwen3.7-plus`、`TAVILY_API_KEY`、`PORT=4000`、`HOSTNAME=0.0.0.0`、`CODE=<访问码>`、`--restart always`（各值见密码管理器）
- 部署流程：本地 `tar` 打包 → scp 到 `/tmp` → ssh 解包 cp 进构建上下文 → **改了 `app/` 必须 `docker build -t chatgpt-web .` 然后 stop/rm/run（带全部原 env）**；只改 `public/` 已有文件可 `docker cp`，但**新增 public 文件必须 `docker restart` 才生效**（Next standalone 的坑）
- 本地检查：`node --check public/assets/app.js` + `npx tsc --noEmit -p tsconfig.json` + `./dev-tests/run.sh`（接口回归，见第七节第 10 条）

## 三、访问码体系

- 访问码：**见密码管理器 / 容器 env `CODE`**（站点层门禁；个人账号在新浏览器可从门禁页登录并输入站点访问码）
- env `CODE` 非空即开启（`needCode`），多个码逗号分隔；服务端存 md5 集合
- **前缀是 `nk-` 不是 `ak-`**（NextChat 这版的 `ACCESS_CODE_PREFIX`）
- 自建路由校验在 `app/api/access.ts`：`Authorization: Bearer nk-<code>` 或 cookie `cgpt_auth`（md5 值）。**EventSource 不能带 header，GET /api/gen 的 SSE 快照流靠 cookie 兜底**；cookie 在 POST /api/gen、POST /api/store、GET ?light=1、GET ?active=1 成功时种下（30 天）
- 代理路由 `/api/openai/...`、`/api/anthropic/...` 走 NextChat 原版 `app/api/auth.ts`：服务商自带 apiKey 直接放行；无 key 时校验 nk- 访问码，通过后注入服务器系统 Key
- `/api/config` 公开（只暴露 needCode/defaultModel）
- 改访问码：重建容器时改 `-e CODE='新码'`，并同步更新密码管理器

## 四、自建 API

| 路由 | 作用 |
|---|---|
| `POST /api/gen` | 启动服务器端生成（带会话快照+脏图片 upsert）/ `{stop:true,convId}` 中断 |
| `GET /api/gen?convId=` | SSE 快照流（350ms 全量快照）；`?active=1` 活跃任务列表 |
| `GET /api/store` | 全量数据；`?light=1` 无图片带 imageIds；`?images=a,b` 按需；`?conv=ID` 单会话 |
| `POST /api/store` | `{mode:"merge"}` 增量合并（会话按 updatedAt、删除墓碑防复活、图片 upsert/删） |
| `POST /api/search` | Tavily 联网搜索（key 只在服务端） |
| `POST /api/models` | 取供应商模型列表（cc-switch 候选 URL 逻辑，服务端按序试） |
| `POST /api/probe` | 模型检测：连通性 + 推理参数形态 + 图片能力 + Codex 目录信息（上下文窗口 / 档位 / 协议） |

**服务器端生成**：服务器接收生成请求后，在当前 Node 进程中继续生成并写回所属空间的 store.json，浏览器可以关闭；重开页面通过 ?active=1 + EventSource 挂回。无痕会话走 `inline:true` 不落库。

## 五、已配置的服务商

**Key 一律不进仓库**，只存在于两个地方：服务器的容器环境变量（服务端自用的那两个），以及服务器 `store.json` 里各服务商的 `apiKey` 字段（由浏览器在「设置 → 服务商」里填入后同步上去）。源码里的 `BUILTIN_PROVIDERS` 只有名字和 baseURL，`apiKey` 恒为空串。

| 服务商 | Key 存放位置 | 备注 |
|---|---|---|
| 阿里云 MaaS | 容器 env `OPENAI_API_KEY` | 服务器默认，qwen3.7-plus（标题生成/记忆提炼也用它） |
| Vibe | store.json / 设置界面 | `https://api1.vibe-subsapi.net`，**Anthropic 协议**（OpenAI 兼容路径传不了思考档位） |
| Kimi | store.json / 设置界面 | `https://api.kimi.com/coding` |
| OpenCode Go | store.json / 设置界面 | `https://opencode.ai/zen/go`（**baseURL 不能带 /v1 后缀**，代理自动拼） |
| Tavily | 容器 env `TAVILY_API_KEY` | 联网搜索，只在服务端 |

换 Key：服务端两个改容器 env 后重建容器；其余在「设置 → 服务商 → 编辑」里粘贴新 Key，会自动同步到服务器。

## 六、已实现的功能清单

- **多服务商**：OpenAI 兼容（Chat Completions）/ **OpenAI Responses（Codex 中转）** / Anthropic / Google，粘贴 key 自动识别类型；先选 provider 再选模型；一键获取模型列表；每模型可编辑上下文长度（默认 1M，设置里以 M 为单位）；模型有启用开关（默认关，启用后才出现在选择器）
- **模型检测**（2026-09-17 重写，底层换成 cc-switch 移植代码）：打开模型开关时向 `/api/probe` 要一次检测——连通性（任何 HTTP 响应都算通）、该平台的推理参数形态与档位映射、图片能力（确认过的纯文本名单，名单外 fail-open）。**结果只存内存不落盘**：关掉开关即丢弃，重新打开必定重新检测
- **effort 选择**：输入栏按钮直接显示字母（low/high/max…），默认"模型自己决定"。档位怎么发由中转层按 平台 × 模型 翻译，菜单里所有档位始终可选
- **上下文用量**：输入栏圆圈指示，hover 显示具体 token 数
- **图片**：上限 100 张；粘贴/**整窗口拖拽**（拖到浏览器窗口任意位置都能上传）/点击上传；HEIC（heic2any）、TIFF/DNG（UTIF）、SVG 自动转 PNG；5 张以上显示进度条；气泡图片单张下载 + 整组一键下载；缩略图高清
- **文件**：PDF/Word/代码/Excel 解析成文本注入；斜杆 `/` 命令（输入任意位置可触发）→ PDF 转图片发送（≤50 页，气泡内显示转换进度，转好与其他图片一致）
- **联网搜索**：Tavily；输入栏按钮与"思考"按钮同款（激活变蓝）；搜索结果注入 system 提示词、要求 AI 用 [1][2] 标注来源
- **渲染**：Markdown / KaTeX 公式（点击公式直接复制 LaTeX 源码、宽度自适应、不显示源码块）/ 代码块高亮；思考链（reasoning）折叠展示、随生成自动滚动
- **记忆**：Dreaming 精简版——每轮对话后 qwen3.7-plus 后台提炼事实+合成画像，注入新对话 system；设置里可查看/单条删除/清空；无痕会话不参与
- **无痕模式**：右上角按钮，会话不落库
- **会话**：多窗口独立生成互不影响；列表虚拟滚动；按首条消息时间排序；首轮后自动生成标题
- **数据**：已同步内容可在同一空间跨浏览器读取；未发送的草稿保存在本浏览器。设置里可导出/导入当前空间备份（含图片）
- **访问码保护**：见第三节

## 七、已知坑位（改代码前必读）

1. `ACCESS_CODE_PREFIX` 是 `nk-`
2. EventSource 无 header → 必须 cookie 兜底，且 cookie 要在 fetch 成功响应里提前种
3. docker cp 新增的 public 文件必须 `docker restart`，否则 404
4. 改 `app/` 下任何东西必须重新 `docker build`
5. OpenCode Go 的 baseURL 带 `/v1` 会 404（代理自动拼）。取模型列表侧已由 cc-switch 的候选 URL 逻辑兜住（见第 14 条），但**聊天请求仍靠代理裁后缀**，别把裁后缀那段删了
6. 空 content 的 assistant 消息不能进请求（严格商会 400 `must not be empty`）
7. 只有命中 `app/api/ccswitch/capabilities.ts` 纯文本名单的模型才剥离图片并 toast 提示；名单外一律照发（fail-open）。名单前端也有一份（`app.js` 的 `CONFIRMED_TEXT_ONLY_MODELS`），改一处要同步另一处
8. 单文件同响应只能一个 Edit（工具限制），串行编辑
9. **store.json 写有全局锁，别去掉**（2026-08-28 修复）：`/api/store`、`/api/gen` 都会「读-改-写」store.json，早期无锁时并发（多窗口同时发、生成写回撞上增量推送）会**丢会话/丢回复**，且共用的 `.tmp` 临时文件让后到的 `rename` 报 ENOENT→500。现在统一走 `app/api/storelock.ts` 的 `withStoreLock` 串行，临时文件用 `uniqueTmp()` 唯一名。新增任何 store 写路径都必须包进锁里
10. **回归测试**：`./dev-tests/run.sh` 一键起 mock 上游 + 测试端口（3199）的 next dev（dummy Key，绝不碰真实服务商），跑旧数据与账号隔离回归、接口回归以及最高 30 路并发压力测试。改 `app/api/` 后先跑它再上服务器
11. **x-override-base-url 有 SSRF 守卫**（2026-08-28 加固）：三个代理（openai/anthropic/google）的客户端可控代理目标统一过 `app/api/safeurl.ts` 的 `checkOverrideUrl`，拒绝非 http(s) 和链路本地段（169.254.0.0/16，含云元数据 169.254.169.254）。生产（NODE_ENV=production）自动强制；本地开发默认放行（要接 127.0.0.1 的 mock），`ENFORCE_SAFE_OVERRIDE=1` 可在开发环境强制。回环/内网网段放行（用户接本地/局域网 LLM 属正常用途）。新增代理路由必须接这个校验
12. **日志不落敏感明文**（2026-08-28 加固）：`auth.ts` 不再打印访问码明文与哈希集合；`config/server.ts` 的 `getApiKey` 只打印脱敏前缀。改日志时别把访问码/完整 API Key 打回去
13. **代理子路径白名单**：openai/anthropic/google 都有子路径白名单（google 只放行 `v1beta/models` 前缀），白名单外 403。加新可用路径要同步改白名单
14. **中转层是 cc-switch 的移植代码**（2026-09-17）：`app/api/ccswitch/` 下的模块一一对应 cc-switch（farion1231/cc-switch）的 Rust 源文件，文件头注释写了对应关系。改动前先看原版实现：
    - `model-fetch.ts` ← `services/model_fetch.rs`：取模型的**候选 URL 列表**。baseURL 带 `/v1`、带 `/v4`、带 `/anthropic` 兼容子路径各有对应候选，404/405 才换下一条，401/403 直接如实返回。走 `POST /api/models`
    - `reachability.ts` ← `services/stream_check.rs`：连通性检查。**任何 HTTP 响应都算可达**，只有网络级错误算不可达；可达 ≠ 配置正确，这是刻意的
    - `reasoning.ts` ← `proxy/providers/codex.rs` + `transform_codex_chat.rs`：平台 × 模型的推理参数形态判定。**平台判定只看 name + baseURL，绝不掺 model 名**，否则会把托管平台误判成模型官方接口
    - `normalize.ts`：把用户选的档位翻译成该上游真正认的字段。千问=`enable_thinking`、Kimi/GLM=`thinking`、OpenRouter=`reasoning.effort`、OpenCode Zen=逐模型钳制的 `reasoning_effort`。**`reasoning_effort` 不是通用参数**，这是旧探测方案失败的根因
    - `rectifier.ts` ← `thinking_rectifier.rs` + `thinking_budget_rectifier.rs`：上游报错后按报错整流并重试一次。触发条件刻意写得很窄，别放宽
    - `capabilities.ts` ← `model_capabilities.rs`：纯文本模型名单，精确匹配尾段不做前缀继承
    - `relay.ts` ← `proxy/forwarder.rs` 的 rectifier 重试路径（只保留 thinking/effort 相关部分）
    - `codex-catalog.ts` ← `src/config/codexProviderPresets.ts`：**生成文件，不要手改**。84 个 Codex 中转预设 / 112 个模型条目，带上下文窗口、合法 effort 档位、默认档位、输入模态、接口格式。重新生成：先 `git clone --depth 1 https://github.com/farion1231/cc-switch.git /tmp/cc-switch`，再 `node scripts/ccswitch/gen-codex-catalog.mjs /tmp/cc-switch`
18. **推理形态的优先级**（`resolveReasoningConfig`，顺序不能乱）：
    1. 目录 `fmt === "openai_responses"` 且该模型声明了档位 → 原生 Responses，直接发 `reasoning.effort`，钳到声明的档位
    2. 目录里该预设显式声明的 `cr`（照官方文档盘点，用来推翻推断 —— 例：SiliconFlow 推断说不吃 effort，预设说吃）
    3. 按平台推断（只看 name + baseURL）
    4. 按模型族推断 → 5. 通用透传
    **同一个模型在 chat 与 responses 下形态不同**（Kimi 走 chat 只有 thinking 开关，走 responses 吃 effort），所以第 1 条必须在最前
19. **档位表不能跨预设复用**：同一模型在不同中转声明的合法档位并不一致（实测 42 个模型里有 7 个不一致，deepseek-v4-pro 有四套）。查不到就 fail-open 透传，别拿别家的表顶上
20. **Responses 协议（`type: "openai_responses"`）**：请求体是 `input`/`instructions`/`max_output_tokens`/`reasoning.effort`，端点 `/v1/responses`（已加进 `OpenaiPath` 白名单）；SSE 事件是 `response.output_text.delta`（正文）、`response.reasoning_summary_text.delta`（思考）、`response.completed`（usage）。改这块同时要改 `app/api/gen/route.ts` 的 `buildRequestBody`/`upstreamUrl`/`parseStreamJson` 三处
15. **effort / 图片能力一律不落盘**：`purgeProbeCaches()` 在 `loadAll` 和每次远端同步覆盖后都会把 `m.efforts` / `m.vision` / `p.probes` 清掉。别再加持久化缓存——「档位可不可用」是 平台 × 模型 的属性且会随上游变，存下来的表既不准也会过期
16. **内置服务商删除要立墓碑**：`BUILTIN_PROVIDERS` 每次 `loadAll` 都会合并回列表，所以删除时必须把 id 写进 `settings.deletedProviders`（随 settings 同步，远端覆盖后也会重新过滤）。漏了这步的表现就是「这些配置删不掉」
17. **回归测试第 13 节**覆盖 cc-switch 移植层：取模型候选、SSRF 守卫、检测语义、以及「千问的 reasoning_effort 必须被翻译成 enable_thinking」。改中转层后务必跑
