# 创作空间智能体写作

验证日期：2026-11-24。使用测试实例和真实模型：小站 Deepseek-v4.1-flash。
截图：[界面发消息后的结果](../../test/2026-11-23-feature-map/agent-ui-run.png)。
场景报告：[五类场景](../../test/2026-11-23-verify-cli-p4/README.md)。

## 1. 功能说明

在打开的作品里，给主智能体（或绑定的智能体团队）发一条消息。智能体用工具做三件事：
- 读作品目录和文档：`read`、`list`、`search`；
- 改文档：`edit`、`write`、`create`、`delete`；
- 按需查素材、加载技能、向用户提问。

每次改动都先形成**提案**，再按「正文修改权限」处理：
- 「替我审批」：自动批准并保存；
- 需要审批的模式：先出提案卡，等用户接受。

运行结束后，对话末尾有一张「修改了 N 个文件」汇总卡，列出每份文档的增删行和保存状态。

五类作品（短篇、剧本、长篇、学术、剧本杀）共用同一个内核（`packages/pi-runtime-adapter/src/kernel/`），各自的工具和提示词不同。

## 2. 用户路径

1. 左侧栏「创作空间」，点开一部作品。中间是对话区，右侧是文档编辑区。
2. 对话区底部输入框：
   - 占位文字「随心输入，输入 / 调用技能，输入 @ 引用素材……」；
   - 无障碍名称「智能体消息」。
3. 输入框下方一排控件：
   - 点模型配置按钮（如 `Deepseek-v4.1-flash · 深度`，控件名「模型配置」）打开三栏配置面板：
     - 左栏按收藏、全部与模型来源切换，中栏支持搜索模型与星标收藏，右栏直接选择思考等级（或温度）与联网开关；
     - 面板底栏包含运行模式「普通模式」或团队模式（控件名「选择智能体运行模式」，作品绑定了团队才有意义）与正文修改权限「替我审批」等（控件名「选择正文修改权限」）。
4. 点「发送消息」（或回车）。对话区会依次出现：
   - 思考过程与工具调用；
   - 回复；
   - 「修改了 N 个文件」汇总卡。
5. 顶部的「历史对话」「新建对话」用来切换和新开会话。

## 3. 前后端对应

**Renderer**

- 对话区：
  - `components/AgentConversation.vue`
  - `ConversationComposer.vue`（输入框）
  - `ConversationMessageList.vue`
  - `ConversationFileChangeSummary.vue`（汇总卡）
  - `AgentEditProposalCard.vue`（提案卡）
- 发送与会话：
  - `composables/useAgentConversation.ts`
  - `composables/agent-conversation/send-transport.ts`（发出 `session.prompt`）
  - `run-lifecycle.ts`、`streaming.ts`、`tool-events.ts`（处理事件流）
- 提案落盘：
  - `composables/useProposalCoordinator.ts`，调用 `catalog.saveDocument`、`createDraftSections`、`saveLibraryEntry` 等
  - 按作品类型分 lane，在 `composables/proposal-coordinator/` 下：学术是 `academic-proposal-lane.ts`，长篇是 `long-*`；短篇小节的提案仍写在 `useProposalCoordinator.ts` 里
  - 冲突判定：`stale-base.ts`

**Preload**

- `preload/session-models-api.ts`：发 `session.prompt`
- `preload/index.ts`：发 `catalog.saveDocument` 等

**Main**

- `main/ipc/session-commands.ts`：处理 `session.prompt`，按会话加占用锁（同一会话不能并发运行，否则返回 `agent.session_busy`），转给 Agent Utility。
- 模型密钥只在 Main 和 Agent 之间传递。

**Agent Utility 与内核**

- `utilities/agent-entry.ts`、`agent-run-registry.ts`
- 内核 `packages/pi-runtime-adapter/src/kernel/`：
  - `run-kernel.ts`、`run-agent.ts`
  - `write-approval-gate.ts`（审批闸门）
- 各类作品的工具装配：`packages/pi-runtime-adapter/src/run-tools.ts`，以及 `short-agent-tools/`、`academic-agent-tools/` 等
- 提示词：`prompts-*.ts`

**Core Utility**

- 读：经 Main 授权的只读桥读作品。
- 写：接受提案后由 Core 落盘到 `workspace/books/<书名>/stages/...`，并处理版本冲突。

