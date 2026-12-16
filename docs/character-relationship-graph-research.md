# DeepWrite PC 端「作品可视化图谱系统（人物关系图 / 势力关系图 / 场景地理图）」深度调研与初步方案

> 日期：2026-12-15 · 状态：第一阶段深度调研与初步方案收敛（已完整覆盖长篇 / 短篇 / 剧本三体裁） · 范围：PC 桌面端（Main / Preload / Renderer / Core Utility / Agent Utility / Pi Runtime）
>
> 定位说明：本文为第 1 步深度调研与初步方案收敛文档，不修改任何业务源码、样式、测试或配置文件，也不制作 HTML 原型。所有现状判断、路径引用与复用盘点均基于仓库当前真实源码核实，可直接作为第 2 步产出正式设计文档（`.md`）与 1:1 复刻 PC 端样式的单文件可交互原型（`.html`）的输入依据。

---

## 1. 核心目标、范围升级与收敛原则

### 1.1 需求全景与范围定位

用户核心诉求明确为一套**统一、轻量起步、架构可扩展、覆盖长篇 / 短篇 / 剧本三体裁的作品可视化图谱系统**：

1. **多图谱统一体系（不限定单一图类型）**：首批覆盖**人物关系图**、**势力/阵营关系图**与**地理/场景空间图**，底层抽象面向开放的多图谱类型（网络拓扑类 + 空间地图类），支持统一入口、统一看图、统一管理，并允许同部作品按分卷/分集/阶段维护或筛选多张图谱。
2. **三体裁完整兼容（长篇 `long` + 短篇 `short` + 剧本 `script`）**：深度适配 PC 端三大核心创作体裁——**长篇（`long`）**、**短篇（`short`）**与**剧本（`script`）**，在统一存储、统一画布、统一入口框架下，精准尊重三者的结构与创作流差异（如长篇的分卷/账本/世界观分类、短篇的轻快分节、剧本的剧集+集末状态+刚性场次头格式）；架构亦天然兼容拥有 `relations.md` 的剧本杀（`mystery`）。
3. **独立附加存储（零侵入现有主数据）**：图谱作为作品目录下的独立附加存储存在，不侵入 `deepwrite.json`、`long/index.json` 或既有 Markdown 正文/设定文件；跨平台、本地优先、兼容本地备份/迁移分享/云备份与剧本发布导出隔离，并为双端同步（Device Sync）做好低成本演进路径。
4. **入口克制与模式无缝切换**：深度结合 PC 端现有三栏布局、左侧资源树「三个点（`⋯`）」菜单与右侧编辑器顶部工具栏，支持从作品/人物/世界观节点「`⋯`」快速进入看图、在语义匹配视图中一键切换「图模式」，以及图谱内的「画布 ⇄ 列表」互补查看。
5. **快速生成与手动/自动双更新链路**：支持通过快捷命令（`/` 补全扩展、编辑器快捷指令、图谱页一键生成）基于作品设定、集末状态与正文快速生成；同时支持用户**手动全量/增量更新**与**可配置的自动更新策略**（长篇「每章落账后 / 每写完一章」、短篇「每写完一节」、剧本「每写完一集更新状态后 / 每写完一集或完成场次后」），后台静默运行、不打扰创作流、不破坏用户手工调整的构图。

### 1.2 遵循的出方案硬性准则与工程原则

严格遵循仓库 `.agents/skills/ccs-mode/playbooks/proposal.md` 四条硬性准则与 `ccs-mode` 核心原则：

| 准则 / 原则 | 对本方案的具体约束与决策影响 |
| --- | --- |
| **克制做减法（Subtract Before You Add / Laziness Protocol）** | 常态不在左侧目录底部加新按钮，不在普通正文（长篇章节正文、短篇小节正文、剧本分集正文）编辑区常驻额外浮条、进度条或完整度徽标；仅在有图谱语义的节点（人物/人物关系/世界观·势力·地理/剧本集末状态）及作品 `⋯` 菜单暴露克制入口。 |
| **公共机制 100% 统一** | 作品级 `⋯` 菜单（`BookActionMenu.vue`）、统一管理弹窗（`BookManagementDialog.vue`）、中间对话区与提案审批卡（`AgentEditProposalCard.vue`）、编辑器浮窗（`FloatingDocumentWindow.vue`）与 4 套浅/深色动态 CSS 变量主题全部沿用现有体系，不另造割裂的独立全屏工作台。 |
| **管理入口统一收口** | 图谱的新建、重命名、排序、删除与「自动更新策略」设置统一收口到现有「作品 `⋯` → 管理（`BookManagementDialog.vue`）」及图谱内轻量管理面板，不污染左侧目录结构；清晰界定「附加存储可随时删除/重建、绝不锁死主数据」的安全边界。 |
| **领域方法论归 AI（Experience First）** | 人物关系提炼（利益/情感/误解/控制链、剧本对手戏与信息差）、势力张力分析、地理/场景空间方位与转场动线推理全部通过智能体提示词与正文语义提取完成，不在前端硬造几十个必填字段的关系表单。 |
| **地基思维与领域建模（Foundational Thinking / Model the Domain / Type System Discipline）** | 从第一天按多态图谱 Schema（`NetworkGraphPayload` + `GeoMapPayload`）和可扩展 `GraphTypeRegistry` 建模，把「图数据」「布局坐标」「用户手动锁定态」「增量水位线 `sourceCursor`」清晰分层，让非法状态无法表示。 |
| **操作幂等与边界纪律（Make Operations Idempotent / Boundary Discipline）** | 自动更新以 `(bookId, graphId, sourceCursorHash)` 幂等去重；AI 增量合并严格保护用户手工固定坐标（`pinned`）、手工编辑标签与黑名单删除项（`suppressedKeys`），不反复覆盖用户劳动成果。 |

---

## 2. DeepWrite PC 端真实源码现状深度摸底（长篇 / 短篇 / 剧本三体裁）

以下所有路径、符号与机制均已在当前仓库源码中逐一核实（无臆测）。

### 2.1 三体裁人物/角色、剧情大纲、分节/分集/分场与世界观数据结构对比

| 维度 | 长篇（`long`） | 短篇（`short`） | 剧本（`script`） | 对统一图谱系统的直接启示 |
| --- | --- | --- | --- | --- |
| **Schema 与主清单** | `LongProjectManifestSchema`（`packages/contracts/src/long-workspace/book.ts:181-189`）+ 索引中心 `long/index.json`（`packages/contracts/src/long-workspace/index-schema.ts:26-58`）。 | `CurrentShortBookSchema`（`packages/contracts/src/catalog/books.ts:39-54`）；磁盘清单 `deepwrite.json`（`schemaVersion: 4`，`packages/contracts/src/catalog.ts:375-512`）。 | `CurrentScriptBookSchema`（`packages/contracts/src/catalog/books.ts:65-80`，`bookType: "script"`）；与短篇同属 `FolderCatalogStore`，落盘于 `books/<slug>/deepwrite.json`（`schemaVersion: 4`）。 | 长篇与短篇/剧本主清单结构独立，图谱附加存储绝不侵入 `deepwrite.json` 或 `long/index.json`，统一外挂于 `<projectDirectory>/graphs/`。 |
| **人物/角色结构** | 固定 5 大根阶段之一 `character_design`：`long/characters/overview.md` + 4 默认人物类型（`protagonist`/`major_supporting`/`minor_supporting`/`passerby`，`renderer-primitives.ts:930-935`）+ `long/index.json` 的 `characters[]`（含 `id, name, group, order, aliases`）+ 每角色目录 `long/characters/<sha256_32(charId)>/core-profile.md`（`long-workspace/characters.ts:81-115`）。 | 共用 `BookCharacterStructureSchema`（`packages/contracts/src/catalog/character-structure.ts:29-66`），支持两种形态：<br>1. **文本样式（默认）**：`{ format: "text" }`，单文件 `stages/character_design.md`；<br>2. **条目样式**：`{ format: "list", items }`，`stages/character_design.md` 变为「概览」，各人物存为 `characters/<itemId>.md`（`folder-catalog-store.ts:2070-2104`）。 | **与短篇共用同一套 `BookCharacterStructureSchema`**（`text` 总稿 / `list` 独立角色卡），落盘路径完全一致（`stages/character_design.md` 与 `characters/<itemId>.md`）；快照校验见 `ScriptCharacterStructureSnapshotSchema`（`packages/contracts/src/script-workspace.ts:144-186`）。无默认人物分组字段与别名数组。 | 长篇可直接以 `characters[]`（含分组与 `aliases`）为节点骨架；短篇与剧本采用完全一致的 `catalog` 实体解析逻辑，同时兼容「文本样式语义抽取」与「条目样式 `itemId` 弱引用映射」。 |
| **人物关系现状** | **仅有单人视角伴生文件，无全书全局关系网**：每角色强制伴生 `long/characters/<sha256_32(charId)>/relationships.md`（角色详情第 2 Tab「人物关系」）；账本分类含 `"relationship"`（`continuity.ts:204-212`）。 | **完全缺失独立关系节点与文件**。关系内容仅散落在 `stages/character_design.md`、各 `characters/<itemId>.md` 或小节状态 `stages/draft/<sectionId>.state.md`。 | **同样缺失全局关系图/关系表**；但剧本系统提示词（`packages/contracts/src/agent-prompts/script.ts:20,25`）明确要求：角色卡写清「欲望、秘密、关系张力」，且每写完一集在 `stages/draft/<episodeId>.state.md` 记录该集结束时的**人物关系、已知与隐瞒的信息（信息差）及未解决冲突**。 | 三体裁均缺「全书全局关系网」；剧本独有的「分集状态中的信息差与关系演变」可直接作为高质量关系边与分集筛选数据源。 |
| **剧情阶段 / 大纲 / 世界观** | 固定根阶段 `worldbuilding`（内置 7 分类，含 **`world_factions` 势力** 与 **`world_geography` 地理**，默认 `format: "list"`，`long-project-store/types.ts:58-66`）+ `plot_design`（全书大纲、分卷规划、章卡与伏笔）。 | 共享全局 6 内置剧情阶段（`DEFAULT_CREATIVE_PLOT_STAGES`，`renderer-primitives.ts:339-376`）：`worldbuilding`（世界观）、`plot_design`（剧情设计）、`intro_design`（导语设计）、`plot_refine`（剧情细化）、`narrative_perspective`（叙事视角）、`outline`（大纲）；新书默认仅启用 `plot_design`/`intro_design`/`plot_refine`（`plot-stages.ts:97-101`）。 | **与短篇共享同一全局剧情阶段定义表**（`DEFAULT_SCRIPT_DOCUMENTS = DEFAULT_SHORT_DOCUMENTS`，`book-creation.ts:35-45`），新剧本同样默认启用 `plot_design`/`intro_design`/`plot_refine`，而 `worldbuilding` 与 `outline` 默认 `enabled: false`（可在单书管理开启或自定义最多 32 个阶段）。 | 长篇的 `world_factions` / `world_geography` 与势力图/地理图一一映射；短篇与剧本若启用 `worldbuilding` 可直接挂载入口，未启用时仍可从剧情阶段（`plot_refine`/`outline`）与正文提炼势力/场景空间图。 |
| **正文组织单元（分章 / 分节 / 分集 / 分场）** | `分卷（Volume）→ 章节（Chapter）`；每章具备 `bodyStatus` 与结构化账本提交记录 `commitId`。 | 虚拟正文目录 `draft`（默认标题「正文」），初始 2 节：`intro`（导语）+ `section-1`（第一节）（`expert-draft.ts:84-103`），最多 100 节；每节含 `stages/draft/<sectionId>.body.md` + `.state.md`。 | **核心源码事实**：物理目录单元为**「剧集（Episode）」而非独立分场文件**！新剧本默认创建目录标题「`剧集`」与 1 集 `episode-1`（「第一集」），上限 100 集、至少保留 1 集（`draft-directory.ts:231-241`、`expert-draft.ts:106-118`、`folder-catalog-store.ts:3281,3619,5952-5984`）。每集含两份文件：`stages/draft/<episodeId>.body.md`（剧本正文）与 `stages/draft/<episodeId>.state.md`（集末状态，`folder-catalog-store.ts:6283-6293`）。**分场（Scene）以刚性格式内嵌于每集 `body.md` 中**。 | **剧本拥有三体裁独一无二的结构化格式红利**：`SCRIPT_SCREENPLAY_FORMAT_REQUIREMENTS`（`script-agent-settings.ts:22-29`）强制规定场景标题为 `序号. 内景/外景 地点 - 时间`、动作以 `△` 开头、对白以角色名开头，且 `draft-feedback.ts:66-83` 已有现成正则校验——可零 Token 预提取全部场次地点与同场出场角色！ |
| **既有图谱/Parser 能力与保护边界** | 纯 Markdown，无第三方图谱库/画布；5 大根阶段、`bookLine`、`characterOverview` 不可删；关闭项对智能体不可见（`long-agent-tools/shared.ts:133-176`）。 | 纯 Markdown，无图谱库；`character_design` 与 `draft` 为保留 ID 不可删；至少 1 个启用剧情阶段、至少 1 节正文。 | 除 `draft-feedback.ts:66-83` 的场次头/Markdown 表格格式检查外无其他 Parser，无图谱库；与短篇共用相同四层结构保护防线（至少保留 1 集）。 | 全仓零第三方图谱库、零 `<canvas>`。图谱作为独立附加层采用弱引用 `sourceRef`，原角色/世界观/剧集被删或关闭时仅降级灰显，绝不阻塞主结构删除或编辑。 |

