# DeepWrite 对外 MCP 设计

**建议决策**：每台开启实验功能的电脑获得一个稳定的 HTTPS MCP 地址。外部客户端凭专属 Token 访问这个地址，公网服务把一次 HTTP 请求送入该设备主动建立的 WSS 隧道。MCP 会话和工具执行留在桌面端。这样两台安装不同版本的 DeepWrite 可以共用一个转发服务，各自返回与自身执行能力一致的工具清单。

本文是待实施方案。现状取自 DeepWrite 提交 `74a086ff`。首版选用仓库 MCP SDK 对应的 **2025-11-25** 协议配置，隧道另行版本化。公网地址、管理 API、帧名、界面和配额均为拟议设计。MVP 完成的条件是经授权后全部现有工具可用，断线、过期和撤销时仍能确定谁可以继续读取或执行。

## 1. 现有桌面端如何提供 MCP

| 调用路径 | 源码中可以核对的行为 |
| --- | --- |
| 外部客户端 → MCP 子进程 | 客户端以 `ELECTRON_RUN_AS_NODE=1` 启动随桌面端打包的 bridge。SDK `Server` 使用 `StdioServerTransport`，只声明 `tools: {}`。列工具直接映射静态注册表，即便应用未运行也能列出。成功调用返回一个 text content，文本是结果的 JSON 序列化，工具失败返回 `isError: true` 和错误文本。stdout 专供 MCP。[入口](../apps/desktop/src/extras/external-control/bridge-entry.ts) · [打包入口](../apps/desktop/electron.vite.config.ts) · [客户端配置](../apps/desktop/src/extras/external-control/client-configs.ts) |
| bridge → Main | bridge 读取 `control.json`，必要时启动应用。默认正式目录为 `~/.deepwrite/control`，开发目录为 `~/.deepwrite/control-dev`，隔离开发实例可指定 `DEEPWRITE_CONTROL_DIR`。Unix 使用 `control.sock`，Windows 使用带用户路径散列的命名管道。`ready` 状态包含 endpoint、PID 和临时 Token，另有 disabled、updating、restarting 状态。采用私有目录和原子文件替换，POSIX 收紧目录、文件和 socket 权限。[寻址](../apps/desktop/src/extras/external-control/control-paths.ts) · [状态文件](../apps/desktop/src/extras/external-control/control-state-file.ts) · [启动与重连](../apps/desktop/src/extras/external-control/bridge-connection.ts) |
| 本机协议与批准 | 换行分帧的私有 JSON 信封，版本为整数 1。首帧 `externalControl.hello` 校验 Token、版本及客户端信息，认证后接受 `externalControl.call` 与 `externalControl.ping`，按 requestId 返回 accepted/rejected。hello 上限 4 KiB，认证后单条消息上限 20 MiB。每次启动本机监听生成 32 随机字节的 Token。首次许可按客户端自报名称经过本机确认，批准名称存入 `config/external-control.json`，撤销时会断开该名称的连接。[协议](../packages/contracts/src/external-control/protocol.ts) · [监听器](../apps/desktop/src/extras/external-control/control-server.ts) · [客户端批准](../apps/desktop/src/extras/external-control/client-approval.ts) · [生命周期](../apps/desktop/src/extras/external-control/index.ts) |
| Main → 工具 → 数据或窗口 | `createExternalControl` 注入 Core 请求、窗口命令、变更广播、重启等端口。`callExternalControlTool` 先查注册表，再在显式 switch 中以相应 Zod schema 校验入参并分发。普通写入使用共享操作队列，读操作和停止运行等走并行路径。写入复用窗口命令路径，按工具执行修订检查、运行中资源保护、回收或影响确认。需要窗口的工具经 window request、preload 和渲染侧处理。[Main 装配](../apps/desktop/src/main/index.ts) · [工具路由](../apps/desktop/src/extras/external-control/tool-routes.ts) · [队列](../apps/desktop/src/extras/external-control/operation-queue.ts) · [写入上下文](../apps/desktop/src/extras/external-control/mutation-client.ts) · [窗口桥](../apps/desktop/src/renderer/src/extras/external-control/useExternalControlBridge.ts) |
| 用户控制面 | “设置 → 外部智能体”由默认关闭的 `externalControlEnabled` 控制，提供本机客户端接入配置、授权撤销、最近活动、回收站和技能安装。现有审计按非只读调用记录时间、客户端、工具、部分目标字段及结果。授权、设置命令和审计各有自己的入口。[默认设置](../packages/contracts/src/general-settings.ts) · [设置页](../apps/desktop/src/renderer/src/components/SettingsPage.vue) · [设置面板](../apps/desktop/src/renderer/src/extras/external-control/ExternalControlSettingsPanel.vue) · [preload API](../apps/desktop/src/preload/external-control-api.ts) · [审计字段](../apps/desktop/src/extras/external-control/audit-log.ts) |

### 工具范围

下面是 `EXTERNAL_CONTROL_TOOLS` 与 `callExternalControlTool` 的交集，两侧在该提交均为相同的 40 项。发布时由目标桌面版本生成名字、title、description、输入 JSON Schema 及 annotations。公网服务无需随桌面工具升级而重新部署。[工具注册及 Schema 转换](../packages/contracts/src/external-control/tools.ts) · [执行分支](../apps/desktop/src/extras/external-control/tool-routes.ts)

| 能力 | 已注册名称 |
| --- | --- |
| 状态与窗口 | `get_app_status`、`open_in_app`、`restart_app` |
| 作品、目录与正文 | `list_works`、`get_work`、`read_document`、`search_text`、`write_document`、`manage_document`、`manage_work`、`get_catalog_structure`、`manage_catalog_structure` |
| 长篇结构、书级上下文和绑定 | `get_long_structure`、`preview_long_structure`、`manage_long_structure`、`restore_long_structure`、`get_work_context`、`update_work_context`、`get_work_bindings`、`update_work_bindings` |
| 资料库与条目 | `list_libraries`、`get_library`、`read_entry`、`write_entry`、`manage_entry`、`manage_library` |
| 团队及预设 | `list_agent_teams`、`save_agent_team`、`manage_agent_team`、`manage_team_preset_member`、`list_presets`、`save_preset`、`manage_preset`、`preset_test` |
| 智能体运行 | `run_agent`、`get_agent_run`、`answer_agent_question`、`stop_agent_run` |
| 回收站 | `list_trash`、`restore_trash_item` |

