# DeepWrite PC 端「正文手搓修改机制（手搓模式）」源码调研与初步方案

> 日期：2026-12-15 · 状态：第一阶段深度调研与方案收敛 · 范围：PC 桌面端（Main / Preload / Renderer / Core Utility / Pi Runtime）
>
> 定位说明：本文为第一阶段源码调研与方案收敛报告，不修改业务代码，也不制作 HTML 原型。所有技术判断与复用清单均基于当前仓库真实源码核实，供下一阶段直接产出正式详细设计稿与单文件高保真交互 HTML 原型。

---

## 1. 核心目标与设计收敛原则

### 1.1 业务诉求与真实痛点

用户在正文编辑器中经常对 AI 初稿或自己的草稿进行深度手工精修（改措辞、调句式、删说教、改节奏、换对话）。核心闭环诉求为：

```text
开启手搓模式 → 正常精修正文（自动记忆每处改前/改后与上下文） → 保存本次修改记录 → 送入智能体做修改偏好分析 → 沉淀为可复用写作偏好并指导后续创作
```

源码调研发现一个关键事实：**仓库内已经存在 `revision-analysis`（修改分析）模块与对话内 `library_write` 技能沉淀链路**，但当前存在明显断层：

1. 现有 `RevisionAnalysisPage` 要求用户手动将「修改前全文」和「修改后全文」复制粘贴到两个输入框，创作现场几乎没人会提前备份原文。
2. 现有 `DocumentVersionStore`（历史版本）默认关闭（`versionHistoryEnabled: false`），且只记录 AI 对话写入与回退的全量快照，不记录人工编辑边界，也不含修改理由与偏好分析状态。
3. 现有修改分析页只支持「单次粘贴 → 新建一条技能」，缺乏跨多次手搓记录聚合提炼、以及增量更新同一条偏好技能的能力。

「手搓模式」的本质不是另造一套平行编辑器或第四套记忆系统，而是**补齐「正文现场捕获 → 降噪记录落盘 → 偏好分析与增量沉淀」这最后一公里**。

### 1.2 严格遵循的克制收敛准则

依据 `.agents/skills/ccs-mode/playbooks/proposal.md` 与 **Subtract Before You Add（先减后加）**、**Laziness Protocol（偷懒协议）**、**Redesign from First Principles（从第一性原理重设计）**、**Experience First（体验优先）**，确立五条硬收敛约束：

1. **常态零干扰，入口收口为 1 个按钮**：未开启手搓模式时，编辑器工具栏仅增加 1 个标准 27×27px 图标按钮（接入现有 `EDITOR_TOOLBAR_BUTTON_IDS` 可配置显隐），不新增常驻侧边栏、悬浮球、进度条或完整度徽标。
2. **写时不打断语感，拒绝 Word 式满屏红绿修订**：开启后仅在工具栏下方展开 1 条 36px 紧凑状态条（样式对齐现有 `AcademicReferenceCardBar`），并在 ProseMirror 预览区左侧页边距可选渲染 2px 细竖线（通过现有 `Decoration.node` 机制）；详细改前/改后对照在预览弹窗与保存弹窗中查看。
3. **100% 复用现有公共基础设施**：跨 6 种体裁统一复用 `DocumentVersionTarget` 与 `.deepwrite/` 作品目录隔离存储；Diff 复用 `bounded-myers-diff` 与 `compareRevisionParagraphs`；对话引用复用 `UserPromptAttachment`；技能写入复用 `library_write` + `AgentEditProposalCard`；并打通盘活现有 `RevisionAnalysisPage`。
4. **不造第四套「偏好/记忆」容器**：分析沉淀结果直接落入现有**技能库（`skillKind: "style"`，跨作品复用）**与**作品上下文 `AGENTS.md`（单作品强生效）**，通过现有 `BookBindingsDialog` 绑定与 `load_skill` / Prompt 注入机制自然复用到后续创作。
5. **分析维度与提炼方法论交给 AI 与 Prompt**：不在界面硬编码「措辞/节奏/结构/文风」打分器或标签筛选表单，通过结构化上下文输入与提示词引导智能体提炼、区分用户明示理由与 AI 推断，并允许用户在对话中追问纠偏。

---

## 2. 现有机制全量源码调研与复用盘点

### 2.1 正文 ProseMirror 编辑器、双视图与保存并发机制

#### 真实源码现状

DeepWrite 正文编辑采用**双视图共存**架构，而非纯 ProseMirror 单视图：

| 机制模块 | 真实源码路径与核心符号 | 核实行为与约束 |
| --- | --- | --- |
| **编辑器宿主面板** | `apps/desktop/src/renderer/src/components/RightEditorPane.vue`（短篇/剧本/自媒体/学术/资料库/剧本杀）<br>`apps/desktop/src/renderer/src/components/LongWorkspaceEditor.vue` & `LongManuscriptEditor.vue`（长篇）<br>`apps/desktop/src/renderer/src/components/FloatingDocumentWindow.vue`（独立浮窗） | 同时支持 `viewMode === "edit"`（原生 `<textarea>` 源码编辑）与 `viewMode === "preview"`（ProseMirror 所见即所得），用户可在编辑途中随时来回切换。 |
| **ProseMirror 内核封装** | `apps/desktop/src/renderer/src/components/EditableMarkdownPreview.vue`<br>`apps/desktop/src/renderer/src/composables/useEditableMarkdownPreview.ts`<br>`apps/desktop/src/renderer/src/utils/richMarkdown/editor.ts`（`createRichMarkdownEditor`）<br>`apps/desktop/src/renderer/src/utils/richMarkdown/source.ts`（`RichMarkdownSource`） | `editor.ts` 未挂载 `prosemirror-history`（历史栈由父级 `boundedTextHistory.ts` 持有）。当外部内容变更（切文档、AI 写入落盘、父级 `undo`/`redo`）触发 `update(next)` 时（L589-656），会令 `reset === true` 并**直接重建 `EditorState`**，不经过 `dispatchTransaction`。 |
| **现有 Decoration 使用** | `apps/desktop/src/renderer/src/utils/richMarkdown/editor.ts:60-76`（`buildHeadingDecorations`） | 全仓库仅此一处使用 ProseMirror `Decoration.node`（为标题节点挂 `data-markdown-heading-index` 供目录跳转）。**尚无任何 inline/widget diff 装饰器**。 |
| **顶部工具栏与配置** | `packages/contracts/src/editor-toolbar.ts:27-40`（`EDITOR_TOOLBAR_BUTTON_IDS` / `EditorToolbarVisibility`）<br>`apps/desktop/src/renderer/src/components/EditorTextTools.vue`<br>`apps/desktop/src/renderer/src/components/EditorReadAloudButton.vue`<br>`apps/desktop/src/renderer/src/components/PreviewOutlinePopover.vue`<br>`apps/desktop/src/renderer/src/components/EditorAiQuickPromptPopover.vue` | 工具栏全部按钮统一受 `EditorToolbarVisibility` 控制。现有工具组包含 `edit/preview`、`undo/redo/find/replace/versions/format/float`、`readAloud`、`outline`、`aiQuickPrompts`。无选区悬浮气泡工具栏（bubble menu）。 |
| **自动保存与并发锁** | `apps/desktop/src/renderer/src/composables/useEditorAutoSaveCoordinator.ts:37`（`DEFAULT_DEBOUNCE_MS = 800`）<br>`apps/desktop/src/renderer/src/composables/useLongEditorDocumentSession.ts:66`（`AUTO_SAVE_DELAY_MS = 800`）<br>`apps/desktop/src/renderer/src/composables/proposal-coordinator/stale-base.ts` | 自动保存防抖均为 800ms，带 IME 组合输入保护与串行写队列。AI 运行与待审阅期间**不锁定编辑器**；仅在提案点击接受写入的瞬间短时加锁，并在接受时用 `baseRevision`/SHA-256 做 `staleBase` 冲突校验。 |