> **关键源码纠偏**：
> 1. `apps/desktop/src/renderer/src/components/LongImpactConfirmationDetails.vue:24` 中的 `relationshipChanges` 并非人物关系图数据，而是 `packages/contracts/src/long-workspace-operations/impact-schema.ts:188-256` 定义的「结构变更外键级联影响明细」。
> 2. 剧本（`script`）在当前 PC 端**没有独立的“分场（Scene）文件树节点”**——左树最细粒度是「剧集（`episode-N`）」，「场次」全部以标准剧本格式写在每集 `body.md` 中，而「集末状态」独立落盘于同级 `.state.md`（右栏「正文 / 状态」双 Tab 切换）。方案设计必须严格尊重这一真实架构，避免凭空假设存在独立 `scenes/` 目录。

---

### 2.2 三栏工作区、左侧目录树「`⋯`」菜单与右侧编辑区模式切换现状

| 机制模块 | 真实源码路径与关键符号 | 核实行为与三体裁接入约束 |
| --- | --- | --- |
| **三栏工作区布局** | `apps/desktop/src/renderer/src/WorkspaceShell.vue:2648-2878`<br>`apps/desktop/src/renderer/src/styles.css:163-260,368-382`<br>`apps/desktop/src/renderer/src/stores/layoutStore.ts:32-76,233-288` | CSS Grid 三栏：`左目录树 (220–480px) | 中对话区 (min 320px) | 右编辑区 (min 320px，默认折叠态可展开，按作品持久化宽度)`；支持 `agent-editor` 与 `editor-agent` 栏位互换。长篇走 `LongWorkspaceModule.vue:359-526`，**短篇与剧本共用 `WritingWorkspaceModule.vue:208-298`**。 |
| **左树节点与「`⋯`」菜单（含剧本核实）** | `apps/desktop/src/renderer/src/data/catalogWorkspace.ts:760-974`<br>`apps/desktop/src/renderer/src/components/TreeNodeItem.vue:126-238,588-852`<br>`apps/desktop/src/renderer/src/components/BookActionMenu.vue:20-76`<br>`apps/desktop/src/renderer/src/styles/left-nav.css:423-455` | - 所有节点操作按钮默认 `opacity: 0`，仅 Hover / Focus / 菜单打开时显现（非常驻，极克制）。<br>- **作品级节点**（长篇 `long-book` / 短篇 `book(short)` / **剧本 `book(script)`，badge 显示「剧本」**）100% 统一用 `BookActionMenu.vue`：`置顶 / 管理 / 复制 / 绑定 / 导出 / 移除 / 删除`。<br>- **剧本与短篇左树现状一致（仅单位文案区分）**：<br>  - 人物（文本样式）：单文档节点 `character_design`（显示「人物」），当前无操作按钮；<br>  - 人物（条目样式）：`characterDirectory` 目录节点（`TreeNodeItem.vue:594,636` 当前仅显示 Hover `+` 新建角色条目）+ 子角色卡 `isCharacterItem`（`TreeNodeItem.vue:800-835` 有 Hover `⋯`：重命名 / 上移 / 下移 / 删除）；<br>  - 剧情分组（`plot`）：下挂已启用阶段文档（含开启后的「世界观」「大纲」等），当前无操作按钮；<br>  - 正文/剧集目录（`isExpertDraftParent`）：剧本显示「剧集」，Hover 仅 `+` 新建剧集（`draftUnitLabel` 在 `TreeNodeItem.vue:236-238` 对 `script` 解析为「剧集」）；各集子节点 `isExpertDraftSection` Hover `⋯` 为上移 / 下移 / 删除剧集（`TreeNodeItem.vue:767-799`）。<br>- **长篇左树现状**：人物根、人物概览、世界观·势力/地理（非 `left-tree` 列表模式时）目前无 `⋯` 菜单。 |
| **统一作品管理弹窗** | `apps/desktop/src/renderer/src/components/book-management/BookManagementDialog.vue:1-100`<br>`apps/desktop/src/renderer/src/components/PlotStructureDialog.vue:115-168`<br>`apps/desktop/src/renderer/src/components/LongStructureDialog.vue` | 左侧分组导航（`structure` / `settings` / `context`）+ 右侧内容区。**短篇与剧本共用 `PlotStructureDialog.vue`**（`book.bookType === 'script'` 时标题显示「剧本」，上下文分组显示「剧本上下文（AGENTS.md）」），长篇走 `LongStructureDialog.vue`。 |
| **右侧编辑区与视图切换** | `apps/desktop/src/renderer/src/components/RightEditorPane.vue:957-1070`<br>`apps/desktop/src/renderer/src/components/LongWorkspaceEditor.vue:2003-2256`<br>`apps/desktop/src/renderer/src/composables/useTextViewMode.ts` | - 顶部由可选 `.section-tabs-bar` + `.editor-file-tabs-bar > .draft-file-tabs`（长篇人物「档案 / 人物关系 / 当前状态 / 历史轨迹」；**短篇小节与剧本单集为「正文 (`body`) / 状态 (`character-state`)」双 Tab**）+ `.editor-toolbar` 组成。<br>- `.editor-toolbar` 内已有分段控件 `.view-tabs`：**「编辑 (`edit`)」**与 **「预览 (`preview`)」**，以及 `EditorTextTools.vue`（含 `FloatingDocumentWindow.vue` 独立浮窗）和 `EditorAiQuickPromptPopover.vue`。<br>- 长篇已有在右编辑区内挂载非 Markdown 结构化视图的成熟先例：`LongForeshadowingWorkspace.vue`（`LongWorkspaceEditor.vue:58,233`）。 |
| **视觉设计、主题与图标** | `apps/desktop/src/renderer/src/styles.css:1-140,3829-4114`<br>`apps/desktop/src/renderer/src/composables/appearanceThemeRuntime.ts:24-56,170-252`<br>`apps/desktop/src/renderer/src/components/AppIcon.vue:1-292` | - 仓库**未安装也未使用 `naive-ui`**，全部控件均为手写 Vue 3 + 纯 CSS。<br>- 运行时 4 套预设（`codex` / `paper` / `ocean` / `eye-care`）× 浅/深双色，通过 `html[data-theme]` 动态注入语义 CSS 变量。<br>- 图标全为 `AppIcon.vue` 内联 24×24 细线 SVG（`stroke="currentColor"`, `stroke-width="1.8"`），共 61 个。 |

---

### 2.3 快捷命令、智能体团队、提案写回与渲染刷新现状（含剧本核实）

| 机制模块 | 真实源码路径与关键符号 | 核实行为与三体裁接入约束 |
| --- | --- | --- |
| **输入框 `/` 引用补全** | `apps/desktop/src/renderer/src/utils/composerReferences.ts:4-110`<br>`apps/desktop/src/renderer/src/components/ConversationComposer.vue:232-300,493-586`<br>`apps/desktop/src/renderer/src/composables/useConversationComposer.ts:75-128` | 三体裁完全共用。当前 `/` 并非硬编码动作命令，而是**已绑定技能库条目引用补全**（`/` 技能、`@` 素材、`#` 团队成员）。`composerReferenceGroups` 已原生支持分组展示（分组头不计入键盘选中索引）。 |
| **编辑器快捷指令与欢迎快捷语** | `apps/desktop/src/renderer/src/components/EditorAiQuickPromptPopover.vue`<br>`apps/desktop/src/renderer/src/composables/useEditorAiQuickPromptAction.ts:40-95`<br>`packages/contracts/src/renderer-primitives.ts:850-895` | 编辑器工具栏自带 AI 快捷指令气泡（支持 `mode: "fill"` / `"send"`），长/短/剧本共用。三体裁均有默认欢迎快捷提示词（剧本为 `DEFAULT_SCRIPT_AGENT_WELCOME_SHORTCUTS` 3 条），但在创作区默认隐藏（`AgentConversation.vue:411`）。 |
| **三体裁默认智能体与提示词架构** | `packages/contracts/src/agent-prompts/{short,script,long}.ts`<br>`packages/pi-runtime-adapter/src/prompts-writing.ts:122-226`<br>`packages/pi-runtime-adapter/src/prompts-writing-rules.ts:28-114`<br>`apps/desktop/src/main/builtin-agent-teams/basic-long-default-team.json`<br>`apps/desktop/src/main/legacy-script-agent-team-migration.ts:11-57` | - **长篇**：内置只读团队 `builtin_team_basic_long_default`（9 位成员，含 `character-designer` 与 `world-designer`）。<br>- **短篇**：单一主智能体 `short`（无默认子团队）。<br>- **剧本**：已收敛为**单一主创智能体 `script`**（`SCRIPT_WORKSPACE_AGENT_IDS = ["script"]`；历史分阶段 agent ID 仅作持久化会话 lane 兼容，不再作为 live parent agent；无内置默认子团队，支持用户自定义团队）。系统提示词由可编辑的 `SCRIPT_AGENT_SYSTEM_PROMPTS` + 不可覆盖的 `renderWritingRules("script")` + `SCRIPT_SCREENPLAY_FORMAT_REQUIREMENTS`（场景头/`△`动作/角色对白/OS·VO 硬约束）拼接而成。 |
| **智能体工具与提案审批链路** | `packages/pi-runtime-adapter/src/short-agent-tools/index.ts:124-171`<br>`packages/pi-runtime-adapter/src/short-agent-tools/draft-feedback.ts:66-83`<br>`packages/pi-runtime-adapter/src/long-agent-tools/index.ts:127-148`<br>`packages/pi-runtime-adapter/src/kernel/write-approval-gate.ts:56-114`<br>`apps/desktop/src/renderer/src/components/AgentEditProposalCard.vue` | **铁律：三体裁创作智能体绝不直接写盘**。剧本通过 `buildScriptWorkspaceTools` 复用 `buildUnifiedWritingWorkspaceTools({ workspaceType: "script" })`（`read`/`create`/`edit`/`delete` + 素材/技能/提问工具），其中 `edit(kind="draft_section", document="body")` 会在工具返回中自动执行 `draftBodyFeedback` 场次标题与格式核验。所有写变更统一经 `AgentEditProposalCard` 审批落盘。 |
| **后台非对话执行队列（Extras Agent）** | `apps/desktop/src/extras/agents/run-service.ts:121-356`（`runExtrasAgent`）<br>`apps/desktop/src/utilities/agent-run-registry.ts:360-539`<br>`apps/desktop/src/utilities/long-book-decomposition/job-advance.ts:14-85` | Agent Utility 内置独立于主写作会话的 `agent.extras_run` 通道（`MAX_ACTIVE_EXTRAS_RUNS = 3`），支持无对话后台运行、持久化进度并经 `handleUtilityEvent`（`main/index.ts:1068-1232`）广播事件——**三体裁共用承接「自动后台更新图谱」，绝不污染写作对话！** |
| **文件变更回刷渲染层** | `apps/desktop/src/main/index.ts:587-594`（`IPC_EVENT_CHANNEL`）<br>`apps/desktop/src/renderer/src/composables/useWorkspaceLifecycleCoordinator.ts:149`<br>`apps/desktop/src/renderer/src/composables/useLongWorkspaceRefreshCoordinator.ts:67-159` | **全仓库不使用 `chokidar` / `fs.watch`**。渲染层依赖「Store 主动刷新 + Main `IPC_EVENT_CHANNEL` 广播 + 窗口 `focus` 1,200ms 补偿刷新」。图谱写盘后必须同步触发 Store 刷新与 Main 事件广播。 |

