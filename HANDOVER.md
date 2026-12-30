# AIChat Website — 项目交接文档

## 一、项目是什么

基于 NextChat（ChatGPT-Next-Web）二次开发的多服务商聊天网页。**前端被完全重写**为纯静态页面，Next.js 只用作 API 服务器 + 静态托管。

> **本文档不写任何真实凭据。** 服务器凭据保存在密码管理器、环境变量或受保护的数据卷中。下文所有 `<...>` 占位符请到那里取。

- 前端：`public/index.html` + `public/assets/app.js`（无框架 ES 模块，另有 identity.js、history.js）+ `public/assets/app.css`
- 后端：`app/api/` 下自建路由 + NextChat 原版代理路由
- 版本号机制：`index.html` 里 `app.js?v=20261230b` / `app.css?v=20261230b`，每次改前端递增防缓存

### 登录、试用与个人数据

- 首次访问 `/` 显示登录表单。`public/login.html` 承载登录、注册和三轮试用，个人聊天页位于 `/chat`。
- 登录账号使用 HttpOnly 会话 cookie。个人对话、附件、记忆和服务商存储于 `DATA_DIR/users/<UUID>/`。旧根目录的数据仍保存在原位置，仅供管理员离线迁移。
- `/api/store` 和 `/api/gen` 根据服务端会话定位个人目录，并校验请求的 `X-AIChat-Scope` 或 SSE 的 `scope`。浏览器只有在服务端确认身份后才显示个人缓存。
- 试用使用独立的 HttpOnly cookie。服务端在持久卷中记录最近 30 天的匿名会话，每个会话最多三轮成功回复，重复请求复用结果，失败释放预留。每个来源网络每天最多申领 12 个会话。多个进程共享数据卷时，账本通过文件锁协调写入。
- 运营方可在数据卷的 `managed-providers.json` 为指定账号授权服务商，并用 `trial.providerId` 和 `trial.model` 指定试用模型。密钥只在服务端读取，浏览器接收模型和显示信息。
- 默认试用调用 `BASE_URL` 配置的 OpenAI 兼容上游，使用 `TRIAL_MODEL` 或 `DEFAULT_MODEL`。使用反向代理时，可在 `AICHAT_TRUSTED_PROXY_IPS` 指定写入客户端地址的代理 IP。

- 侧栏可用消息正文、图片名、附件名搜索，点结果会定位原消息。模型可按需联网，回复里的搜索记录列出实际查询词与来源。绘图由 `figure-spec.mjs` 提供场景提示与校验，`figure-renderer.js` 负责几何计算和标注。每条新回复记录实际采用的模型。旧消息没有来源模型时保留原样。
- 服务器采用单个 Node 进程并挂载持久卷。正在运行的生成保存在进程内存；进程重启后，未完成的消息可由用户重新发起。项目未实现密码找回。

### 思考过程

- 登录聊天和三轮试用共用 `response-notes.js`。思考区使用纯文本显示，和 Markdown 正文、图形及搜索结果分开。生成时默认展开，手动收起后不会被后续分片打断。旧记录仅能显示原先保存的内容。
- `reasoning-display.ts` 处理服务商公开返回的文字和摘要，忽略签名、加密数据和工具参数。Responses 请求摘要并兼容只在完成事件中提供摘要的服务商。显式关闭思考时，不展示模型思考内容。
- `/api/gen` 的增量流为正文和思考分别维护偏移。初次、重连和完成时包含各自的快照。历史仅保存返回的文字、类型和显示时长。普通后续请求、回答复制和 Markdown 导出不会自动带上这段文字。
- 试用启用支持的模型思考模式，继续沿用原有的三轮次数与输出上限。思考可能占用一部分输出额度。

### 图文讲解