#### 对手搓模式的关键架构启示

- **不可依赖 ProseMirror `Step` 事务流作为唯一数据源**：因为用户随时可能切回 `<textarea>` 源码模式、使用浮动窗、或触发父级 `undo`/`redo`（导致 `EditorState` 整棵重建）。必须以**纯文本层面的基线快照 + 语义 Diff**为真源，天然 100% 兼容双视图、撤销重做、查找替换与全部 6 种体裁。
- **ProseMirror `Decoration.node` 可安全用于轻量边栏提示**：参照 `buildHeadingDecorations`，按段落内容/索引映射给改动段落节点附加 `data-manual-revised="true"` 属性样式（2px 左竖线），零侵入 Markdown 序列化与 `RichMarkdownSource`。

---

### 2.2 现有 Diff 引擎、版本快照与 6 体裁存储体系

#### 真实源码现状

| 机制模块 | 真实源码路径与核心符号 | 核实行为与约束 |
| --- | --- | --- |
| **有界 Myers Diff 引擎** | `packages/shared/src/bounded-myers-diff.ts`（`buildMyersOperations`） | 硬预算保护（`MAX_MYERS_EDIT_DISTANCE = 2_000`、`MAX_MYERS_TRACE_CELLS = 1_000_000`、`MAX_MYERS_WORK = 2_000_000`），超预算返回 `undefined` 安全降级为粗粒度替换。 |
| **行级 Diff 与 UI 渲染** | `apps/desktop/src/renderer/src/utils/agentTextDiff.ts`（`buildAgentTextDiff`）<br>`apps/desktop/src/renderer/src/components/AgentEditProposalDiff.vue` | Unified Diff 渲染（默认 `contextLines = 3`、`maxRenderedLines = 500`），已被提案卡与版本历史弹窗复用。 |
| **段落级修订 Diff（现成！）** | `apps/desktop/src/renderer/src/extras/revision-analysis/paragraph-diff.ts`（`compareRevisionParagraphs`） | 基于 `buildMyersOperations` 按非空段落对齐、自动剥离首尾公共段、将连续改动段合并为一个 `RevisionChange` 组，并支持在重算 Diff 时按 `(before, after)` 稳定保留用户已填写的 `reason`。 |
| **跨体裁版本快照存储** | `packages/contracts/src/document-versions.ts`（`DocumentVersionTargetSchema`）<br>`apps/desktop/src/utilities/document-versions/version-store.ts`（`DocumentVersionStore`）<br>`apps/desktop/src/main/ipc/document-version-commands.ts` | 通过 `DocumentVersionTarget`（`workspace: "catalog" \| "long" \| "mystery"`）统一覆盖 3 套 Store、6 种体裁。落盘于 `<projectDirectory>/.deepwrite/versions/<targetKey>/`（`index.json` 原子写 + `v<seq>.md.gz` gzip 压缩）。 |
| **历史版本回看弹窗** | `apps/desktop/src/renderer/src/components/DocumentVersionDialog.vue`<br>`apps/desktop/src/renderer/src/composables/useEditorDocumentVersions.ts` | 左侧列表 + 右侧 Diff/全文切换 + 底部操作栏的成熟模态窗。但受全局开关 `versionHistoryEnabled`（默认 `false`）门控，且只捕获 AI 对话修改与回退。 |
| **备份/同步/复制对 `.deepwrite/` 的处理** | `apps/desktop/src/utilities/local-backup/inventory.ts:40-46`<br>`apps/desktop/src/utilities/device-sync-files.ts:48`<br>`apps/desktop/src/extras/cloud-backup/catalog-reader.ts:70,155` | **重要源码边界发现**：<br>1. 本地备份、迁移分享、作品复制、双端同步均已自动跳过整个 `.deepwrite/` 目录。<br>2. **但云备份 `cloud-backup/catalog-reader.ts` 仅显式跳过了 `.deepwrite/versions`，未跳过整个 `.deepwrite/`**。新增 `.deepwrite/manual-revisions/` 时必须显式决定并同步更新 `catalog-reader.ts` 的排除规则。 |

#### 可直接复用项

- **跨体裁定位协议**：直接复用 `DocumentVersionTarget` 与各 Store 的 `projectDirectory` 解析通道（`FolderCatalogStore` / `LongProjectStore` / `MysteryProjectStore`），零侵入 `deepwrite.json` / `long/index.json`。
- **落盘范式**：直接复用 `DocumentVersionStore` 的原子索引写入（`.tmp` + `fsync` + `rename` + 损坏自愈备份）与 gzip 压缩存储范式。
- **Diff 算法与视图**：直接复用 `buildMyersOperations`、`compareRevisionParagraphs` 与 `AgentEditProposalDiff.vue`，并按需扩展前后上下文与句内细粒度高亮。

---

### 2.3 对话区上下文引用与智能体运行链路

#### 真实源码现状