---

### 2.4 作品目录附加存储、导出、备份、迁移、复制与双端同步真实边界矩阵（含剧本核实）

经核实，仓库仅在 `userData/renderer-state/conversations.sqlite` 使用 Node 24 内置 `node:sqlite`，**长篇、短篇、剧本三类作品全部为纯文件系统 JSON + Markdown**（剧本与短篇共用 `books/<slug>/` 目录布局）。各核心通道对 `graphs/*.json` 与 `.deepwrite/` 的真实处理行为如下：

| 通道 | 核实源码位置 | 对 `.deepwrite/` 的处理 | 对作品根 `graphs/*.json` 的处理（长篇 / 短篇 / 剧本一致） | 剧本特异边界与改造要求 |
| --- | --- | --- | --- | --- |
| **双端同步（Device Sync）** | `apps/desktop/src/utilities/device-sync-files.ts:34-67,79-120`<br>`packages/contracts/src/device-sync/value.ts:32-55` | **完全忽略**（跳过 `.` 开头目录） | 当前被 `safeSyncFile` **跳过**（非白名单 `.json`） | 剧本与短篇同属 `item.kind === "book"`，长篇为 `"long-book"`，均走同一 `safeSyncFile` 校验。**只需在 `safeSyncFile` 追加 1 条正则 `/^graphs\/[a-zA-Z0-9_-]+\.json$/` 即可三体裁同时原生接入双端同步！** 单文件上限 32 MiB，总文件数上限 20,000。 |
| **本地全量备份（Local Backup）** | `apps/desktop/src/utilities/local-backup/inventory.ts:40-46,288-347`<br>`apps/desktop/src/utilities/local-backup/remap-and-validate.ts:242-473`<br>`apps/desktop/src/utilities/local-backup/local-backup.test.ts:228,441` | **显式跳过**（`shouldSkipProjectEntryName` 过滤 `.deepwrite`） | **自动全量纳入备份与恢复**（已核实 `scriptBook` 走同一 `collectSafeProjectFiles` 管线） | `keep_both` 冲突重映射只改写主清单 `bookId`；只要 `graphs/*.json` **不在文件内冗余存储 `bookId`**，三体裁备份恢复与冲突另存均零需改写！ |
| **发布导出（DOCX / TXT / EPUB / MD / 复制）** | `apps/desktop/src/renderer/src/components/ExportShortManuscriptDialog.vue:127-195`<br>`apps/desktop/src/main/short-manuscript-export.ts:47-80`<br>`apps/desktop/src/main/long-manuscript-export.ts` | 不涉及 | **天然隔离（不混入成品稿）** | 剧本「发布导出」明确只拼接各集 `body.md` 导出为成稿（不含角色、剧情与集末状态），`graphs/*.json` 不会误混入交付制片/阅读的剧本成稿；若需导图，可在图谱内一键导出 `.svg` / `.png` / Markdown 关系摘要。 |
| **迁移分享（Book Share）** | `apps/desktop/src/renderer/src/components/ExportShortManuscriptDialog.vue:128-132,188-194`<br>`apps/desktop/src/utilities/book-share/archive.ts:441-632,729-1000` | 导出时**跳过** | **自动纳入导出与导入** | 剧本在导出弹窗切换为「迁移分享」时复用 `collectSafeProjectFiles` 打包完整作品目录，图谱随剧本作品自然打包分享与导入。 |
| **云备份（Cloud Backup）** | `apps/desktop/src/extras/cloud-backup/catalog-reader.ts:49-93`<br>`apps/desktop/src/utilities/backup-restore.ts:93-125` | 仅跳过 `.deepwrite/versions` | **自动纳入备份与恢复** | `replace` 恢复会清理未在备份包中的本地文件，与 `graphs/` 随主目录同步备份一致。 |
| **存储位置迁移** | `apps/desktop/src/utilities/storage-migration-files.ts:7-14,100-150` | 保留（除 `transaction.lock`） | **原样完整迁移** | 三体裁零额外改造。 |
| **作品复制（Duplicate）** | 长篇：`long-project-store/lifecycle.ts:125-277`<br>短篇 & **剧本**：`folder-catalog-store.ts:4290-4326,5072-5080` | 不复制 | **不会自动复制**（采用显式文件槽位清单） | `folder-catalog-store.ts:5077-5079` 的 `writeNewResourceProject` 已为 `domain === "book"`（**同时覆盖短篇与剧本**）传入 `sourceBookDirectory` 并调用 `copyBookImages`；只需在同处追加 `copyWorkGraphs(sourceBookDirectory, stagingDirectory)`，并在长篇 `lifecycle.ts` 同步补充，即可完整覆盖三体裁。 |

---

### 2.5 三体裁「每写完一章 / 一节 / 一集 / 一场自动更新」可挂接的真实完成信号核实

| 体裁 | 现有状态字段、文件与事件 | 真实源码位置 | 作为自动更新触发信号的语义保真度与防误触评估 |
| --- | --- | --- | --- |
| **长篇 · 账本提交（首选）** | `commitId: LongLedgerCommitId \| null`<br>`finishChapterCommit` / `long.commitChapter` / `commitLongContinuityFinalization` | `packages/contracts/src/long-workspace/continuity.ts:55`<br>`apps/desktop/src/utilities/long-project-store/commit-chapter-common.ts:160-268`<br>`apps/desktop/src/renderer/src/composables/longContinuityFinalization.ts:23-42` | **最高保真度**。明确代表一章（或连续批次）已定稿并结算人物/世界观/剧情账本，自带正文 `bodyEvidence.sha256`，零打字期误触发。 |
| **长篇 · 正文写入与成文跃迁（次选）** | `long.writeChapter` / `chapter_write_proposal` 采纳；`bodyStatus: "empty" \| "written"`；`agent.run_drained` | `apps/desktop/src/utilities/long-project-store/write-chapter.ts:21-102`<br>`apps/desktop/src/utilities/long-project-store/documents.ts:289-334`<br>`apps/desktop/src/main/index.ts:1132` | 适合不习惯每次提交账本的作者：AI 写章采纳后可触发；手写需防抖（字数 ≥ 800 + 切章/空闲 180s + SHA-256 相对 `sourceCursor` 变化）。 |
| **短篇 · 分节正文写入与状态保存** | 无章节提交锁；有 `catalog.saveDocument`、提案采纳 `workspace-expert-draft-file-mutation`、`agent.run_drained` | `packages/contracts/src/catalog.ts:204-213`<br>`apps/desktop/src/utilities/folder-catalog-store.ts:2907` | 短篇体量小、节奏快，默认推荐手动更新；开启自动更新时挂接于「正文小节 AI 写入采纳且 `agent.run_drained`」或「手写切节/空闲防抖 + SHA-256 变化」。 |
| **剧本 · 集末状态更新（首选！）** | 每集强制伴生文件 `stages/draft/<episodeId>.state.md`（`document=state`）；提案采纳 `workspace-expert-draft-file-mutation` 或 `catalog.saveDocument` | `packages/contracts/src/catalog/draft-directory.ts:25-29,205-211`<br>`packages/contracts/src/agent-prompts/script.ts:25`<br>`apps/desktop/src/utilities/folder-catalog-store.ts:6291-6293` | **剧本最高语义保真度信号（等效长篇账本提交）**！系统提示词约定写完一集后更新该集 `state.md` 记录处境、人物关系、已知/隐瞒信息与下集钩子。监听非空 `state.md` 提案采纳或人工保存稳定（防抖 60s + 哈希变化），精准对齐「每写完一集」而不被写台词中途打扰。 |
| **剧本 · 剧集正文写入 & 场次完成检测（次选/细粒度）** | 每集正文 `stages/draft/<episodeId>.body.md`（`document=body`）+ 刚性场次头格式正则（`序号. 内景/外景 地点 - 时间`）+ `agent.run_drained` | `packages/contracts/src/script-agent-settings.ts:22-29`<br>`packages/pi-runtime-adapter/src/short-agent-tools/draft-feedback.ts:66-83` | - **整集级**：单集 `body` AI 写入采纳且 `agent.run_drained`；或手写满足「字数 ≥ 600（剧本对白留白较多）+ 切集或空闲 180s + SHA-256 变化」。<br>- **场次级（可选细粒度）**：利用现成场次头正则统计每集有效场次数；当出现新场次头（场次数净增，表明上一场已落笔）且满足冷却窗口（≥ 180s 或累计新增 ≥ 2 场）时，即可触发该集新增场次的增量抽取！ |

---

## 3. 核心设计决策与专业技术选型对比

### 3.1 展现形态对比：关系图画布 vs 备选形态

| 展现形态 | 核心机制 | 优势 | 局限与风险 | 结论 |
| --- | --- | --- | --- | --- |
| **A. 纯文本 / 结构化关系表或邻接矩阵** | 仅用表格行（A → 关系 → B）或 N×N 矩阵展示 | 编辑密集字段快；无排版遮挡问题 | 极难直观感知**人物群落结构、三方三角纠葛、剧本对手戏核心枢纽、势力拓扑层级与场景/地理空间方位**；无法承载地理/场景空间图。 | **不作为主形态，收编为图谱内的「列表/矩阵模式」辅助视角** |
| **B. 静态文本 DSL 渲染（Mermaid / Graphviz）** | 在 Markdown 里写 Mermaid 代码块渲染静态 SVG | 实现快、纯文本可存 Markdown | 不可拖拽调整节点、无法局部聚焦（Ego-Network）、不支持点击节点跳转对应人设/剧集文档、中文复杂标签排版极易失控、无地理区域与场景动线编辑能力。 | **不采用**（仅可作为一键导出文本/Mermaid 副本的附加能力） |
| **C. 独立重型全屏白板工作室（Miro / Obsidian Canvas 风格）** | 脱离三栏工作区开全新自由画布页，带完整绘图工具栏/贴纸/富文本便签 | 自由度最高 | 严重违背 `proposal.md`「克制做减法、不造平行大系统」准则；打断「边和 AI 对话边对照设定/正文」的三栏核心心智；研发维护成本失控。 | **不采用** |
| **D. 「原地文档/列表 ⇄ 可交互图谱画布」双模式 + 统一图谱工作视图 + 独立浮窗（推荐）** | 复用现有右侧编辑区容器承载多图谱画布；支持在语义文档顶部一键切换「图模式」，图内支持「画布 ⇄ 列表」互补；需要大屏看图时一键折叠中栏或复用 `FloatingDocumentWindow` 弹出独立大图窗 | 100% 融入现有三栏布局，三体裁均可**左看目录、中聊 AI、右看图谱实时变动**；兼顾直观空间拓扑洞察（画布）与批量精准编辑（列表）；平滑统一关系网络图与地理/场景图。 | 右栏默认宽度（410–650px）下复杂大图略紧——通过「一键展开宽视口（折叠中栏/拖拽加宽）+ 独立浮窗 + 焦点子图聚焦」即可优雅化解。 | **明确推荐** |

