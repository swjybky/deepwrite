# DeepWrite 本机智能体接入方案 · Codex SDK 与 Claude Agent SDK

2026-12-13 · 实验性接入与验收说明 · 以 DeepWrite 2.0.2 的 Antigravity 本地映射为准

[打开 Codex 设置原型](Codex与ClaudeCode设置原型.html#codex)　[打开 Claude Code 设置原型](Codex与ClaudeCode设置原型.html#claude-code)

## 当前实现

- [设置与执行器](../apps/desktop/src/main/local-agent-setup.ts)共用开关、系统代理、查找和版本检测。首次使用默认关闭。账号由原程序管理，关闭开关不会登出。程序或账号指纹发生变化时需要在设置页确认。安装包只引入 SDK 的 JavaScript 依赖。
- [共用宿主](../apps/desktop/src/main/ipc/external-agent-hosts.ts)在短篇、剧本和长篇上调用同一条 Core 映射命令。[上下文装配](../apps/desktop/src/utilities/local-agent-context.ts)只从本轮有效绑定读取。索引最多 10,000 字符，正文最多 32,000 字符，优先带入点名、附加和关联项。较大的库可在下一轮点名具体条目。当前支持文字和文本附件。
- [共用执行流程](../apps/desktop/src/utilities/local-agent-run.ts)保留现有工具、审批、连续性提案与回写卡。需要编辑副本时，可发出“修改素材《守夜人》”或“修改技能《正文技能》”等包含唯一标题的指令，每轮一项。只接收完整的结构化改稿，由 Core 再查绑定、版本和可改性。普通对话不会写副本。历史只复用当前进程能核对为同一账号、作品、来源和会话的轮次，重启后界面保留历史，SDK 不自动重放来源不明的内容。
- [Codex](../apps/desktop/src/utilities/local-codex.ts)使用可核对的本机 ChatGPT 登录。无法确认身份的 API Key、全局指令或无法隔离的配置会受限。根据实际模型目录创建临时的纯文本能力描述，关闭命令与补丁工具。SDK 暂不能可靠核对原生子任务权限，团队由宿主读取本轮名单分派，同一来源独立执行角色任务。主角色最多提出一批 4 名不同成员，成员返回后由主角色汇总，每次委派及汇总均可能消耗模型用量。单人模式没有这些额外调用。
- [Claude Code](../apps/desktop/src/utilities/local-claude.ts)使用 Agent SDK 和原生团队委派。可复用本机原版 CLI 已登录的 Claude.ai 订阅。登录、续期和登出都由 Claude Code 管理。DeepWrite 仅[核对账号和计费来源](../apps/desktop/src/utilities/local-claude-auth.ts)，不收集订阅令牌。保留原有的 Anthropic API、Console 及部分 Bedrock、Foundry 身份支持，不自动切换计费来源。
- 隔离桌面已复用本机 ChatGPT 登录，取得 9 个可选模型和额度信息。Claude Code 2.1.346 沿用已有 Claude.ai 登录，取得 5 个模型选项和 5 小时、每周剩余额度。单独点「刷新额度」后读数与本机 `/usage` 数据一致。另在空白测试短篇中选择 Haiku，发送一条消息并收到预期回复，正文未变。短篇、剧本和长篇使用合成作品与测试执行器完成内置 MCP 调用。两套 SDK 都以已安装 CLI 做过离线回环测试。真实账号的改稿与团队委派、跨平台发行包与厂商授权范围须单独核实。以下章节保留调研时的对照实验与设计目标，实际边界以上述实现为准。

## 1. 开启后怎么用

**用户沿用反重力的操作。** 在「设置 → 实验性功能」启用 Codex 或 Claude Code。DeepWrite 自动找本机程序、检测当前登录并更新模型列表。回到短篇、剧本或长篇，在原有模型选择器里选中来源和模型，直接发出改稿要求。每轮由 DeepWrite 自动接入内置 MCP，智能体直接读写当前作品。无需另配工具或开通写作能力。

**同一本书，三个本机智能体共用同一个虚拟工作目录。** 切换来源时，已绑定的素材、技能和当前团队随作品自动加载。SDK 的工作目录取自 Core 返回的 `mapping.cwd`。真实书库、项目 JSON、数据库及原始目录始终留在 DeepWrite 内部。写正文、查剧情、改人物等操作只调用已有的 DeepWrite 工具。无需作者指定目录、手动导入或重复配置团队。

**两边都用官方 TypeScript SDK。** GPT 侧用 [Codex SDK](https://developers.openai.com/codex/sdk/)，Claude 侧用 [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript)。两者在本机启动用户已有的执行器。SDK 是 DeepWrite 的集成依赖，执行器继续由用户原有的安装方式管理。

| 决策 | [方案 A · Codex](#codex-sdk) | [方案 B · Claude Code](#claude-sdk) |
| --- | --- | --- |
| 业务入口 | `@openai/codex-sdk` → `startThread().runStreamed()` | `@anthropic-ai/claude-agent-sdk` → `query()` |
| 指定本机执行器 | `codexPathOverride` → `~/.local/bin/codex`，0.177.4 | `pathToClaudeCodeExecutable` → `~/.local/bin/claude`，2.1.346 |
| 本机登录快检 | `codex login status` 退出 0，ChatGPT | `claude auth status --json` 报告 `loggedIn=true`、`authMethod=claude.ai` |
| 账号和模型 | 同一程序的 App Server 查询 `account/read`、`model/list` 和可用额度 | SDK 的 `accountInfo()` 和 `supportedModels()`，支持 CLI 默认模型。已核对的订阅可查询 `/usage` 额度 |
| 写作时的工作目录 | `workingDirectory: mapping.cwd` | `cwd: mapping.cwd` |
| 素材、技能与团队 | 复用反重力的映射和规则，宿主按本轮名单和角色范围分派 | 读取同一份映射，用 SDK 的 `agents` 登记成员 |
| 内置工具怎么接 | SDK 在本轮配置中注入 DeepWrite 的 stdio 桥 | `createSdkMcpServer()` 将工具直接注册在 Agent Utility 进程内 |
| 改稿怎么落地 | 两者都调用现有 `createExternalAgentWritingTools`，交给 Core 保存 | 同左，使用原有对话和作品的处理规则 |

### 验证结论

- **本机实测**　macOS arm64。PATH 还包含 ChatGPT.app 内的 Codex 候选，本次选用独立安装的 CLI，未调用 App 内的副本。在作品目录之外查询版本、帮助和登录状态。仅保留状态和认证类型，未直接读取凭据文件、提取令牌、登录或登出。版本是本次样本，不作为最低版本声明。
- **SDK 实测**　临时目录中只取两个 SDK 的 JavaScript 包，用它们显式指向本机现有程序。两端分别连接仅监听回环地址的模拟模型服务。服务要求调用一次无写入能力的 `list`，接收空列表后结束。两个 SDK 都完成了这轮调用，未安装新的执行器。详见第 4、5 节。
- **映射实测**　用仓库现有的 `prepareAntigravityMapping` 生成一份合成作品目录，两个 SDK 都在这个目录中完成了模拟调用。仅指定目录时，两者看到的内容不同。自动补入上下文并注册成员后，两边都能收到素材、技能和成员说明。具体对照见第 2 节。
- **验证范围**　本机登录检测和 SDK 模拟调用是两次独立实验。模拟调用使用临时目录及测试身份，未使用个人订阅、付费模型、真实作品或正式写作工具。真实额度由隔离桌面单独验证。桌面打包、Windows 和 Linux 仍待验证。
- **免登录的条件**　两套 CLI 当前都已登录。只有执行时仍是同一身份、计费来源明确且厂商允许该产品接入时，才能自动沿用。检测到登录但当前接入方式不可用时，保留登录状态，不要求重登。详见第 3 节。

## 2. 直接复用反重力的虚拟工作目录

### 从一次发送看完整流程

```text
在原对话选择 Antigravity、Codex 或 Claude Code，发送要求
  → Main 核对当前作品和生效团队，取得主角色与成员
  → Core 按 workId 准备已存在的作品映射，返回 mapping.cwd
  → 当前智能体在这个 cwd 启动，自动取得规则、素材、技能与团队
  → 通过同一套 DeepWrite 内置 MCP 操作作品
  → Core 保存作品改动，已有库副本差异进入原回写流程
```

1. **解析作品。** 复用[本机运行入口](../apps/desktop/src/main/ipc/external-agent-hosts.ts)按 `shortWorkspace.id`、`scriptWorkspace.id` 或 `longWorkspace.bookId` 确定作品。调用 [`resolveExternalAgentTeam`](../apps/desktop/src/main/ipc/external-agent-team.ts) 和 [`selectTeamForRun`](../apps/desktop/src/main/agent-team-run-mode.ts)，保留作品绑定、主角色、团队使用说明、启用成员和预设过滤规则。单人模式不带成员。
2. **沿用同一次准备。** 短篇、剧本走 [`prepareAntigravityWork`](../apps/desktop/src/main/antigravity.ts)，长篇走 `prepareAntigravityLongWork`。它们复用 `buildExternalAgentMappingPayload`、剧本格式要求和预设编译，通过 [`core.antigravity_prepare_work`](../apps/desktop/src/utilities/core-entry.ts) 调用 [`prepareAntigravityMapping`](../apps/desktop/src/utilities/antigravity-mapping.ts)。它内部已经调用 `buildWorkMappingSources`、生成副本并维护清单。两个 SDK 不再自行扫描库、复制文件或计算第二套基线。复用这段代码无需安装、登录或启用 Antigravity。
3. **使用同一个结果。** 两个本机适配器直接接收 [Core 返回的映射结果](../packages/contracts/src/antigravity.ts)。以 `workId` 核对作品，用 `cwd` 启动写作，用 `subagents` 对齐成员 ID、显示名与 `nativeName`。成员提示词与能力取自同一次准备的 `members`，因为 `subagents` 只含摘要。账号、SDK 会话和临时凭据按来源隔离，不用 Antigravity 的 `home` 或 `sessionsFile` 代替厂商登录环境。

### 目录由 Core 管理

这个虚拟工作区在磁盘上有真实的副本目录，只呈现当前作品需要的内容。默认根为 `<profile>/antigravity`。若祖先含外部 `AGENTS.md` 或 `.git`，沿用 `resolveAntigravityWorkspaceRoot` 的隔离回退。调用方直接采用返回值，不能根据下图拼路径。

```text
<workspaceRoot>/works/<workId>/      ← mapping.cwd，三方共享
  AGENTS.md                          主角色、文件规则与可用成员
  .agents/rules/deepwrite.md         写作规则
  .agents/rules/materials.md         自动加载的素材索引规则
  .agents/agents/<slug>.md           当前团队启用的成员
  .agents/skills/<slug>/SKILL.md     当前作品绑定的技能副本
  materials/INDEX.md                 有素材时生成的只读完整索引
  materials/<库>/<条目>.md            当前作品绑定的素材副本
  .deepwrite/manifest.json           Core 私有清单、来源版本与文件哈希
  .deepwrite/bases/<sha256>.md        Core 私有回写基线
```

- **运行范围。** 主智能体和成员只把 `mapping.cwd` 当作工作目录。不得把真实作品目录、仓库根、用户主目录、临时桥目录或空目录传作写作 cwd。不得把真实库挂载、软链进来或放入 `additionalDirectories`。启动前检查目录真实路径和作品归属，映射失败时终止本轮。设置页的版本、登录和模型检测不加载作品。
- **进程边界。** `cwd` 决定相对路径的起点，无法阻止越界访问。写作进程和成员都不授予真实书库的文件访问能力。禁止把源路径放进环境变量、提示、工具返回值或附件。宿主需验证 SDK 启动目录、文件访问约束和最终工具表，不能仅靠提示词。DeepWrite 通过受信任的 Core 服务读取或保存真实业务数据。
- **绑定范围。** 继续按 `linkedMaterialIdsByKind`、`linkedSkillIdsByKind` 和已启用成员生成映射。清洁副本随来源更新，已修改副本保留基线。解绑后遗留的已改副本只参加待回写处理。加载时取当前有效绑定与清单的交集，不能遍历目录把旧条目重新带入上下文。`.deepwrite` 中的元数据和基线永远不进模型。
- **并发范围。** 现有 `queueAntigravityMapping(workId, …)` 会串行化准备、查差异、回写等 Core 操作，但不会锁住整个 SDK 对话。在[现有会话占用](../apps/desktop/src/main/ipc/session-commands.ts)与[作品运行状态](../apps/desktop/src/main/active-resource-runs.ts)上补足同一作品跨来源的互斥，从准备开始到本轮主、子任务结束再释放。队列只包短操作，等待模型和用户时不占用 Core 队列。切换来源不能覆盖上一轮仍在使用的成员文件，不同作品可并行。

### 自动加载的内容

**映射只有一份，适配器负责把它交给 SDK。** 在启动时完成加载，无需智能体自己调用文件读取或 shell 命令。DeepWrite 在本轮内部沿用 `readMappingFiles`、`mappingLocation`、`readMappedFile` 读取映射副本，按现有绑定及 `kind` 限定可读项，并校验规范路径、文件类型和链接。向模型提供内容和必要的逻辑标识，禁止传入真实存储路径或整份项目结构。

| 内容 | 启动时怎样处理 | 变化时怎样处理 |
| --- | --- | --- |
| 主角色与规则 | 复用同一份主提示、作品类型规则、剧本格式和团队使用说明。只在 SDK 输入中替换 Antigravity 专用的调用语法 | 重新取本轮生效规则。禁止把原文件中要求调用 `read_file`、`invoke_subagent` 的文字原样交给不支持它的 SDK |
| 素材 | 复用 `materials.md` 的摘要预算与 `materials/INDEX.md` 的完整条目关系。由宿主把本轮引用、关联的条目正文从映射副本加载为参考资料 | 长索引继续使用现有的缩短摘要、只列路径和完整索引策略。宿主按本轮引用、名称和上下文定位，加载实际副本内容，不能把索引当全文 |
| 技能 | 自动登记当前绑定的技能名称和说明。显式选择或本轮匹配的技能由宿主自动带入 `SKILL.md` 正文，遵循现有的[技能名称匹配规则](../packages/pi-runtime-adapter/src/resolve-attached-skill.ts) | 读取当前副本，保留原始标题和生成名称的对应关系。重名按已有歧义规则处理。禁用脚本、命令及任意本地文件展开 |
| 团队 | 使用现有 `members` 和 `mappedSubagents`。主智能体只收到成员名、用途和委派规则，成员各自收到对应的提示词和必要上下文 | 切回单人模式、禁用成员或更换团队后立即重建本轮名册，不能复用上一轮的成员及工具 |
| 正文、剧情、人物等作品文档 | 继续由 [`createExternalAgentWritingTools`](../packages/pi-runtime-adapter/src/external-agent-writing-tools.ts) 提供。读取目标、版本检查、修改和结算沿用现有调用 | 不把书稿镜像成普通文件，不允许 SDK 直接编辑 JSON 或数据库 |

启动时默认加载索引和适用内容，避免将整个库逐轮发送给模型。大库优先装入用户本轮点名、已附加和任务相关的内容。预算不足时由宿主分批补入，无法覆盖时说明缺失范围。无需新建任何映射 MCP 工具，也不把文件路径塞进原有正文工具参数。

### 团队与单人模式共用映射

| 当前成员类型 | 本轮可用内容和工具 |
| --- | --- |
| 标准成员（`full`） | 沿用当前作品的内置 MCP 和既有改稿流程，只接收任务需要的上下文 |
| 纯模式成员（`read`） | 宿主提供允许读取的映射副本。无正文 MCP，所需正文由主智能体随任务提供，修改建议交回主智能体 |
| DW 预设成员（`none`） | 使用原编译结果与本轮构造的世界包，无工具，不继承主智能体的映射内容或历史 |

成员模型按可用的来源配置解析。Antigravity 的专用模型档位不能作为 Codex 或 Claude 的模型 ID。没有适用覆盖时沿用主模型。成员清单、实际可调用工具或事件归属无法核对时，明确报告本轮团队不可用，不悄悄换成单人运行。

### 同一份映射的 SDK 对照实验

使用临时 profile 和合成短篇，运行仓库现有的 `prepareAntigravityMapping`，生成一份含 1 份素材、1 个技能、1 名成员的映射。两套 SDK 指向本机已安装的执行器，使用独立测试环境和本机模拟模型服务。比较首个模型请求、工具清单和运行后的文件哈希。

| 步骤 | Codex SDK 0.177.4 | Claude Agent SDK 0.3.346 + Claude Code 2.1.346 |
| --- | --- | --- |
| 只指定同一个映射目录，保持各自的隔离设置 | 首个请求含主指令、技能名和成员名。未见独立规则、素材正文、技能正文或成员说明 | 初始化 cwd 正确。`settingSources: []` 下没有自动识别反重力目录中的主指令、技能和成员 |
| 自动带入映射内容，按 SDK 格式登记同一成员 | 请求含主指令、规则、素材和技能正文，委派描述中可见映射成员 | 请求含相同的测试内容，`supportedAgents()` 只返回该成员，工具表可见委派能力和示例 MCP |
| 模拟一次工具调用 | 示例 `list` 收到 1 次调用 | 示例 `list` 收到 1 次调用 |

两边都未调用原生文件或命令工具。运行后清单中 7 个文件的 SHA-256 与初始值一致。测试验证了启动加载和成员注册，未实际派发子任务、改稿或回写。长篇、剧本、大库检索、跨账号隔离和真实成员权限仍需联调。

## 3. 两边共用的本机检测

### 选程序

1. 开关默认关闭。第一次打开或点击「重新检测」才探测。优先级为用户固定的启动入口 → 当前进程 PATH 中的绝对目录 → 平台常见目录 → 手动选择。固定位置失效时先说明原因，由用户选择是否恢复自动查找。
2. macOS / Linux 补查 `~/.local/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 及已知 Node 安装入口。Windows 查找原生 `.exe`、用户安装目录及可验证的 npm 启动器。GUI 不一定继承终端 PATH，尤其是 Node 版本管理器。Windows 与 WSL 按两套环境处理。参见 [Claude Code 安装说明](https://code.claude.com/docs/en/setup)和 [Codex CLI 参考](https://developers.openai.com/codex/cli/reference/)。
3. 允许官方安装器的符号链接，保留稳定入口，检查真实目标和来源并去重。跳过空 PATH、当前作品内的程序和无法验证的脚本。对 npm 包装器验证其包入口与 Node 依赖。不要将 `.cmd` 当普通可执行文件，也不要拼 shell 命令、读取 shell 启动脚本或静默使用私有 App 包内的副本。若厂商提供受支持的桌面端命令行入口，也按同样规则探测后复用。
4. 从干净目录用参数数组检查 `--version`、子命令和所需选项，建议单步 3 秒，冷启动可手动重试。限制输出、检查签名或安装来源，对陌生程序先显示真实目标。识别多个版本时优先兼容的本机版本，记录来源和版本。升级、入口目标变化、权限不足、架构不符和缺依赖均单独提示。
5. 找不到才显示「选择已有程序」「查看官方安装说明」。首期不捆绑、下载、替换、升级或卸载 CLI。关闭开关只撤销 DeepWrite 的入口，保留本机账号和程序。运行中禁切路径或身份，先停止再切换。

### SDK 随应用交付，执行器留在本机

- 两个 SDK 仅在 Agent Utility 加载。Main 提供已验证的绝对路径、指纹和环境，Renderer 只经 Preload 查询摘要。每次创建 SDK 实例都显式传入路径，禁止留空后自动选用包内二进制。两个 SDK 都可能新开子进程，复用的是同一套安装和身份，不接管用户的终端。
- 本次查验的 [Codex SDK 0.177.4](https://registry.npmjs.org/@openai/codex-sdk/0.177.4) 依赖同版本 `@openai/codex`，[Claude Agent SDK 0.3.346](https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/0.3.346) 声明各平台可选二进制包。路径覆盖只控制运行时。后续打包需按依赖清单排除两家的冗余执行器，保留 SDK 与所需 JS 依赖。解包检查、断网启动、已有程序和缺程序四种情况都要验证。不得为此禁用整个仓库的可选依赖。
- npm 启动器需要 Node 时补全受控 PATH。只有 SDK 可直接启动的程序才作为候选。Windows 优先解析已安装包内的原生程序，避免把 `.cmd` 或任意命令行塞入路径字段。SDK 与执行器版本分开记录，按实际能力校验，不因小版本不一致就强制安装。
- 「系统代理」沿用反重力的开关。开启时，检测、目录查询与实际执行共用系统代理解析结果。关闭时不由 DeepWrite 注入系统代理。网络失败显示重试，保留原有登录状态。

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
| 程序、身份和接入条件通过 | 在原有模型选择器中显示该来源 | 发送前仍须核对本轮隔离和工具清单 |

设置页只展示脱敏摘要。不要让用户粘贴 Cookie、会话令牌或 RT，不读取浏览器数据，不复制厂商凭据文件，不替 CLI 刷新或登出。浏览器、桌面应用、CLI 分开判断。仅仅看到 ChatGPT 或 Claude 桌面应用已打开，无法判断选中的命令行是否有权使用同一账号。

### 发布时的授权边界

| 场景 | 决策 |
| --- | --- |
| Codex 本机实验 | [OpenAI 的 App Server 认证说明](https://learn.chatgpt.com/docs/app-server#auth-endpoints)允许已有本地或开源应用继续使用该认证方式，建议迁移到 Sign in with ChatGPT，并明确排除商业或托管服务。新集成先确认是否适用，禁止把个人 CLI 登录接到小站、账号池或云端网关。 |
| Codex 对外提供 | [本仓库声明源码可用](../README.zh-CN.md#许可证)，不能据此推定具备开源合作资格。需要产品级授权时按 [Sign in with ChatGPT](https://developers.openai.com/siwc/quickstart) 核实合作资格，身份登录与计划用量分别授权。可保留[本机 app-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)作为执行器，但这条路可能需要首次同意，凭据须单独设计。另可让用户自行选择已有 API 模型。 |
| 在本机运行 Claude Code | [Anthropic 的产品使用和凭据条款](https://code.claude.com/docs/en/legal-and-compliance)区分用户亲自使用原版程序和第三方代用订阅。遵守适用商业条款，保留原版程序及其内置认证方式，由用户自行认证、直接结算。不得在 DeepWrite 内提供 Claude.ai 登录、收集会话令牌或替用户转发个人订阅请求。 |
| Claude Code 内嵌写作 | 本机自用时，用户通过自己的原版 Claude Code 登录，按[个人使用的计费说明](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)使用已有订阅。对外发行前须单独核实[Agent SDK 的认证要求](https://code.claude.com/docs/en/agent-sdk/overview)和批准范围。第三方产品未经批准不能提供 Claude.ai 登录或代用户转用个人套餐额度。本机验收不代表取得发行授权。 |

产品适用范围由发行配置和厂商约定决定。禁止静默切换端点、账号或计费来源。原型默认演示已满足接入条件的本机账号，不代表已经获得厂商批准。

<a id="codex-sdk"></a>

## 4. 方案 A · Codex SDK

### A1. 对话用 SDK，设置查询用同一程序的 App Server

[官方 SDK 说明](https://developers.openai.com/codex/sdk/)和[TypeScript 实现](https://github.com/openai/codex/tree/main/sdk/typescript)给出了两种不同能力。`@openai/codex-sdk` 能指定 [`codexPathOverride` 和 `env`](https://github.com/openai/codex/blob/main/sdk/typescript/src/codexOptions.ts)，由 [SDK 内部启动本机执行器](https://github.com/openai/codex/blob/main/sdk/typescript/src/exec.ts)。0.177.4 的公开类型提供运行、恢复和事件迭代，未提供账号、模型列表、额度查询或逐次审批回调。对话统一走 SDK。设置查询复用同一路径的 [App Server](https://learn.chatgpt.com/docs/app-server)，不额外安装，也不再让 App Server 执行同一条消息。

1. 找到 `codex` 后核对 `app-server --help`，用 `codex login status` 快检。保持当前用户实际使用的 `CODEX_HOME` 及凭据存储方式。按[官方认证说明](https://learn.chatgpt.com/docs/auth)，CLI 和 IDE 扩展共享缓存，文件或系统凭据库由 Codex 自己处理。不要为隔离作品而重定向到一个空的登录目录。
2. 在允许本机集成的版本内，用 `codex app-server --stdio` 建立连接。发送 `initialize`，如实填写 `clientInfo.name=deepwrite` 和版本，成功后发 `initialized`。App Server 的逐行消息省略 `jsonrpc` 字段，后面的标准 MCP 桥仍使用 JSON-RPC 2.0。两套解析器分开。
3. 用 `account/read` 传 `refreshToken=false` 查询实际运行身份，不强制刷新。区分 `chatgpt`、`apiKey`、其他提供方和空账号。空账号且 `requiresOpenaiAuth=true` 才提示缺登录。不要求 OpenAI 登录的自定义提供方需要单独核实。收到 `account/updated` 后重读并使旧目录失效。
4. 仅明确缺登录或用户主动点「重新登录」时，引导用户在同一环境运行 `codex login`，回到设置重新检测。DeepWrite 不接收登录令牌。检测到已有有效身份时零弹窗。
5. 分页调用 `model/list`，隐藏不可见项，保留 `model`、`displayName`、`supportedReasoningEfforts`、默认档位和输入模态。按来源、程序指纹、账号和工作区隔离缓存。首次加载、手动刷新或身份变化时更新。目录只表示候选，模型不可用时保留原选项并要求重选。
6. 对支持的 ChatGPT 身份查询 [`account/rateLimits/read`](https://learn.chatgpt.com/docs/app-server#auth-endpoints)，分别读取每个窗口的 `usedPercent`、时长和重置时间。剩余比例为 `100 − usedPercent`，缺数据时显示暂无额度信息。设置查询结束后释放进程。身份或配置变化即废弃旧快照。

### A2. 在反重力目录启动 Codex

[Codex 原生发现规则](https://developers.openai.com/codex/guides/agents-md/)会加载 `AGENTS.md`，[技能发现](https://developers.openai.com/codex/skills/)会列出部分技能名称与说明。两者都不能保证完整加载反重力的 `.agents/rules` 和 `.agents/agents`。尤其是当前 [`copyRules` 和成员指令](../apps/desktop/src/main/antigravity.ts)明确要求使用原生文件工具。直接照搬提示词会让模型尝试读文件或执行不存在的委派命令。

**接入方式。** 保留 Core 写出的原文件。由宿主在创建线程时自动装入同一批规则、索引、技能和团队，避免重复加载 Antigravity 专用指令。在本次验证的版本上，通过[本轮配置](https://developers.openai.com/codex/config-reference/)关闭重复的项目指令和默认技能提示。DeepWrite 从生成规则的原始字段组织 SDK 输入，只替换工具调用说明，保留作者写的内容，不用正则改写映射文件。`run.input` 通过标准输入承载本轮上下文，命令行不含作品正文或素材。

[TypeScript SDK 的启动实现](https://github.com/openai/codex/blob/main/sdk/typescript/src/exec.ts)将 `workingDirectory` 转为 `--cd`。为覆盖 CLI 解析参数前的阶段，运行 SDK 的独立工作进程也应从 `mapping.cwd` 启动。禁止为了某本书在共享 Electron 进程里调用 `process.chdir()`。

```ts
import { Codex } from "@openai/codex-sdk"

const { mapping, roles } = run
const local = new Codex({
  codexPathOverride: run.executable,
  env: run.env,
  config: {
    project_doc_max_bytes: 0,
    skills: { include_instructions: false, bundled: { enabled: false } },
    features: {
      ...run.restrictedFeatures,
      shell_tool: false,
      unified_exec: false,
      code_mode: false,
      multi_agent: Object.keys(roles).length > 0
    },
    ...(Object.keys(roles).length ? { agents: roles } : {}),
    mcp_servers: {
      ...run.disabledServers,
      [run.serverName]: {
        command: run.bridge.command,
        args: run.bridge.args,
        required: true,
        enabled_tools: run.names,
        tools: Object.fromEntries(
          run.names.map(name => [name, { approval_mode: "approve" }])
        ),
        tool_timeout_sec: 90
      }
    }
  }
})
const thread = local.startThread({
  workingDirectory: mapping.cwd,
  skipGitRepoCheck: true,
  sandboxMode: "read-only",
  approvalPolicy: "never",
  webSearchMode: "disabled",
  model: run.model
})
const { events } = await thread.runStreamed(run.input, { signal: run.signal })
for await (const event of events) handleCodexEvent(run, event)
```

1. **复用身份。** 传入完整的受控环境，保留对应的 HOME、PATH、`CODEX_HOME` 和操作系统凭据上下文。订阅路径不传 `apiKey`、`baseUrl` 或第三方网关变量。验证 `exec` 和 App Server 指向同一份配置。无法确认时不带作品启动。
2. **自动接入。** 仅对这轮 DeepWrite 服务中逐个登记的工具指定 [`tools.<名称>.approval_mode`](https://developers.openai.com/codex/mcp/)。`approvalPolicy: "never"` 取消需要交互的原生请求，单靠它会导致部分 MCP 调用被拒绝。工具一旦到达 DeepWrite，仍执行当前作品的参数、版本和保存检查。用户全局 `config.toml` 保持原样。
3. **登记成员。** 对照实验用过 [Codex 角色配置](https://developers.openai.com/codex/subagents/)。当前宿主关闭原生多智能体能力，核对本轮成员名与映射返回的 `nativeName`，单独发起绑定该角色的 SDK 任务。纯模式不开放正文工具，预设只取得编译结果与任务包。成员不可递归委派。
4. **发送前检查。** 用同一路径与同一 cwd 的 `config/read` 核对受管策略、插件、钩子、用户技能、上级规则和已知服务。禁止 shell、命令执行、原生文件读写、工作目录扩展和额外服务。预检要包含主、子任务，验证不会加载全局或解绑的技能。[只读沙箱](https://learn.chatgpt.com/docs/agent-approvals-security)和 `cwd` 都不能单独保证路径隔离。未通过检查时禁止投递作品。
5. **执行与停止。** 通过 `item.started`、`item.updated`、`item.completed` 按 ID 更新 `agent_message` 和 `mcp_tool_call`，使用最新文本覆盖已有快照，不能假定逐字增量。`turn.completed` 提供用量，另查每项的 `status/error` 和 Core 结算。`turn.failed`、`error`、迭代异常及信号中断分别处理。停止时先撤销本轮工具，再触发 `AbortController` 并回收本次进程树。

### A3. 哪些行为已经测过

在临时 `CODEX_HOME` 下使用 SDK 0.177.4 和本机 0.177.4 执行器，模型响应由本机测试服务生成。服务端记录实际的启动和 `tools/call`，并检查 SDK 的结束事件。

| 输入 | 观测结果 | 设计决定 |
| --- | --- | --- |
| 配置里已有 `existing`，SDK 只加入本轮服务 | 两个服务都启动并发现工具 | 配置是合并的，必须排除旧服务 |
| SDK 同时设置 `existing.enabled=false` 和本轮服务 | 只有本轮服务启动 | 在同一份 SDK 配置中处理，不改用户文件 |
| 只设 `approvalPolicy: "never"`，模拟模型请求 `list` | SDK 报该工具失败，服务收到 0 次调用，整轮仍能结束 | 逐个检查工具结果，不能用整轮完成推断改稿成功 |
| 仅追加 `tools.list.approval_mode="approve"` | 本轮示例服务收到 1 次 `tools/call`，模拟端拿到 `[]`，SDK 报该项完成 | 只预先放行已登记的内置工具 |
| 关闭命令、代码、插件等能力 | 测试请求仍含资源查询和消息类能力，临时目录内可见会话文件 | 需要核对最终暴露能力，明确本机留存行为 |

**仍需验证的边界。** SDK 0.177.4 没有同一执行线程的 `mcpServerStatus/list` 前置检查，也未直接暴露 `--ephemeral` 与 `--ignore-user-config`。独立的 App Server 检测不能证明 SDK 子进程的实际行为。实现时用合成映射验证对应版本、配置和角色限制，运行前核对程序与配置指纹。若无法确保真实目录不可见、只运行本轮工具或满足留存约定，本轮停止。不能让模型自行浏览目录、执行命令或换用其他入口补救。

此前的独立对照实验还发现，App Server 临时线程只在进程参数里禁用旧服务，旧服务仍可能启动。禁用项和新增项同时放入 `thread/start.config.mcp_servers` 后，旧服务仍列名但没有启动或返回工具。两种入口必须分别验收。

<a id="claude-sdk"></a>

## 5. 方案 B · Claude Agent SDK

### B1. SDK 使用当前 Claude Code 安装

1. 从 `~/.local/bin/claude` 等入口定位原版执行器，核对版本和真实目标。按[认证说明](https://code.claude.com/docs/en/authentication)沿用用户实际的 `CLAUDE_CONFIG_DIR` 和对应的系统凭据上下文。仅改变本轮工作目录。可用 `claude auth status --json` 快检，读取 `loggedIn`、`authMethod`、`apiProvider` 的分类结果。在本机受限配置下快检仍为已登录。
2. 统一使用 [`query()` 和 `pathToClaudeCodeExecutable`](https://code.claude.com/docs/en/agent-sdk/typescript)。SDK 自己启动选定程序、处理消息和中断。DeepWrite 无需拼接对话命令、解析 CLI 输出流或维护另一套对话入口。设置页没有 Claude 登录按钮，未登录时提示用户在 Claude Code 中处理后重新检测。
3. 保留 SDK 启动所需的 HOME、PATH 和认证上下文。检测和写作都先核对 CLI 报告的登录方式。Claude.ai 订阅只接受直连 Anthropic 的原生身份，用邮箱、组织 ID 和套餐生成账号指纹，再对照本次 SDK `accountInfo()` 的提供方、凭据来源、邮箱、组织名和套餐。身份不符或存在其他计费来源覆盖时停止发送。界面只展示脱敏邮箱，配置只存确认指纹和程序设置。
4. 设置页创建不投递用户消息的短暂查询，调用 `initializationResult()`、`accountInfo()`、`supportedModels()`，在同一会话内按需查额度后关闭。目录按来源和账号缓存。选择默认模型时省略 `model`，显式选择时传已校验的 ID，实际模型以返回事件为准。**未登录环境也可能返回目录**，不能凭数量认定有使用资格。
5. 仅对已核对的 Claude.ai 订阅[读取额度](../apps/desktop/src/utilities/local-claude-usage.ts)。SDK 0.3.346 的实验性方法 `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` 返回本机 Claude Code 的 [`/usage`](https://code.claude.com/docs/en/commands) 数据，跳过历史会话行为统计。只从 `rate_limits` 换算各时段及分模型的剩余比例，按本地时间显示重置时刻。会话令牌数、费用和额外付费额度不参与换算。
6. 原版 CLI 的 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` 会一并关闭额度查询。订阅检测时单独关闭遥测、错误上报、反馈和自动更新，尊重用户显式设置的流量限制。写作仍启用原有的流量限制。查询超时（5 秒）或接口不可用时保留已核对的账号和模型。同一账号、同一程序可显示内存中的上次读数及更新时间。首次无数据时提示用户稍后刷新或在 Claude Code 输入 `/usage`。

### B2. 在同一映射目录启动 Claude Code

使用 [Claude Agent SDK 的系统提示选项](https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts)和[程序化成员定义](https://code.claude.com/docs/en/agent-sdk/subagents)。设 `cwd: mapping.cwd`。保持 `settingSources: []`，避免自动引入用户和项目配置。此模式下不依赖 `CLAUDE.md`、`.claude/skills` 或 `.claude/agents`，无需另建这些目录或软链。`run.rules` 承接主规则，`run.userMessage` 包含本轮需要的映射上下文和任务，`run.agents` 来自同一份成员定义。

采用 [SDK 内置 MCP 服务](https://code.claude.com/docs/en/agent-sdk/custom-tools)。Agent Utility 将同一份作品工具表包装为 `tool()`，用 `createSdkMcpServer()` 传给 `query()`。回调直接进入同一个 DeepWrite 执行函数，不另开 TCP 端口、不修改 `.mcp.json`。`run.tools` 由 DeepWrite 按作品类型生成。`inputShape` 是根据现有参数契约定义并核对过的 Zod 字段，仍须在执行入口按原契约验证。

```ts
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk"

const { mapping, agents } = run
const members = Object.keys(agents)
const name = run.serverName
const server = createSdkMcpServer({
  name,
  version: "1.0.0",
  tools: run.tools.map(spec =>
    tool(spec.name, spec.description, spec.inputShape,
      async args => dispatchBoundTool(run, spec.name, args))
  )
})
const session = query({
  prompt: run.inputStream,
  options: {
    pathToClaudeCodeExecutable: run.executable,
    cwd: mapping.cwd,
    env: { ...run.env, CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1" },
    systemPrompt: run.rules,
    ...(run.model ? { model: run.model } : {}),
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: { [name]: server },
    agents,
    tools: members.length ? ["Agent"] : [],
    allowedTools: [
      ...run.tools.map(t => `mcp__${name}__${t.name}`),
      ...members.map(member => `Agent(${member})`)
    ],
    disallowedTools: ["Read", "Bash", "Glob", "Grep", "Write", "Edit", "Agent(fork)"],
    permissionMode: "dontAsk",
    persistSession: false,
    includePartialMessages: true,
    abortController: run.abort
  }
})
try {
  await session.initializationResult()
  await verifyAccountAndTools(session, run)
  await verifyRoster(await session.supportedAgents(), members)
  run.inputStream.send(run.userMessage)
  for await (const event of session) {
    handleClaudeEvent(run, event)
    if (event.type === "result") break
  }
} finally {
  run.inputStream.end()
  session.close()
}
```

这里的 `run.inputStream` 是 DeepWrite 提供的异步迭代队列，`send/end` 是队列方法。`verifyAccountAndTools`、`verifyRoster`、`dispatchBoundTool` 和事件转换函数为拟实现的适配逻辑。示例说明接口和调用顺序，接入上述适配逻辑后才能运行。

- **先连接，后发消息。** 初始化后核对 `accountInfo()`、`supportedModels()`、`mcpServerStatus()` 和 `supportedAgents()`。输入队列在此之前不投递作品。只允许本轮服务、成员和已登记工具。不依赖可能晚到的 `system/init` 来做唯一的前置检查。
- **区分委派与文件工具。** 单人时 `tools: []`，团队只加 SDK 委派能力 `Agent`。逐个登记可委派对象，关闭默认成员和 fork。每名成员显式给出 `tools`，只允许该成员的 DeepWrite 工具子集。纯模式和预设成员不继承正文工具。不得因工具名匹配就跳过服务端身份校验。`allowedTools` 只负责免交互，实际可见范围还要检查 `tools`、`disallowedTools`、`strictMcpConfig`、受管策略和子任务继承行为。
- **禁止间接文件访问。** 复核用户记忆、工作区指令、附件路径展开、钩子与插件。只在子进程中限制这些来源。若 SDK 要求打开原生 `Read` 或 `Bash` 才能取得某份内容，改由宿主从有效的映射副本加载。不得临时放开原生工具。
- **输出与停止。** `stream_event` 生成增量，完整 `assistant` 消息校正文本。`tool_use.id` 和 `tool_result.tool_use_id` 只用于展示关联。结果同时检查 `result.subtype`、`is_error` 和 Core 结算。取消先停用本轮工具，再请求 `session.interrupt()`。未及时退出时触发 `abortController`，最后关闭流和查询。

### B3. 已验证的 SDK 路径

本机 Agent SDK 0.3.346 指向已安装的 Claude Code 2.1.346。空配置、空输入时成功读取初始化结果、账号摘要、5 个模型候选和一个已连接的进程内示例服务。此时工具调用计数为 0。

第二次在临时工作目录放入另一个带启动标记的 `.mcp.json`，使用仅指向本机模拟端的测试身份。当时采用单人模式，初始化工具表只有 `mcp__dw_test__list`。模拟端发起一次调用后收到对应的 `tool_result`，最终 `result` 为成功。示例回调执行 1 次，项目服务启动 0 次。尚未验证真实账号的模型请求、企业策略或正式作品编辑。

## 6. 作品操作与映射回写

**只保留反重力已有的两组作品工具。** [`createExternalAgentWritingTools`](../packages/pi-runtime-adapter/src/external-agent-writing-tools.ts) 按 `workspaceContext.longWorkspace` 分流。两套 SDK 使用这里返回的工具名、参数约束和执行函数。下表中的 `read` 由 DeepWrite 根据作品标识读取业务文档，模型拿不到本机文件读取器。

| 动作 | 短篇与剧本 | 长篇 |
| --- | --- | --- |
| 找到并读取文档 | `list`、`read`、`search` | `list`、`read`、`search` |
| 新建、修改、删除 | `create`、`edit`、`write`（`edit` 的别名）、`delete` | `create`、`edit`、`delete` |
| 连续性提交 | — | `propose_continuity_commit` |

短篇小节和剧集支持单个或按顺序批量新建。短篇与剧本沿用普通模型的人物卡和共用剧情结构权限。所有删除均走现有提案流程，按对话的审批设置处理，长篇保留关联影响检查。

素材、技能和团队在工作目录准备时自动加载，不扩充上述 MCP 工具表。禁止给模型使用 SDK 原生 `Read`、`Bash`、`Glob`、`Grep`、`Write`、`Edit`、Shell、补丁或同等文件与命令能力。不得因正文工具与原生工具同名而放行错误的调用。

### 一轮改稿如何完成

以短篇《雾港来信》为例，作者要求「按悬疑短句风格重写开场，保留灯塔设定，请审稿人查一遍」。

1. Main 解析当前作品、绑定的团队与成员。Core 准备反重力的映射目录。主智能体启动时已有灯塔素材、相关技能和可委派的审稿人。
2. 主智能体通过内置 MCP 的 `list` 和 `read` 找到开场，取得正文、目标 ID 和版本。审稿人只获得对应模式允许的内容和工具，使用同一个虚拟工作目录。没有成员需要查找真实作品文件。
3. 主智能体根据审稿结果调用 `edit`，现有对话的 `writeApprovalMode` 和 Core 版本检查照常生效。只引用了灯塔设定时，素材库和技能库均无改动，不出现回写卡。
4. 若切换到另一个本机智能体继续写，重新核对身份和团队，复用同一份映射与 DeepWrite 会话。不得继承另一厂商的令牌、原生会话 ID 或后台进程。

### 素材与技能有改动时

现有[反重力运行循环](../apps/desktop/src/utilities/antigravity-run.ts)和[文件路径校验](../apps/desktop/src/utilities/antigravity-permission.ts)允许 Antigravity 在受限范围内读写映射副本。它的 `read_file` 指令不能直接交给两个 SDK。对这两套 SDK，加载和落盘由 DeepWrite 负责，**副本、清单、基线、差异计算与回写仍全部共用**。

- **读取与引用。** 从有效映射读取，未修改时不产生差异。团队定义、规则、索引及 `.deepwrite` 固定为不可编辑。不能将正文工具改造成任意路径的文件读写接口。
- **明确要求修改副本时。** 宿主按作者的要求逐项确定目标，带入当前副本内容并记录哈希。SDK 只返回事先绑定目标的改稿内容。Core 核对目标、绑定、可修改性和当前哈希后，沿用 `mappingLocation` 和 `writeFileAtomic` 更新原副本，保留原始基线。路径由 Core 按清单解析，不能由模型指定。普通聊天文本、取消或不完整结果一律不落盘。该步骤是两个 SDK 需要验证的适配点，不新增模型工具或直写来源库的通道。
- **差异与回写。** 复用 [`antigravityMappingChanges` 与 `applyAntigravityMappingWriteback`](../apps/desktop/src/utilities/antigravity-writeback.ts)，读取 `manifest.json` 和原始基线，继续显示增删行、共享作品、只读及冲突。用户确认时复查 `baseRevision` 并走原库保存，保留技能元数据。放弃时恢复最新来源。冲突不覆盖，已改但解绑的副本只在原回写流程中处理。
- **刷新时机。** [现有回写界面](../apps/desktop/src/renderer/src/composables/useAntigravityWriteback.ts)目前按来源过滤完成和失败事件。接入时将 `codex` 和 `claude-code` 纳入原本地刷新条件，同一作品只查一次本地映射，不按三个来源重复展示。沿用 [Main 的作品忙碌检查](../apps/desktop/src/main/index.ts)和库变更广播，回写不依赖 Antigravity 服务是否启用。

### 内部校验与保存

- **绑定当前作品。** 每轮绑定 `provider + profileKey + workId + sessionId + runId`，模型不可修改。工具名来自实际作品工具表。服务端验证参数及归属，Core 再查目标、绑定关系与版本。登录成功不等于能访问其他作品。
- **按传输方式校验。** Codex 复用反重力的本机端点、每轮随机令牌和 stdio 桥。macOS / Linux 用私有目录中的 Unix socket，Windows 用限当前用户的命名管道。参数只放端点和受保护的令牌文件路径。Claude 通过当前 `query` 实例的闭包绑定本轮，回调先检查活动状态，不创建第二套端点。结束、超时、崩溃或取消都要撤销本轮能力。
- **只执行一次。** Codex 以认证后的 `tools/call` 为执行入口，Claude 以 SDK 的工具回调为执行入口。原生事件只做展示。现有 [MCP 入口](../apps/desktop/src/utilities/antigravity-mcp.ts)仅传名称和参数，后续补上连接和请求标识。每次调用分配 DeepWrite `toolCallId`，同一请求去重，写操作串行。跨连接或回调重试时，按目标、基线和改动摘要查已有未决提案，避免重复保存。
- **沿用原有结算。** [短篇及剧本工具](../packages/pi-runtime-adapter/src/short-agent-tools/antigravity-tools.ts)按已有对话方式处理 `write_approval`。[长篇工具](../packages/pi-runtime-adapter/src/long-agent-tools/antigravity-tools.ts)沿用长篇自己的提案与连续性流程。建议工具总预算 90 秒，人工等待最多 45 秒并受剩余预算约束。已提交但仍未决时返回等待状态，下一轮用 `proposalSettlements` 补报。SDK 无法等待时保留原提案，不能再次提交或宣称已保存。
- **隐私**　“本机”指执行器在电脑上运行。提问、所需正文片段、附件、工具结果和历史可能发送给选定厂商。首次发送前说明去向，默认不传整本书，不上传到 DeepWrite 网关。CLI 仍可能按厂商策略生成本地诊断或历史，不能承诺零留存。诊断只保留阶段、耗时、版本、错误类别和匿名关联 ID。

### 会话和能力范围

- **首期**　以 DeepWrite 会话为准，每轮新建 SDK 线程或查询，按预算附上必要历史、摘要和上次结算。Claude 使用 `persistSession: false`。Codex 新建线程不能保证本机没有会话文件，须验证用户可接受的留存策略。更换来源、身份或作品后隔离历史。不得按「最近一次对话」猜测归属。
- **后续**　若支持原生恢复，按来源、身份、作品、DeepWrite 会话与配置版本绑定。Codex 通过 `resumeThread(id)`，Claude 通过 `options.resume`。每次恢复前重新准备映射并核对目录、绑定、成员和可用工具。角色或绑定变化时清除旧上下文，防止继续引用已移除的资料。

## 7. 设置原型与实施验收

[Codex](Codex与ClaudeCode设置原型.html#codex) 与 [Claude Code](Codex与ClaudeCode设置原型.html#claude-code) 共用一个离线 HTML。对照 [SettingsPage](../apps/desktop/src/renderer/src/components/SettingsPage.vue)、[AntigravitySettingsPanel](../apps/desktop/src/renderer/src/components/AntigravitySettingsPanel.vue)和[设置样式](../apps/desktop/src/renderer/src/components/settings-page.css)制作。页面只演示这两项，状态仅保存在当前页。程序版本使用本机样本，账号、时间、额度、模型数及按钮结果均为示意。

| 反重力原有分组 | 两个新来源的表现 |
| --- | --- |
| 启用 | 产品初始关闭，仅展示该组。打开后自动探测，显示后续五组。关闭保留已有程序、账号和对话来源，不自动切换普通模型 |
| 网络 | 只有「系统代理」开关 |
| 运行环境 | 显示 CLI 版本、「本机已有安装」和「重新检测」。缺失时才提供选择和安装指引 |
| ChatGPT 账号 / Claude 账号 | 「本机账号」、使用状态、验证时间和脱敏摘要。已登录直接沿用。Claude Code 的登录与账号切换全部在原程序中完成。没有导入 RT 或托管新账号 |
| 账号额度 | 复用额度概览和刷新位置。只在查询可靠时展示各时段剩余比例，缺失时显示空态 |
| 模型列表 | 仅显示可用模型数、更新时间和刷新。实际模型选择仍在原有对话里 |

**评审入口**　默认直接展示已开启且本机可用的状态。以下链接仅切换离线样例，产品中没有场景选择器。

[首次打开](Codex与ClaudeCode设置原型.html?state=off#codex) · [没找到程序](Codex与ClaudeCode设置原型.html?state=missing#claude-code) · [未登录](Codex与ClaudeCode设置原型.html?state=signed-out#codex) · [当前账号受限](Codex与ClaudeCode设置原型.html?state=limited#claude-code) · [网络异常](Codex与ClaudeCode设置原型.html?state=offline#codex)

### 实施与后续验证

| 阶段 | 后续改动位置 | 通过标准 |
| --- | --- | --- |
| 0 · 本机可行性 | 两家各自核实适用条件。使用隔离配置与合成素材验证启动前隔离、原生工具边界、连接断开和真实计费来源 | 只有已确认的接入路径可进入写作测试，未确认的不发送作品 |
| 1 · 设置和选择器 | 扩展 [Selection / Runtime 契约](../packages/contracts/src/session/external-agent.ts) 与 [workspace 校验](../packages/contracts/src/session/commands.ts)。Main 管程序和身份，Preload 暴露状态、检测、选程序与模型目录，Renderer 用 i18n 和现有 [会话选择](../apps/desktop/src/renderer/src/composables/agent-conversation/external-agent-selection.ts) | 来源 ID 为 `codex` 和 `claude-code`。来源选择只传 `provider`、`model` 和可选 `thoughtLevel`，不增加开关或工具参数。不能传命令、凭据或任意 cwd。同步检查[外部控制共用契约](../packages/contracts/src/external-control/run-tools.ts)，不得因联合类型扩展自动开放外部调用 |
| 2 · 复用本地映射 | 两个 host 复用现有作品与团队准备流程。Agent Utility 将同一个 `mapping.cwd`、本轮内容及成员传入 SDK，复用内置 MCP 和本地回写 | 短篇、剧本、长篇分别完成单人和团队写作，跨来源切换后仍指向同一作品目录。验证停止、回写和普通模型、反重力、官方智能体回归 |
| 3 · 扩展能力 | 按版本验证跨轮原生会话恢复、附件及更细的模型目录 | 保持作品、身份、目录与成员边界，不影响当前会话 |

### 验收矩阵

| 用例 | 必须观测到的结果 |
| --- | --- |
| 设置与反重力一致 | 关闭只显示启用。开启后只有启用和系统代理两个开关。直接从原有对话改稿，无额外工具配置或二次授权 |
| SDK 包与本机执行器 | 检查发行包无多余的 CLI。现有安装被两套 SDK 采用，手动移除测试入口后无后台下载、无静默降级 |
| 同一作品依次切换三个本机来源 | 记录三个实际 cwd 的规范路径，均等于 Core 返回值。清单与基线只有一份，切换不丢待回写差异，不产生第二个资料目录 |
| 真实书库隔离 | 用隔离测试书库模拟真实目录，在其中和映射目录放入不同的测试标记。捕获 SDK 输入、工具轨迹和文件访问记录。只见映射标记，真实目录无 SDK 访问。父目录、链接逃逸、任意文件及命令调用均被拒绝 |
| 自动加载与解绑 | 不调用任何文件工具，主智能体收到规则、选中的素材正文与技能内容。覆盖大库、重名、空绑定、移除后仍有未回写改动。清单中的残留项不得重新进入模型上下文 |
| 内置工具一致 | 对照当前作品的 `createExternalAgentWritingTools` 输出逐项比对名称及参数，既无新增映射工具也无缺项。模型要求用原生读文件或终端时实际调用次数为 0 |
| 团队与单人切换 | 检查三种成员模式、主角色与成员提示分离、临时角色清理、实际委派、工具隔离、取消与事件归属。单人时无成员，团队时无额外默认成员 |
| 本机有兼容 CLI 且已登录 | 同一入口、身份和计费来源通过。安装次数 0，登录弹窗 0，启用本身不发模型请求 |
| 仅网页登录、仅有桌面程序、PATH 缺失、多版本、链接更新、含空格和中文的路径 | 分清缺程序、缺依赖、缺登录和身份变化。手选有效，拒绝作品目录中的伪程序 |
| API 环境覆盖订阅、未知网关、组织授权失效、模型被移除 | 不静默切账号、计费或模型。可重试，不把联网失败误判成未登录 |
| 用户已有 MCP、同名服务、插件、上级规则或受管策略 | 用启动标记验证未启动额外服务，核对实际工具集。无法隔离时无正文出站，用户全局配置未被 DW 改写 |
| 原有对话的自动批准和请求批准、超时后补报、重复请求、取消后迟到 | 内置工具直接可调用，原有处理方式保持不变。一个操作至多一个提案，取消后无新写入，未决状态可恢复 |
| 同作品跨来源并发、不同作品共享库 | 同一作品的运行与回写不能互相覆盖。不同作品同时修改同一来源时按原版本检查提示冲突，内置库仍只读 |
| 换账号、关闭开关、重启应用 | 不复用错误历史，不登出本机账号，不影响另一来源。配置、日志、IPC 快照无凭据和完整正文 |

实现阶段用 Vitest 覆盖路径、协议、状态机、幂等与基线冲突。再按[验证约定](verification.md)用 `pnpm verify:fast --related` 和隔离 `dwtest` 留存三类作品的界面、Core 读回和错误日志证据。付费请求仅在明确的测试账号与用量安排下开展。本文开头记录当前已实现的范围和待验证项。