| 机制模块 | 真实源码路径与核心符号 | 核实行为与约束 |
| --- | --- | --- |
| **选中正文引用胶囊** | `apps/desktop/src/renderer/src/components/ConversationComposer.vue:648-684`<br>`apps/desktop/src/renderer/src/utils/editorTextReferences.ts`（`createEditorReferenceAttachment`） | 支持右键选中正文/对话生成胶囊芯片，发送时转为 `UserPromptAttachment`（`kind: "text"`, `mediaType: "text/plain; source=editor-selection"`），走标准 `attachments` 数组随消息发出。 |
| **提及补全与快捷指令** | `apps/desktop/src/renderer/src/utils/composerReferences.ts`（`/` 技能、`@` 素材、`#` 团队）<br>`apps/desktop/src/renderer/src/composables/useEditorAiQuickPromptAction.ts` | `useEditorAiQuickPromptAction` 已有成熟范式：从编辑器一键展开中间对话区、填入或直接发送提示词（繁忙时支持入队）。 |
| **消息协议与主进程增强** | `packages/contracts/src/session/commands.ts:93-149`（`SessionPromptCommandPayloadSchema`）<br>`packages/contracts/src/session/attachments.ts:98-138`（`UserPromptAttachment`）<br>`apps/desktop/src/main/ipc/session-commands.ts:60-489` | 用户消息携带 `message`、`attachments` 与 `workspaceContext`。`buildRawUserText`（`packages/pi-runtime-adapter/src/prompts-user-message.ts:10-48`）会自动把 `kind: "text"` 的附件作为 `【用户上传的文本附件】` 拼入本轮用户消息。 |
| **作品级对话内写入能力** | `packages/pi-runtime-adapter/src/run-tools.ts:344-394`<br>`packages/pi-runtime-adapter/src/library-management-tools/write-tool.ts`<br>`apps/desktop/src/renderer/src/composables/proposal-coordinator/library-staging.ts` | **极高价值现成能力**：所有 6 类创作工作区的对话主智能体默认已挂载 `library_list`、`library_read`、`library_search`、`library_write`、`library_organize`。调用 `library_write` 创建或修改已绑定技能库条目时，会自动产出 **`AgentEditProposalCard.vue` 审阅卡片**（带 Unified Diff、可编辑、一键接受/拒绝）。 |

#### 可直接复用项

- **零新造传输协议**：送入对话区分析时，直接将手搓修改记录序列化为结构化 Markdown 文本附件（`UserPromptAttachment`, `mediaType: "text/plain; source=manual-revision"`），并在 Composer 顶部复用 `.composer-editor-reference-list` 同款引用胶囊展示（点击可回看该手搓记录详情，无需在输入框堆大段原文）。
- **零新造审批流**：智能体分析完成后直接通过现有 `library_write` 工具发起新建或更新「个人修改偏好技能」的提案卡片，用户审阅 Diff 后点「接受」即落入技能库。

---

### 2.4 技能库、素材库、`AGENTS.md` 与现有修改分析机制

#### 真实源码现状

| 机制模块 | 真实源码路径与核心符号 | 核实行为与约束 |
| --- | --- | --- |
| **技能库（Skills）** | `packages/contracts/src/catalog.ts:539-554`（`SkillLibraryProjectManifestSchema`）<br>`packages/contracts/src/skill-markdown.ts`（`parseSkillMarkdown`）<br>`apps/desktop/src/renderer/src/components/BookBindingsDialog.vue`<br>`packages/pi-runtime-adapter/src/short-agent-tools/catalog-tools.ts:60-99`（`load_skill`） | 支持 `skillKind: "general" \| "plot" \| "style" \| "other"`，条目正文采用 YAML frontmatter（`name` / `description`）+ Markdown。通过 `BookBindingsDialog` 按库绑定到作品（注意未入库单条技能不可直接绑定，需归入可写技能库）。运行时仅注入清单，智能体按需调用 `load_skill` 加载正文，不浪费上下文。 |
| **作品上下文（`AGENTS.md`）** | `packages/contracts/src/writing-context.ts`（`WRITING_CONTEXT_PATH = "AGENTS.md"`，上限 10,000 字）<br>`apps/desktop/src/renderer/src/components/WritingContextPanel.vue`<br>`packages/pi-runtime-adapter/src/prompts-writing.ts:198-206` & `prompts-long.ts:63-65` | 每部作品根目录独占一份 `AGENTS.md`，统一收口在「三个点 → 管理 → 上下文」编辑。短篇/剧本/自媒体/学术注入 System Prompt，长篇每轮注入 User Prompt（天然每轮强生效）。**核实缺口**：内置对话智能体当前**没有**直接编辑 `AGENTS.md` 的提案工具（仅 UI 与外部控制 MCP `update_work_context` 支持）。 |
| **全局偏好 / Memory** | 全仓库源码核实 | **不存在**跨作品的全局 Memory 或全局写作偏好档案；跨作品写作规则唯一标准载体是技能库。 |
| **现有修改分析（`revision-analysis`）** | `packages/contracts/src/revision-analysis.ts`（`RevisionAnalysisInputSchema`）<br>`packages/contracts/src/revision-analysis-defaults.ts`（`DEFAULT_REVISION_METHOD`）<br>`packages/contracts/src/revision-analysis-budget.ts`（`assertRevisionAnalysisBudget`）<br>`packages/pi-runtime-adapter/src/extras/agents/revision-analysis.ts`（`revisionAnalysisAgent`）<br>`apps/desktop/src/renderer/src/extras/revision-analysis/RevisionAnalysisPage.vue`<br>`apps/desktop/src/renderer/src/extras/revision-analysis/skill-save.ts`（`createRevisionSkillSave`） | 已是一套完整独立的 Extras Task 智能体：读取 `beforeText` + `afterText` + `changes[]`（含单处 `reason`）+ `overallReason`，强制输出 Markdown 分析报告并调用 `create_skill_draft` 生成可编辑技能草稿，用户选定可写技能库一键落库。唯一短板是「材料只能手动双框粘贴」以及「落库仅支持新建，不支持增量合并到已有技能」。 |

---

## 3. 关键设计分歧对比与明确推荐结论

本阶段针对 5 个核心产品与架构分歧逐一评估并收敛出唯一推荐结论，无需反复拉扯。

### 分歧 1：手搓改动的采集与合并机制

| 方案 | 实现方式 | 优点 | 缺点与风险 | 结论 |
| --- | --- | --- | --- | --- |
| A. ProseMirror 逐事务录制 | 监听 `dispatchTransaction` 记录每一步 `Step` 与时间戳 | 能捕捉中间改稿过程 | 切到 `<textarea>` 源码模式即失效；父级 `undo`/`redo` 会触发 `EditorState` 整棵重建导致链断裂；产生大量打字回删碎片噪音 | 不采用 |
| B. 纯关闭时静态 Diff | 仅在点「保存」时对起止全文做一次 Diff | 实现最简单 | 录制中无实时反馈；崩溃丢基线；若手搓期间接受了 AI 修改，会把 AI 改动误算进用户手搓 | 不采用 |
| **C. 基线快照 + 两级语义 Diff + AI 写入隔离** | 开启时落盘 `baselineText`；编辑中防抖计算段落/句级净 Diff；对 AI 写入/回退/一键排版设隔离边界 | 100% 兼容预览与源码双视图、撤销重做与 6 种体裁；自动消除打字试错碎片；每处附带前后上下文；纯净无 AI 污染 | 不保留“写完又删掉”的中间废稿（对提炼最终偏好反而是降噪优势） | **推荐采用** |