---

### 3.2 前端画布渲染管线专业对比（SVG vs HTML5 Canvas 2D vs WebGL vs Hybrid）

结合三体裁的真实业务规模（短篇 3–20 节点、剧本 5–45 角色 / 10–80 场次场景、长篇通常 15–150 节点、超长篇罕见超过 300 节点）、**高 DPI 中文汉字渲染锐度**与 **4 套浅/深色动态 CSS 变量主题**进行评估：

| 渲染管线 | 适用规模 | 中文高分屏清晰度 | DeepWrite 动态主题 CSS 变量适配 | 交互拾取与无障碍 | 导出与内存开销 | 选型结论 |
| --- | --- | --- | --- | --- | --- | --- |
| **SVG DOM + 局部 HTML Overlay** | 1–300 节点 / 1–800 边（覆盖 99% 长篇/短篇/剧本作品） | **极佳**（原生浏览器矢量文字排版、自动支持用户配置的 `--ui-font` / `--editor-font` 与子像素抗锯齿） | **零成本原生支持**：直接 `fill: var(--surface-raised)` / `stroke: var(--theme-line)`，切浅/深/护眼主题瞬间生效零闪烁 | 原生 DOM 事件（悬停高亮边、节点右键菜单、焦点框、键盘导航、精准贝塞尔曲线 `pointer-events: stroke` 命中） | 原生高质量导出 `.svg` / 光栅 `.png`；<300 节点下现代 Chromium（Electron 42）60fps 流畅，内存极低 | **推荐主渲染引擎** |
| **HTML5 Canvas 2D** | 300–5,000 节点 / 密集地理热力与底图图层 | 中等（需手写 `devicePixelRatio` 缩放、文本截断换行与字体加载监听） | 差（Canvas 上下文无法读 CSS 变量，切主题需 `MutationObserver` 解析 `getComputedStyle` 后全量重绘） | 需自建四叉树/离屏色块命中检测，复杂卡片悬浮/编辑需叠 DOM | 渲染帧率高，但手写富交互与无障碍成本高 | **仅作地理/场景底图光栅层或未来超大图（>300 节点）LOD 降级预留** |
| **WebGL / WebGPU** | 5,000–100,000+ 节点 | 差（中文字形需动态 Glyph Atlas / MSDF，成本极高） | 极差 | 极复杂 | Electron 多浮窗场景下 WebGL Context 数量受限且显存占用大 | **明确排除** |

---

### 3.3 图可视化框架 / 画布引擎选型对比

| 候选引擎 | 打包体积（min+gz 估算） | Vue 3 & PC 端样式可控性 | 关系网络图适配度 | 地理/场景空间图（非地球架空坐标 + 多边形区域/建筑群 + 路线/转场动线）适配度 | 离线可用与维护风险 | 综合结论 |
| --- | --- | --- | --- | --- | --- | --- |
| **Cytoscape.js** | ~120–160KB（+布局插件 ~60KB） | 中（Canvas 渲染，专有 JSON stylesheet，难以 1:1 复刻 DeepWrite 纸感微交互与动态 CSS 变量） | 强（图算法丰富） | 弱（不支持自由多边形区域绘制与底图叠加） | 离线可用；MIT | 不推荐（样式割裂、空间图仍需另造引擎） |
| **AntV G6 (v5)** | ~350–500KB+ | 弱（自带重型渲染/主题黑盒，与仓库“零第三方 UI 库、纯自研轻量前端”基因冲突） | 强 | 弱 | 体积重、大版本迁移成本高 | 不推荐 |
| **Vue Flow (`@vue-flow/core`)** | ~65–95KB | 极佳（原生 Vue 3 SFC 节点） | 中偏弱（核心是 **DAG 流程图**，依赖固定 Handle 连接点，不擅长多对多自由环状关系网与力导向布局） | 弱（无区域多边形与空间坐标模型） | 离线可用；MIT | 不推荐作为主引擎 |
| **Apache ECharts (`graph`/`geo`)** | ~180–300KB（按需） | 差（偏只读统计图表，拖拽落盘、增量编辑、焦点子图定制僵硬） | 中（偏展示不偏编辑） | 中（偏真实世界 GeoJSON 地图，架空/剧本场景图编辑不便） | 离线可用；Apache-2.0 | 不推荐 |
| **Leaflet / MapLibre GL** | ~45KB / ~250KB | 差（强 GIS 控件风格，需强行覆盖 CSS） | **零支持** | 强（`CRS.Simple` 适合瓦片地图） | 需维护两套完全不同的画布栈 | 不推荐（导致关系图与空间图交互割裂） |
| **自研轻量 Vue 3 SVG 画布壳（`GraphCanvasHost`）+ 极薄数学布局模块（纯 TS 或仅引 `d3-force` ~8KB）** | **0 KB（纯 TS）或 ~8–12 KB（仅 `d3-force`）** | **100% 完全可控**：直接复用 `styles.css` CSS 变量、`AppIcon.vue`、`PopupSelect.vue`、4 套浅/深色主题与第 2 步单文件 HTML 原型可 1:1 同构验证 | **极佳**：支持多重弧线边、箭头、节点徽章/分组边框、1-hop 焦点高亮、拖拽锁定坐标 | **极佳**：共享同一套平移/缩放/选区/侧栏详情壳，仅切换为 `GeoMapLayer`（区域/场景群多边形 + 可选作品 `images/` 底图/平面图 + 地标/拍摄场景 + 官道/转场动线） | **100% 离线、零黑盒升级风险、零破坏 `lint:boundary`** | **明确推荐** |

> **布局微库细分建议**：架构上将布局器抽象为纯函数接口 `GraphLayoutEngine`（输入图拓扑 + 已锁定坐标，输出节点新坐标）。一期优先采用**零新增依赖的纯 TS 确定性布局算法**（Fruchterman-Reingold + 聚类软引力 + 碰撞分离 + 径向同心圆 + 分层谱系，放 `packages/shared` 可写确定性 Vitest 单测，且与第 2 步单文件 HTML 原型 100% 同构）；若实机验证 >80 节点时防重叠精度不足，可无缝替换为单一纯数学微库 `d3-force`（~8KB gzip，仅算坐标不碰 DOM），上层组件零改动。

---

### 3.4 三体裁图谱适用形态、共性与差异矩阵 + 多态图数据模型

#### A. 三体裁（长篇 / 短篇 / 剧本）图谱形态映射与共性/差异

底层统一采用「**两类渲染负载（网络拓扑 `NetworkGraphPayload` + 空间地图 `GeoMapPayload`）× 三种内置图谱类型（`character_relation` / `faction_relation` / `world_map`）**」，三体裁 100% 共用存储、引擎与管理机制，仅在**语义展示文案、数据源提取优先级与阶段筛选维度**上做精准体裁适配：

| 内置图谱类型 | 长篇（`long`）适用形态与数据源 | 短篇（`short`）适用形态与数据源 | 剧本（`script`）适用形态与数据源 | 共性与体裁差异设计结论 |
| --- | --- | --- | --- | --- |
| **1. 人物关系图**<br>（`character_relation` · 网络拓扑） | **核心刚需 · 宏大人物群像网**<br>• 骨架源：`long/index.json` `characters[]`（含 4 类分组与 `aliases` 消歧）+ 各角色 `relationships.md` + 账本 `relationship` 变更。<br>• 特色维度：按**分卷（`volumeId`）**查看跨卷关系演变。 | **核心刚需 · 紧凑冲突三角/关系网**<br>• 骨架源：`stages/character_design.md`（文本模式）或 `characters/*.md`（条目模式）+ 剧情细化/小节正文与 `.state.md`。<br>• 节点精炼（通常 3–15 人），强调核心矛盾与反转。 | **核心刚需 · 对手戏张力与信息差关系网**<br>• 骨架源：`stages/character_design.md` / `characters/*.md` + 各集 `stages/draft/<ep>.state.md`（**含已知/隐瞒信息差与关系变化**）+ 各集 `body.md` 角色同场对白共现。<br>• 特色维度：支持按**分集（`episodeId`）**筛选关系演变，边详情可标注「明面关系 vs 隐藏秘密/信息差」。 | **共性**：100% 复用 `NetworkGraphPayload`（多重有向边、极性配色、1-hop 焦点子图）。<br>**差异**：阶段筛选器按体裁绑定不同颗粒度（长篇=分卷、剧本=分集、短篇=全书/阶段标签）。 |
| **2. 势力/阵营关系图**<br>（`faction_relation` · 网络拓扑） | **强原生映射 · 宗门/朝堂/组织版图**<br>• 骨架源：`worldbuilding/world_factions`（势力目录与条目）+ 人物归属。<br>• 突出体量权重、同盟/对立/附庸/暗中操控链路。 | **按需轻量启用**<br>• 骨架源：`stages/worldbuilding.md`（若启用）或剧情设计/正文中的家族、公司、组织。<br>• 小体量情感短篇可不建，零强迫。 | **强适配权谋/职场/悬疑/商战/类型剧**<br>• 呈现**阵营 / 家族 / 部门 / 利益集团**之间的结盟、制衡、内鬼与利益输送；节点可关联隶属核心角色数量。<br>• 室内双人情感剧同样可按需不建。 | **共性**：与人物关系图共用同一 `NetworkGraphLayer`。<br>**差异**：长篇可直接绑定 `world_factions` 条目 ID，短篇/剧本走设定+正文抽取弱关联。 |
| **3. 地理 / 场景空间图**<br>（`world_map` · 空间地图） | **「地理图」· 世界版图与地理约束**<br>• 骨架源：`worldbuilding/world_geography`（地理条目）+ 正文方位词。<br>• 图元映射：`regions`=疆域/大洲/州府，`locations`=城池/宗门/秘境/关隘，`routes`=官道/海路/密道/结界与耗时限制。 | **「地理/场景图」· 轻量空间拓扑**<br>• 骨架源：`stages/worldbuilding.md`（如启用）与正文关键地点。<br>• 适合悬疑/科幻/奇幻短篇梳理案发空间或世界格局。 | **「场景/地理图」· 拍摄场景群与角色转场动线图**<br>• 既兼容古装/科幻剧的宏大地理版图，更原生契合现代剧/悬疑剧/室内剧的**「主场景群落 + 内/外景（INT./EXT.）+ 角色转场动线」**（例：区域=“沈宅/警局/旧码头”，地标=“客厅(内景) / 书房(内景) / 码头仓库(外景)”，路线=人物高频转场路径与时空衔接；检查器显示该场景出现的集/场次频次！）。<br>• **独享加速**：先零 Token 正则预扫各集 `body.md` 场次标题 `序号. 内景/外景 地点 - 时间` 生成高准确度场景清单，再由 AI 聚类区域、排布方位并补全动线。 | **共性**：100% 复用 `GeoMapPayload` 与 `GeoMapLayer`（多边形区域 + 地标节点 + 路径连线 + 可选 `images/` 平面图/手绘地图底图）。<br>**差异**：剧本工作区下 UI 默认文案展示为**「场景/地理图」**，`locations.category` 兼容宏大地标与场景内/外景节点（`interior`/`exterior`/`set_hub`），并支持节点挂载 `sceneCount` / 关联剧集跳转。 |

