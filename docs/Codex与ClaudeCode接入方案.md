# DeepWrite 本机智能体接入方案 · Codex SDK 与 Claude Agent SDK

2026-12-13 · 方案评审稿 · 参照 DeepWrite 2.0.2 的 Antigravity 实现（`e30ce2c2`）

[打开 Codex 设置原型](Codex与ClaudeCode设置原型.html#codex)　[打开 Claude Code 设置原型](Codex与ClaudeCode设置原型.html#claude-code)

## 1. 开启后怎么用

**用户沿用反重力的操作。** 在「设置 → 实验性功能」启用 Codex 或 Claude Code。DeepWrite 自动找本机程序、检测当前登录并更新模型列表。回到短篇、剧本或长篇，在原有模型选择器里选中来源和模型，直接发出改稿要求。每轮由 DeepWrite 自动接入内置 MCP，智能体直接读写当前作品。无需另配工具或开通写作能力。

**两边都用官方 TypeScript SDK。** GPT 侧用 [Codex SDK](https://developers.openai.com/codex/sdk/)，Claude 侧用 [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript)。两者在本机启动用户已有的执行器。SDK 是 DeepWrite 的集成依赖，执行器继续由用户原有的安装方式管理。

| 决策 | [方案 A · Codex](#codex-sdk) | [方案 B · Claude Code](#claude-sdk) |
| --- | --- | --- |
| 业务入口 | `@openai/codex-sdk` → `startThread().runStreamed()` | `@anthropic-ai/claude-agent-sdk` → `query()` |
| 指定本机执行器 | `codexPathOverride` → `~/.local/bin/codex`，0.177.4 | `pathToClaudeCodeExecutable` → `~/.local/bin/claude`，2.1.346 |
| 本机登录快检 | `codex login status` 退出 0，ChatGPT | `claude auth status --json` 报告 `loggedIn=true`、`authMethod=claude.ai` |
| 账号和模型 | 同一程序的 App Server 查询 `account/read`、`model/list` 和可用额度 | SDK 的 `accountInfo()` 和 `supportedModels()`，支持 CLI 默认模型 |
| 内置工具怎么接 | SDK 在本轮配置中注入 DeepWrite 的 stdio 桥 | `createSdkMcpServer()` 将工具直接注册在 Agent Utility 进程内 |
| 改稿怎么落地 | 两者都调用现有 `createExternalAgentWritingTools`，交给 Core 保存 | 同左，使用原有对话和作品的处理规则 |

### 验证结论

- **本机实测**　macOS arm64。PATH 还包含 ChatGPT.app 内的 Codex 候选，本次选用独立安装的 CLI，未调用 App 内的副本。在作品目录之外查询版本、帮助和登录状态。仅保留状态和认证类型，未直接读取凭据文件、提取令牌、登录或登出。版本是本次样本，不作为最低版本声明。
- **SDK 实测**　临时目录中只取两个 SDK 的 JavaScript 包，用它们显式指向本机现有程序。两端分别连接仅监听回环地址的模拟模型服务。服务要求调用一次无写入能力的 `list`，接收空列表后结束。两个 SDK 都完成了这轮调用，未安装新的执行器。详见第 4、5 节。
- **验证范围**　本机登录检测和 SDK 模拟调用是两次独立实验。模拟调用使用临时目录及测试身份，未使用个人订阅、付费模型、真实作品或正式写作工具。桌面打包、真实额度、Windows 和 Linux 仍待验证。
- **免登录的条件**　两套 CLI 当前都已登录。只有执行时仍是同一身份、计费来源明确且厂商允许该产品接入时，才能自动沿用。检测到登录但当前接入方式不可用时，保留登录状态，不要求重登。详见第 3 节。

## 2. 从反重力现状复用什么

以当前代码为准。[早期短篇设计](反重力短篇接入设计.md)和[反重力设置设计](反重力实验性功能设置设计.md)记录了演进过程。现有入口已覆盖短篇、剧本、长篇，也已有第二个使用同一写作工具层的云端来源。

| 现有实现 | 当前行为 | 两套新方案的处理 |
| --- | --- | --- |
| [可执行文件探测](../apps/desktop/src/main/antigravity-executable.ts)与[设置状态](../apps/desktop/src/main/antigravity-setup.ts) | 探测绝对路径、版本、特性和指纹，优先可用的本机程序，启动时再次校验 | 继承探测和运行锁。去掉反重力特有的 T3 目录、独立账号、导入 RT、下载和更新流程 |
| [运行入口](../apps/desktop/src/main/ipc/external-agent-hosts.ts)与[适配器表](../apps/desktop/src/utilities/agent-entry.ts) | `session.prompt` 按 `externalAgent.provider` 路由，Main 解析作品、团队和运行配置，Agent Utility 执行 | 在 `antigravity`、`official-agent` 旁增加两个来源。保留原先的会话、提案、停止和错误展示 |
| [Core 映射](../apps/desktop/src/utilities/antigravity-mapping.ts) | `buildWorkMappingSources` 从有效作品、绑定库和团队生成来源清单，算各文件 SHA-256 和整树 `treeHash`。[云端入口](../apps/desktop/src/utilities/core-entry.ts)已复用 | 抽出来源清单和副本维护。单独渲染规则，避免把 ACP 的 `read_file`、`TypeName` 或 `inheritMcp` 指令交给其他 CLI |
| [权限](../apps/desktop/src/utilities/antigravity-permission.ts)、[运行循环](../apps/desktop/src/utilities/antigravity-run.ts) | ACP 先发权限请求，核对会话、工具、路径和参数，给匹配的 MCP 调用一次许可。原生编辑仅限素材、技能副本，索引只读 | 保留路径与作用域校验。两套 SDK 的回调与 ACP 不同，统一在 DeepWrite 的工具入口校验本轮身份和目标 |
| [MCP 服务](../apps/desktop/src/utilities/antigravity-mcp.ts)、[桥接入口](../apps/desktop/src/extras/antigravity/bridge-entry.ts)与[团队配置](../apps/desktop/src/utilities/antigravity-tool-config.ts) | 每轮局部套接字、令牌文件和 stdio 桥。主智能体用 `deepwrite`，反重力成员另用 `deepwrite_work` | 抽取共同的工具登记和执行函数。Codex 复用 stdio 传输，Claude 用进程内回调。每轮自动接入当前作品的工具 |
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
  runs/<runId>/private/                Codex 桥的临时配置和短期令牌，CLI 不以此为 cwd
```

1. **准备**　从真实工作区解析类型、作品 ID、绑定关系、角色和语言。Core 对同作品的准备、修改和结算串行化，路径键用内部 ID 安全编码，不能拼用户输入。未改副本跟随来源更新，改过的保留旧基线。解绑的干净副本删除，脏副本保留在待处理区，立即从可见工具列表移除。
2. **投递**　Core 从同一批来源生成规则、当前角色、任务和简短索引。Codex 通过 SDK 的输入提交，Claude 通过 `systemPrompt` 提供通用规则并在输入流投递任务。作品内容只在通过本轮检查后发送。素材和技能正文按需读取。团队原生格式、自动加载技能和脚本执行留待独立验证。
3. **副本工具**　建议新增 `list_refs`、`read_ref`、`edit_ref`。只接受清单内的条目 ID 和受限字段，编辑还需匹配副本哈希。服务器从本轮绑定解析路径，拒绝任意文件名、链接、越界路径、替换清单、固定文件和内置库写入。每次实际操作前复核绑定与文件身份。
4. **回写**　运行结束或重新打开对话时显示未结算项。沿用增删行、来源库、共享影响和「确认回写 / 放弃」。应用前再次核对副本哈希、库项目版本和 `baseRevision`。若另一个来源已修改同一条目，保留冲突副本供比较。技能回写保留原 frontmatter 语义，不能把生成的 slug 覆盖到原库。
5. **隔离**　`profileKey` 表示已确认的本机执行身份，不含邮箱或令牌。身份不可稳定区分时只用本次授权周期，不跨周期恢复原生会话或展示旧副本内容。临时工作根按当前平台验证上级规则、软硬链接和权限。崩溃后清理失效的本轮资源，保留未决提案和副本。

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
| Claude Code 内嵌写作 | [个人使用的计费说明](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)与[Agent SDK 的认证要求](https://code.claude.com/docs/en/agent-sdk/overview)适用于不同场景。第三方产品未经批准不能提供 Claude.ai 登录或转用个人套餐额度。可沿用用户已有、适用于该产品的 Console API 或受支持云身份。只有个人订阅且未获批准时，显示「已登录，当前账号暂不支持在 DeepWrite 中使用」。 |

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

### A2. 由 SDK 注入内置 MCP

Main 确定执行器和实际身份。Agent Utility 准备当前作品的工具表与反重力使用的本地桥。下例的 `run` 代表内部解析好的本轮上下文。`run.names` 取自受信任的登记表，`run.disabledServers` 是本轮之外的已知服务及各自的 `{ enabled: false }`。这些都不经过用户填写。

```ts
import { Codex } from "@openai/codex-sdk"

const local = new Codex({
  codexPathOverride: run.executable,
  env: run.env,
  config: {
    features: run.restrictedFeatures,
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
  workingDirectory: run.cwd,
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
3. **发送前检查。** 用同一路径和 cwd 的 `config/read` 核对来源，检查受管策略、插件、钩子、用户技能、上级规则和已知服务，保留配置指纹。`run.restrictedFeatures` 至少关闭本次验证的 shell、代码执行、外部应用、插件和钩子。单智能体场景还要验证图片、子智能体、资源访问等实际可用范围。[只读沙箱](https://learn.chatgpt.com/docs/agent-approvals-security)本身不能保证文件隔离。
4. **执行与停止。** 通过 `item.started`、`item.updated`、`item.completed` 按 ID 更新 `agent_message` 和 `mcp_tool_call`，使用最新文本覆盖已有快照，不能假定逐字增量。`turn.completed` 提供用量，另查每项的 `status/error` 和 Core 结算。`turn.failed`、`error`、迭代异常及信号中断分别处理。停止时先撤销本轮工具，再触发 `AbortController` 并回收本次进程树。

### A3. 哪些行为已经测过

在临时 `CODEX_HOME` 下使用 SDK 0.177.4 和本机 0.177.4 执行器，模型响应由本机测试服务生成。服务端记录实际的启动和 `tools/call`，并检查 SDK 的结束事件。

| 输入 | 观测结果 | 设计决定 |
| --- | --- | --- |
| 配置里已有 `existing`，SDK 只加入本轮服务 | 两个服务都启动并发现工具 | 配置是合并的，必须排除旧服务 |
| SDK 同时设置 `existing.enabled=false` 和本轮服务 | 只有本轮服务启动 | 在同一份 SDK 配置中处理，不改用户文件 |
| 只设 `approvalPolicy: "never"`，模拟模型请求 `list` | SDK 报该工具失败，服务收到 0 次调用，整轮仍能结束 | 逐个检查工具结果，不能用整轮完成推断改稿成功 |
| 仅追加 `tools.list.approval_mode="approve"` | 本轮示例服务收到 1 次 `tools/call`，模拟端拿到 `[]`，SDK 报该项完成 | 只预先放行已登记的内置工具 |
| 关闭命令、代码、插件等能力 | 测试请求仍含资源查询和消息类能力，临时目录内可见会话文件 | 需要核对最终暴露能力，明确本机留存行为 |

**实施前必须补齐的检查。** 0.177.4 的 SDK 会在执行时向子进程交付 `run.input`，缺少 App Server 的同线程 `mcpServerStatus/list` 前置检查，也没有直接暴露 `--ephemeral` 和 `--ignore-user-config`。独立的 App Server 检测只能作参考，不能证明 SDK 子进程的实际工具表。第一阶段只在已验证的版本和配置组合上开放。建议先令 `run.input` 只包含通用指令，请求从内置服务读取本轮任务。握手通过、配置指纹及工具范围均已确认后，再由服务提供作品内容。若仍不能确认配置隔离、来源或留存条件，停止并提示原因。需要改为 App Server 执行的情形另行评审，不自动切换。

此前的独立对照实验还发现，App Server 临时线程只在进程参数里禁用旧服务，旧服务仍可能启动。禁用项和新增项同时放入 `thread/start.config.mcp_servers` 后，旧服务仍列名但没有启动或返回工具。两种入口必须分别验收。

<a id="claude-sdk"></a>

## 5. 方案 B · Claude Agent SDK

### B1. SDK 使用当前 Claude Code 安装

1. 从 `~/.local/bin/claude` 等入口定位原版执行器，核对版本和真实目标。按[认证说明](https://code.claude.com/docs/en/authentication)沿用用户实际的 `CLAUDE_CONFIG_DIR` 和对应的系统凭据上下文。仅改变本轮工作目录。可用 `claude auth status --json` 快检，读取 `loggedIn`、`authMethod`、`apiProvider` 的分类结果。在本机受限配置下快检仍为已登录。
2. 统一使用 [`query()` 和 `pathToClaudeCodeExecutable`](https://code.claude.com/docs/en/agent-sdk/typescript)。SDK 自己启动选定程序、处理消息和中断。DeepWrite 无需拼接对话命令、解析 CLI 输出流或维护另一套对话入口。登录检测命令只用于诊断。已有认证有效时不引导登录，确实缺登录时在官方程序里处理，完成后再检测。
3. 保留 SDK 启动所需的 HOME、PATH 和认证上下文。`env` 显式提供时会替换子进程环境。只有用户已明确选择且适用于本产品的身份才纳入环境。比较 `accountInfo()` 的提供方和凭据来源，检测到覆盖、未知来源或身份不符时停止。仅检测到 Claude.ai 登录的情况按第 3 节判断。
4. 设置页可以独立创建不投递用户消息的短暂查询，调用 `initializationResult()`、`accountInfo()`、`supportedModels()` 后关闭。目录按来源和账号缓存。选择默认模型时省略 `model`，显式选择时传已校验的 ID，实际模型以返回事件为准。**未登录环境也可能返回目录**，不能凭数量认定有使用资格。
5. 额度只展示有依据的数据。0.3.346 发布包的 `Query` 类型把用量查询标为实验性。暂不依赖该方法，也不把上下文使用量当订阅余量。缺少可靠来源时按反重力的空态显示「暂无可用额度信息」，后续有受支持的查询再接入。

### B2. 直接注册本轮工具

采用 [SDK 内置 MCP 服务](https://code.claude.com/docs/en/agent-sdk/custom-tools)。Agent Utility 将同一份作品工具表包装为 `tool()`，用 `createSdkMcpServer()` 传给 `query()`。回调直接进入同一个 DeepWrite 执行函数，不另开 TCP 端口、不修改 `.mcp.json`。`run.tools` 由 DeepWrite 按作品类型生成。`inputShape` 是根据现有参数契约定义并核对过的 Zod 字段，仍须在执行入口按原契约验证。

```ts
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk"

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
    cwd: run.cwd,
    env: run.env,
    systemPrompt: run.rules,
    ...(run.model ? { model: run.model } : {}),
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: { [name]: server },
    tools: [],
    allowedTools: run.tools.map(t => `mcp__${name}__${t.name}`),
    permissionMode: "dontAsk",
    persistSession: false,
    includePartialMessages: true,
    abortController: run.abort
  }
})
try {
  await session.initializationResult()
  await verifyAccountAndTools(session, run)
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

这里的 `run.inputStream` 是 DeepWrite 提供的异步迭代队列，`send/end` 是队列方法。`verifyAccountAndTools`、`dispatchBoundTool` 和事件转换函数为拟实现的适配逻辑。示例说明接口和调用顺序，接入上述适配逻辑后才能运行。

- **先连接，后发消息。** 输入流开始时不投递消息。初始化后核验 `accountInfo()`、`supportedModels()` 和 `mcpServerStatus()`。对连接中的服务有界等待，只允许本轮服务器及登记工具。检查通过后投递 `SDKUserMessage`，并持续消费事件直到本轮结束。不能只等可能晚于输入的 `system/init`。
- **只开放作品工具。** `tools: []` 收起 Claude Code 原生文件和命令工具，SDK 注册的 DeepWrite 工具仍可调用。`strictMcpConfig` 限定来源，`allowedTools` 精确列出本轮工具，`dontAsk` 拒绝其他需交互的操作。`settingSources: []` 排除用户、项目和本地设置，受管策略仍有效。核验额外的插件、钩子、记忆、工作区指令和文件引用展开。与组织策略冲突时停止，不改用户设置。
- **输出与停止。** `stream_event` 生成增量，完整 `assistant` 消息校正文本。`tool_use.id` 和 `tool_result.tool_use_id` 只用于展示关联。结果同时检查 `result.subtype`、`is_error` 和 Core 结算。取消先停用本轮工具，再请求 `session.interrupt()`。未及时退出时触发 `abortController`，最后关闭流和查询。

### B3. 已验证的 SDK 路径

本机 Agent SDK 0.3.346 指向已安装的 Claude Code 2.1.346。空配置、空输入时成功读取初始化结果、账号摘要、5 个模型候选和一个已连接的进程内示例服务。此时工具调用计数为 0。

第二次在临时工作目录放入另一个带启动标记的 `.mcp.json`，使用仅指向本机模拟端的测试身份。初始化工具表只有 `mcp__dw_test__list`。模拟端发起一次调用后收到对应的 `tool_result`，最终 `result` 为成功。示例回调执行 1 次，项目服务启动 0 次。尚未验证真实账号的模型请求、企业策略或正式作品编辑。

## 6. 两套 SDK 共用反重力的作品操作

**从模型选择到正文保存，沿用同一条业务流程。** Renderer 传原有的 `externalAgent` 选择。Main 确定真实作品与身份，Core 准备映射，Agent Utility 调用 [`createExternalAgentWritingTools`](../packages/pi-runtime-adapter/src/external-agent-writing-tools.ts)。按 `workspaceContext.longWorkspace` 选择现有短篇及剧本工具或长篇工具。两套 SDK 只适配工具如何送到智能体、结果如何回到原对话。设置页没有工具清单、额外授权步骤或运行演示。

### 一轮改稿如何完成

以短篇《雾港来信》为例，用户要求「把开头改得更有悬念，保留灯塔设定」。

| 顺序 | 谁来做 | 用户能看到什么 |
| --- | --- | --- |
| 1 | Main 核对开关、身份、计费来源、作品与该对话的模型。Core 准备绑定素材和技能的清单 | 模型栏显示来源与选定模型，尚未读取正文 |
| 2 | Agent Utility 自动把作品工具注册给选中的 SDK，核验来源后交付任务 | 沿用当前对话的运行状态，无需连接或配置服务 |
| 3 | 智能体调用 `list`、`read` 和 `read_ref`，按目标 ID 读取开头与灯塔设定 | 工具卡显示读了哪个文档或条目 |
| 4 | 智能体直接调用 `edit`，走现有 `writeApprovalMode` 和 Core 版本检查 | 自动批准时直接显示结果，请求批准时沿用原有改稿卡 |
| 5 | 如有 `edit_ref`，只改变绑定库副本。结束时关闭 SDK 会话和本轮工具 | 只有发生副本改动时，才在原有流程显示回写差异及共享影响 |

### 内部校验与保存

- **绑定当前作品。** 每轮绑定 `provider + profileKey + workId + sessionId + runId`，模型不可修改。工具名来自实际作品工具表。服务端验证参数及归属，Core 再查目标、绑定关系与版本。登录成功不等于能访问其他作品。
- **按传输方式校验。** Codex 复用反重力的本机端点、每轮随机令牌和 stdio 桥。macOS / Linux 用私有目录中的 Unix socket，Windows 用限当前用户的命名管道。参数只放端点和受保护的令牌文件路径。Claude 通过当前 `query` 实例的闭包绑定本轮，回调先检查活动状态，不创建第二套端点。结束、超时、崩溃或取消都要撤销本轮能力。
- **只执行一次。** Codex 以认证后的 `tools/call` 为执行入口，Claude 以 SDK 的工具回调为执行入口。原生事件只做展示。现有 [MCP 入口](../apps/desktop/src/utilities/antigravity-mcp.ts)仅传名称和参数，后续补上连接和请求标识。每次调用分配 DeepWrite `toolCallId`，同一请求去重，写操作串行。跨连接或回调重试时，按目标、基线和改动摘要查已有未决提案，避免重复保存。
- **沿用原有结算。** [短篇及剧本工具](../packages/pi-runtime-adapter/src/short-agent-tools/antigravity-tools.ts)按已有对话方式处理 `write_approval`。[长篇工具](../packages/pi-runtime-adapter/src/long-agent-tools/antigravity-tools.ts)沿用长篇自己的提案与连续性流程。建议工具总预算 90 秒，人工等待最多 45 秒并受剩余预算约束。已提交但仍未决时返回等待状态，下一轮用 `proposalSettlements` 补报。SDK 无法等待时保留原提案，不能再次提交或宣称已保存。
- **隐私**　“本机”指执行器在电脑上运行。提问、所需正文片段、附件、工具结果和历史可能发送给选定厂商。首次发送前说明去向，默认不传整本书，不上传到 DeepWrite 网关。CLI 仍可能按厂商策略生成本地诊断或历史，不能承诺零留存。诊断只保留阶段、耗时、版本、错误类别和匿名关联 ID。

| 作品操作 | 短篇与剧本 | 长篇 | 处理方式 |
| --- | --- | --- | --- |
| 读取正文 | `list`、`read`、`search` | `list`、`read`、`search` | 当前作品内，按需要返回片段 |
| 改稿 | `edit`、`write` | `create`、`edit`、`propose_continuity_commit` | 从现有作品工具表直接注册，执行结果由 Core 确认 |
| 参考资料 | `list_refs`、`read_ref` | 同左 | 拟新增的内部映射工具，只能访问当前绑定 |
| 修改绑定副本 | `edit_ref` | 同左 | 拟新增，按原有可修改范围注册，沿用反重力回写流程 |
| 命令、任意文件、外部 MCP、其他作品 | 不注册 | 不注册 | 运行时隔离和 DeepWrite 服务端校验 |

### 会话和能力范围

- **首期**　以 DeepWrite 会话为准，每轮新建 SDK 线程或查询，按预算附上必要历史、摘要和上次结算。Claude 使用 `persistSession: false`。Codex 新建线程不能保证本机没有会话文件，须验证用户可接受的留存策略。更换来源、身份或作品后隔离历史。不得按「最近一次对话」猜测归属。
- **后续**　若支持原生恢复，按来源、身份、作品、DeepWrite 会话与配置版本绑定。Codex 通过 `resumeThread(id)`，Claude 通过 `options.resume`，恢复前重新核对本轮工具与上下文。首期以单智能体为主，团队模式待验证成员隔离和事件归属后再开放，不能静默降级。

## 7. 设置原型与实施验收

[Codex](Codex与ClaudeCode设置原型.html#codex) 与 [Claude Code](Codex与ClaudeCode设置原型.html#claude-code) 共用一个离线 HTML。对照 [SettingsPage](../apps/desktop/src/renderer/src/components/SettingsPage.vue)、[AntigravitySettingsPanel](../apps/desktop/src/renderer/src/components/AntigravitySettingsPanel.vue)和[设置样式](../apps/desktop/src/renderer/src/components/settings-page.css)制作。页面只演示这两项，状态仅保存在当前页。程序版本使用本机样本，账号、时间、额度、模型数及按钮结果均为示意。

| 反重力原有分组 | 两个新来源的表现 |
| --- | --- |
| 启用 | 产品初始关闭，仅展示该组。打开后自动探测，显示后续五组。关闭保留已有程序、账号和对话来源，不自动切换普通模型 |
| 网络 | 只有「系统代理」开关 |
| 运行环境 | 显示 CLI 版本、「本机已有安装」和「重新检测」。缺失时才提供选择和安装指引 |
| ChatGPT 账号 / Claude 账号 | 「本机账号」、使用状态、验证时间和脱敏摘要。已登录直接沿用。重新登录仅由用户主动发起，转到官方程序完成。没有导入 RT 或托管新账号 |
| 账号额度 | 复用额度概览和刷新位置。只在查询可靠时展示各时段剩余比例，缺失时显示空态 |
| 模型列表 | 仅显示可用模型数、更新时间和刷新。实际模型选择仍在原有对话里 |

**评审入口**　默认直接展示已开启且本机可用的状态。以下链接仅切换离线样例，产品中没有场景选择器。

[首次打开](Codex与ClaudeCode设置原型.html?state=off#codex) · [没找到程序](Codex与ClaudeCode设置原型.html?state=missing#claude-code) · [未登录](Codex与ClaudeCode设置原型.html?state=signed-out#codex) · [当前账号受限](Codex与ClaudeCode设置原型.html?state=limited#claude-code) · [网络异常](Codex与ClaudeCode设置原型.html?state=offline#codex)

### 后续实施

| 阶段 | 后续改动位置 | 通过标准 |
| --- | --- | --- |
| 0 · 本机可行性 | 两家各自核实适用条件。使用隔离配置与合成素材验证启动前隔离、原生工具边界、连接断开和真实计费来源 | 只有已确认的接入路径可进入写作测试，未确认的不发送作品 |
| 1 · 设置和选择器 | 扩展 [Selection / Runtime 契约](../packages/contracts/src/session/external-agent.ts) 与 [workspace 校验](../packages/contracts/src/session/commands.ts)。Main 管程序和身份，Preload 暴露状态、检测、选程序与模型目录，Renderer 用 i18n 和现有 [会话选择](../apps/desktop/src/renderer/src/composables/agent-conversation/external-agent-selection.ts) | 来源 ID 为 `codex` 和 `claude-code`。来源选择只传 `provider`、`model` 和可选 `thoughtLevel`，不增加开关或工具参数。不能传命令、凭据或任意 cwd。同步检查[外部控制共用契约](../packages/contracts/src/external-control/run-tools.ts)，不得因联合类型扩展自动开放外部调用 |
| 2 · 两个 SDK 适配器 | Main 注册 host，Agent Utility 注册 run / close，Core 抽取共用映射与回写。内置 MCP 在适配器内自动接入 | 在隔离桌面分别完成短篇、剧本、长篇读取、改稿、拒绝、保存、停止和回写。原有模型、反重力与官方智能体回归通过 |
| 3 · 扩展能力 | 按版本验证跨轮恢复、团队、附件与更细的模型目录 | 每项单独开放，有明确不可用提示和关闭路径 |

### 验收矩阵

| 用例 | 必须观测到的结果 |
| --- | --- |
| 设置与反重力一致 | 关闭只显示启用。开启后只有启用和系统代理两个开关。直接从原有对话改稿，无额外工具配置或二次授权 |
| SDK 包与本机执行器 | 检查发行包无多余的 CLI。现有安装被两套 SDK 采用，手动移除测试入口后无后台下载、无静默降级 |
| 本机有兼容 CLI 且已登录 | 同一入口、身份和计费来源通过。安装次数 0，登录弹窗 0，启用本身不发模型请求 |
| 仅网页登录、仅有桌面程序、PATH 缺失、多版本、链接更新、含空格和中文的路径 | 分清缺程序、缺依赖、缺登录和身份变化。手选有效，拒绝作品目录中的伪程序 |
| API 环境覆盖订阅、未知网关、组织授权失效、模型被移除 | 不静默切账号、计费或模型。可重试，不把联网失败误判成未登录 |
| 用户已有 MCP、同名服务、插件、上级规则或受管策略 | 用启动标记验证未启动额外服务，核对实际工具集。无法隔离时无正文出站，用户全局配置未被 DW 改写 |
| 原有对话的自动批准和请求批准、超时后补报、重复请求、取消后迟到 | 内置工具直接可调用，原有处理方式保持不变。一个操作至多一个提案，取消后无新写入，未决状态可恢复 |
| 两来源同时修改同一条素材、解绑、内置库、异常退出 | 一个先保存，另一个显示冲突。共享影响可见。无越权覆盖、遗留可用令牌或孤儿进程 |
| 换账号、关闭开关、重启应用 | 不复用错误历史，不登出本机账号，不影响另一来源。配置、日志、IPC 快照无凭据和完整正文 |

实现阶段用 Vitest 覆盖路径、协议、状态机、幂等与基线冲突。再按[验证约定](verification.md)用 `pnpm verify:fast --related` 和隔离 `dwtest` 留存三类作品的界面、Core 读回和错误日志证据。付费请求仅在明确的测试账号与用量安排下开展。本稿不包含上述业务实现或正式联调。