### 分歧 2：开启手搓模式的入口位置与编辑期视觉呈现

| 方案 | 实现方式 | 优点 | 缺点与风险 | 结论 |
| --- | --- | --- | --- | --- |
| A. 工具栏双按钮 + Word 式行内红绿修订 | 工具栏放「开始手搓」「手搓记录」两按钮，正文行内直接渲染红删除线+绿插入 | 改动一眼可见 | 严重违反克制做减法准则；行内红绿删除线打断创作语感与通读流畅度；ProseMirror `RichMarkdownSource` 双向序列化风险高 | 不采用 |
| B. 挂靠进现有「历史版本」弹窗 | 在 `DocumentVersionDialog` 里塞手搓开关与记录 | 复用弹窗 | `versionHistoryEnabled` 默认关闭，导致绝大多数用户找不到手搓功能；概念与自动版本快照混淆 | 不采用 |
| **C. 工具栏单图标按钮（收口开启+历史）+ 录制期 36px 极简状态条 + 可选 2px 段落左竖线** | 常态仅 1 个标准 27×27px 按钮（含 Popover 承接开启与历史列表）；开启后工具栏下展开 36px 状态条；ProseMirror 预览区给改动段渲染 2px 左竖线 | 常态零干扰；行为确定可预测；写时保持沉浸通顺；视觉 100% 贴合 PC 现有组件体系 | 预览具体改前/改后需点一下状态条「预览改动」（正好避免写作时分心） | **推荐采用** |

### 分歧 3：手搓记录的作用域（单文档 vs 跨文档单次录制）

| 方案 | 实现方式 | 优点 | 缺点与风险 | 结论 |
| --- | --- | --- | --- | --- |
| A. 整本书全局录制会话 | 一次开启同时跟踪整本书 20 个文件的修改 | 跨章大改时不用重复开启 | 切文件易忘关导致跨天脏会话；AI 并发修改其他章节时冲突边界极难界定；保存弹窗信息过载 | 不采用 |
| **B. 单文档录制 + 跨记录多选联合分析** | 手搓会话绑定当前文档（`DocumentVersionTarget`），切走自动挂起不丢失；分析阶段支持勾选同作品 1–N 条已保存记录合并分析 | 录制心智极简、单文档并发边界清晰；同时满足多章/多次积累后再提炼稳定偏好的核心需求 | 连续手搓 3 章需分别起止（每章点 2 下，换来清晰干净的章节级记录） | **推荐采用** |

### 分歧 4：送入智能体进行「修改偏好分析」的触发链路

| 方案 | 实现方式 | 优点 | 缺点与风险 | 结论 |
| --- | --- | --- | --- | --- |
| A. 仅跳转现有 `RevisionAnalysisPage` | 点「分析偏好」直接切全页到修改分析页 | 复用现有独立页面 | 强行跳离当前创作工作区；一次性任务无法追问纠偏；目前只能新建技能不能增量更新 | 作为辅助，不作唯一入口 |
| B. 塞进当前正在写正文的对话尾部 | 直接把改动发到当前写作长对话 | 不切会话 | 严重污染当前创作上下文窗口，导致后续写正文时注意力被修改分析报告带偏 | 不采用 |
| **C. 主推「本作品新开聚焦对话 + 结构化引用附件 + `library_write` 提案卡」；辅以「盘活 `RevisionAnalysisPage` 支持导入手搓记录」** | 保存后一键在当前作品**新开对话**带入结构化手搓附件进行分析，支持多轮追问并直接用 `library_write` 增量更新偏好技能；同时在现有修改分析页加「从手搓记录导入」 | 不离开当前作品；不污染正文写作对话；支持多轮纠偏与增量更新同一条偏好技能；盘活存量修改分析页零浪费 | 需要在对话内约定一份简洁的偏好分析触发指令模板（零新界面成本） | **推荐采用** |

### 分歧 5：偏好分析结果的最终落脚点与复用方式

| 方案 | 实现方式 | 优点 | 缺点与风险 | 结论 |
| --- | --- | --- | --- | --- |
| A. 新建「全局写作偏好 / Memory 中心」 | 侧边栏新增独立模块存偏好条目，每轮自动拼接到所有对话 | 概念直观 | 与现有技能库、`AGENTS.md` 重叠形成第四套体系；每轮全量注入浪费 token 且跨体裁互相污染（写网文和写学术偏好不同） | 坚决不采用 |
| B. 每次分析各自新建一条独立技能 | 复用现有 `createRevisionSkillSave` 每次建新条目 | 改动极小 | 手搓 10 次产生 10 个碎片技能，规则自相矛盾且占满 `attachedSkills` 预算 | 不采用 |
| **C. 「活文档式偏好技能（主推，跨作品复用）」+「作品 `AGENTS.md`（可选，单书强生效）」** | 推荐在同一技能库内维护 1 条可持续增量更新的偏好技能（如《我的正文修改偏好》，`skillKind: "style"`），通过 `library_write` + `AgentEditProposalCard` 合并去重；单书专属口癖/视角偏好可选择写入本作品 `AGENTS.md` | 100% 复用现有绑定（`BookBindingsDialog`）、按需加载（`load_skill`）、`/` 提及与审批卡片；跨体裁可自然按技能库隔离（短篇一套、长篇一套、自媒体一套） | 需在分析提示词中明确「先查本作品已绑定偏好技能，有则增量合并、无则新建」的行为规范 | **推荐采用** |

---

## 4. 「手搓模式」完整闭环初步推荐方案

### 4.1 端到端用户主路径

```text
[1. 开启] 点击编辑器工具栏「手搓修改」图标 → 点击「开始记录本次修改」
    │     ↳ 系统静默记录当前文档 baselineText 并持久化活动态草稿
    │     ↳ 工具栏下方展开 36px 紧凑状态条（预览区可选显示改动段 2px 左竖线）
    ▼
[2. 精修] 用户在「预览（ProseMirror）」或「源码（textarea）」正常改稿
    │     ↳ 原有 800ms 自动保存、撤销重做、查找替换完全不受影响
    │     ↳ 空闲 800ms 防抖计算两级语义 Diff，状态条静默更新「已记录 N 处改动 · +X/-Y 字」
    │     ↳ 若期间 AI 提案欲写入同一文档，前置拦截提醒「先保存手搓再接受」或「重锚基线」
    ▼
[3. 审校与保存] 点击状态条「保存记录」→ 打开保存确认弹窗
    │     ↳ 预览合并后的每处改动（灰字前后上下文 + 改前/改后高亮）
    │     ↳ 可勾选排除纯错别字噪音，可选填整体意图或某处修改理由
    │     ↳ 点击「仅保存」落盘，或直接点击「保存并分析偏好」
    ▼
[4. 回看与聚合] 随时通过同一工具栏入口打开「手搓记录」双栏弹窗
    │     ↳ 按当前文档/当前作品浏览历史记录，补写修改理由，或勾选 1–N 条记录合并送入分析
    ▼
[5. 偏好分析与沉淀]
    │     ↳ 主路径：自动在当前作品新开对话，挂载结构化手搓附件胶囊并发送分析指令
    │     ↳ 智能体输出偏好报告（区分明示理由与推断）→ 用户可追问纠偏
    │     ↳ 智能体调用 library_write 检查已有偏好技能 → 弹出 AgentEditProposalCard 增量合并或新建
    │     ↳ 用户点击「接受」→ 技能库更新 → 后续创作自动通过绑定与 load_skill 生效
    │     ↳ 辅助路径：现有「更多功能 → 修改分析」页支持直接导入已保存的手搓记录跑批量分析
```