#### B. 布局算法矩阵（按需切换，绝不覆盖用户手工定位）

| 布局算法 | 适用图谱（三体裁通用） | 核心价值 | 坐标保真机制 |
| --- | --- | --- | --- |
| **聚类力导向布局（Clustered Force-Directed）** | 人物关系图（默认）、势力/阵营关系图（默认） | 同人物类型/同阵营节点软聚拢成团，边交叉最少，一眼看清阵营对立与核心枢纽（剧本中高频对手戏主角自动居中） | 仅对 `pinned: false` 节点施加力场；用户拖拽过任意节点即置 `pinned: true`，后续增量更新或重排默认锁定不动（提供显式「解锁并重排全部」操作） |
| **焦点径向布局（Radial / Concentric Ego-Layout）** | 人物关系图、势力关系图 | 选中任意角色/势力置圆心，1 跳直接关系排内环、2 跳间接关系排外环，秒查“围绕某人的全部对手戏/关系链” | 临时投影视图，不覆写用户主画布坐标 |
| **分层层级布局（Hierarchical Layered / Sugiyama-like）** | 家族谱系、宗门师承、职场/组织上下级隶属 | 按有向隶属/传承边分层排布，上下级一目了然 | 作为一键重排选项写入坐标 |
| **空间方位布局（Spatial Quadrant + Collision Avoidance）** | 地理图 / 剧本场景空间图（默认） | AI 首次生成时依据文本方位词（北境/南疆/东海）或场景从属聚类（同建筑群/同街区聚拢）求解初始 `(x,y)` 并做碰撞避让 | 用户拖拽地标/场景或编辑区域顶点即落盘真实空间坐标；AI 增量更新仅将新发现地点/场景安置在相邻或同属区域周边，绝不乱移既有构图 |

---

### 3.5 独立附加存储格式与目录选址对比

| 方案 | 实现方式 | 跨平台与本地优先 | 解耦程度 | 本地备份 / 迁移分享 / 云备份 / 发布导出 | 双端同步（Device Sync） | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| **A. 作品根 `graphs/*.json` 独立 JSON（推荐）** | `<projectDirectory>/graphs/index.json` + `<projectDirectory>/graphs/<graphId>.json`（UTF-8 格式化 JSON，原子 `.tmp + fsync + rename` 写入） | 极佳（纯 UTF-8 文本，零原生二进制依赖，Git/人工可读可排障） | **100% 解耦**：零侵入 `deepwrite.json`、`long/index.json` 及既有 `.md`，**长篇 / 短篇 / 剧本磁盘结构完全一致** | **天然全量纳入备份与迁移分享**；且与剧本/短篇/长篇「发布导出（DOCX/TXT/EPUB/MD）」天然隔离不污染成稿 | 仅需在 `packages/contracts/src/device-sync/value.ts:50-53` 增加 1 条白名单正则 `/^graphs\/[a-zA-Z0-9_-]+\.json$/`，三体裁同时原生接入 | **推荐采用** |
| **B. `.deepwrite/graphs/*.json`** | 放进隐藏目录 `.deepwrite/`（同 `versions/`） | 佳 | 100% 解耦 | **本地备份与迁移分享会跳过！** 云备份不跳过但 `replace` 恢复易误删 | **被 `device-sync-files.ts` 完全忽略**，换设备丢失用户自建图谱与手工布局 | 不采用（仅图谱**本地回滚历史快照**适合放 `.deepwrite/graph-history/`！） |
| **C. 每作品独立 SQLite（`node:sqlite`）** | `<projectDirectory>/graphs.sqlite` | 需维护 WAL/SHM 锁与跨平台损坏恢复 | 解耦 | 需额外 checkpoint 否则备份损坏 | **严重不兼容现有 UTF-8 文本同步协议**，二进制合并易全库冲突 | 不采用 |
| **D. 写入现有 `long/index.json` 与 `deepwrite.json`** | 直接扩展现有两套主清单 | 佳 | **严重耦合**（长篇与短篇/剧本需维护两套主清单结构与迁移） | 自动包含 | 自动包含 | 坚决不采用（违反独立附加存储原则） |

> **关键设计加分项（零重映射成本）**：`graphs/index.json` 与 `graphs/<graphId>.json` **不在文件内部冗余存储 `bookId`**（作品归属由所在目录路径唯一确定），从而在三体裁本地备份/迁移分享触发 `keep_both` 冲突重命名作品 ID 时，图谱文件无需任何内容重写即可直接合法加载！

---

## 4. 「作品可视化图谱系统」初步推荐方案（三体裁统一）

### 4.1 端到端架构总览

```text
┌───────────────────────────────────────────────────────────────────────────┐
│                   统一交互与入口层（Renderer · 长/短/剧本共用）              │
│  ① 作品「⋯」→ 作品图谱 / 管理(策略配置)   ② 人物/世界观节点「⋯」→ 查看图谱   │
│  ③ 语义文档顶部「编辑 | 预览 | 图谱」切换 ④ 对话「/生成...图」快捷动作      │
└─────────────────────────────────────┬─────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────┐
│             统一图谱工作视图 WorkGraphWorkspace（复用右侧栏 / 浮窗）         │
│   顶部：图谱切换器（人物/势力/地理·场景/+新建）· [画布 | 列表] · 筛选 · 更新  │
│   画布引擎：GraphCanvasHost（统一平移/缩放/聚焦/拖拽锁定/导出 SVG·PNG）       │
│     ├─ NetworkGraphLayer（人物关系图 / 势力阵营图 / 自定义关系图）           │
│     └─ GeoMapLayer（地理图 / 剧本场景空间图：区域+路线动线+地标场景+底图）    │
│   侧边轻量检查器（点击节点/边展开，默认收起）：属性编辑 + 跳回设定/对应集数    │
└─────────────────────────────────────┬─────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────┐
│         生成与双通道更新引擎（Agent Utility + Pi Runtime + 剧本预解析）       │
│  [剧本零 Token 预解析]：正则提取各集 body.md 场次头(内/外景·地点·时间)与共现  │
│  [手动/对话通道]：主智能体调用 graph_list / graph_read / graph_propose_patch │
│                  → 走现有 AgentEditProposalCard 语义 Diff 审批落盘          │
│  [后台自动通道]：长篇落账 / 剧本集末状态落盘 / 写完一章·一节·一集·新开场次     │
│                  → runExtrasAgent 后台静默抽取 → pendingPatch 或静默合并     │
└─────────────────────────────────────┬─────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────┐
│        独立附加存储层（Core Utility: WorkGraphStore · 三体裁完全同构）        │
│  <projectDirectory>/graphs/index.json          # 多图谱清单与自动更新配置    │
│  <projectDirectory>/graphs/<graphId>.json      # 单图多态 JSON + sourceCursor│
│  <projectDirectory>/.deepwrite/graph-history/  # 本地回滚快照（不入同步）    │
└───────────────────────────────────────────────────────────────────────────┘
```

### 4.2 入口收口与图模式切换交互设计（长篇 / 短篇 / 剧本三体裁完整对照）

严格遵守 `playbooks/proposal.md`「克制做减法、公共机制统一、管理入口收口」：

| 入口位置 | 长篇（`long`）真实落点与行为 | 短篇（`short`）真实落点与行为 | 剧本（`script`）真实落点与行为 | 视觉克制度保障 |
| --- | --- | --- | --- | --- |
| **1. 作品级 `⋯` 菜单（统一看图入口）** | `BookActionMenu.vue` 在「管理」与「绑定」附近新增 **「作品图谱」**，点击在右侧区打开本书统一图谱工作视图（默认打开上次查看的图谱或人物关系图）。 | **完全一致**，共用 `BookActionMenu.vue`。 | **完全一致**，共用 `BookActionMenu.vue`（剧本作品节点即 `catalogNodeType: "book"`, `workspaceType: "script"`）。 | 不在左树底部加常驻大按钮，不新增强制顶级目录污染目录树。 |
| **2. 节点级「`⋯`」更多菜单（人物/角色与世界观精准直达）** | - **「人物」根分组 / 「人物概览」** Hover 显示 `⋯` → **「查看人物关系图」**。<br>- **具体单个人物节点**（`left-tree` 模式下）现有 `⋯` 菜单追加 **「在关系图中定位」**（高亮 1-hop 焦点子图）。<br>- **「世界观 → 势力」** Hover `⋯` → **「查看势力关系图」**；**「世界观 → 地理」** Hover `⋯` → **「查看地理图」**。 | - **文本模式「人物」节点（`character_design`）** Hover 显示 `⋯` → **「查看人物关系图」**、**「查看作品图谱」**。<br>- **条目模式「人物」目录节点（`characterDirectory`）**：将「新建人物条目」「查看人物关系图」「作品图谱」统一收口进 Hover `⋯` 菜单；具体人物条目 `⋯` 菜单追加 **「在关系图中定位」**。<br>- **「世界观」节点**（若启用）Hover `⋯` → **「查看势力/地理图」**。 | - **文本模式「人物」节点（`character_design`）** Hover 显示 `⋯` → **「查看人物关系图」**、**「查看作品图谱」**。<br>- **条目模式「人物」目录节点（`characterDirectory`）**：与短篇 100% 同构，将「新建人物条目」「查看人物关系图」「作品图谱」统一收口进 Hover `⋯` 菜单；具体角色卡 `isCharacterItem` 现有 `⋯` 菜单追加 **「在关系图中定位」**（自动以该角色为中心高亮对手戏 1-hop 子图）。<br>- **「世界观」阶段**（若启用）Hover `⋯` → **「查看势力/场景地理图」**。<br>- **「剧集」目录节点与单集节点**：保持克制，不堆叠图谱菜单（不打扰新建/排序/删除剧集主路径）；场景图查看走作品 `⋯` 或世界观 `⋯`，且在场景图内点击任意场景支持直接跳回对应剧集。 | 严格沿用 `.tree-node-action` Hover 显隐规则（`opacity: 0 -> 1`），且每行保持最多 1 个操作图标，常态视觉零噪点。 |
| **3. 右侧编辑区「切换图模式」（原地切换）** | 在 `.editor-toolbar` 的 `.view-tabs`（现有 `编辑 \| 预览`）中，**仅当**打开以下 4 类文档时动态追加 **`图谱`**（`编辑 \| 预览 \| 图谱`）：<br>- 人物概览 → 全书人物关系图<br>- 单人物「人物关系」Tab → 该人物 1-hop 焦点图<br>- 世界观·势力 → 势力关系图<br>- 世界观·地理 → 地理图 | **仅当**打开以下文档时 `.view-tabs` 动态追加 **`图谱`**（`编辑 \| 预览 \| 图谱`）：<br>- 人物（总稿 / 概览 / 单人物卡，单人物卡自动 1-hop 聚焦）<br>- 世界观（若启用） | **仅当**打开以下语义匹配的文档/Tab 时 `.view-tabs` 动态追加 **`图谱`**（`编辑 \| 预览 \| 图谱`）：<br>- **人物（总稿 / 概览 / 单角色卡）** → 切人物关系图（单角色卡自动 1-hop 聚焦）；<br>- **世界观（若启用）** → 切势力/场景地理图；<br>- **单集「状态（`character-state`）」Tab** → 切按当前集筛选的人物关系图（方便编剧对照集末人物状态与关系/信息差变化！）。<br>• **单集「正文（`body`）」Tab 与剧情阶段稿完全不显示「图谱」标签**，保障写剧本台词与动作时工具栏极简纯净。 | 普通正文写作区工具栏零膨胀；图谱模式可秒切回 `编辑` / `预览`，且支持一键点击「独立浮窗」对照正文写戏。 |
| **4. 统一图谱内交互与宽屏查看** | 顶部精简 1 行工具条（36–40px）：左侧**图谱下拉切换器**（人物关系图 / 势力关系图 / 地理图 / + 新建）；中部 **`画布 \| 列表`** 切换 + 轻筛选器（含长篇按**分卷**筛选）；右侧 **`增量更新`** + 布局切换 + 适应画布 + **独立浮窗**（复用 `FloatingDocumentWindow`）+ 待应用更新提示。 | 与长篇 **100% 同一套 `WorkGraphWorkspace.vue`**；筛选器按阵营/关系极性过滤。 | 与长/短篇 **100% 同一套 `WorkGraphWorkspace.vue`**；下拉切换器中 `world_map` 友好展示为 **「场景/地理图」**；筛选器原生支持按**分集（`第 1 集…第 N 集`）**查看关系/场景演变，以及按 **内景 / 外景** 过滤场景节点。 | 无多余仪表盘、无进度条、无大表单；点击节点/边才右侧滑出轻量检查器（支持一键跳回角色卡、设定文档或出场剧集）。 |
| **5. 统一管理入口收口** | 「作品 `⋯` → 管理（`LongStructureDialog.vue`）」左侧 `settings` 分组新增 **「作品图谱」**：管理全部图谱（新建/重命名/删除/重置）+ 配置自动更新策略。 | 收口在 `PlotStructureDialog.vue`（基于 `BookManagementDialog.vue`）同一 **「作品图谱」** 分组项。 | **与短篇共用 `PlotStructureDialog.vue`** 同一 **「作品图谱」** 分组项；自动更新选项文案按 `bookType === "script"` 精准呈现剧本语义（如「每写完一集并更新状态后」「每写完一集 / 完成场次后」）。 | 管理、策略与增删 100% 符合 `proposal.md` 硬准则 3。 |