**Antigravity（短篇与长篇）**

- 先打开「设置 → 实验性功能 → Antigravity」（默认关闭）。回到短篇或长篇，在「模型配置 → 全部模型」或左栏的「Antigravity」分类里选择模型和思考等级，然后发送消息、审阅提案。
- Antigravity 选择按对话保留；同一作品的新对话沿用该书最近一次选择，改选普通模型即清除。关闭开关后，选过的对话显示「Antigravity 已关闭」且不能发送；重新打开会恢复该选择。
- `ConversationModelConfigSelect.vue`、`ModelPickerPanel.vue` → `composables/antigravityPickerContext.ts` → `window.deepwrite.antigravity.catalog({ mode })`、`prepareWork(workId, longAgentId?)` → `main/ipc/antigravity-commands.ts`。切换对话只读目录，第一次打开菜单可拉取一次；之后用分组标题旁的刷新图标更新，失败保留旧列表。发送走 `session.prompt`，Main 校验开关和缓存目录后转给 `utilities/antigravity-run.ts`。
- Core 通过 `utilities/antigravity-mapping.ts` 在 profile 的 `antigravity/works/<作品id>/` 准备规则，不复制作品文档、不建软链。正文只经本轮 MCP 工具读取或生成提案；会话关联保存在 `antigravity/sessions.json`，只恢复同作品、同对话的会话。
- 短篇映射还会准备技能、素材和启用的团队成员。请求批准时，审批结果会回到原生会话；等待超时则在后续轮次补报。团队成员由 Antigravity 原生委派，提示词要求成员只处理映射目录内的素材和技能副本；成员不能调用 DeepWrite MCP。主智能体在委派时附上所需的正文或设定，收回结果后自行通过 DeepWrite 工具提交作品文档修改。ACP 1.5.17 实测日志：`test/2026-11-28-antigravity-short/acp-probe/run-team-{withmcp,nomcp,notools}.log`。
- 在 [Antigravity 设置](settings-models.md) 中检测本机 CLI 或下载安装，独立检测 Google 账号；初次拉取因未登录失败时，模型分组提供「去登录」。需要代理时，先打开「设置 → 常规 → 网络代理」。团队成员的 DeepWrite 自定义模型、并行和抽卡设置不适用。
- 短篇运行结束后（包括失败或停止），有素材或技能副本改动时，对话末尾显示「Antigravity 副本改动」。每项列出来源库、增删行和其他绑定作品；可逐项或批量确认回写、放弃改动。来源版本变化时不覆盖，放弃可从来源重新同步副本。`AntigravityWritebackCard.vue` → `window.deepwrite.antigravity.mappingChanges(workId)` / `applyMappingWriteback(workId, entries)` → `utilities/antigravity-writeback.ts`。
- 长篇只保留规则；通过 `query_linked_material_entries` 和 `load_skill` 只读使用本书关联资料，没有副本或回写卡。长篇以单智能体运行，切回普通模型后团队配置照旧。提案不会暂停本轮运行；客户端按审批模式保存，审阅结果随下一轮消息告知智能体。参见[长篇工作台](long-workspace.md)。

**对话存储**

- 位置：`profile/renderer-state/conversations.sqlite`，由 conversation-storage worker 写入。
- 表：`scopes`、`sessions`、`messages`、`nodes`、`chunks`。
- 作用域键：`conversation-history:<作品id>%3Achat`。
- 工具参数、结果和提案状态存在消息里：`toolCalls`、`editProposals`。长篇 Antigravity 的连续性审阅结果也随对话保留。

**相关设置**

- 测试配置 `profile/config/general-settings.json` 的 `permissionMode`。`env seed` 设为 `auto-approve`，也就是「替我审批」。
- 默认模型：`profile/config/models.json` 的 `defaultModelId`。

## 4. 用验证 CLI 驱动

**界面路径**：和用户一样在输入框发消息。