### 4.2 入口收口与视觉状态规范

严格对齐 `RightEditorPane.vue`、`LongWorkspaceEditor.vue` 与 `EditorTextTools.vue` 的真实 DOM 与样式体系：

1. **工具栏入口（唯一常驻入口）**：
   - 位置：放在 `EditorTextTools.vue` 内（紧邻 `versions` 历史版本按钮），或在 `RightEditorPane.vue` / `LongWorkspaceEditor.vue` 中作为紧邻 `EditorTextTools` 的轻量组件 `EditorManualEditButton.vue`（参考 `EditorReadAloudButton.vue`）。
   - 配置接入：在 `packages/contracts/src/editor-toolbar.ts` 的 `EDITOR_TOOLBAR_BUTTON_IDS` 中新增 `manualEdit`（默认 `true`），允许用户在设置页隐藏。
   - 适用文档边界：仅对**可写创作正文类文档**显示（短篇/剧本 `draft` 及阶段文档、长篇章节正文与剧情文档、自媒体 `stages/*`、学术正文小节、剧本杀剧本正文）；只读文档、技能库/素材库条目编辑页、内置示例库不显示。
   - **未开启态交互**：点击弹出紧凑 Popover（样式复用 `EditorAiQuickPromptPopover.vue`）：
     - 顶部主项：**「开始手搓记录」**（一行副文案说明“记录本次改前/改后与上下文，用于提炼写作偏好”）。
     - 下方分隔线（仅当当前作品存在已保存记录时展示）：最近 3 条手搓记录快捷项 + **「查看全部记录（N）」**按钮（点击打开双栏历史弹窗）。
     - 若当前作品存在**其他文档**挂起中的未保存手搓会话，顶部显示一行轻量提示「《第2章》有进行中的手搓记录 · 前往」。
2. **录制中视觉状态（克制、不打断写作）**：
   - 工具栏按钮呈 `.is-active` 激活态（复用 `--surface-selected` 背景与 `--accent` 图标色 + 按钮右上角 6px accent 指示圆点）。
   - `.editor-toolbar` 正下方展开 **36px 单行状态条**（视觉规范对齐 `AcademicReferenceCardBar.vue`）：
     - 左段：脉动/实心小圆点 + `手搓记录中` + 实时计数（无改动时显示 `等待修改…`，有改动时显示可点击文字按钮 `已记录 4 处改动 · +128 / -64 字`，点击即打开实时改动预览弹窗）。
     - 右段：三个紧凑按钮：`历史记录`（如有记录，icon/次文字按钮）、`放弃`（有改动时弹出轻量确认，退出并清除本次活动态）、`保存记录`（主强调按钮，0 改动时 disabled）。
   - **编辑器正文区**：
     - 预览模式（ProseMirror）：新增轻量插件，通过 `Decoration.node` 为与基线相比发生改动的顶层块节点添加 `.is-manual-revised` 类，在块左侧页边距绘制 `2px solid color-mix(in srgb, var(--accent) 45%, transparent)` 细竖线。不影响选区、复制、排版与 Markdown 序列化。
     - 源码模式（`<textarea>`）：不叠加行内遮罩，仅依靠顶部 36px 状态条实时反馈计数。

### 4.3 改动记录、合并粒度与降噪算法

目标：**把作者零碎的敲字、回删、反复润色，收敛为智能体和人类都一眼可读的高信噪比「语义修改单元」**。

1. **三层确定性计算管线（纯函数，放 `packages/shared` 便于跨端单测）**：
   - **第 1 层：段落级对齐与连续合并**
     - 直接复用并演进 `compareRevisionParagraphs`（`packages/shared/src/bounded-myers-diff.ts` 的 `buildMyersOperations`）：规范化 `\r\n` → `\n`，按非空段落切分，先剥离首尾公共段，再对中间变化区运行 Myers Diff，把相邻的删除/新增段归并为 1 个 **修改块（`ManualRevisionChange`）**。
     - 效果：用户在同一段落里打 50 次字、回删 30 次、最终只改了 2 个形容词 → 合并为 **1 处修改块**；如果改来改去最终改回原文 → 自动抵消，**0 处噪音**。
     - 粗粒度兜底：若整篇改动超过 Myers 预算（大改重写），自动标记 `coarse: true` 并降级为区块级对照，不卡死主线程。
   - **第 2 层：前后上下文自动锚定**
     - 对每个修改块，从基线与终稿的未改动公共段中提取：
       - `contextBefore`：修改块之前的 1 段未改动段落（若该段不足 40 字且前还有未改动段，可顺延至 2 段；总计截断上限 **240 字**，从尾部保留离改动最近的文字）。
       - `contextAfter`：修改块之后的 1 段未改动段落（总计截断上限 **240 字**，从头部保留离改动最近的文字）。
     - 效果：送给智能体时，AI 能准确判断“这里删掉环境描写是因为前一段刚进冲突、后一段紧接对话，属于加快高潮节奏”，而非脱离上下文瞎猜。
   - **第 3 层：句内/片段级高亮与噪音标记**
     - 对修改块内长度在预算内的单段替换（如 `before.length + after.length <= 2_000`），在展示层用字符/标点分词 Myers Diff 渲染句内红/绿精细高亮，让用户在保存弹窗 1 秒扫清自己改了哪几个字。
     - **纯格式/极微噪音默认识别**：纯空白/全半角标点微调或单字错别字修正（如编辑距离 ≤ 2 且长度 ≥ 10 的段落），依然记录并展示，但可标注轻量提示或允许用户一键勾选取消 `included`（默认 `true`，不替用户武断静默丢弃，把最终取舍权留给用户）。