“全部”的边界是以上面向外部客户端的 MCP 面。设置页的清空回收站、安装技能等管理命令有单独契约。Antigravity utility 在一次运行内建立临时 socket，按该次传入的工具和 AbortSignal 提供 MCP。官方智能体运行也有反向工具调用帧。两者的授权和寿命依附具体运行，公网入口只连接上述注册表。[设置命令](../packages/contracts/src/external-control/commands.ts) · [Antigravity 运行内服务](../apps/desktop/src/utilities/antigravity-mcp.ts) · [官方运行适配器](../apps/desktop/src/utilities/official-agent-run.ts)

本地实现有两个影响远程设计的特例。第一，`run_agent` 返回 runId，后续用 `get_agent_run` 查询或用 `stop_agent_run` 停止，窗口承接实际运行，MCP 调用已经结束。第二，`restart_app` 的确认重启、等待新进程和可选强制恢复有一部分在独立 bridge 中；只调用 Main 的重启方法只能证明它受理了请求。当前 stdio 路径也会对符合条件的只读或幂等调用做连接恢复。公网设计必须单独定义派发与重试边界。[运行工具](../apps/desktop/src/extras/external-control/run-tools.ts) · [桥接连接与重启编排](../apps/desktop/src/extras/external-control/bridge-connection.ts) · [客户端操作手册](../apps/desktop/src/extras/external-control/skill/SKILL.md)

## 2. 部署架构与技术取舍

### 项目落位

公网转发服务和管理端统一放在 **`/Users/wenjia/project/deepwritemcpremote`**，作为独立项目开发、测试和部署。桌面接入统一放在 **`/Users/wenjia/project/deepwrite`**。两个目录同级。下图是实施时的建议结构，本次只创建前者的空目录。

```text
/Users/wenjia/project/
├── deepwritemcpremote/               独立项目（本次为空）
│   ├── cmd/relay/                    Go 进程入口与配置
│   ├── internal/mcphttp/             公网端点、认证、HTTP 流转发
│   ├── internal/tunnel/              WSS 注册、路由、租约与流控
│   ├── internal/access/              签发、续期、吊销与事务
│   ├── internal/admin/               管理 API、OIDC 会话、RBAC
│   ├── web/admin/                    管理界面模板及静态资源，嵌入二进制
│   ├── migrations/                   SQLite 模式和版本迁移
│   └── protocol/v1/                  隧道规范、跨语言帧样本和错误向量
└── deepwrite/                        现有桌面项目
    ├── packages/contracts/           桌面内 IPC、远程配置及状态类型
    ├── apps/desktop/src/extras/      新连接器、MCP 适配及现有工具接入
    ├── apps/desktop/src/main/        密钥、授权、子进程、启停和重启交接
    ├── apps/desktop/src/preload/     最小设置 API
    ├── apps/desktop/src/renderer/    实验性设置、状态及本机批准
    └── docs/                         当前设计文档
```

跨项目边界只发布版本化的隧道规范和测试向量，两侧对相同固定版本做编解码测试。Go 服务不通过相对路径导入桌面 TypeScript，也无需访问桌面仓库、用户数据目录或 agent gateway。首版管理端采用服务端 HTML 模板和少量同源静态资源，复用本项目的管理 API 和授权层，减少一个前端部署单元。

```mermaid
flowchart LR
    C[外部 MCP 客户端] -->|HTTPS POST / GET / DELETE| R[独立公网 relay]
    A[管理员] -->|受限管理入口| R
    R --- DB[(SQLite 授权与审计)]
    D1[设备 A 桌面连接器] -->|主动 WSS| R
    D2[设备 B 桌面连接器] -->|主动 WSS| R
    D1 <-->|专用本机 IPC| M[Main 远程授权与工具分发]
    M --> B[Core / 窗口 / 现有工具]
```

| 候选 | 实际代价 | 决策 |
| --- | --- | --- |
| 公网实现 MCP Server，另写云到桌面的工具 RPC | 云端需要理解协议初始化、工具清单、结果、取消与两端版本差异。每次增加 MCP 能力需两边协调 | 留作有云端业务逻辑时重新评估 |
| 桌面实现 MCP HTTP 处理器，公网转发有界的 HTTP 请求和响应字节 | 需处理流控和两级断线。清单、审批、执行与桌面版本一起发货，可逐包传输 SSE | **选用** |
| 每个公网会话启动一个现成的 stdio bridge 再做 HTTP 转换 | 可复用现有入口，但每个会话占一个进程，客户端自报名与本地批准容易混用，自动唤起与公网开关也难以绑定 | 仅作为开发时比对工具结果的参照 |