---

### 4.3 快捷命令、智能体生成与三体裁双通道更新闭环

#### A. 快速生成入口（三条路径统一 + 剧本专属零 Token 预解析加速）

1. **对话输入框 `/` 快捷动作（开箱即用，零绑定门槛）**：
   - 复用现有 `ConversationComposer.vue` + `composerReferences.ts` 的 `/` 补全弹窗与 `composerReferenceGroups` 分组能力：
     - 第 1 分组（**内置图谱快捷动作**，在 `long` / `short` / `script` 工作区自动出现，按关键词实时过滤）：
       - `/生成人物关系图`（已有时提示「更新人物关系图」）
       - `/生成势力关系图`
       - `/生成地理图`（在 `script` 剧本工作区下主展示为 **`/生成场景地理图`**，同时兼容输入 `/生成地理图` 命中）
     - 第 2 分组（**现有已绑定技能库**）：保持 100% 原样行为不受影响。
   - 选中后填入紧凑意图指令（支持用户补充范围，如剧本中「`/生成人物关系图 仅前 5 集`」「`/生成场景地理图 合并同建筑内景`」），回车发送给主智能体。
2. **编辑器工具栏快捷指令（`EditorAiQuickPromptPopover`）**：
   - 复用 `useEditorAiQuickPromptAction.ts`，提供预设快捷指令模板（如「从当前文档提取人物关系到图谱」、剧本可一键「从当前剧集提取人物关系与场景到图谱」）。
3. **图谱空态与顶部「更新图谱」按钮（零命令记忆成本）**：
   - 首次进入任意空白图谱，画布中央展示克制空态卡片：**「基于本作品设定与正文一键生成」**（主按钮，可选「后台静默生成（推荐）」或「对话协作生成」）与 **「手动新建节点」**（次按钮）。
4. **剧本专属零 Token 结构预解析增强（`packages/shared/src/script-scene-parser.ts`）**：
   - 复用并增强 `draft-feedback.ts:68` 已验证的剧本场次头正则（`/^\s*(\d+)[.．、]\s*(内景|外景|INT\.|EXT\.)\s*(.+?)\s*[-–—]\s*(.+)$/imu`）与对白角色行启发式扫描；
   - 在执行剧本图谱首次生成或增量更新前，本地纯函数零成本扫描相关剧集 `body.md`，生成极紧凑的**「场景清单（地点、内/外景、出现集/场次频次）+ 角色同场共现矩阵」**随 `state.md` 摘要一并注入抽取上下文——既将 Token 消耗降低 50%+，又彻底避免 AI 遗漏次要场景或编造不存在的地点。

#### B. 智能体专用图谱工具与审批写回链路

遵循现有「智能体绝不直接写盘，统一走提案与增量 Patch」的架构纪律：

- **新增 3 个三体裁共享的图谱工具**（挂载至 `buildUnifiedWritingWorkspaceTools`——一次注册即同时覆盖 **短篇 `short` 与剧本 `script`**——以及长篇 `long-agent-tools` 与 `runExtrasAgent` 后台图谱抽取任务）：
  1. `graph_list`：列出当前作品已有图谱清单（ID、类型、标题、节点/边数、上次更新水位线 `sourceCursor`）。
  2. `graph_read`：读取指定图谱当前结构（省略纯像素坐标以节省 Token，保留节点 ID/标签/分组/摘要、边列表、地理或场景区域/路线与 `suppressedKeys` 黑名单）。
  3. `graph_propose_patch`：提交结构化增量变更补丁（`upsertNodes`、`removeNodeIds`、`upsertEdges`、`removeEdgeIds`、`upsertRegions`、`upsertLocations`、`upsertRoutes`、`nextSourceCursor`、`changeSummary`），支持 `mode: "merge"`（默认增量合并）与 `mode: "replace"`（用户显式要求全量重建时）。
- **审批展示复用 `AgentEditProposalCard.vue`**：
  - 对话内触发时，在 `AgentEditProposalCard` 内展示人类可读的语义变更清单（例：`+ 新增角色：沈墨、林岚` / `+ 新增关系：沈墨 —[暗中试探 · 第3集]→ 林岚` / `+ 新增场景：旧码头仓库（外景 · 出现 4 场）`），点击「接受」经 Core 原子写入 `graphs/<id>.json` 并广播刷新右栏画布（`auto-approve` 模式下自动串行落盘）。

#### C. 手动更新 vs 三体裁可配置自动更新机制（防打扰 + 幂等 + 成本可控）

底层统一收敛为 **3 种语义清晰、跨体裁同构的触发枚举 `WorkGraphAutoUpdateTrigger`**，UI 按作品体裁精准映射用户熟悉的创作语言：

| 策略枚举 | 体裁适配与 UI 显示文案 | 精确触发信号（核实源码挂接点） | 防误触、防打扰与成本控制设计 |
| --- | --- | --- | --- |
| **`manual`**<br>（三体裁默认） | 全三体裁：**「仅手动更新」** | 用户点击图谱顶部「增量更新 / 全量重建」，或对话输入 `/生成...图` | 零意外消耗模型额度；支持勾选本次仅更新指定图谱（如只刷人物关系图或场景图）。 |
| **`on_continuity_settled`**<br>（推荐长篇 & 剧本） | • **长篇**：**「每章提交账本后」**<br>• **剧本**：**「每写完一集并更新状态后」**<br>（短篇无此档或默认隐藏，避免概念冗余） | • **长篇**：`finishChapterCommit`（`long-project-store/commit-chapter-common.ts:160-268`）成功落盘后派发事件。<br>• **剧本**：任意剧集的伴生状态文件 `stages/draft/<episodeId>.state.md` 通过提案采纳（`workspace-expert-draft-file-mutation`）或人工编辑稳定保存（非空 + 60s 防抖 + SHA-256 相对 `sourceCursor` 变化）。 | **最高语义保真度黄金时机**：长篇落账与剧本写完一集结算集末状态，均代表本单元剧情/人物关系/信息差已正式定型；每次定型仅触发 1 次增量抽取，Token 最省、事实最准。 |
| **`on_unit_written`**<br>（通用写完自动更新） | • **长篇**：**「每写完一章后」**<br>• **短篇**：**「每写完一节后」**<br>• **剧本**：**「每写完一集后」**（并附可选勾选子项：**「写完一场（新开场次头）后即增量更新」**） | • **长篇**：`long.writeChapter` / `chapter_write_proposal` 采纳；或人工手写满足「≥ 800 字 + 切章或空闲 180s + SHA-256 变化」。<br>• **短篇**：正文小节 AI 写入 `agent.run_drained`；或手写切节/空闲 180s + SHA-256 变化。<br>• **剧本（整集级）**：单集 `body.md` AI 写入采纳且 `agent.run_drained`；或手写满足「≥ 600 字 + 切集或空闲 180s + SHA-256 变化」。<br>• **剧本（场次级子选项，默认关闭按需开启）**：检测当前集 `body.md` 经场次头正则解析后的合规场次总数净增（说明上一场已写完并开启新场）+ 距上次抽取冷却 ≥ 180s（或累计新增 ≥ 2 场）+ SHA-256 变化。 | **铁律：严禁挂在 800ms 自动保存热路径上**。所有触发必须通过 `(bookId, graphId, sourceCursorHash)` 幂等校验与冷却去重；单书串行合并队列（连续写完多章/多集/多场时自动合并为 1 次增量批次），受全局 `MAX_ACTIVE_EXTRAS_RUNS = 3` 限流保护。 |

- **后台执行与落盘子选项（三体裁 100% 统一）**：
  - **独立后台通道**：自动更新全部走 `runExtrasAgent`（`apps/desktop/src/extras/agents/run-service.ts`），**绝不插入或污染用户正在写正文/剧本的对话上下文**。
  - **两种落盘偏好**：
    1. **生成待确认变更（`stage_pending`，推荐默认）**：后台抽取完成后把补丁存入 `pendingPatch`，不直接改写画布；图谱按钮上显示轻微圆点提示，下次打开图谱可一键审阅差异并「应用 / 忽略」。
    2. **静默自动合并（`auto_merge`，适合连载/赶剧期）**：直接按无损合并算法落盘（自动先存一份历史快照到 `.deepwrite/graph-history/` 支持一键撤销），仅轻提示或静默刷新，绝不抢占编辑焦点。
  - **无损合并保护规则（核心体验护城河）**：
    - 已有节点按 `sourceRef`（长篇 `charId`/世界观 `itemId`、短篇/剧本 `characterItemId`）优先，其次 `label` 与 `aliases` 精确匹配；
    - 用户拖拽过的节点（`pinned: true`）坐标**绝对冻结**，新发现节点自动布置在与之相连的已有节点或所属区域周边空位；
    - 用户手工删掉的节点/边/场景记录至 `suppressedKeys`（可在图谱设置中清空恢复），后续自动更新绝不会把用户删掉的路人甲或过渡过场场景重新塞回来！

---

### 4.4 独立附加存储目录结构与核心契约形状（三体裁 100% 同构）

#### 磁盘目录布局（长篇 / 短篇 / 剧本完全一致）

```text
<projectDirectory>/
  deepwrite.json                     # 既有主清单（零改动；短篇与剧本 bookType="script" 均不变）
  long/index.json                    # 既有长篇索引（仅长篇存在，零改动）
  stages/draft/episode-1.body.md     # 剧本既有剧集正文与集末状态（零改动）
  stages/draft/episode-1.state.md
  graphs/                            # 新增：独立附加图谱目录（三体裁同构，纳入备份/分享/双端同步，不混入发布导出）
    index.json                       # 图谱目录清单 + 单书自动更新策略（不存 bookId，备份 keep_both 零重映射）
    graph_<shortId>.json             # 单张图谱完整数据（多态 Payload + sourceCursor + pendingPatch）
  .deepwrite/
    graph-history/                   # 新增：纯本地回滚快照（上限 30 份/图，不入同步）
      <graphId>/snap_<seq>.json.gz
```