2. **实时计算性能策略**：
   - 编辑期间采用 **800ms 空闲防抖**（与自动保存节奏同步，避开 IME 组合输入期间）计算修改摘要计数与预览区左竖线位置；句内高亮仅在打开预览/保存弹窗时按需惰性计算（最多首屏渲染 20 处，复用 `RevisionDiffList.vue:20` 的分页展开策略）。

### 4.4 异常与并发边界处理（硬约束）

遵循 **Boundary Discipline（边界纪律）** 与 **Make Operations Idempotent（操作幂等）**：

| 边界场景 | 明确行为规范 |
| --- | --- |
| **手搓期间 AI 提案写入同一文档** | 提案本身仍允许在对话区生成（不锁创作）；但当用户点击「接受 AI 修改」且目标文档正处于手搓模式时，弹出简明二选一确认：<br>1. **先保存当前手搓记录，再接受 AI 修改**（并结束本次手搓）；<br>2. **直接接受 AI 修改并将结果设为新基线**（若当前手搓已有未保存修改，需明示未保存部分将合并入新基线而不单独记录）。<br>杜绝 AI 修改混入用户手搓记录污染偏好。 |
| **手搓期间执行「历史版本回退」或「一键排版」** | 回退版本前与 AI 接受同理提示先保存或取消手搓；一键排版前提示「一键排版会产生大量格式差异，建议先保存当前手搓记录」。 |
| **中途切换文档 / 切换作品 / 关闭软件** | 开启手搓即写入活动草稿 `.deepwrite/manual-revisions/active.json`（按 `targetKey` 索引）。切文档不弹窗强拦，会话自动挂起；切回该文档时自动恢复状态条与基线；重启 App 后同样自动恢复。 |
| **在浮动窗（`FloatingDocumentWindow`）编辑同一文档** | 因为录制真源是基线文本 vs 当前已保存/实时文本，浮窗编辑通过现有 `floatingDocumentSync` 同步内容后，手搓计数自动同步更新。 |
| **全文 0 实质变化** | 「保存记录」按钮置灰禁用，提示“与开启时正文一致，暂无改动可保存”。 |
| **大文档超上下文预算** | 单条记录保存不限制文档长度（走 gzip 压缩，复用各 Store 的 `maxMarkdownBytes`）；但送入智能体偏好分析时，**只发勾选的 `changes`（改前/改后+上下文+理由）而非重复塞入多遍万字全文**，天然规避 `assertRevisionAnalysisBudget` 爆窗问题；若勾选改动总字符超过安全阈值（如 60,000 字），前端提前给出清晰提示建议分批分析。 |

### 4.5 数据结构、存储落盘与 IPC 契约形状

遵循 **Foundational Thinking（地基思维）**、**Model the Domain（为领域建模）** 与 **Type System Discipline（类型纪律）**：

#### 磁盘目录布局（跨 6 种体裁统一）

```text
<projectDirectory>/
  .deepwrite/
    versions/                    # 既有：DocumentVersionStore
    manual-revisions/            # 新增：手搓修改记录存储（与 versions 同级）
      active.json                # 活动态手搓会话（按 targetKey 映射 baselineText + startedAt）
      index.json                 # 已保存记录轻量索引（schemaVersion: 1，上限 200 条/作品）
      records/
        mr_<id>.json.gz          # 单条手搓记录完整数据（原子写入 .tmp + fsync + rename）
```

> **云备份同步改造提示**：必须在 `apps/desktop/src/extras/cloud-backup/catalog-reader.ts` 中将 `join(root, ".deepwrite", "manual-revisions")` 加入跳过列表（与现有 `.deepwrite/versions` 保持一致），确保过程性手搓草稿不意外膨胀云备份体积；而沉淀出来的技能库与 `AGENTS.md` 天然纳入云备份与双端同步。

#### 核心 TypeScript / Zod 数据形状（新增 `packages/contracts/src/manual-revisions.ts`）

```ts
export type ManualRevisionChangeKind =
  | "replace"
  | "insert"
  | "delete"
  | "coarse";

export interface ManualRevisionChange {
  id: string;                      // 稳定 ID，重算 Diff 时按 (before, after) 保留 reason 与 included
  kind: ManualRevisionChangeKind;
  before: string;                  // 改前段落（纯插入为空串）
  after: string;                   // 改后段落（纯删除为空串）
  beforeStart: number;             // 改前起始行号（1-based，纯插入为 0）
  afterStart: number;              // 改后起始行号（1-based，纯删除为 0）
  contextBefore: string;           // 紧邻前文未改动上下文（上限 240 字）
  contextAfter: string;            // 紧邻后文未改动上下文（上限 240 字）
  reason: string;                  // 用户选填的单处修改理由（上限 1,000 字）
  included: boolean;               // 是否计入偏好分析（默认 true）
  coarse: boolean;                 // 是否因超预算触发粗粒度降级
}

export interface ManualRevisionAnalysisLink {
  sessionId?: string;              // 若在对话区分析，关联对话 ID 便于回跳
  skillLibraryId?: string;         // 若沉淀为技能，记录库 ID
  skillEntryId?: string;           // 技能条目 ID
  analyzedAt: string;              // ISO 时间戳
}

export interface ManualRevisionRecordSummary {
  id: string;                      // mr_<shortId>
  target: DocumentVersionTarget;   // 100% 复用现有三工作区联合类型
  documentTitle: string;
  documentPath: string[];
  title: string;                   // 默认「<文档名> · 手搓修改（N处）」，可编辑
  overallNote: string;             // 用户选填整体修改说明
  startedAt: string;
  savedAt: string;
  stats: {
    changeCount: number;
    includedCount: number;
    addedChars: number;
    deletedChars: number;
  };
  analysisLinks: ManualRevisionAnalysisLink[];
}

export interface ManualRevisionRecord extends ManualRevisionRecordSummary {
  schemaVersion: 1;
  beforeText: string;
  afterText: string;
  beforeSha256: string;
  afterSha256: string;
  changes: ManualRevisionChange[];
}

export interface ActiveManualRevisionSession {
  targetKey: string;               // 复用 documentVersionKey(target)
  target: DocumentVersionTarget;
  documentTitle: string;
  baselineText: string;
  baselineSha256: string;
  startedAt: string;
  updatedAt: string;
}
```

#### 精简 IPC 命令集（挂在 `window.deepwrite.manualRevisions`）

沿用 `document-versions` 的 `Main -> Core Utility` 转发模式，仅需 7 个幂等命令：