- 聊天和试用共用 `answer-view.js` 与 `figure-spec.mjs`。标准图示使用 `figure` 代码块，每块一个 JSON 对象。旧中文节点描述与带名称的连线会在显示时转换，保留原始记录。
- 聊天模型可直接在 `svg` 代码块中输出完整的原生 SVG，适合教材插图、概念图、曲线和动画。用 `viewBox` 定义画布，`title` 和 `desc` 提供标题及图注。无需单独的生图服务。原有可交互图继续用 `figure`，`figure-input.mjs` 兼容历史简写。要展示 SVG 源码示例可使用 `html` 代码块。
- `svg-spec.mjs` 在流式回复中识别绘图块，并从标题、图注和文字标签生成摘要。普通追问只带摘要，明确改图时最多带回一张 12,000 字符以内的近期 SVG。试用仍为三轮成功回复，绘图请求的输出上限为 4,096 tokens，其余为 1,200。
- 通用插图和交互图按需加载，共用 `figure-frame.js` 的标题和放大界面。`svg-art.js` 在隔离的 XML 文档中按允许列表重建图形，以图片显示，限制大小、层级、引用展开和动画属性。每张图最多 64,000 个字符和 1,500 个元素。禁止外部资源、脚本、事件处理器、HTML 和任意样式表。内部引用、渐变、遮罩、文字路径和受限的 SVG 声明式动画可用。
- `svg-layout.js` 只对满足条件的单交点示意图校正交点与参考线，并处理运动路径重复计算起点的问题。原始消息保持不变。点图后可拖动、缩放，键盘可用加减键、0、方向键和 Esc。下载 SVG 保留受支持的动画，PNG 取完整画面的静态图。系统启用减少动态效果时，默认显示静态图。
- AP 宏观经济学的菲利普斯曲线使用 `{"kind":"phillips"}`，由 `phillips.mjs` 识别上下文、校验数据和恢复旧图。短期曲线、长期竖线、均衡点与移动箭头由前端统一定位。点图下的选项可查看沿线移动、曲线移动和长期均衡。原始消息不被改写。
- 流程图和循环图最多容纳 32 个节点、48 条连线。`flow-layout.mjs` 按连接关系、可用宽度和文字尺寸安排布局。点选节点会突出直接相连的关系，方向键移动焦点，回车或空格选中，Esc 取消选中。清单按钮可切换到逐行阅读。
- `organization.mjs` 处理 `org` 类型职位图，按负责人、部门和岗位排版。各组占比独立按 0–100% 的尺度展示，估计范围与缺失份额不会被强行改成 100%。旧图中的 `subject/items` 字段和能确认上下级连接的坐标图会在显示时转换。
- 单条回复的复制按钮把图转成文字。整段对话复制和 Markdown 导出仍保留图示源码。放大图示后可用下载按钮保存当前视图，`figure-export.js` 按需加载，在浏览器内生成 PNG。选中状态不写入对话。
- `node dev-tests/flow-layout-test.mjs` 检查节点与连线的几何位置。`node dev-tests/organization-test.mjs` 验证职位图兼容性。`node dev-tests/phillips-test.mjs` 验证学科选择、旧图恢复和逐字符输出。`node dev-tests/svg-test.mjs` 检查 SVG 协议、逐字符显示和追问摘要。`dev-tests/run.sh` 配好 Playwright 后还会检查触摸、键盘、复制、图片下载、延迟同步及双窗口历史。用 `ART_ENGINE=webkit` 可对 SVG 部分改用 WebKit 验证。

### 附件与上下文

- `context-budget.mjs` 根据实际选段、图片、已压缩的图示历史、记忆和指令估算下一轮输入。回复预留为窗口的八分之一，上限 4,096 tokens，仅用于前端提醒。上轮接口统计单独展示。
- `context-panel.js` 负责选段。完整文本在发送前只保留于当前账号的本地草稿，无痕草稿仅保存在内存。提交时只把选中的文本和节选标注写入附件记录。历史中已被旧版截掉的尾部无法自动还原。
- 请求超过估算时先展示确认面板。已知超出服务端附件或请求字节上限时，用户需要缩短范围或分批发送。PDF 转图片模式在模型请求前完成转换，未转换的页数不计入文本估算。
- `provider-failure.ts` 区分服务商地址解析、证书、连接、限流和上下文错误。断流后保留已收到的文字和 `interrupted` 状态，不把底层连接报错写入历史。