#### 核心 TypeScript / Zod 数据形状（建议新增 `packages/contracts/src/work-graphs.ts`）

```ts
export const WORK_GRAPH_SCHEMA_VERSION = 1 as const;

export type WorkGraphKind =
  | "character_relation"
  | "faction_relation"
  | "world_map"
  | "custom_network";

export type WorkGraphAutoUpdateTrigger =
  | "manual"
  | "on_continuity_settled" // 长篇：每章提交账本后；剧本：每集更新 state.md 后
  | "on_unit_written";      // 长篇：每写完一章；短篇：每写完一节；剧本：每写完一集（可选含新开场次）

export type WorkGraphAutoUpdateApplyMode = "stage_pending" | "auto_merge";

export interface WorkGraphSourceRef {
  /** 弱引用现有作品实体，实体被删或关闭时图谱降级灰显而不报错 */
  workspace: "catalog" | "long" | "mystery";
  entityKind:
    | "catalog_character"           // 短篇与剧本条目模式人物/角色卡 characters/<itemId>.md
    | "catalog_draft_section"       // 短篇小节 / 剧本剧集（用于场景或关系跳转回对应集）
    | "long_character"
    | "long_worldbuilding_item"
    | "long_worldbuilding_category"
    | "document";
  entityId: string;
}

export interface WorkGraphSourceCursor {
  /** 记录上次生成/增量更新时已消化过的文档哈希、长篇账本进度与剧本各集场次水位，用于幂等去重 */
  lastUpdatedAt: string;
  committedThroughChapterId?: string | null;
  documentHashes: Record<string, string>; // relativePath or fileId -> sha256
  episodeSceneCounts?: Record<string, number>; // 仅剧本：episodeId -> 已消化合规场次数
}

export interface WorkGraphViewport {
  x: number;
  y: number;
  zoom: number;
}

/* ---------- 1. 关系网络类负载（人物关系图 / 势力阵营图 / 自定义关系图） ---------- */
export type NetworkEdgePolarity = "positive" | "negative" | "neutral" | "complex";
export type NetworkLayoutMode = "force_cluster" | "radial_ego" | "hierarchical";

export interface NetworkGraphGroup {
  id: string;
  label: string;
  colorToken: "accent" | "success" | "warning" | "danger" | "neutral" | "purple" | "teal";
  order: number;
}

export interface NetworkGraphNode {
  id: string;
  label: string;
  aliases?: string[];
  subtitle?: string;          // 如身份/头衔/势力定位/剧本角色番位
  groupId?: string;
  importance: 1 | 2 | 3;      // 3=主角/核心，2=重要，1=次要
  summary?: string;
  tags?: string[];
  sourceRef?: WorkGraphSourceRef;
  position: { x: number; y: number; pinned: boolean };
  origin: "agent" | "user";
}

export interface NetworkGraphEdge {
  id: string;
  source: string;             // nodeId
  target: string;             // nodeId
  label: string;              // 简短关系词，如「师徒」「宿敌」「暗中利用」
  relationType?: string;      // 分类筛选用，如 血缘/情感/利益/敌对/隶属/信息差
  directed: boolean;          // false=双向对称关系，true=单向/主从关系
  polarity: NetworkEdgePolarity;
  strength: 1 | 2 | 3;
  stage?: string;             // 可选：生效卷/集/阶段（长篇按卷、剧本按集筛选演变）
  description?: string;       // 详细关系张力、演变或剧本知情/隐瞒说明
  evidence?: string;          // 原文/设定/场次依据摘录
  origin: "agent" | "user";
}

export interface NetworkGraphPayload {
  renderer: "network";
  layoutMode: NetworkLayoutMode;
  groups: NetworkGraphGroup[];
  nodes: NetworkGraphNode[];
  edges: NetworkGraphEdge[];
}

/* ---------- 2. 空间地图类负载（长篇地理图 / 剧本场景空间图） ---------- */
export interface GeoMapRegion {
  id: string;
  label: string;              // 长篇：疆域/州府；剧本：主场景群/建筑群/街区
  colorToken: "accent" | "success" | "warning" | "danger" | "neutral" | "purple" | "teal";
  polygon: Array<[number, number]>; // 逻辑坐标系顶点（1600×1000）
  labelAnchor: { x: number; y: number };
  factionNodeId?: string;           // 可选弱关联势力/阵营节点
  sourceRef?: WorkGraphSourceRef;
  summary?: string;
}

export interface GeoMapLocation {
  id: string;
  label: string;
  category:
    | "capital"
    | "city"
    | "sect"
    | "landmark"
    | "hazard"
    | "interior"   // 剧本内景场景（INT.）
    | "exterior"   // 剧本外景场景（EXT.）
    | "set_hub"    // 剧本复合主场景枢纽
    | "other";
  x: number;
  y: number;
  pinned: boolean;
  regionId?: string;
  importance: 1 | 2 | 3;
  sceneCount?: number;        // 可选（剧本）：该场景累计出现场次数
  episodes?: string[];        // 可选（剧本）：该场景出现的剧集 ID 列表，支持按集筛选与跳转
  summary?: string;
  sourceRef?: WorkGraphSourceRef;
  origin: "agent" | "user";
}

export interface GeoMapRoute {
  id: string;
  source: string;             // locationId
  target: string;             // locationId
  label?: string;
  routeType: "road" | "sea" | "secret" | "border" | "portal" | "transition"; // transition=剧本人物转场动线
  travelConstraint?: string;  // 通行限制/耗时 或 剧本时空衔接说明
  waypoints?: Array<[number, number]>;
  origin: "agent" | "user";
}

export interface GeoMapPayload {
  renderer: "geo_map";
  canvasSize: { width: number; height: number }; // 默认 1600×1000
  mapStyle: "minimal" | "parchment" | "grid";
  backgroundImagePath?: string;                  // 可选复用作品 images/<file>（地图或场景平面图）
  regions: GeoMapRegion[];
  locations: GeoMapLocation[];
  routes: GeoMapRoute[];
}

/* ---------- 3. 统一图谱文档与清单 ---------- */
export interface WorkGraphDocument {
  schemaVersion: typeof WORK_GRAPH_SCHEMA_VERSION;
  id: string;
  kind: WorkGraphKind;
  title: string;
  description?: string;
  scope?:
    | { kind: "book" }
    | { kind: "volume"; volumeId: string }
    | { kind: "episode"; episodeId: string };
  viewport?: WorkGraphViewport;
  payload: NetworkGraphPayload | GeoMapPayload;
  suppressedKeys: string[];         // 用户手动删除后不再被自动更新复活的实体/边指纹
  sourceCursor: WorkGraphSourceCursor;
  pendingPatch?: {
    generatedAt: string;
    trigger: WorkGraphAutoUpdateTrigger;
    summary: string;
    patch: unknown;                 // 待审阅增量补丁（与 graph_propose_patch 同构）
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkGraphIndexManifest {
  schemaVersion: typeof WORK_GRAPH_SCHEMA_VERSION;
  autoUpdate: {
    trigger: WorkGraphAutoUpdateTrigger;
    applyMode: WorkGraphAutoUpdateApplyMode;
    enabledGraphIds: string[];      // 允许自动更新的图谱子集
    minDraftChars: number;          // 默认：长篇 800、剧本/短篇 600（仅 on_unit_written 生效）
    scriptPerSceneTrigger?: boolean; // 仅剧本 on_unit_written 可选：新开场次头后经冷却防抖增量更新（默认 false）
  };
  graphs: Array<{
    id: string;
    kind: WorkGraphKind;
    title: string;
    order: number;
    nodeCount: number;
    edgeCount: number;
    hasPendingPatch: boolean;
    updatedAt: string;
  }>;
}
```

> **精简 IPC 契约（挂在 `window.deepwrite.workGraphs`，走现有 `Main -> Core Utility` 模式）**：
> `list`、`read`、`create`、`save`（手工编辑坐标/节点/边，800ms 防抖）、`applyPatch`（合并增量补丁并落历史快照）、`discardPendingPatch`、`delete`、`updateSettings`、`listHistory` / `restoreHistory`、`triggerAutoUpdate`（手动或事件触发后台 `extras_run`）。

---

## 5. 现有能力复用盘点与预计改动范围

以下所有文件路径均已在本仓库源码核实真实存在：

### 5.1 直接复用（不重复造轮子）

| 现有能力 | 核实源码路径 | 三体裁复用方式 |
| --- | --- | --- |
| 作品级 `⋯` 统一菜单与管理弹窗 | `apps/desktop/src/renderer/src/components/BookActionMenu.vue`<br>`apps/desktop/src/renderer/src/components/book-management/BookManagementDialog.vue`<br>`apps/desktop/src/renderer/src/components/PlotStructureDialog.vue` | 菜单追加「作品图谱」自动覆盖长/短/剧本；管理弹窗 `PlotStructureDialog` 同时覆盖短篇与剧本，`LongStructureDialog` 覆盖长篇。 |
| 左侧树 Hover `⋯` 菜单定位与交互 | `apps/desktop/src/renderer/src/components/TreeNodeItem.vue`<br>`apps/desktop/src/renderer/src/data/catalogWorkspace.ts`<br>`apps/desktop/src/renderer/src/styles/left-nav.css` | 复用 `.tree-node-action` 与 `.tree-node-action-menu` 承接三体裁人物/世界观节点的图谱入口。 |
| 右侧编辑器工具栏 `.view-tabs` 与非 Markdown 面板先例 | `apps/desktop/src/renderer/src/components/RightEditorPane.vue`<br>`apps/desktop/src/renderer/src/components/LongWorkspaceEditor.vue`<br>`apps/desktop/src/renderer/src/components/LongForeshadowingWorkspace.vue` | 在长篇人物/势力/地理、短篇人物/世界观、剧本人物/世界观/集末状态文档顶部 `.view-tabs` 扩展「图谱」模式切换，在同一右栏宿主挂载 `WorkGraphWorkspace.vue`。 |
| 独立浮窗查看 | `apps/desktop/src/renderer/src/components/FloatingDocumentWindow.vue`<br>`apps/desktop/src/renderer/src/composables/useFloatingDocuments.ts` | 扩展浮窗源支持 `kind: "work-graph"`，三体裁均支持一键弹出独立大图窗对照正文/剧本写戏。 |
| 对话区 `/` 分组补全、共享工具工厂与提案审批卡 | `apps/desktop/src/renderer/src/utils/composerReferences.ts`<br>`apps/desktop/src/renderer/src/components/ConversationComposer.vue`<br>`apps/desktop/src/renderer/src/components/AgentEditProposalCard.vue`<br>`packages/pi-runtime-adapter/src/short-agent-tools/index.ts:124-171` | `/` 补全顶部加「内置图谱快捷动作」分组；在 `buildUnifiedWritingWorkspaceTools` 注册图谱工具一次覆盖短篇与剧本，提案审批走同一卡片。 |
| 剧本场次头格式正则与后台独立执行通道 | `packages/pi-runtime-adapter/src/short-agent-tools/draft-feedback.ts:66-83`<br>`apps/desktop/src/extras/agents/run-service.ts`<br>`apps/desktop/src/utilities/agent-run-registry.ts` | 复用剧本场次标题正则做零 Token 场景/共现预提取与场次完成检测；三体裁自动更新全部走 `agent.extras_run` 后台通道。 |
| 跨体裁项目目录定位、作品复制挂钩与备份/分享管线 | `packages/contracts/src/document-versions.ts`<br>`apps/desktop/src/utilities/folder-catalog-store.ts:5072-5080`<br>`apps/desktop/src/utilities/local-backup/inventory.ts`<br>`apps/desktop/src/utilities/book-share/archive.ts` | 复用 `projectDirectory` 解析与原子写盘；`writeNewResourceProject` 已有 `sourceBookDirectory` + `copyBookImages` 挂钩点，同处追加 `copyWorkGraphs` 同时覆盖短篇与剧本。 |
| 主题变量与图标体系 | `apps/desktop/src/renderer/src/styles.css`<br>`apps/desktop/src/renderer/src/composables/appearanceThemeRuntime.ts`<br>`apps/desktop/src/renderer/src/components/AppIcon.vue` | SVG 画布 100% 绑定现有动态 CSS 变量，在 `AppIcon.vue` 增补 3–4 个细线图标（关系网络、地理/场景图、居中适应、锁定图钉）。 |