1. `manualRevisions.getActive({ target })` — 读取当前文档（及同作品挂起中）的活动手搓基线
2. `manualRevisions.start({ target, documentTitle, baselineText })` — 开启或幂等续用活动会话（或重置基线）
3. `manualRevisions.discard({ target })` — 放弃当前活动会话
4. `manualRevisions.save({ target, documentTitle, documentPath, title, overallNote, afterText, changes })` — 保存为正式记录并清除活动态，返回 `ManualRevisionRecordSummary`
5. `manualRevisions.list({ workspace, bookId, target? })` — 列出当前作品（或当前文档）已保存记录摘要
6. `manualRevisions.read({ workspace, bookId, recordId })` — 读取单条完整记录（含 `changes` 与前后文）
7. `manualRevisions.updateMeta({ workspace, bookId, recordId, title?, overallNote?, changesPatch?, appendAnalysisLink? })` & `manualRevisions.delete({ workspace, bookId, recordId })` — 补写修改理由、记录分析关联、删除历史记录

### 4.6 送入智能体做「修改偏好分析」的机制与结果落脚点

#### 主路径：本作品新开聚焦对话 + 结构化附件 + `library_write` 增量沉淀

1. **触发点**：
   - 保存确认弹窗底部主按钮之一：**「保存并分析偏好」**；
   - 历史记录双栏弹窗底部操作栏：**「发给智能体分析偏好」**（支持勾选 1–N 条记录合并发送）。
2. **输入组装（高信噪比结构化附件，零新造消息协议）**：
   - 自动在当前作品调用 `newConversation()` 新建一条独立对话（避免污染用户正在写正文的对话上下文），并将所选手搓记录序列化为标准 `UserPromptAttachment`（`kind: "text"`, `mediaType: "text/plain; source=manual-revision"`, `name: "手搓修改记录：第3章（5处）.md"`，多条时打包为 1–N 个结构化附件），在 Composer 顶部以与 `EditorTextReference` 一致的胶囊芯片展示。
   - 结构化附件文本格式示例（直白易读，token 效率最高）：
     ```markdown
     # 手搓修改记录：第3章 · 手搓修改（5处）
     - 来源文档：正文 / 第3章
     - 记录时间：2026-12-15 14:20 ~ 14:48
     - 作者整体说明：压低心理说教感，加快对话推进节奏

     ## 修改 1（替换，第 18 行）
     [前文上下文] ...
     [改前] ...
     [改后] ...
     [后文上下文] ...
     [作者理由] 这里心理活动太长，直接用动作带出来

     ## 修改 2（替换，第 34 行）
     ...
     ```
   - 同步向对话框填入一段克制清晰的默认分析指令（用户点击「保存并分析偏好」时自动发送；从历史弹窗点击「填入对话」时可先编辑补充说明再发）：
     - 指示智能体：
       1. 逐处阅读附件中的改前/改后、上下文与作者理由，区分「作者明示意图」与「AI 推断」；
       2. 从**措辞与去 AI 味、句式与节奏、视角与情绪表达、删减与留白、结构推进**等维度提炼可复用的个人写作偏好（单次偶发修改标明适用条件，不强行泛化）；
       3. 先调用 `library_list` / `library_read` 检查当前作品已绑定的技能库中是否已有「个人写作/修改偏好」类技能；
       4. 在回复中先给出清晰的偏好分析结论与建议修订要点；若本作品已绑定可写技能库，**通过 `library_write` 发起新建或增量合并更新该偏好技能的提案卡片**（包含规则 + 3–8 组简短正反例，避免大段照抄原文）；若尚未绑定任何可写技能库，则给出可直接复制的偏好规则，并提示用户通过作品「绑定」接入技能库后再一键落库。
3. **偏好沉淀的两种标准落脚点（与现有体系 100% 融合）**：
   - **主落脚点：可写技能库条目（跨作品复用，推荐 `skillKind: "style"`）**
     - 形态：维护一条可持续演进的活文档技能（如《我的短篇修改偏好》），包含标准 YAML frontmatter（`name`、`description`）与精炼规则 + 精选 Before/After 范例。
     - 复用：只要作品通过现有 `BookBindingsDialog` 绑定了该技能库，后续写作时智能体通过 `load_skill` 按需加载遵循；用户也随时可用 `/我的短篇修改偏好` 在对话中点名生效。
     - 增量迭代优势：每次新做一次手搓分析，智能体先读旧技能再 `library_write(edit)` 合并去重、更新冲突条款，并通过 `AgentEditProposalCard` 展示增删 Diff 供用户把关！
   - **次落脚点：当前作品 `AGENTS.md`（单作品强生效）**
     - 适用场景：只在当前这本书生效的固定口癖、叙事视角、专有表达禁忌。
     - 落地方式：一期支持分析回复中标注“建议加入本书上下文（`AGENTS.md`）”并提供一键复制/跳转「管理 → 上下文」；二期可按需为创作智能体补齐受 `AgentEditProposalCard` 保护的 `edit_work_context` 工具，实现对话内同样走提案审批更新 `AGENTS.md`。

#### 辅助路径：盘活现有 `RevisionAnalysisPage`（零废弃存量能力）

在 `apps/desktop/src/renderer/src/extras/revision-analysis/RevisionAnalysisPage.vue` 的「准备材料」卡片顶部增加一个轻量选择器：**「从作品手搓记录导入」**：
- 选择某条手搓记录后，直接将其 `beforeText`、`afterText`、`overallNote` 及每处 `changes`（含 `reason`）回填进现有 controller（`useRevisionAnalysis.ts`），用户无需手动复制粘贴两份全文即可跑完现有的「修改分析 → 技能草稿 → 保存到技能库」独立流程。
- 同时在 `RevisionResultPanel.vue` 的保存控件旁扩展选项：「新建技能条目 / 追加更新已有技能条目」，彻底解决现有修改分析页每次只能新建碎片技能的痛点。

---

## 5. 现有能力复用盘点与预计改动范围

以下路径均已在本仓库源码中逐一核实存在：

### 5.1 直接复用（不重写）

| 现有模块 | 核实路径 | 复用方式 |
| --- | --- | --- |
| 有界 Myers Diff 算法 | `packages/shared/src/bounded-myers-diff.ts` | 段落对齐 + 句内高亮直接调用 `buildMyersOperations` |
| 段落差异归并逻辑 | `apps/desktop/src/renderer/src/extras/revision-analysis/paragraph-diff.ts` | 上沉至 `packages/shared` 并扩展前后上下文提取，双端共享 |
| 跨体裁文档定位联合类型 | `packages/contracts/src/document-versions.ts` | 直接复用 `DocumentVersionTargetSchema` 与 `documentVersionKey` |
| 原子索引 + gzip 版本存储范式 | `apps/desktop/src/utilities/document-versions/version-store.ts` | 参照建立 `ManualRevisionStore`（同目录层级 `.deepwrite/manual-revisions/`） |
| Unified Diff 与双栏历史弹窗样式 | `apps/desktop/src/renderer/src/components/AgentEditProposalDiff.vue`<br>`apps/desktop/src/renderer/src/components/DocumentVersionDialog.vue` | 复用视觉规范构建保存确认窗与历史回看双栏弹窗 |
| 对话区文本附件与引用胶囊 | `packages/contracts/src/session/attachments.ts`<br>`apps/desktop/src/renderer/src/components/ConversationComposer.vue` | 复用 `UserPromptAttachment` 与胶囊样式承载手搓分析输入 |
| 对话内技能库读写与审批提案卡 | `packages/pi-runtime-adapter/src/library-management-tools/write-tool.ts`<br>`apps/desktop/src/renderer/src/components/AgentEditProposalCard.vue` | 零新增审批流，直接由智能体发起新建/增量更新偏好技能的提案卡 |
| 作品技能绑定与按需加载 | `apps/desktop/src/renderer/src/components/BookBindingsDialog.vue`<br>`packages/pi-runtime-adapter/src/short-agent-tools/catalog-tools.ts` | 偏好技能绑定后自动进入后续创作循环 |