```bash
pnpm -s ctl ui open --work <作品id>
pnpm -s ctl logs mark --name before-agent
pnpm -s ctl ui fill --label 智能体消息 --value "先读取「剧情设计」，再在「第一节 · 正文」写两句开场。末尾另起一行写 FM-UI-01。"
pnpm -s ctl ui click --label 发送消息
pnpm -s ctl ui wait --label 停止生成 --gone --timeout 300   # 生成中发送按钮变成「停止生成」
pnpm -s ctl app call get_app_status                        # activeRunCount 应为 0
pnpm -s ctl agent trace --work <作品id>          # 模型、用量、每次工具调用与提案状态
pnpm -s ctl ui screenshot --out test/<日期-主题>/agent-run.png
```

**接口路径**：要 runId、要断言时用。它和界面发消息走同一条路，窗口里能看到对话。

```bash
pnpm -s ctl agent run --work <作品id> --new --mode normal --message "……末尾另起一行写 DW-1234。"
pnpm -s ctl agent assert <runId> --tools "read,edit|write" --doc "第一节 · 正文=DW-1234" --saved --logs-since before-agent
pnpm -s ctl agent trace <runId> --full            # 查参数、结果、哪一步失败
```

**Antigravity 界面回归**（待隔离实例验收）：打开短篇和长篇的模型菜单，确认首次拉取、手动刷新失败保留旧模型，以及首次拉取未登录时「去登录」打开正确设置页。选一个模型后关闭开关，确认按钮显示「Antigravity 已关闭」且发送不清空草稿；重新开启后核对原选择，再新建同书对话核对继承。

**Antigravity 接口路径**：只在隔离测试实例中使用。以下是短篇的验证示例；长篇用同一 `agent run` 命令传长篇作品 id，正文提案用 `edit`。先在设置中开启功能并取得模型列表。`--model` 取目录返回的模型 `id`（非展示名称）；`--thought-level` 可省略，采用该模型默认档位。`--new`、`--session`、`--mode`、`--no-wait` 沿用普通运行。

```bash
pnpm -s ctl app ipc antigravity.catalog --args '[{"mode":"read"}]'
pnpm -s ctl agent run --work <作品id> --new --external-agent antigravity --model <ACP模型id> --thought-level <档位> --message "……末尾另起一行写 DW-1234。"
pnpm -s ctl agent trace <runId> --full
pnpm -s ctl agent assert <runId> --tools "read,edit|write" --doc "第一节 · 正文=DW-1234" --saved
```

**回归**：五类作品各跑一个预置场景。每个场景用唯一校验词，并检查提案全部保存。

```bash
pnpm -s ctl agent scenario all --out-dir test/<日期-主题>/scenarios
pnpm -s ctl check report --dir test/<日期-主题>
```

清理场景建的作品：`pnpm -s ctl data clear --loaded`。

## 5. 注意事项

- **不要只看运行状态和回复。** 2026-11-23 的学术场景里出现过这样的情况：
  - 写入工具回「已提交自动保存」；
  - `get_agent_run` 报 `completed`，`changes` 也列出了文档；
  - 但两份提案都停在 `conflict`，文档实际为空，日志无报错。
  这个问题尚未修复。验证写入一律加 `agent assert --saved`，并回读文档。
- **模型可能自称做了、实际没做。** 例如长篇场景里，模型说两份都写了校验词，但正文那次写入参数里没有。断言要按文档内容判断，不按回复判断。
- **模型可能先猜错 id 再纠正。** 剧本场景里，模型用不存在的剧集 id 读取，失败两次后才查目录。`noFailedTools` 会判失败，这是有意的：说明工具描述或目录提示不够。
- **`waiting_for_user` 可能是暂态。** 自动审批下，运行收尾时会短暂出现这个状态。`agent wait` 要它持续 20 秒才算真的在等用户。
- **同一会话不能并发。** 上一次没结束时再发消息，Main 返回 `agent.session_busy`。作品正被运行占用时，控制接口的写入工具返回 `external.busy`。
- **剧情结构是共享的。** 短篇和剧本的剧情结构（阶段）由所有作品共用。改结构的运行会停在 `waiting_for_input` 等确认，除非任务本来就要改结构，否则不要自动同意。
- **用量。** 默认模型是官方小站，不设次数上限。一次短任务约 1 万 token，五类场景合计约 5 分钟。
- **模型调用日志只覆盖子智能体。** `logs` 的 `model-calls` 来源只记子智能体。主智能体的模型与用量看 `agent trace` 的 `model`、`usage`。