**公网部署单元**建议独立 Go 服务，使用 `net/http` 处理 HTTP 和 flush，使用维护中的 WebSocket 库（候选 `github.com/coder/websocket`）及 SQLite WAL。一个进程、一块持久卷、一个活动实例即可部署。设备路由表、在途流、限额计数驻内存，凭据元数据、密钥摘要和管理审计落库。TLS 可由专属反向代理终止，它需支持 Upgrade、SSE 即时 flush、按流空闲计时，并关闭响应缓存、压缩聚合、请求重试和正文日志。数据库备份加密，恢复旧备份必须使旧凭据代际失效，避免复活已吊销密钥。服务、数据库、域名、管理员身份、发布与值班均独立于 `deepwrite-agent-gateway`。[Go HTTP](https://pkg.go.dev/net/http) · [WebSocket 库](https://github.com/coder/websocket) · [SQLite WAL](https://sqlite.org/wal.html)

**桌面部署单元**建议由 Main 仅在启用时启动一个随应用分发的轻量连接器子进程。它持有出站 WSS、一份每会话的 MCP Server/transport、请求流及本机 IPC。用 SDK 的 Web Standard Streamable HTTP transport 在内存中处理固定 URL 的 Request → Response，无需监听本机 TCP。共享 stdio 的工具清单生成和结果格式。Main 保管设备密钥、用户批准和业务执行权，经私有启动通道向连接器授予短期连接材料。Main 增设受控入口，复用现有带审计的调用路径、同一个队列 owner 和同一个 trash 实例。每个阶段的拟改边界见第 8 节。

**信任假设**：relay 是可信的 TLS 终点，能够看到请求、作品文本和结果，运营者须具备读写内容级的信任。本设计没有端到端内容加密。远端只可选择已登记设备的固定 MCP 入口。帧协议不接受任意目标主机、端口、URL、命令、进程号或 IPC 信封。管理后台只管理授权及在线元数据。桌面主进程独立决定某个已绑定主体能否执行具体操作。本机监听 Token、模型密钥与本地数据路径留在电脑上。

### 设备、连接与会话

- **设备**由管理端创建，分配不可枚举的规范小写 UUIDv4，绑定 tenantId 和 ownerId。一台安装绑定一个 deviceId，设备显示名可改，可重复。重装后若系统安全存储未保留密钥，须重新配对。复制非秘密配置不会获得设备身份；若设备密钥也被窃，对方有机会在原机离线时冒充它，管理员须吊销旧密钥并重新配对。测试、开发、正式环境使用独立凭据。
- **路由键**为 `(tenantId, deviceId)`。外部 Token 查库得到 tenant、subject、grantId、允许的单一 deviceId、audience 及到期时间。请求路径中的 ID、授权设备和当前隧道绑定必须三者一致。未知设备和无权设备统一 404。没有“默认电脑”；遇到离线直接报告离线，绝不切换到同一用户的另一台电脑。
- **物理连接**每设备至多一条活动连接。注册以原子比较和替换取得随机 epoch（每次新注册生成，包含服务启动代际）。旧连接仍健康时，新连接返回冲突，本机提示检查重复绑定；旧连接失租或管理员显式断开后才可注册。旧连接回调仅能清理其自身 epoch。
- **会话**由桌面 MCP transport 初始化时随机生成，绑定 `(tenant, device, grantId, grantVersion, subject, epoch, protocolVersion)`。每个 HTTP 请求重新验凭据。客户端自报名称只供显示。两个客户端可各自使用 JSON-RPC id 1，内部相关键为 `(sessionId, direction, typedRpcId)`；数字 1 与字符串 "1" 不合并。停用、有效期结束、断隧道或授权主体变化使对应会话失效。
- **独立 ID**：设备 ID 选电脑，grantId 标识某个客户端授权，MCP session ID 关联同次连接，RPC id 关联协议消息，内部 streamId 关联一次 HTTP 交换，runId 标识桌面长期任务。只有设备 ID 出现在公网 MCP URL。

## 3. 公网 MCP Streamable HTTP

外部地址固定为 `https://relay.example.com/v1/devices/{deviceId}/mcp`。路径是设备选择器；方法、请求体、应答、会话和内容协商遵循所选 MCP 版本。仓库在工作区 catalog 中固定 SDK 1.32.2，安装包声明的 `LATEST_PROTOCOL_VERSION` 是 `2025-11-25`。MVP 仅协商这一版，显式约束 SDK 可接受版本。更新的 `2026-07-28` 改为按请求声明版本，生命周期和取消语义也有变化，后续须按其规范新增配置和互操作测试。[依赖目录](../pnpm-workspace.yaml) · [桌面依赖](../apps/desktop/package.json) · [2025 传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [2025 初始化](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) · [官方版本说明](https://modelcontextprotocol.io/specification/versioning)

| 请求 | 必需行为 |
| --- | --- |
| 首个 POST `initialize` | 检查 Authorization、Origin、路由和设备可用性。请求为 UTF-8 单条 JSON-RPC 2.0，`Content-Type: application/json`，`Accept: application/json, text/event-stream`。初始化无 session 头。桌面返回协商的版本、serverInfo 和 `capabilities: {"tools":{}}`，成功响应头携带 `Mcp-Session-Id`。客户端提议另一握手版时按初始化规则返回本端支持版本供客户端决定是否继续。显式 HTTP 版本头非法或不受支持则 400。 |
| 后续 POST | 每次带 Bearer、`Mcp-Session-Id`、`MCP-Protocol-Version: 2025-11-25`，保留同样的 Accept。客户端先发 `notifications/initialized`，再 `tools/list` 或 `tools/call`。单条 request 可收到 200 JSON 或 200 SSE；受理 notification 或对服务端请求的 response 返回 202 空体。拒绝批数组。缺必需会话头 400，已授权设备上的未知、过期或不属于该主体的会话 404，客户端重新 initialize。缺版本头优先从该会话绑定的协商值确定，无协商信息按规范兼容默认版判断。 |
| GET | 此配置只在请求所属 POST 上发送 SSE。GET（包括 `Last-Event-ID`）统一 405，附 `Allow: POST, DELETE`。MVP 不宣告持久事件存储或重放能力。客户端可使用普通 POST 完成所有工具调用。 |
| DELETE | 验证相同的主体、设备、会话及版本后关闭该会话及流，返回 200 空体；后续使用旧 ID 返回 404。已启动的业务 run 可按其独立生命周期查询。 |
| SSE | `Content-Type: text/event-stream`，禁代理缓冲，逐事件 flush。每个 `event: message` 的 data 是完整 JSON-RPC 消息，空行结束事件。一个响应只属于一个原始流。可用注释保活，业务通知仅在确有来源且客户端协商支持时发送。最终 response 使用原始 RPC id，随后结束流。首版不发可恢复的事件 ID，也不把生成中的正文拼成进度通知。 |

示例顺序如下。假定设备已在线且此 grant 已被设备主人批准。下例展示 JSON 返回路径；当返回 SSE 时，JSON-RPC 对象位于事件的 data 中。

```http
POST /v1/devices/2294c973-438e-4b19-84f5-eb4e05e95151/mcp HTTP/1.1
Host: relay.example.com
Authorization: Bearer <client-access-token>
Content-Type: application/json
Accept: application/json, text/event-stream

{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"writing-client","version":"1.0"}}}
```

```http
HTTP/1.1 200 OK
Mcp-Session-Id: <opaque-session-id>
Content-Type: application/json
Cache-Control: no-store

{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-11-25","capabilities":{"tools":{}},"serverInfo":{"name":"deepwrite","version":"<desktop-version>"}}}
```

收下 session 后，逐条 POST 以下对象并携带后续请求头。第一条收到 202，第二条返回目标设备清单，第三条返回与本地 `get_app_status` 相同结构的 text content。工具结果中的本机 protocolVersion 是本机控制协议版本，客户端继续使用已协商的 MCP 日期版。

```jsonl
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_app_status","arguments":{}}}
```

公网入口只接收规范路径及允许的方法，拒绝 query 中的凭据、重复安全头及歧义路径。Host 匹配部署域名；有 Origin 时按精确来源白名单校验，无效为 403，无 Origin 的原生客户端照常验 Bearer。浏览器若开放接入才对许可来源处理 OPTIONS、允许协议头并暴露会话头。relay 消费 Authorization，只向桌面传递已验证的身份字段与协议头。禁止透传 Cookie、转发地址、跳对跳头和客户端自带的身份元数据。响应只转发允许的状态、Content-Type、会话头及必要的 Allow、Retry-After，边缘统一加 `Cache-Control: no-store`。

## 4. 桌面与 relay 的反向隧道 v1

### 注册和保活

1. 用户完成本机配对。Main 用设备密钥经 HTTPS 调用 `POST /v1/device/tickets`，取得一次性、60 秒内可兑现的入场票，绑定 deviceId、keyId、凭据代际和受众。Main 只将票交给子进程。它在 `GET /v1/tunnel` 的 Upgrade 请求头中送票，要求 WSS、校验证书和固定服务域名，协商子协议 `dw-mcp-tunnel.v1`。relay 原子消费票并复查密钥状态；版本无交集拒绝升级。票或密钥均不得出现在 URL。
2. 升级后 5 秒内，桌面发送 REGISTER，携带 deviceId、每次启动随机生成的 instanceId、desktopVersion、支持的 MCP 版本和隧道能力。服务端以票确定设备归属，拒绝声明不符或局部版本不兼容，再取得独占路由。REGISTERED 返回 epoch、服务端时间、密钥硬过期时间、心跳间隔、租约和流限额。至此管理页才显示在线。
3. relay 每 15 秒发 PING，桌面回相同 nonce 的 PONG。relay 同时检查数据库中的设备和密钥状态，续发 LEASE，最长 45 秒且不超过密钥到期。双方以单调时钟判断失租，桌面遇到休眠唤醒、网络切换或时钟异常先重新验租。TCP 已连接本身不能证明设备仍在线。
4. 暂时断网按 full jitter 指数退避，初始上界 1 秒、封顶 60 秒，稳定在线后清零。每次重连重新取票、注册并获得新 epoch。401/吊销或到期进入“需重新配对”，认证冲突显示“设备已连接”，不兼容显示“需升级”。手动停用立即停重连。设备主动退出发送 DRAIN，拒绝新流，在有界宽限内处理已受理响应后关闭；撤销等安全事件立即中止交付。

### 帧与状态机

WebSocket 一条 binary message 承载一帧。前 4 字节为无符号大端 headerLength，其后是 UTF-8 JSON 头和可选原始 body 字节。头上限 8 KiB，DATA 单帧最多 64 KiB，禁 WebSocket 压缩。先验长度和类型，再分配内存。控制帧无 body。基础头为 `{v:1,type,epoch?,streamId?,seq?}`，仅握手阶段允许省略 epoch。streamId 由 relay 为每次 HTTP 交换随机生成，在同一 epoch 内不得复用。以下大写词均为新协议帧。

| 帧 | 方向及字段 | 接收语义 |
| --- | --- | --- |
| REGISTER / REGISTERED | 桌面 → relay / 回程；字段见上 | 仅在握手状态接受一次。身份来自已消费的票。 |
| PING / PONG / LEASE | 双向心跳；LEASE 从 relay 发出，含租约毫秒数、keyVersion、serverTime | 控制帧有独立容量。旧 epoch、重复 nonce 或过期租约不能延长连接。 |
| OPEN | relay → 桌面；streamId、method、允许的 headers、traceId、timeoutMs、身份断言 `{tenantId,deviceId,subjectId,grantId,grantVersion,expiresAt,scope}` | path 固定为内存 MCP 处理器。上下文来自当前认证的 relay。先占流配额，校验路由、授权版本、截止时间，再允许收包。 |
| DATA / END（请求方向） | relay → 桌面；DATA 携带 seq 及 body，END 携带 nextSeq | 只在完整有界的 POST 到齐、总长校验且 END 已收后解析和派发。GET/DELETE 用零个 DATA 和一个 END。畸形或半截请求不执行。 |
| HEAD | 桌面 → relay；status、允许的响应 headers | 每个流最多一次；在首段 HTTP 响应体之前提交。MCP 或工具错误也走正常响应。 |
| DATA / END（响应方向） | 桌面 → relay；DATA 携带 seq 及原始响应字节，END 携带 nextSeq | 按字节顺序写回 HTTP writer 并及时 flush。JSON、SSE 注释、空行、多字节中文即使跨帧拆分也保持原样。202 空响应只有 HEAD 和 END。 |
| WINDOW | 消费方 → 生产方；direction、creditBytes | 通知对端指定方向新释放的字节数；由读入有界请求缓冲或成功写出 HTTP 的实际消耗驱动。拒绝负数、溢出和越界。 |
| RESET | 任一方；code、phase、traceId | 一条流独立终止，释放窗口与内存；`CLIENT_GONE` 表示外层响应消费者已离开。`TIMEOUT` 表示本流截止，无回滚含义。 |
| REVOKE | relay → 桌面；grantId/keyId、version、原因 | 拒绝同代及更早的授权，清理相关会话与待批准项，撤设备则关整个隧道。管理端同步阻断入口及后续响应字节。 |
| REVOKED | 桌面 → relay；epoch、targetId、version、traceId | Main 已按目标版本阻止后续执行、移除待执行项并关闭相关会话后才回执。已提交项照实记录。只接受当前连接及目标版本的回执。 |
| DRAIN / GOAWAY | 任一方；reason、graceMs | 拒新流，关闭时清理本 epoch 全部关联。协议破坏或设备撤销的宽限为零。 |

以一次已初始化会话的 POST 为例，下面两行分别是请求 OPEN 和响应 HEAD 的帧头示意。中间的 DATA 携带 HTTP body 原始字节。示例中的短标识只为便于阅读，生产 ID 使用上文规定的随机值。

```jsonl
{"v":1,"type":"OPEN","epoch":"e7","streamId":"s81","method":"POST","headers":{"content-type":"application/json","accept":"application/json, text/event-stream","mcp-protocol-version":"2025-11-25","mcp-session-id":"sessionA"},"traceId":"t93","timeoutMs":90000,"auth":{"tenantId":"tenantA","deviceId":"2294c973-438e-4b19-84f5-eb4e05e95151","subjectId":"userA","grantId":"g12","grantVersion":1,"expiresAt":"2027-01-01T00:00:00Z","scope":"mcp:tools"}}
{"v":1,"type":"HEAD","epoch":"e7","streamId":"s81","status":200,"headers":{"content-type":"text/event-stream"}}
```

例如，同一流中 relay 发送 `OPEN → DATA(0) → END(1)`，桌面可回 `HEAD(200,text/event-stream) → DATA(0) → DATA(1) → END(2)`。另一个 session 的调用可穿插在任意两个帧之间，心跳与撤销可优先发送。每方向 seq 从 0 独立递增，END 必须与已收计数一致。未知流、重复 OPEN、HEAD 后再 HEAD、跳号或关闭后 DATA 均拒绝，发送流级 RESET；畸形头和持续滥用关闭物理连接。WebSocket 在同一连接内可靠有序，因此不设应用层数据帧重发。

初始建议每方向每流 256 KiB 窗口、每设备最多 16 个活跃流、每 grant 最多 4 个普通调用，另预留一个小请求槽。普通槽已满时，只有不超过 8 KiB 的完整 POST 能进入该槽，桌面解析后仅放行取消通知或已获授权的停止操作，其他请求立刻以 429 结束。该槽独立限速；连接级心跳和撤销使用单独控制队列。授权后请求体上限先对齐本地 20 MiB，SDK 的请求体上限需同步设置。按实际接收字节累计检查，超限立即释放。桌面在接收完整 JSON 前按需占内存；每设备请求缓冲总预算初值 40 MiB，reserve 失败时直接拒绝该流，避免多个半包相互等候。响应也累计计量，初值每调用 32 MiB，同时限制单设备待发字节和全服务内存。选择这些值是为容纳大正文并约束慢客户端，最终值须经第 8 节测量。消费者慢时停止发放 WINDOW；超过停滞期限只关闭该流。

### 取消、超时与提交结果

| 事件 | 系统责任与外部可观察结果 |
| --- | --- |
| 显式取消 | 客户端另发一条 POST `notifications/cancelled`，`params.requestId` 指向同会话、同方向、仍进行中的 RPC。通知经独立 streamId 路由，受理回 202。桌面 SDK 把取消信号传给对应执行项。排队或等待批准的调用移除；可协作中止的工作传播 AbortSignal；已提交的写入保留。忽略迟到、未知、跨方向的取消，禁止取消 initialize。原流释放，迟到结果丢弃。[MCP 取消](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation) |
| 外部 HTTP 断开 | 2025 配置下断流本身没有取消业务的含义。relay 发 RESET(CLIENT_GONE)，桌面分离传送响应的 writer 与执行任务；只丢弃后续输出。未完整接收的调用自然不派发。已经启动的 runId 使用业务工具查询或停止。 |
| 达到期限 | 建议注册 5 秒、普通调用等首个响应头 60 秒、总计 90 秒；受控重启可等待响应头和最终结果最多 120 秒，按 `min(凭据剩余有效期, 请求剩余预算)` 取实际窗口。OPEN 按本机单调时钟扣除排队时间，审批不能续长授权。SSE 注释只保活，不延长总期限。到期清队列、尝试中止、释放流。旧工具若无法中止，完成后只记审计。 |
| 隧道断开或进程崩溃 | OPEN 尚未送出可判定未派发。完整请求可能送达后直到可信响应返回，结果均可能未知。relay 不跨 epoch 重发任何 POST、不离线排队，也不向客户端保证 exactly-once。客户端先以新会话读当前 revision、回收站或既有 runId；无法核实时由用户决定。JSON-RPC id 和 traceId 只作关联。 |
| 主动重启 | 已授权的连接器在 Main 受控重启期间短暂存活。先完成操作确认，Main 发出绑定此次 traceId、设备、截止时间和新实例挑战的单次本机交接凭据，再执行既有重启路径。新 Main 通过受 OS 权限保护的本机通道证明持有凭据、确认开关与 profile，接回同一个子进程。`waitForReady:false` 返回已受理的 restarting 状态，默认等待时检查实例已切换并读取真实 rendererReady 后才填结果（持续未就绪明确返回实际状态或超时）。交接期拒绝其他业务调用。普通退出、更新、开关关闭、授权失效或超时使子进程退出。无已批准的本机控制通道时，即使 force 也报不可用；不会在公网提供指定 PID 终止或远程开机。跨隧道重连不能证明重启成功。[本地重启输入与结果](../packages/contracts/src/external-control/run-tools.ts) |

本机 IPC 仅允许工具名、结构化入参、经过校验的主体、traceId、截止时间、取消和受控交接消息。Main 在入队前以及开始有副作用的分支前复核授权、期限、取消和资源版本；既有队列需为远程等待项增加可撤销的执行门。普通 Main 死亡时连接器随即关隧道。仅在已获准重启的有界交接期延续原租约，无法续发凭据时自然过期。

### 错误映射

区分 HTTP 接入、JSON-RPC 协议和工具执行三层。同一故障在已发 HTTP 头之后不能再变更 HTTP 状态。可正常产生结果时走协议响应，已经丢失上游则关闭流并记录 traceId，绝不伪造成功事件。

| 原因或内部码 | 对外表现 | 客户端动作 |
| --- | --- | --- |
| Token 缺失、无效、过期或吊销；来源非法 | 前者 401 + `WWW-Authenticate: Bearer`，后者 403；已认证且设备匹配但缺所需 scope 也为 403 | 更新凭据或修正来源 |
| 设备不在授权范围；会话未知或失效 | 404；同一授权设备的会话失效按 MCP 规则重新 initialize | 核对目标或重新建会话 |
| `NO_ROUTE`、`DRAINING`；`OVER_CAPACITY` | 已获授权但设备离线/维护 503；主体限流 429，暂时性拒绝可带 Retry-After | 只对确定未派发的请求安排新尝试 |
| 包太大、Accept/Content-Type 不支持、协议头错误 | 413、406、415、400；畸形 JSON 或 RPC 用解析错误 -32700 或无效请求 -32600（取不到 id 时为 null） | 修复请求 |
| 有效 RPC 但未知 method、未知 tool 名或参数结构无效 | 分别用 JSON-RPC -32601 或 -32602，带回原 id。针对已知工具，经原有业务校验返回的领域错误采用下一行格式 | 重读工具清单及输入 schema |
| Main 已识别工具但拒绝 | 200 MCP CallToolResult，`isError:true`，text 保留 `external.stale_revision`、`external.busy`、`external.invalid_input`、`external.not_found` 等稳定码及脱敏说明。设备侧 `external.disabled/unauthorized/approval_pending/incompatible/app_unavailable/not_ready` 在工具处理阶段同样保留；与边缘 Bearer 验证失败区分 | 按码处理，修订冲突先重读，待批准先在电脑上处理 |
| `TUNNEL_LOST`、`TIMEOUT`、无效上游帧 | 头未提交时分别给 502、504、502，附 traceId 与 `not_dispatched` 或保守的 `outcome_unknown`；已经发送头则截断响应，客户端按可能已执行处理 | 写操作须核实业务状态，不盲重试 |

## 5. 管理端、签发与有效期

### 凭据与存储

管理端和 relay 共用独立项目的授权库。MVP 使用管理员预签发的高熵 opaque Bearer，适合能设置自定义 Bearer 的 MCP 客户端。传输协议与授权互操作分别验收。只支持 OAuth 自动登录的客户端需要后续增加授权服务器、受保护资源元数据发现、Authorization Code + PKCE、resource/audience 校验和按授权限缩小的刷新流程。预发 Token 路径不宣称实现该 OAuth 流程。[MCP 授权规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)

| 对象 | 签发、权限及边界 |
| --- | --- |
| 管理员 | 管理端独立监听或域名，建议放在受限网络、经组织 OIDC + MFA 登录。会话绑定角色和租户。owner 可建配对和 grant，auditor 只看脱敏状态；跨租户管理另授角色。修改请求校验 CSRF、Origin 并记录操作者。 |
| 设备密钥 | 管理员为指定用户的一台设备签发 `dwd_<keyId>.<secret>`。scope 仅 `tunnel:connect`，受众为本 relay 的取票入口，示例有效期 30 天。仅一次展示，经可信渠道交给桌面主人。Main 用系统安全存储加密保管，Linux 明文后端或密钥环不可用时仅允许本次会话内存使用。 |
| 客户端 Token | 每个外部客户端单独签发 `dwc_<grantId>.<secret>`，scope 为 `mcp:tools`，受众为该设备的规范 HTTPS MCP URL。示例有效期 7 天。可列、可请求执行全工具，具体操作仍受桌面批准及原有工具校验。它不能取隧道票或操作管理端。 |
| 隧道票和会话标识 | 入场票随机、短期、只能兑现一次。MCP sessionId、streamId、traceId 和设备 ID 只作关联，均不授予访问权限。 |

两种长期凭据各用 CSPRNG 生成至少 32 字节 secret。库只存公开标识、前缀、HMAC-SHA-256 摘要与 pepperVersion；pepper 存在库外的 secret store。常量时间比较摘要。钥匙和 Token 使用不同类型及输入域，旧 pepper 保留至对应凭据轮换。TLS、备份、日志及管理员访问分别控制。普通列表响应永远只返回脱敏摘要。凭据丢失通过轮换恢复。

建议表结构如下，时间统一 UTC，由服务器决定过期边界 `now >= expiresAt`。

| 表或运行态 | 关键字段和约束 |
| --- | --- |
| devices | tenantId、deviceId（唯一）、ownerId、label、enabled、createdAt、lastSeenAt、deviceGeneration。禁用或解绑递增代际。 |
| credentials | id、kind、tenantId、owner/subject、deviceId、audience、scope、digest、pepperVersion、version、issuedAt、notBefore、expiresAt、revokedAt、replacedBy、lastUsedAt。deviceId 外键，不允许跨租户绑定；按设备和有效期建索引。 |
| admin_audit | actor、tenant、event、targetId、旧/新有效期、版本、时间、结果、traceId。写授权变更与审计同一事务。 |
| 活动状态 | 单使用票摘要与短 TTL、独占设备连接、epoch、lastPong、流窗口和 grant → 活跃流索引放内存。重启后要求所有设备重新注册；数据库 lastSeen 只表示历史，不能用来判在线。 |

### 管理动作

以下拟议 API 统一位于 `/admin/v1`，界面调用同一服务层。签发与轮换页面只在成功提交后展示一次 secret，禁止第三方脚本、缓存与分析埋点。为变更使用审计操作 ID，重复请求只返回已完成操作的元数据。若一次性 secret 的响应丢失，管理员轮换，旧 secret 即时失效。

| 操作 | 路由与输入 | 事务结果 |
| --- | --- | --- |
| 创建设备 | `POST /devices`，ownerId、label | 返回 deviceId 和固定 MCP URL，初始离线。 |
| 签发 | `POST /credentials`，kind、deviceId、subjectId、明确 expiresAt | 校验归属、角色及期限政策，生成 keyId/grantId 和一次性明文；一份 grant 对应一个外部客户端。 |
| 查看 | `GET /credentials/{id}`、`GET /devices/{id}`、按 owner/device 筛选的列表 | 返回 active/expired/revoked/replaced、到期时间、scope、lastUsed 与相应设备 online/offline/draining、lastSeen；区分“凭据有效但电脑离线”。 |
| 续期 | `POST /credentials/{id}/renew`，newExpiresAt、expectedVersion | 仅在未到期且未吊销时做 CAS，过期后重新签发。续期保留 secret、更新有效期和版本，使旧会话/隧道失效并重新鉴权，以新期限建立租约。 |
| 轮换 | `POST /credentials/{id}/rotate`，expiresAt、expectedVersion | 同事务产生新 secret 并废止旧 secret；替换的 grant 须重新获设备批准。设备轮换先停旧隧道，再由用户录入新密钥。 |
| 吊销、停机 | `POST /credentials/{id}/revoke`，reason；`POST /devices/{id}/disable` | 撤销幂等。撤单个 grant 仅阻断该客户端，撤设备密钥切断其隧道，禁用设备同时拒绝该设备的所有 grant 和配对。恢复设备时重新签发，保留历史。 |

每个 HTTP 请求、票兑换、注册和续租都查当前权威状态。到期定时器主动关闭已有流，长请求在每次输出前检查授权和有效期。单进程内对同一目标串行处理授权变更和新请求准入。事务提交后立即阻止派发与输出、发 REVOKE 或关闭连接，再向管理员报告“入口已撤销”。收到 REVOKED 才显示“桌面已确认”。单个 grant 正常撤销时，其他会话继续工作。等候回执期间暂停向该设备续租，超时则关闭该隧道，标记“租约待失效”，其他客户端须在新连接上重新建会话。服务失联时桌面停止新的远程执行。本机已提交的写入、已离开网络栈的字节均无法收回。

## 6. 设置入口与客户端接入

**桌面主人**进入“设置 → 外部智能体 → 对外 MCP（实验性）”。本机 stdio 与公网各有开关，升级后公网默认关闭。面板首先说明允许获准客户端读取作品、修改正文、调用付费模型及请求重启，并显示哪个 relay 能看到内容。用户录入管理员给的 HTTPS 服务地址、设备 ID 和设备密钥，确认可信域名后测试证书、取票并登记。切换域名须重新配对，任何请求不得把密钥随重定向送往新域名。成功后显示设备名、deviceId、MCP 地址及隧道状态，密钥只显示尾号。

**客户端首次连接**时，桌面收到由 relay 认证的 grantId、签发对象、标签、到期时间和所选电脑。首次 initialize 到来触发本机同意；未决定时保持在预算内或给可读的 HTTP 403 `desktop_approval_required`，批准后客户端重新初始化。相同 grant 合并为一次提示，拒绝后冷却。批准键为服务标识、租户、设备、grantId 和 subjectId 的组合，另存授权策略。客户端自报名称、所用公网 IP、已有本机同名批准均不能获得许可。用户可在设置页单独撤下本机批准，关闭该 grant 的会话，服务端 Token 可仍然有效但下次必须再次获本机许可。

**连接后**展示“在线、重连倒计时、设备被占用、凭据将到期、需重新配对、已停用”等状态，以及最近脱敏活动、最后心跳、正在执行的远程操作。提供“复制此设备 MCP URL”“复制客户端配置模板”“断开”“关闭并清除此机配对”。模板用占位符，客户端 Token 由管理端交给具体客户端，不能通过桌面查看别人的 Token。关闭公开访问立即撤本机执行许可和待批准任务、停止连接器。已启动的智能体运行单独显示，并提供显式停止操作；面板不承诺撤销已落盘写入。

**管理员**在独立管理端先创建设备、签发设备密钥，再为每个外部客户端签发独立 Token。列表按用户、设备和有效期筛选，显示设备在线和凭据状态；详情页可续期、轮换、吊销或禁用，记录操作者。设备 ID 和 URL 可以复制，secret 仅在签发/轮换成功时展示。管理后台不提供“替用户调用工具”。

以下 Codex 示例使用当前本机 CLI 帮助列出的参数，先在客户端启动环境中安全设置对应环境变量，再为两台电脑分别添加条目。域名、UUID 均为示例值，命令未实际执行。只支持 stdio 的客户端仍用本机配置；带 Bearer 的 HTTPS 客户端可直接使用第 3 节的请求。

```sh
codex mcp add deepwrite-home \
  --url https://relay.example.com/v1/devices/2294c973-438e-4b19-84f5-eb4e05e95151/mcp \
  --bearer-token-env-var DEEPWRITE_HOME_MCP_TOKEN

codex mcp add deepwrite-studio \
  --url https://relay.example.com/v1/devices/4dcf9fd7-290e-42b1-b8e8-3b22d0c331e1/mcp \
  --bearer-token-env-var DEEPWRITE_STUDIO_MCP_TOKEN
```

验收顺序为初始化、列出本设备工具、调用 `get_app_status`，再在有可识别测试作品的两台隔离实例上调用 `list_works`。把 home 的 Token 配到 studio 的 URL 必须得到 404。这样能同时检验协议互通、设备选择和授权隔离。

## 7. 全工具暴露的防护

工具清单与桌面注册表等价，调用能否执行由身份、动作、当前资源状态及用户决定。现有普通写工具刻意将 `destructiveHint` 设为 false，部分删除是永久操作。公网权限判断必须看解析后的工具名及 action、目标和参数，而不能靠这个 hint 推断安全。新桌面工具自动进入清单，但须登记远程风险等级；未评级时一律逐次本机确认。[注册表注解](../packages/contracts/src/external-control/tools.ts) · [工具行为与恢复边界](../apps/desktop/src/extras/external-control/skill/SKILL.md)

| 风险及具体工具 | 首版控制 | 验收时观察什么 |
| --- | --- | --- |
| 读取作品、资料、预设和运行结果 | 首次批准须说明可读取的范围；每 grant 单独限速、按实际响应字节计量。将文本视为不可信输入，不允许其中的文字触发 relay 管理操作。relay 不缓存正文。 | 同名客户端无法继承批准，大响应受限，日志不出现正文或搜索词。 |
| 写入、并发编辑与永久删除 | 继续执行原工具所需的 baseRevision、运行占用和确认字段；面向公网另加动作批准。普通写可由用户明确为该 grant 授权。删除、恢复覆盖、全局定义变更、强制操作逐次展示具体影响；审批绑定 grant、工具、归一化参数摘要、资源版本和短期一次性 nonce，提交前重验。 | 用户同时改稿后返回 `external.stale_revision`；批准后更换目标不能复用批准；回收类操作返回原 trashId，永久删除提示无法恢复。 |
| 长篇和共享结构 | 长篇保持预览→确认→使用同一 operations、版本和影响确认值执行；短篇/剧本共享阶段定义需标出影响其他作品。桌面人在场确认只批准显示的具体动作。 | 预览后数据变更须重做预览；拒绝时无变更。[长篇结构实现](../apps/desktop/src/extras/external-control/long-structure-tools.ts) |
| 模型费用、运行控制与预设 | `run_agent`、`preset_test(start)` 设每设备/每 grant 并发与频率预算，遵从现有功能开关与权限模式。新建远程运行记录 grant→runId 关联，普通 grant 仅能查询、答复或停止其授权的运行。本机主人可明确转授指定 run。 | 两个 grant 互猜 runId 无法读取或停止对方运行；调用超时不重复启动。 |
| 重启、窗口操作与业务中断 | `open_in_app` 提示可能切换用户页面；重启需要本机确认，force 单独说明会影响正在运行的任务和未保存内容。保留更新、备份和存储迁移检查。 | 更新时拒绝重启，普通退出不会被公网唤醒；能分辨重启已受理、已切换进程、结果未知。 |
| 网络与资源耗尽 | 对认证前连接、IP、租户、设备、grant 分层限流，限制 headers、body、帧、会话数和待批准数；心跳、撤销、取消保留控制容量。禁止边缘公共缓存及代理自动重放 POST。 | 慢读、断隧道、大输入同时发生时，另一设备仍可用，内存回到基线，撤销不会排在大响应之后。 |
| 秘密外泄与审计 | relay 仅留时间、traceId、主体/设备内部 ID、状态码、字节数和耗时。本机另记工具、脱敏目标、批准与提交阶段，覆盖读写两类；本机现有审计继续服务 stdio。配置代理、异常上报与管理页一并屏蔽凭据、原始帧、工具实参和结果。建议活动元数据保留 30 天，管理变更 90 天，由部署者设置。 | 用合成 secret 和作品标记检查日志、错误页、监控及导出；只出现可追踪的脱敏记录。 |

将已发起的调用分为“待批准、已受理、已提交、已返回、结果未知”。只有能从工具执行点证明提交的动作记录“已提交”；其他动作在断线时保守显示未知。首次全工具授权与单次高风险确认独立计时，拒绝、到期、锁屏时尚待确认的操作均释放，远程不能替人点击确认。桌面 renderer 经 preload 发设置意图、读脱敏状态；密钥保存、网络连接与权限判定在 Main/连接器，UI 文案按仓库 i18n 约束接入。

## 8. 实施顺序与发布门槛

下表的“公网项目”指 **`/Users/wenjia/project/deepwritemcpremote`**（独立转发服务 **和管理端**），“桌面项目”指 **`/Users/wenjia/project/deepwrite`**（全部桌面接入）。从空目录开始实施。每阶段列的是未来交付及验证，本文没有实现线上端点。跨项目互操作证据使用同一个隧道版本、相同测试向量和构建版本。

| 阶段及依赖 | 项目和交付边界 | 通过条件 |
| --- | --- | --- |
| 0 · 固定边界 | 公网项目建协议样本与错误表。桌面项目从注册表生成目录快照，采集隔离 stdio 基线、运行与重启行为。双方确定 2025 配置 | 清单名字、schema、annotations 可逐项比较。固定跨语言样本覆盖未知版本、断帧、序号及错误。记录直连下 `get_app_status` 的连接时延与单调用大小作为参照。 |
| 1 · 授权与路由，依赖 0 | 公网项目实现 SQLite 迁移、管理员登录、设备管理页、签发/续期/轮换/吊销、取票、WSS 独占注册、在线状态。桌面项目实现默认关闭的配对、密钥保管、出站连接 | 两台隔离电脑可独立在线，同 ID 冲突可见；过期、撤单个 grant、撤设备、模拟休眠、重复兑换票、服务重启均有可断言结果。管理员角色和跨租户访问测试通过。 |
| 2 · MCP 与流转发，依赖 1 | 公网项目实现有界 HTTP 转发、背压和状态码。桌面项目接入 SDK 处理器，先以隔离只读试验验证传输、身份、会话和两设备数据 | 用真实 HTTP MCP 客户端完成初始化、列清单、状态读取。验证 JSON/SSE 两种响应、202 空体、GET 405、DELETE、未知 session 404、交叉 Token 404；中文跨帧及慢读输出按字节相等。此阶段只用于内部测试。 |
| 3 · 全工具及远程授权，依赖 2 | 桌面项目接回全部现有工具、原有业务保护与远程审批，涵盖运行归属、审计、受控重启交接。公网项目接通撤销、长流截止与关联追踪 | 在一次性隔离数据上，40 项逐项比较本地/远程清单和成功/拒绝结果结构。重点跑修改后修订冲突、永久删除拒绝、预览后冲突、run 启停、到期后拒绝待批准写、重启单双等待模式、强制重启确认。模拟“成功写入后丢失回包”，重连后只有一次写入。 |
| 4 · 实验性 MVP，依赖 3 | 桌面项目交付设置交互、客户端配置与隔离桌面验收。公网项目交付管理端操作验收、独立部署、监控、恢复与容量报告 | 由操作者走一遍签发→本机配对→外部客户端访问→续期→吊销→确认设备在线但该客户端失效。人为切断 WSS 和 HTTP 两侧，验证新旧 epoch/会话隔离。全工具对经授权客户端开放后才可发布 MVP。 |
| 后续 · 按使用量演进 | 公网项目可增加 OAuth 登录、独立授权服务与按设备归属分片；桌面项目按需增加新版 MCP 适配 | 先用真实客户端验证各版本独立的生命周期与取消规则。扩多实例前引入共享授权库、带 fencing 的路由租约、跨实例撤销广播与确认；不能让两个实例独立认领同一设备。 |

性能门槛先以**验收目标**记录，实测后调整。固定同一设备、同一合成数据、两台客户端和相同网络条件，记录直连基线、反代空载 RTT 与经 relay 的 p50/p95。持续运行 16 路并发，含一条慢读流与一条大正文，统计新增内存、首事件时延、心跳间隔、撤销生效以及结束后的资源回收。以“同机房 p95 转发附加耗时低于 50 ms（扣除网络 RTT 与业务耗时）”“吊销确认后新调用通过数为零”“掉线设备最多一个租约周期转离线”“慢流无法突破配置字节预算”为初始验收目标。管理端、桌面面板需以真实操作验收，纯布局改动不单设性能目标。

桌面阶段使用隔离 profile，按仓库约定运行 `pnpm verify:fast` 与受影响的 `dwtest` 功能验收。另用一个真实 stdio MCP 客户端和一个真实 HTTP MCP 客户端覆盖两个入口；`dwtest app call` 直接访问本机 control socket，只能证明后半段。公网项目独立运行单元、HTTP/WSS 集成、认证并发和资源上限测试。回滚时先在管理端禁用 relay 准入并关闭已有隧道，再关闭桌面实验开关，本机 stdio 仍按原设置工作。[仓库验证说明](verification.md) · [隔离桌面验收路径](../.agents/skills/verify-deepwrite/features/external-control.md) · [dwtest 控制客户端](../tools/dwtest/lib/control.mjs) · [本机监听测试](../apps/desktop/src/extras/external-control/control-server.test.ts) · [本机桥接测试](../apps/desktop/src/extras/external-control/bridge-connection.test.ts)