### 5.2 预计新增与改动文件清单（供下一阶段评估工量）

- **协议与纯逻辑层（`packages/contracts`、`packages/shared`）**：
  - 新增 `packages/shared/src/manual-revision-diff.ts`（段落归并 + 上下文锚定 + 句内 Diff 纯函数与单测）
  - 新增 `packages/contracts/src/manual-revisions.ts`（数据结构、IPC 命令契约）
  - 修改 `packages/contracts/src/editor-toolbar.ts` 与 `renderer-primitives.ts`（新增 `manualEdit` 按钮显隐配置）
- **Core Utility 与 Main / Preload 层（`apps/desktop/src/utilities`、`src/main`、`src/preload`）**：
  - 新增 `apps/desktop/src/utilities/manual-revisions/`（`store.ts` + `commands.ts`，挂入 `core-entry.ts` 并复用 3 套 Store 的 `projectDirectory` 解析）
  - 新增 `apps/desktop/src/main/ipc/manual-revision-commands.ts` 与 `apps/desktop/src/preload/manual-revisions-api.ts`
  - 修改 `apps/desktop/src/extras/cloud-backup/catalog-reader.ts`（显式排除 `.deepwrite/manual-revisions`）
- **渲染层（`apps/desktop/src/renderer/src`）**：
  - 新增 `components/EditorManualEditButton.vue`、`components/EditorManualEditBar.vue`、`components/ManualRevisionSaveDialog.vue`、`components/ManualRevisionHistoryDialog.vue`
  - 新增 `composables/useManualRevisionSession.ts`（管理开启、防抖 Diff、AI 写入冲突拦截、保存与送入对话）
  - 修改 `components/RightEditorPane.vue`、`components/LongWorkspaceEditor.vue`、`utils/richMarkdown/editor.ts`（接入按钮、36px 状态条、可选 2px 段落左竖线 Decoration）
  - 修改 `composables/proposal-coordinator/`（在提案接受前检查当前文档是否处于手搓模式）
  - 修改 `components/ConversationComposer.vue` / `useShortConversationCoordinator.ts` / `useLongConversationCoordinator.ts`（支持挂载手搓记录胶囊附件并一键新开聚焦对话发起偏好分析）
  - 修改 `extras/revision-analysis/RevisionAnalysisPage.vue` 与 `skill-save.ts`（增加「从手搓记录导入」与「更新已有技能」支持）
  - 同步补充 `apps/desktop/src/localization/` 中英文文案（满足 `pnpm lint:i18n`）

---

## 6. 分期演进建议

| 阶段 | 范围与核心交付 | 验收目标 |
| --- | --- | --- |
| **一期（核心闭环 MVP）** | 1. 编辑器工具栏单入口（开启/历史）+ 录制期 36px 状态条 + 预览区 2px 改动段左竖线<br>2. 基线快照 + 两级语义 Diff（含前后上下文与句内高亮）+ AI 写入并发保护<br>3. `.deepwrite/manual-revisions/` 跨 6 种体裁统一落盘 + 保存确认弹窗 + 双栏历史回看与多选弹窗<br>4. 一键新开聚焦对话发送结构化手搓附件 → 复用 `library_write` 提案卡新建或增量更新偏好技能<br>5. 同步排除云备份目录、补齐纯逻辑 Vitest 单测与 `dwtest` 实机验收 | 用户可在任意体裁正文中完成「开启手搓 → 精修 → 保存 → 对话提炼偏好 → 提案卡落入技能库 → 后续写作生效」完整闭环 |
| **二期（深化与打通）** | 1. 盘活 `RevisionAnalysisPage`：支持直接导入已保存的手搓记录，支持更新已有技能条目<br>2. 为对话智能体新增受 `AgentEditProposalCard` 审批保护的 `edit_work_context` 工具，使单书专属偏好也能一键提案写入 `AGENTS.md`<br>3. 支持「跨作品」汇总多个作品的同类手搓记录做阶段性个人文风复盘 | 打通独立修改分析页与 `AGENTS.md` 提案闭环，满足重度作者跨书沉淀个人风格体系 |

---

## 7. 下一阶段（正式设计稿与交互原型）输入清单

本调研报告已完全收敛所有关键产品与技术决策，下一阶段制作**正式设计方案 `.md` + 100% 复刻 PC 端样式的单文件交互 `.html` 原型**时，可直接对齐以下核心界面状态：

1. **常态编辑器**：仅在 `EditorTextTools` 旁多 1 个标准 27×27px「手搓修改」图标按钮，点击展示轻量 Popover（顶部「开始手搓记录」+ 下方最近历史记录列表）。
2. **手搓录制态**：图标按钮 `.is-active`（带圆点）+ 工具栏下方 36px 单行状态条（`手搓记录中 · 已记录 4 处改动 · +128 / -64 字` + `历史记录` / `放弃` / `保存记录`）+ 正文预览区改动段落左侧 2px accent 细竖线。
3. **保存确认弹窗**：记录标题 + 整体说明选填 + 折叠/展开的修改块列表（灰字前后上下文 + 改前/改后句内高亮 + 计入分析复选框 + 单处理由选填）+ `仅保存` / `保存并分析偏好`。
4. **双栏历史回看弹窗**：完全复用 `DocumentVersionDialog` 视觉语言（左栏支持复选多条记录 + 当前文档/全书筛选；右栏展示修改对照与已关联技能跳转；底部支持 `删除` / `发给智能体分析偏好`）。
5. **对话区偏好分析闭环**：新开对话顶部展示手搓记录引用胶囊 → 智能体输出结构化偏好报告 → 弹出 100% 复刻 PC 端真实的 `AgentEditProposalCard`（目标为已绑定技能库中的《我的写作修改偏好》，展示增量合并 Diff 与「接受 / 拒绝」按钮）。