### 历史对话

- `figure-gallery.js` 按需从当前账号的已保存消息读取图示，支持按图名、图中文字和提问搜索。每页 8 张，只渲染接近可见区域的预览。点标题定位原消息中的对应图示。
- 历史按置顶及最近活动时间排序。多轮对话旁的轮数按钮可以打开目录，按问题、回答、岗位、附件或图示标题定位原消息。后台同步不会主动切换当前对话。
- 同账号其他窗口写入、窗口重新获得焦点、网络恢复或打开侧栏时，客户端会重新核对历史。可用侧栏刷新按钮强制重读。同一账号的记录按各自更新时间合并，显式删除时间优先于过期快照。
- 在旧轮次重新生成或编辑问题会新建分支，复用截至该问题的上下文。最新回复在重新生成成功后替换，停止或失败保留原记录。

## 二、服务器与部署

- 服务器：`root@<服务器 IP>`（Ubuntu），密码见密码管理器
- 站点：`http://<服务器 IP>:4000`，Docker 容器名 `chatgpt-web`
- 构建上下文：`/opt/chatgpt-web/nextchat`；数据卷 `chatgpt-data:/app/data`（历史存档、试用账本、账号索引和个人数据）
- 容器 env：`OPENAI_API_KEY`（阿里）、`BASE_URL=https://ws-<实例>.cn-beijing.maas.aliyuncs.com/compatible-mode`、`DEFAULT_MODEL=qwen3.7-plus`、`TAVILY_API_KEY`、`PORT=4000`、`HOSTNAME=0.0.0.0`、`CODE=<访问码>`、`--restart always`（各值见密码管理器）
- 部署流程：本地 `tar` 打包 → scp 到 `/tmp` → ssh 解包 cp 进构建上下文 → **改了 `app/` 必须 `docker build -t chatgpt-web .` 然后 stop/rm/run（带全部原 env）**；只改 `public/` 已有文件可 `docker cp`，但**新增 public 文件必须 `docker restart` 才生效**（Next standalone 的坑）
- 本地检查：`npm run typecheck` + `npm run test:ui` + `npm run build`（接口回归，见第七节第 10 条）

## 三、注册邀请码

设置 `CODE` 后，创建账号时需要输入邀请码。多个邀请码用逗号分隔。已有账号凭用户名和密码登录。各个人 API 独立校验账号会话。

## 四、自建 API

