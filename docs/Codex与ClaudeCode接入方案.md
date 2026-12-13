# DeepWrite 本机智能体接入方案 · Codex 与 Claude Code

2026-12-13 · 方案评审稿 · 对照仓库 `e30ce2c2` 和桌面版 2.0.2

[打开 Codex 设置原型](Codex与ClaudeCode设置原型.html#codex)　[打开 Claude Code 设置原型](Codex与ClaudeCode设置原型.html#claude-code)

## 1. 先回答能不能直接用

**这台 Mac 上，两套执行器都能找到，两套 CLI 都报告已登录。** 建议把它们做成「设置 → 实验性功能」里两个独立的来源。用户开启后，DeepWrite 优先使用已有程序，让程序自己处理账号和续期。只有选定程序确实缺失或登录失效，才出现安装或登录引导。

| 用户关心的事 | 方案 A · Codex | 方案 B · Claude Code |
| --- | --- | --- |
| 这台机器已有的执行器 | `~/.local/bin/codex`，0.177.4，经链接指向 Node 安装 | `~/.local/bin/claude`，2.1.346，经链接指向原生版本目录 |
| 这台机器的登录 | `codex login status` 退出 0，ChatGPT | `claude auth status --json` 退出 0，`loggedIn=true`、`authMethod=claude.ai`。加受限选项复查仍已登录 |
| 对话从哪里走 | 本机 `codex app-server`，标准输入输出上的双向 JSON-RPC | 原版 `claude -p`，从标准输入接收请求，按行返回 `stream-json` |
| 模型怎么选 | 从 `model/list` 取目录和推理档位，发起本轮时核对 | 首选「CLI 默认」，可显式选别名，实际模型以本轮事件为准 |
| 免登录的条件 | 当前用户的 Codex 认证可用，当前集成符合 OpenAI 的使用条件 | 原版 CLI 可以使用自己的登录，产品形态和计费方式也须符合 Anthropic 的条件 |
| 不能沿用时 | 提示处理同一个 CLI 的登录，或选择另行授权的产品接入方式 | 在官方 CLI 处理账号，或明确改用用户自己的 API / 云服务配置 |

**建议先验证 Codex 的完整写作流程，同时验证 Claude Code 的配置隔离与适用条款。** 两条路线都优先使用本地程序。正式开放前，各自通过下文的身份、工具和发布检查。一条暂时不可用时，另一条仍能独立工作。

### 已验证到哪一步

- **本机实测**　macOS arm64。PATH 还包含 ChatGPT.app 内的 Codex 候选，本次选用独立安装的 CLI，未调用 App 内的副本。在作品目录之外查询版本、帮助和登录状态。仅保留状态和认证类型，未直接读取凭据文件、提取令牌、登录或登出。版本是本次样本，不作为最低版本声明。
- **隔离实测**　在临时主目录里用无正文、无写能力的示例 MCP 服务，仅验证连接和工具发现。Codex 使用空的 `CODEX_HOME`，创建临时线程，没有发送 `turn/start`。Claude Code 使用空的 `CLAUDE_CONFIG_DIR` 和空输入流，没有发送提示词。两者都发现了示例 `list`。具体差异见第 4、5 节。
- **尚待验证**　没有让模型生成内容，没有调用真实写作工具，没有验证订阅额度、正式安装包、Windows 或 Linux。在本机终端查到登录，不足以保证从桌面启动时环境相同。原型中模型、权限效果和写作结果均为模拟。

### 发布时的授权边界

| 场景 | 决策 |
| --- | --- |
| Codex 本机实验 | [OpenAI 的 App Server 认证说明](https://learn.chatgpt.com/docs/app-server#auth-endpoints)允许已有本地或开源应用继续使用该认证方式，建议迁移到 Sign in with ChatGPT，并明确排除商业或托管服务。新集成先确认是否适用，禁止把个人 CLI 登录接到小站、账号池或云端网关。 |
| Codex 对外提供 | [本仓库声明源码可用](../README.zh-CN.md#许可证)，不能据此推定具备开源合作资格。需要产品级授权时按 [Sign in with ChatGPT](https://developers.openai.com/siwc/quickstart) 核实合作资格，身份登录与计划用量分别授权。可保留[本机 app-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)作为执行器，但这条路可能需要首次同意，凭据须单独设计。另可让用户自行选择已有 API 模型。 |
| 在本机运行 Claude Code | [Anthropic 的产品使用和凭据条款](https://code.claude.com/docs/en/legal-and-compliance)区分用户亲自使用原版程序和第三方代用订阅。遵守适用商业条款，保留原版程序及其内置认证方式，由用户自行认证、直接结算。不得在 DeepWrite 内提供 Claude.ai 登录、收集会话令牌或替用户转发个人订阅请求。 |
| Claude Code 内嵌写作 | [个人运行的计费说明](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)解释了登录方式与消耗来源，不授予第三方集成权。DeepWrite 代为编排 `-p` 的形态需确认适用范围。未确认前仅显示本机状态，不开放该订阅执行路径。产品集成可选用户明确授权的 Console API 或受支持云服务，遵循 [Agent SDK 的认证要求](https://code.claude.com/docs/en/agent-sdk/overview)。 |

**产品侧判断由发行配置和厂商政策决定。** 设置页不能让用户勾选「我已获许可」解锁。若不可用，保留「已登录」并说明具体原因，提供可选途径。禁止自动改用 API Key、换账号或扣另一份额度。原型的「可使用」场景假设对应条件已经满足。

**原有订阅不能内嵌时，仍可保留作者的使用习惯。** 在厂商允许用户自行使用原版 CLI 的场景下，可另行提供「在官方工具中继续」的协作方式。作者自己在官方程序发起和控制对话，DeepWrite 仅在作者明确授权后为指定作品提供限时 MCP 工具。对话留在官方程序，提案回到 DeepWrite 审批。这个方式牺牲了应用内连续对话，但无需把账号搬到 DeepWrite。它也需要单独核实厂商条件和本轮桥接能力，不自动开启全局外部控制。

## 2. 从反重力现状复用什么

以当前代码为准。[早期短篇设计](反重力短篇接入设计.md)和[反重力设置设计](反重力实验性功能设置设计.md)记录了演进过程。现有入口已覆盖短篇、剧本、长篇，也已有第二个使用同一写作工具层的云端来源。

| 现有实现 | 当前行为 | 两套新方案的处理 |
| --- | --- | --- |
| [可执行文件探测](../apps/desktop/src/main/antigravity-executable.ts)与[设置状态](../apps/desktop/src/main/antigravity-setup.ts) | 探测绝对路径、版本、特性和指纹，优先可用的本机程序，启动时再次校验 | 继承探测和运行锁。去掉反重力特有的 T3 目录、独立账号、导入 RT、下载和更新流程 |
| [运行入口](../apps/desktop/src/main/ipc/external-agent-hosts.ts)与[适配器表](../apps/desktop/src/utilities/agent-entry.ts) | `session.prompt` 按 `externalAgent.provider` 路由，Main 解析作品、团队和运行配置，Agent Utility 执行 | 在 `antigravity`、`official-agent` 旁增加两个来源。保留原先的会话、提案、停止和错误展示 |
| [Core 映射](../apps/desktop/src/utilities/antigravity-mapping.ts) | `buildWorkMappingSources` 从有效作品、绑定库和团队生成来源清单，算各文件 SHA-256 和整树 `treeHash`。[云端入口](../apps/desktop/src/utilities/core-entry.ts)已复用 | 抽出来源清单和副本维护。单独渲染规则，避免把 ACP 的 `read_file`、`TypeName` 或 `inheritMcp` 指令交给其他 CLI |
| [权限](../apps/desktop/src/utilities/antigravity-permission.ts)、[运行循环](../apps/desktop/src/utilities/antigravity-run.ts) | ACP 先发权限请求，核对会话、工具、路径和参数，给匹配的 MCP 调用一次许可。原生编辑仅限素材、技能副本，索引只读 | 保留路径与作用域校验。两套新协议没有保证逐次提供同样的 ACP 前置事件，授权移到 DeepWrite 工具入口 |
| [MCP 服务](../apps/desktop/src/utilities/antigravity-mcp.ts)、[桥接入口](../apps/desktop/src/extras/antigravity/bridge-entry.ts)与[团队配置](../apps/desktop/src/utilities/antigravity-tool-config.ts) | 每轮局部套接字、令牌文件和 stdio 桥。主智能体用 `deepwrite`，反重力成员另用 `deepwrite_work` | 复用传输与清理逻辑。每轮只注入一个专用服务器，首期不透传成员、用户全局 MCP 或外部控制端点 |
| [正文工具](../packages/pi-runtime-adapter/src/external-agent-writing-tools.ts)与[库回写](../apps/desktop/src/utilities/antigravity-writeback.ts) | 正文改动走现有事件和提案。库条目按基线显示增删行、其他绑定作品、只读和冲突 | 保留两条保存路径和 Core 最终写入权。拒绝、超时、取消均不得变成「已保存」 |

### 作品映射如何落地

反重力默认在 `<profile>/antigravity/works/<workId>/` 生成 `AGENTS.md`、`.agents/rules/`、`.agents/agents/`、`.agents/skills/<slug>/SKILL.md` 和 `materials/`。若上级存在外部 `AGENTS.md` 或 Git 工作区，会重新选择隔离目录。素材索引 `materials/INDEX.md` 和规则是固定文件。素材多时缩短摘要，再退到按索引查找。正文、剧情和人物文档没有整份复制进去。

建议两种来源共用下面的逻辑结构，**用户的登录目录、CLI 的工作目录和 Core 的副本目录三者分离**。不改变已有反重力目录。首期收紧原生文件访问，智能体通过 MCP 按条目读取和修改副本，Core 保留实际路径。

```text
<profile>/local-agents/<provider>/<profileKey>/
  works/<workKey>/
    materials/INDEX.md                 固定索引
    materials/<库>/<条目>.md           绑定素材副本
    .agents/skills/<slug>/SKILL.md     统一内部格式，保留技能原文与标题映射
    .deepwrite/manifest.json           kind、来源 ID、baseRevision、sha256
    .deepwrite/bases/<sha256>.md       计算差异所需的基线
  runs/<runId>/cwd/                    独立空目录，仅允许受控的本轮规则
  runs/<runId>/private/                临时桥接配置和短期令牌，CLI 不以此为 cwd
```

1. **准备**　从真实工作区解析类型、作品 ID、绑定关系、角色和语言。Core 对同作品的准备、修改和结算串行化，路径键用内部 ID 安全编码，不能拼用户输入。未改副本跟随来源更新，改过的保留旧基线。解绑的干净副本删除，脏副本保留在待处理区，立即从可见工具列表移除。
2. **投递**　Codex 用 `developerInstructions`，Claude Code 用 `--append-system-prompt-file` 指向只读临时文件。启动时只提供通用写作规则和允许的工具名。通过本轮隔离检查后再发送作品角色、任务和简短索引。素材和技能内容按需读，作为参考数据进入上下文。团队原生格式、自动加载技能和脚本执行留待独立验证。
3. **副本工具**　建议新增 `list_refs`、`read_ref`、`edit_ref`。只接受清单内的条目 ID 和受限字段，编辑还需匹配副本哈希。服务器从本轮绑定解析路径，拒绝任意文件名、链接、越界路径、替换清单、固定文件和内置库写入。每次实际操作前复核绑定与文件身份。
4. **回写**　运行结束或重新打开对话时显示未结算项。沿用增删行、来源库、共享影响和「确认回写 / 放弃」。应用前再次核对副本哈希、库项目版本和 `baseRevision`。若另一个来源已修改同一条目，保留冲突副本供比较。技能回写保留原 frontmatter 语义，不能把生成的 slug 覆盖到原库。
5. **隔离**　`profileKey` 表示已确认的本机执行身份，不含邮箱或令牌。身份不可稳定区分时只用本次授权周期，不跨周期恢复原生会话或展示旧副本内容。临时工作根按当前平台验证上级规则、软硬链接和权限。崩溃后清理失效的本轮资源，保留未决提案和副本。

## 3. 两边共用的本机检测

### 选程序

1. 开关默认关闭。第一次打开或点击「重新检测」才探测。优先级为用户固定的启动入口 → 当前进程 PATH 中的绝对目录 → 平台常见目录 → 手动选择。固定位置失效时先说明原因，由用户选择是否恢复自动查找。
2. macOS / Linux 补查 `~/.local/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 及已知 Node 安装入口。Windows 查找原生 `.exe`、用户安装目录及可验证的 npm 启动器。GUI 不一定继承终端 PATH，尤其是 Node 版本管理器。Windows 与 WSL 按两套环境处理。参见 [Claude Code 安装说明](https://code.claude.com/docs/en/setup)和 [Codex CLI 参考](https://developers.openai.com/codex/cli/reference/)。
3. 允许官方安装器的符号链接，保留稳定入口，检查真实目标和来源并去重。跳过空 PATH、当前作品内的程序和无法验证的脚本。对 npm 包装器验证其包入口与 Node 依赖，必要时用已验证的 Node 加固定入口。不要将 `.cmd` 当普通可执行文件，也不要拼 shell 命令、读取 shell 启动脚本或静默使用私有 App 包内的副本。若厂商提供受支持的桌面端命令行入口，也按同样规则探测后复用。
4. 从干净目录用参数数组检查 `--version`、子命令和所需选项，建议单步 3 秒，冷启动可手动重试。限制输出、检查签名或安装来源，对陌生程序先显示真实目标。识别多个版本时优先兼容的本机版本，记录来源和版本。升级、入口目标变化、权限不足、架构不符和缺依赖均单独提示。
5. 找不到才显示「选择已有程序」「查看官方安装说明」。首期不捆绑、下载、替换、升级或卸载 CLI。关闭开关只撤销 DeepWrite 的入口，保留本机账号和程序。运行中禁切路径或身份，先停止再切换。

### 选身份

探测和实际运行使用相同用户、启动入口、认证目录、代理及受控环境。保留操作系统与钥匙串所需上下文，按明确来源选择本机配置。识别环境变量覆盖、非默认网关、组织策略和预期计费来源的差异，检测阶段只记录来源类别。用户确认前不把作品交给未知端点，不把另一个服务的密钥、调试变量或整份父进程环境转交子进程。

| 状态 | 设置页反馈 | 允许发送作品吗 |
| --- | --- | --- |
| 未找到 / 不兼容 | 定位已有程序或查看官方说明 | 否 |
| 已找到，未登录 | 提示对应 CLI 的官方登录方式，完成后复检 | 否 |
| 已登录，接入方式待确认 | 显示已登录和限制原因，避免引导重复登录 | 否 |
| 账号、服务端点或计费变化 | 停止自动续用，明确说明新来源并重新确认 | 否 |
| 策略阻止 / 无法隔离 | 显示受限项目，保留用户原设置 | 否 |
| 暂时离线 / 检测超时 | 保留上次成功时间和目录，标为过期，提供重试 | 否 |
| 程序、身份和接入条件通过 | 在模型配置中显示该来源 | 发送前仍须核对本轮隔离和工具清单 |

设置页只展示脱敏摘要。不要让用户粘贴 Cookie、会话令牌或 RT，不读取浏览器数据，不复制厂商凭据文件，不替 CLI 刷新或登出。浏览器、桌面应用、CLI 分开判断。仅仅看到 ChatGPT 或 Claude 桌面应用已打开，无法判断选中的命令行是否有权使用同一账号。

## 4. 方案 A · Codex

### A1. 让 Codex 管理 ChatGPT 登录

采用 [Codex App Server](https://learn.chatgpt.com/docs/app-server)。它提供线程、审批、流式事件和取消能力，适合嵌入现有对话。首期每轮启动独立的本机进程，使用 stdio，不监听 TCP，不接管用户已打开的终端或桌面进程。

1. 找到 `codex` 后核对 `app-server --help`，用 `codex login status` 快检。保持当前用户实际使用的 `CODEX_HOME` 及凭据存储方式。按[官方认证说明](https://learn.chatgpt.com/docs/auth)，CLI 和 IDE 扩展共享缓存，文件或系统凭据库由 Codex 自己处理。不要为隔离作品而重定向到一个空的登录目录。
2. 在允许本机集成的版本内，用 `codex app-server --stdio` 建立连接。发送 `initialize`，如实填写 `clientInfo.name=deepwrite` 和版本，成功后发 `initialized`。App Server 的逐行消息省略 `jsonrpc` 字段，后面的标准 MCP 桥仍使用 JSON-RPC 2.0。两套解析器分开。
3. 用 `account/read` 传 `refreshToken=false` 查询实际运行身份，不强制刷新。区分 `chatgpt`、`apiKey`、其他提供方和空账号。空账号且 `requiresOpenaiAuth=true` 才提示缺登录。不要求 OpenAI 登录的自定义提供方需要单独核实。收到 `account/updated` 后重读并使旧目录失效。
4. 确需登录时，引导用户在同一环境执行 `codex login`。仅在适用的客户端中，用户主动操作后可走官方 `account/login/start` 的 ChatGPT 浏览器流程，处理完成、取消并重新查询。不得替换已有账号或将原有登录转给自建 HTTP 客户端。
5. 分页调用 `model/list`，隐藏不可见项，保留 `model`、`displayName`、`supportedReasoningEfforts`、默认档位和输入模态。按来源、程序指纹、账号和工作区隔离缓存。首次加载、手动刷新或身份变化时更新。目录只表示候选，模型不可用时保留原选项并要求重选。

### A2. 每轮只接入本作品的 MCP

**实测发现配置会合并。** 在 0.177.4 的临时用户配置中预置一个只记录启动标记的示例服务 `existing`，再通过 `thread/start.config` 添加 `deepwrite`。不启用实验协议，不写真实配置，按线程查询全部服务和工具。

| 输入 | 观察结果 | 对实现的影响 |
| --- | --- | --- |
| 空配置，只加本轮服务 | `readOnly`、网络关闭，发现 `deepwrite.list` | 可以给本轮临时线程注入 stdio MCP |
| 用户已有 `existing`，只加新服务 | 两个服务实际启动，双方都返回工具 | 新服务不会自动替换原有配置 |
| 仅给进程传 `-c mcp_servers.existing.enabled=false`，线程另传新服务 | `config/read` 显示禁用，但旧服务仍启动 | 不能只相信进程级配置 |
| 在同一份线程配置里同时禁用旧服务并添加新服务 | 旧服务仍列名，工具为空，未产生启动标记。只发现本轮工具 | 要核对是否真正启动、是否有工具，不能只数名称 |

本机测试同时关闭了 `apps`、`plugins`、`hooks`、`shell_tool`、`unified_exec` 和 `code_mode` 特性。只验证了示例服务的启动行为。实际使用时需对照[配置参考](https://developers.openai.com/codex/config-reference/)，特别检查[用户级技能的自动发现](https://developers.openai.com/codex/skills/)及其依赖。功能开关本身不构成文件或进程隔离。

**拟定调用顺序**

1. 在启用任何可读作品的工具前，校验程序版本、组织要求和可信启动环境。启动时限制插件、应用、钩子、命令及代码执行。用 `config/read` 按本轮 cwd 检查有效来源，只提取必要字段，立即丢弃原文。对会在检查之前加载的非受控扩展，无法证明安全则拒绝启动写作。
2. 用本轮随机服务名避免与现有 `deepwrite` 重名。把已知非本轮服务逐个设为 `enabled=false`，与新服务放在**同一个** `thread/start.config.mcp_servers` 对象。新服务指定已验证的桥、参数、受限环境、`required=true`、`enabled_tools` 和 `tool_timeout_sec=90`。服务器名和工具必须与本轮登记表匹配。禁止修改用户 `config.toml`。详见 [MCP 配置](https://developers.openai.com/codex/mcp/)。
3. 建立临时线程，指定 `cwd`、`ephemeral=true`、`sandbox="read-only"`、`approvalPolicy="on-request"`、`approvalsReviewer="user"`，传入选定模型。拒绝命令、原生改文件、额外网络或目录权限。禁用 shell、联网搜索、自动加载未授权技能与其他执行入口，在目标版本验证实际效果。[只读沙箱仍可能读文件或执行命令](https://learn.chatgpt.com/docs/agent-approvals-security)，不能仅靠审批回调保证隔离。
4. 先用无作品内容的说明启动，核对返回的 `modelProvider`、模型、沙箱、`instructionSources` 和审核人。调用 `mcpServerStatus/list` 并传入 `threadId`，检查所有分页，核对桥接握手、状态和工具集合。发现多余能力、必要服务未启动、全局指令污染或政策冲突时，销毁线程并禁止发送。若要通过 `developerInstructions` 传递角色，只放通用规则，具体作品上下文放到通过检查后的输入。
5. 发送 `turn/start`，传 `threadId`、所选 `model`、支持的 `effort` 和 `input`。把 `item/agentMessage/delta` 转回复增量，`item/started`、`item/mcpToolCall/progress`、`item/completed` 转工具卡，`thread/tokenUsage/updated` 转用量。最终按 `turn/completed` 区分完成、中断和失败。
6. 对 `item/commandExecution/requestApproval`、`item/fileChange/requestApproval` 返回拒绝，权限申请不授予额外能力。对无法可靠绑定的 `mcpServer/elicitation/request` 拒绝，不据其自动打开 URL。若当前版本需要原生 MCP 确认，仅允许经验证的本轮服务和显式工具，仍须经过第 6 节的业务校验。停止时调用 `turn/interrupt`，有界等待终态。

**备选**　[命令行参考](https://developers.openai.com/codex/cli/reference/)中的 `codex exec --ignore-user-config` 可跳过用户配置并保留认证目录。它是 `exec` 选项，本机 `app-server --help` 未列出。若考虑这个备用入口，须重新验证 MCP、凭据存储选择、沙箱、审批和事件，不静默降级。动态工具 `dynamicTools` 在本机协议中仍属实验字段，首期不依赖。

## 5. 方案 B · Claude Code

### B1. 优先使用用户的原版 CLI

1. 定位 `claude`，检查版本及所需选项，保留实际的 `CLAUDE_CONFIG_DIR`。按[官方认证文档](https://code.claude.com/docs/en/authentication)，不同目录可对应不同登录，连 macOS 钥匙串条目也可不同。CLI 自行取得与刷新凭据。切换工作目录无需搬动账号目录。
2. 查询 `claude auth status --json`，校验退出码和 `loggedIn`，按 `authMethod`、`apiProvider` 识别 Claude.ai、Console / API、第三方云或未知来源。仅在有字段时展示有效期提示。再用实际受限参数和环境复查。普通状态和受限状态不一致时显示「运行身份不同」，不要求用户盲目重登。检测不主动运行第三方凭据助手。
3. 缺登录时给出同一 CLI 的 `claude auth login` 或交互式 `/login` 说明。用户在官方程序中完成授权后回到设置复查。若只有个人订阅且产品适用条件未明，保留检测结果，进入「当前接入方式不可用」。API 或云服务需要用户主动选择，单独确认计费和目的端。
4. CLI 路线默认不传 `--model`，显示「CLI 默认」。需要显式指定时只提供已验证别名或模型 ID，标明别名并非账号权益列表。推理档位只在版本与模型均有依据时开放。按 `system/init` 和结果核对实际模型，模型变更要告知用户。不要编造模型数、统一推理等级或套餐余量。

### B2. 限定工具和输入输出

下列为参数设计，实际以参数数组启动，正文不进命令行。示意中的名称按每轮动态生成，例子只列出了两个只读工具。

```text
claude -p --restricted --no-chrome --disable-slash-commands
  --strict-mcp-config --mcp-config <本轮私有配置路径>
  --tools "" --allowedTools mcp__dw_run__list mcp__dw_run__read
  --permission-mode dontAsk --permission-prompts none
  --input-format stream-json --output-format stream-json
  --verbose --include-partial-messages --no-session-persistence
  --append-system-prompt-file <本轮只读规则路径>
```

- **保留认证**　[非交互模式文档](https://code.claude.com/docs/en/headless)说明 `--bare` 不使用用户的 Claude.ai 登录。需要复用本机登录的场景不要开启它。后续版本默认行为若改变，复检同一执行模式，无法证明身份一致就停止。显式使用 API 的独立路径可评估 `--bare`。
- **限制内置能力**　按 [CLI 参考](https://code.claude.com/docs/en/cli-reference)，`--restricted` 忽略用户、项目和本地设置，保留受管策略。`--tools ""` 收起内置工具，MCP 要另行限制。`--allowedTools` 只预批逐个列名的本轮工具。[`dontAsk`](https://code.claude.com/docs/en/permissions)拒绝需要询问的其他操作，不能替代服务端鉴权。禁止跳过全部权限检查。对仍可用的内建结束动作等按版本验证。
- **控制额外上下文**　按[环境变量参考](https://code.claude.com/docs/en/env-vars)评估仅给本轮设置 `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`、`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`、`CLAUDE_CODE_DISABLE_ATTACHMENTS=1`，防止读取额外指令、记忆和展开任意文件引用。必要时用 `ENABLE_TOOL_SEARCH=false` 提前加载小型工具表。检验受管插件和钩子，不擅改组织策略。
- **注册 MCP**　按 [Claude Code MCP 文档](https://code.claude.com/docs/en/mcp)生成只含本轮 stdio 桥的 `mcpServers`。每台服务器的 `timeout` 单位是毫秒，建议 90000。若组织部署独占的 [managed-mcp.json](https://code.claude.com/docs/en/managed-mcp)，严格模式可直接启动失败。显示策略冲突，不移除限制重试。
- **隔离实测**　在临时 cwd 放另一个示例 `.mcp.json`，以受限、严格配置、空内置工具和空输入流启动 2.1.346。只有传入的服务记录了 `server/discover`、`initialize`、`notifications/initialized`、`tools/list`。对探测方法返回 `-32601` 后仍能发现工具。该实验不能证明真实调用、所有插件或组织环境均已隔离。
- **开始和结束**　先做无正文预检并验证本轮桥已连接，再开放调用、写入用户消息和必要上下文。`system/init` 可晚于输入，不能作为发送前唯一凭据。预检不能确认来源或隔离时，先停在设置页。校验初始化中的工具、服务器、插件和模型。处理 `stream_event` 增量，用 `assistant` 完整消息校正，按 `tool_use.id` 与 `tool_result.tool_use_id` 关联原生事件，避免重复显示。根据 `result`、错误标记和退出状态结算。只有退出码 0 不足以证明改稿已保存。
- **取消**　先失效本轮工具，再停止输入、请求 CLI 终止，有界等待退出。Windows 管理本次子进程树，绝不按进程名终止其他 Claude 会话。

**备选**　[Claude Agent SDK for TypeScript](https://code.claude.com/docs/en/agent-sdk/typescript)支持 `pathToClaudeCodeExecutable` 指向已有程序，并提供 `canUseTool`、`supportedModels()` 等接口。预批的调用可能跳过 `canUseTool`，服务端仍须逐次检查。若后续需要双向审批和更细事件，评估 SDK 与本机版本矩阵，排除重复携带平台二进制。切到 SDK 仍需遵守产品认证条件。不能用它把个人订阅变成 DeepWrite 登录。

## 6. DeepWrite 自己负责的权限和写作流程

### 一轮改稿如何完成

以短篇《雾港来信》为例，用户要求「把开头改得更有悬念，保留灯塔设定」。

| 顺序 | 谁来做 | 用户能看到什么 |
| --- | --- | --- |
| 1 | Main 核对开关、身份、计费来源、作品与该对话的模型。Core 准备绑定素材和技能的清单 | 模型栏显示来源与选定模型，尚未读取正文 |
| 2 | Agent Utility 建立本轮桥，校验 CLI 能力和 MCP 服务，把该作品的服务从「仅发现」切到「可调用」 | 只在本轮显示「写作工具已连接」 |
| 3 | 智能体调用 `list`、`read` 和 `read_ref`，按目标 ID 读取开头与灯塔设定 | 工具卡显示读了哪个文档或条目 |
| 4 | `edit` 提交正文提案，进入现有审批流程。服务等待保存、拒绝、冲突或转为待处理 | 可以比较原文与改稿，拒绝后原文不变 |
| 5 | 如另有 `edit_ref`，只改变绑定库副本。结束时收回连接、令牌和子进程 | 单独出现回写卡，列出共享影响。正文批准不会一起批准改库 |

### 三层校验

**厂商身份**决定由谁运行、谁付费。**桥接身份**决定哪个客户端能调用本轮工具。**作品授权**决定能读什么、能提交哪类改动。任一层校验失败都应拒绝调用。

- **传输与生命周期**　每轮分配 `runId`、随机服务名、独立端点和高熵短期凭据。macOS / Linux 使用用户私有目录和 Unix socket，Windows 使用限当前用户的命名管道及受限文件权限。桥接入口只收端点与令牌文件路径，令牌值不进参数、工具结果、日志或模型上下文。桥独立校验并只接受本轮连接。超时、崩溃、取消和正常完成均清理，拒绝迟到请求。
- **本轮权限**　Agent Utility 持有不可由模型修改的 `provider + profileKey + workId + sessionId + runId`。预检阶段只响应握手和工具目录。执行时将本轮白名单、作品类型、用户设置与角色能力取交集。名称前缀、工具描述、模型传入的作品 ID、已有登录都不能充当授权。工具参数按现有 schema 严格校验，Core 再验目标确属本作品。
- **执行与去重**　只从已认证的 MCP `tools/call` 执行，原生工具事件仅作展示。现有 [MCP 入口](../apps/desktop/src/utilities/antigravity-mcp.ts)传给回调的只有名称和参数，拟增加连接和请求标识。用 `runId + connectionId + rpcId` 绑定 DW 生成的 `toolCallId`，不假设厂商事件 ID 等于 MCP 请求 ID。同一写请求串行执行一次。跨连接重试按目标、基线和规范化改动摘要查未决提案，返回已有结算，冲突时要求重新读取。
- **超时与审批**　[短篇及剧本工具](../packages/pi-runtime-adapter/src/short-agent-tools/antigravity-tools.ts)在「请求批准」下由公共适配层等待 `write_approval`，自动批准沿用现有结算。[长篇工具](../packages/pi-runtime-adapter/src/long-agent-tools/antigravity-tools.ts)沿用长篇自己的提案和连续性流程，不能再包一层短篇审批。建议工具总超时 90 秒，人工等待最多 45 秒且受剩余总预算约束。已提交未决时返回「等待审批」，下一轮用 `proposalSettlements` 补报。未提交的超时调用报错。不要照搬反重力的 150 秒窗口，Codex MCP 默认工具超时为 60 秒。
- **隐私**　“本机”指执行器在电脑上运行。提问、所需正文片段、附件、工具结果和历史可能发送给选定厂商。首次发送前说明去向，默认不传整本书，不上传到 DeepWrite 网关。CLI 仍可能按厂商策略生成本地诊断或历史，不能承诺零留存。诊断只保留阶段、耗时、版本、错误类别和匿名关联 ID。

| 权限 | 短篇与剧本 | 长篇 | 决策位置 |
| --- | --- | --- | --- |
| 读取正文 | `list`、`read`、`search` | `list`、`read`、`search` | 当前作品内，按需要返回片段 |
| 提交正文改动 | `edit`、`write` | `create`、`edit`、`propose_continuity_commit` | 允许提案时才注册，沿用对话审批方式与 Core 版本检查 |
| 参考资料 | `list_refs`、`read_ref` | 同左 | 新增，限定当前绑定 |
| 修改副本 | `edit_ref` | 同左 | 新增，默认关闭。开启后仍需单独确认回写 |
| 命令、任意文件、外部 MCP、操作其他作品 | 拒绝 | 拒绝 | CLI 能力限制和 DW 服务端双重检查 |

### 会话和能力降级

- **首期推荐**　以 DeepWrite 会话为准，Codex 使用临时线程，Claude Code 使用 `--no-session-persistence`。每轮携带必要历史、上下文摘要、上次结算和当前任务，按模型预算裁剪。代价是重送上下文和额外消耗。切换账号、来源或作品时先确认历史共享范围，不自动把旧来源的私有上下文发给新来源。
- **后续可选**　验证原生留存与恢复后，按来源、身份、作品、DW 会话、配置版本绑定 Codex `threadId` 或 Claude `session_id`。恢复时分别用 `thread/resume` 或 `--resume <id>`，重新检查本轮工具和权限。历史被替换、账号变化、映射解绑或恢复失败时重开，先解释原因。不能用「继续最近会话」猜测归属。
- **明确暂缓**　首期只开单智能体。团队模式给出明确说明，不把成员静默折成一个角色。后续逐一验证成员身份、工具继承、只读和无工具模式、取消与事件归属。无法区分成员权限时不下放工具。图片、温度、联网、原生费用和思考档位只在有可靠能力依据时展示。

## 7. 设置页和后续实施清单

[设置页原型](Codex与ClaudeCode设置原型.html)是单文件离线演示。左侧在两个来源间切换，选择「演示场景」模拟异常。可以重新检测、选择示例程序、查看登录方式、切换正文权限、预览不同作品的工具，并在示例中批准正文或处理副本冲突。所有状态仅在页面内存中生效。

- 参照 [SettingsPage](../apps/desktop/src/renderer/src/components/SettingsPage.vue)、[反重力面板](../apps/desktop/src/renderer/src/components/AntigravitySettingsPanel.vue)和[设置样式](../apps/desktop/src/renderer/src/components/settings-page.css)。保留侧栏实验分组、浅色卡片、状态点、蓝色开关及深色主题。原型为评审直接展示开启后的假定成功状态，实际新开关默认关闭。
- 把执行器与登录放在同一组，按钮跟随状态变化。已就绪时不出现下载或重新授权的主按钮。MCP 状态区分「按需连接」和「本轮已连接」。作品工具按服务自动配置，无需作者填写端口或复制密钥。
- 「正文权限」只决定是否允许提交，沿用当前对话的审批方式。「允许修改副本」独立控制素材和技能，关闭不会丢弃已有待回写项。关掉来源保留对话选择并提示不可用，禁止静默回退普通模型。

| 阶段 | 后续改动位置 | 通过标准 |
| --- | --- | --- |
| 0 · 本机可行性 | 两家各自核实适用条件。使用隔离配置与合成素材验证启动前隔离、原生工具边界、连接断开和真实计费来源 | 只有已确认的接入路径可进入写作测试，未确认的不发送作品 |
| 1 · 设置和选择器 | 扩展 [Selection / Runtime 契约](../packages/contracts/src/session/external-agent.ts) 与 [workspace 校验](../packages/contracts/src/session/commands.ts)。Main 管程序和身份，Preload 暴露状态、检测、选程序与模型目录，Renderer 用 i18n 和现有 [会话选择](../apps/desktop/src/renderer/src/composables/agent-conversation/external-agent-selection.ts) | 来源 ID 为 `codex` 和 `claude-code`。业务请求只含选择与权限意图，不能传命令、凭据或任意 cwd。同步检查[外部控制共用契约](../packages/contracts/src/external-control/run-tools.ts)，不得因联合类型扩展自动开放外部调用 |
| 2 · 两个独立运行器 | Main 注册 host，Agent Utility 注册 run / close，Core 抽取共用映射与回写，复用现有事件和审批卡 | 在隔离桌面分别完成短篇、剧本、长篇读取、提案、拒绝、保存、停止和回写。普通模型、反重力与官方智能体回归通过 |
| 3 · 扩展能力 | 按版本验证跨轮恢复、团队、附件与更细的模型目录 | 每项单独开放，有明确不可用提示和关闭路径 |

### 验收矩阵

| 用例 | 必须观测到的结果 |
| --- | --- |
| 本机有兼容 CLI 且已登录 | 同一入口、身份和计费来源通过。安装次数 0，登录弹窗 0，启用本身不发模型请求 |
| 仅网页登录、仅有桌面程序、PATH 缺失、多版本、链接更新、含空格和中文的路径 | 分清缺程序、缺依赖、缺登录和身份变化。手选有效，拒绝作品目录中的伪程序 |
| API 环境覆盖订阅、未知网关、组织授权失效、模型被移除 | 不静默切账号、计费或模型。可重试，不把联网失败误判成未登录 |
| 用户已有 MCP、同名服务、插件、上级规则或受管策略 | 用启动标记验证未启动额外服务，核对实际工具集。无法隔离时无正文出站，用户全局配置未被 DW 改写 |
| 只读、自动批准、请求批准、超时后补报、重复请求、取消后迟到 | 只读不注册写工具。一个操作至多一个提案，取消后无新写入，未决状态可恢复 |
| 两来源同时修改同一条素材、解绑、内置库、异常退出 | 一个先保存，另一个显示冲突。共享影响可见。无越权覆盖、遗留可用令牌或孤儿进程 |
| 换账号、关闭开关、重启应用 | 不复用错误历史，不登出本机账号，不影响另一来源。配置、日志、IPC 快照无凭据和完整正文 |

实现阶段用 Vitest 覆盖路径、协议、状态机、幂等与基线冲突。再按[验证约定](verification.md)用 `pnpm verify:fast --related` 和隔离 `dwtest` 留存三类作品的界面、Core 读回和错误日志证据。付费请求仅在明确的测试账号与用量安排下开展。本稿不包含上述业务实现或正式联调。