### 5.2 预计新增与改动文件清单（供第 2 步与实现阶段评估）

- **协议与纯逻辑层（`packages/contracts`、`packages/shared`）**：
  - 新增 `packages/contracts/src/work-graphs.ts`（多态图谱 Schema、三体裁触发器与 `scope`、Patch 契约与 IPC 类型）
  - 修改 `packages/contracts/src/device-sync/value.ts`（`safeSyncFile` 白名单追加 `/^graphs\/[a-zA-Z0-9_-]+\.json$/`，三体裁一次生效）
  - 新增 `packages/shared/src/work-graph-layout.ts`（纯 TS 力导向聚类 / 径向同心圆 / 分层 / 空间防重叠布局算法 + Vitest 单测）
  - 新增 `packages/shared/src/work-graph-merge.ts`（幂等增量合并、别名实体消歧、`pinned` 坐标保护与 `suppressedKeys` 过滤纯函数 + Vitest 单测）
  - 新增 `packages/shared/src/script-scene-parser.ts`（纯 TS 剧本场次头与角色同场共现解析器，供剧本图谱生成预提取与场次完成检测共用 + Vitest 单测）
- **Core Utility、Agent Utility、Pi Runtime 与 Main / Preload 层**：
  - 新增 `apps/desktop/src/utilities/work-graphs/`（`store.ts`、`commands.ts`、`history.ts`，挂入 `core-entry.ts`）
  - 修改 `apps/desktop/src/utilities/long-project-store/lifecycle.ts` 与 `apps/desktop/src/utilities/folder-catalog-store.ts:5072-5080`（作品复制 `duplicate` 时同步复制 `graphs/`，同时覆盖长篇、短篇与剧本）
  - 修改 `apps/desktop/src/utilities/long-project-store/commit-chapter-common.ts`、`apps/desktop/src/utilities/folder-catalog-store.ts` 与 `apps/desktop/src/main/index.ts`（挂接长篇账本提交、剧本集末状态落盘、三体裁正文写入/新开场次防抖事件与渲染刷新广播）
  - 新增 `packages/pi-runtime-adapter/src/work-graph-tools/`（`graph_list`、`graph_read`、`graph_propose_patch` 及三体裁差异化图谱抽取提示词，注册至 `buildUnifiedWritingWorkspaceTools`（覆盖短篇+剧本）、`long-agent-tools` 与 `extras` 后台任务）
  - 新增 `apps/desktop/src/main/ipc/work-graph-commands.ts` 与 `apps/desktop/src/preload/work-graphs-api.ts`
- **渲染层（`apps/desktop/src/renderer/src`）**：
  - 新增 `components/work-graphs/`：`WorkGraphWorkspace.vue`、`GraphCanvasHost.vue`、`NetworkGraphLayer.vue`、`GeoMapLayer.vue`、`WorkGraphListView.vue`、`WorkGraphInspector.vue`、`WorkGraphManagementPanel.vue`
  - 新增 `stores/workGraphStore.ts`（缓存图谱清单、当前打开图谱、自动更新运行态与 `pendingPatch` 提示）
  - 修改 `components/BookActionMenu.vue`、`components/TreeNodeItem.vue`、`utils/longWorkspaceResourceTree.ts`、`data/catalogWorkspace.ts`（接入三体裁作品与节点 `⋯` 菜单入口）
  - 修改 `components/RightEditorPane.vue`、`components/LongWorkspaceEditor.vue`（在三体裁语义匹配文档/Tab 的 `.view-tabs` 接入「图谱」模式切换）
  - 修改 `components/PlotStructureDialog.vue`、`components/LongStructureDialog.vue`（在 `BookManagementDialog` 接入三体裁「作品图谱」管理与自动更新策略配置）
  - 修改 `components/ConversationComposer.vue`、`utils/composerReferences.ts`（`/` 补全顶部新增内置图谱快捷动作分组，剧本下提示 `/生成场景地理图`）
  - 修改 `components/AppIcon.vue` 与 `apps/desktop/src/localization/`（补齐细线图标与中英文 i18n 文案，满足 `pnpm lint:i18n`）

---

## 6. 分期演进建议

| 阶段 | 核心范围与交付 | 验收目标 |
| --- | --- | --- |
| **一期（核心可用 MVP · 完整覆盖长/短/剧本）** | 1. 落地多态独立存储 `graphs/*.json`（三体裁目录同构，兼容本地备份/迁移分享/作品复制/双端同步白名单，隔离发布导出）+ 统一 `WorkGraphWorkspace` + 轻量 SVG `GraphCanvasHost` 引擎（缩放/平移/拖拽锁定/焦点高亮/SVG&PNG 导出/画布⇄列表切换）。<br>2. 完整打通 **人物关系图** + **势力/阵营关系图** + **地理/场景空间图（矢量区域+地标/内外景场景+路线/转场动线）** 三种内置类型，覆盖**长篇、短篇、剧本**三体裁，并在剧本侧内置零 Token 场次头预解析增强。<br>3. 落地作品 `⋯`、人物/世界观节点 `⋯`、编辑区 `编辑 \| 预览 \| 图谱` 切换（含剧本集末 `state` Tab 快捷看图），以及 `/` 内置快捷命令 + `graph_propose_patch` 提案卡审批生成与手动增量更新。 | 作者可在长篇、短篇、剧本三类作品内一键生成或手工维护人物关系图、势力关系图与地理/场景图；自由在文档与图模式间切换；拖好的构图增量更新不丢。 |
| **二期（自动化与深化）** | 1. 上线三体裁可配置**自动更新策略**（收口在作品管理：长篇「每章落账后 / 每写完一章」、剧本「每写完一集更新状态后 / 每写完一集或新开场次后」、短篇「每写完一节后」，后台 `runExtrasAgent` 静默抽取 + `pendingPatch` 待确认或静默自动合入 + `.deepwrite/graph-history/` 一键回退）。<br>2. 支持按长篇「分卷」与剧本「分集」查看关系/场景演变筛选、独立浮窗（`FloatingDocumentWindow`）大图模式、地理/场景图叠加作品 `images/` 底图或平面图。<br>3. 扩展支持自定义图谱类型（如事件因果图、伏笔线索图）与剧本杀 `mystery` 复用。 | 长篇连载与剧集创作均实现「写完自动保持图谱鲜活且零打扰」，支撑多卷/多集演进与宽屏创作对照。 |

---

## 7. 待拍板问题与第 2 步（正式方案 + 高保真 HTML 原型）输入清单

### 7.1 建议第 2 步前确认的 4 个轻量取舍

| 编号 | 待确认点 | 推荐默认结论 | 备选方案 |
| --- | --- | --- | --- |
| **Q1** | 短篇与剧本条目模式下，左侧树「人物」目录节点（目前仅显示 `+` 新建人物）如何放置图谱入口？ | 悬停统一显示 `⋯` 菜单（内含「新建人物条目」「查看人物关系图」「作品图谱」），保持左树每行永远只有 1 个操作图标，不拥挤。 | 在 `+` 旁并排多加 1 个 `⋯` 按钮（一行 2 图标）。 |
| **Q2** | 自动更新默认开启状态与默认落盘方式？ | 新书默认 `trigger: "manual"`（避免偷跑用户模型额度）；用户开启自动更新后默认 `applyMode: "stage_pending"`（后台生成待确认更新，下次看图一键应用）。 | 长篇/剧本新书默认开启 `on_continuity_settled` + `stage_pending`。 |
| **Q3** | 剧本在 `on_unit_written` 模式下，是否默认开启「新开场次头即增量更新」？ | **默认关闭、作为可选复选框按需开启**（`scriptPerSceneTrigger: false`）；剧本默认首选「每写完一集并更新状态后（`on_continuity_settled`）」或「每写完一集后」，平衡实时性与模型 Token 成本。 | 剧本选择 `on_unit_written` 时默认同时开启场次级触发。 |
| **Q4** | 布局算法依赖是否坚持零新增 npm 包？ | 一期采用纯 TS 确定性布局算法（零新增依赖，原型与真实代码 100% 同构）；若实机 >80 节点碰撞精度不足再引入单一数学微库 `d3-force`（~8KB gzip）。 | 一期直接引入 `d3-force`。 |

### 7.2 第 2 步正式方案与 1:1 PC 端样式 HTML 原型覆盖视图清单

下一阶段产出正式 `.md` 与零外链单文件 `.html` 原型（严格复刻 `styles.css` 与 4 套浅/深色动态变量，零第三方 UI 库）时，可直接逐项落地以下 6 个核心可交互状态：

1. **三栏工作区主态（支持 长篇 / 短篇 / 剧本 三体裁一键切换演示）**：左目录树（展示作品 `⋯` 菜单、三体裁真实树结构与人物/世界观节点 Hover `⋯` 菜单）+ 中对话区（含真实执行折叠条与提案卡片样式）+ 右编辑区。
2. **编辑区原地「图模式」切换态**：长篇人物概览/单人物关系/势力/地理、短篇人物/世界观、剧本人物/角色卡/集末状态 Tab 顶部 `.view-tabs` 呈现 `编辑 | 预览 | 图谱`，点击秒切对应图谱（含单角色 1-hop 焦点子图 ⇄ 全书视图；同时验证剧本 `body` 正文 Tab 不显示「图谱」标签的克制性）。
3. **统一多图谱可交互画布（3 种真实可操作形态，含剧本场景态）**：
   - **人物关系图**：分组聚类节点、多重贝塞尔关系边、极性配色、悬停高亮 1-hop、拖拽锁定图钉、剧本按**分集** / 长篇按**分卷**演变筛选、点击节点滑出右侧轻量检查器（支持跳转原设定/出场集）及 `画布 | 列表` 切换；
   - **势力/阵营关系图**：势力节点规模权重、同盟/对立/附庸多重边与阵营筛选；
   - **地理 / 剧本场景空间图**：支持长篇「疆域/城池/官道」与剧本「主场景群/内外景(INT./EXT.)/转场动线与出场场次统计」双示例演示，支持拖拽坐标定位。
4. **快捷命令与提案审批闭环**：在中间对话输入框输入 `/` 弹出分组补全菜单（内置图谱快捷动作 + 已绑定技能，剧本下显示 `/生成场景地理图`）→ 触发生成 → 展示 `AgentEditProposalCard` 语义化图谱变更清单 → 点击「接受」右栏画布实时新增节点与连线。
5. **待确认自动更新流**：模拟长篇「第 12 章提交账本后」与剧本「第 4 集更新集末状态后」后台静默完成增量抽取 → 图谱工具栏出现克制的「1 处待应用更新」提示条 → 点击展开差异并一键合入（保留用户已锁定节点坐标）。
6. **统一作品管理弹窗（`BookManagementDialog`）**：展示三体裁自适应的「作品图谱」管理与自动更新策略配置页（图谱列表增删改 + 体裁专属触发时机与剧本场次级可选开关 + 落盘模式单选），同步支持浅/深色主题切换验证视觉还原度。