| 路由 | 作用 |
|---|---|
| `POST /api/gen` | 启动服务器端生成（带会话快照+脏图片 upsert）/ `{stop:true,convId}` 中断 |
| `GET /api/gen?convId=` | SSE 支持 `stream=delta`。首次与结束时返回完整正文，中间传偏移和增量，重新连接后以新快照为准。旧客户端仍可接收全量快照。 |
| `GET /api/store` | 全量数据；`?light=1` 无图片带 imageIds；`?images=a,b` 按需；`?conv=ID` 单会话 |
| `GET /api/store?history=1` | 登录账号的对话、删除时间及置顶信息。支持 If-None-Match，未变更时返回 304。 |
| `POST /api/store` | `{mode:"merge"}` 增量合并（会话按 updatedAt、删除墓碑防复活、图片 upsert/删） |
| `GET /api/trial`、`POST /api/trial` | 查询试用记录，开始试用或发送下一轮消息 |
| `POST /api/balance` | 按账号内已保存的服务商 ID 查询个人余额或套餐额度 |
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
- **上下文用量**：悬停可查看估算，点击圆环可核对各部分占用并调整文件发送范围。
- **图片**：上限 100 张；粘贴/**整窗口拖拽**（拖到浏览器窗口任意位置都能上传）/点击上传；HEIC（heic2any）、TIFF/DNG（UTIF）、SVG 自动转 PNG；5 张以上显示进度条；气泡图片单张下载 + 整组一键下载；缩略图高清
- **文件**：PDF/Word/代码/Excel 解析成文本注入；斜杆 `/` 命令（输入任意位置可触发）→ PDF 转图片发送（≤50 页，气泡内显示转换进度，转好与其他图片一致）
- **自动搜索与配图**：DeepSeek Flash 使用原生搜索，OpenAI Responses 使用内置网页搜索。兼容服务商可调用服务端搜索函数。浏览器负责显示原生 SVG 和交互图，普通追问只携带精简图意。
- **渲染**：Markdown / KaTeX 公式（点击公式直接复制 LaTeX 源码、宽度自适应、不显示源码块）/ 代码块高亮；思考过程支持折叠、回看与滚动
- **记忆**：Dreaming 精简版——每轮对话后 qwen3.7-plus 后台提炼事实+合成画像，注入新对话 system；设置里可查看/单条删除/清空；无痕会话不参与
- **无痕模式**：右上角按钮，会话不落库
- **会话**：多窗口独立生成互不影响；列表虚拟滚动；按首条消息时间排序；首轮后自动生成标题
- **数据**：已同步内容可在同一空间跨浏览器读取；未发送的草稿保存在本浏览器。设置里可导出/导入当前空间备份（含图片）
- 注册邀请码与账号会话见第三节。

## 七、已知坑位（改代码前必读）

1. `ACCESS_CODE_PREFIX` 是 `nk-`
2. EventSource 使用登录 cookie 和会话所属账号的 scope 参数。
3. docker cp 新增的 public 文件必须 `docker restart`，否则 404
4. 改 `app/` 下任何东西必须重新 `docker build`
5. OpenCode Go 的 baseURL 带 `/v1` 会 404（代理自动拼）。取模型列表侧已由 cc-switch 的候选 URL 逻辑兜住（见第 14 条），但**聊天请求仍靠代理裁后缀**，别把裁后缀那段删了
6. 空 content 的 assistant 消息不能进请求（严格商会 400 `must not be empty`）
7. 只有命中 `app/api/ccswitch/capabilities.ts` 纯文本名单的模型才剥离图片并 toast 提示；名单外一律照发（fail-open）。名单前端也有一份（`app.js` 的 `CONFIRMED_TEXT_ONLY_MODELS`），改一处要同步另一处
8. 单文件同响应只能一个 Edit（工具限制），串行编辑
9. **store.json 写有全局锁，别去掉**（2026-08-28 修复）：`/api/store`、`/api/gen` 都会「读-改-写」store.json，早期无锁时并发（多窗口同时发、生成写回撞上增量推送）会**丢会话/丢回复**，且共用的 `.tmp` 临时文件让后到的 `rename` 报 ENOENT→500。现在统一走 `app/api/storelock.ts` 的 `withStoreLock` 串行，临时文件用 `uniqueTmp()` 唯一名。新增任何 store 写路径都必须包进锁里
10. **回归测试**：`./dev-tests/run.sh` 一键起 mock 上游 + 测试端口（3199）的 next dev（dummy Key，绝不碰真实服务商），跑旧数据与账号隔离回归、接口回归以及最高 30 路并发压力测试。改 `app/api/` 后先跑它再上服务器
11. 自定义 API 默认使用公开 HTTPS 地址。连接层检查实际 DNS 结果，禁用自动重定向。站点配置的上游和 `AICHAT_TRUSTED_PROVIDER_ORIGINS` 中明确列出的 origin 可以连接本地或局域网服务。
12. 服务商密钥、邀请码和会话 cookie 应仅在相应凭据处理逻辑中使用。服务端配置加载时不记录密钥值。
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
