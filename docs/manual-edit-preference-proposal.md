# DeepWrite PC 端「正文手搓修改记录、内置精修技能与单书沉淀经验」正式设计方案

> 日期：2026-12-15 · 状态：正式方案评审稿（v6 · 单弹窗双 Tab 统一与极简克制 UI 版） · 范围：PC 桌面端（Contracts / Shared / Core Utility / Main / Preload / Renderer / Pi Runtime）
>
> 可交互单文件原型：[manual-edit-preference-prototype.html](./manual-edit-preference-prototype.html)（单文件零外链，1:1 复刻当前 PC 端真实样式与公共组件，支持完整体验：手搓录制与保存、`/基于修改记录精修正文` 置顶内置技能与中英文切换、智能体调用 `read` 读取手搓记录与沉淀经验精修正文、共享双标签弹窗按入口自动定位「手搓记录 / 本书沉淀经验」并直接查看/编辑/预览/复制/保存）
>
> 上游调研依据：[manual-edit-preference-research.md](./manual-edit-preference-research.md)

---

## 1. 功能定位、双闭环与收敛原则

### 1.1 产品定位与双闭环

作者在 DeepWrite 中经常对 AI 初稿或自己的草稿进行深度手工精修（改措辞、去说教、调句式、压节奏、修对话），但当前体系存在三处断层：

1. **现场无捕获**：现有 `RevisionAnalysisPage` 要求作者手动粘贴修改前与修改后全文，实际精修现场几乎无人提前备份原文。
2. **版本快照不等同手搓资产**：现有 `DocumentVersionStore` 默认关闭（`versionHistoryEnabled: false`），且只记录 AI 写入与回退的全量快照，存在 `.deepwrite/versions/` 下不随书同步，无法界定人工修改边界，也不包含修改理由。
3. **改稿样本无法直接反哺创作**：作者手搓改完前几章后，既缺少「让当前创作智能体直接读取本书修改记录来精修后续正文」的零门槛闭环，也缺少将多次手搓规律沉淀为本书可读可编辑经验文本的能力。

「正文手搓修改记录与偏好精修」不是另造平行编辑器或第四套记忆系统，也**不改动现有全局技能库机制**，而是围绕**「跟随书籍走的独立手搓记录文件夹 `manual-revisions/`」**打通两条轻量、解耦、直接服务写作的闭环：

```text
[手搓现场采集]
开启手搓模式 → 正常精修正文（静默跟踪改前/改后与上下文） → 保存确认（剔除错别字噪音/选填理由）
    → 独立落盘至作品目录 <projectDirectory>/manual-revisions/mr_<ts>_<id>.md（随书备份、同步、复制）

[闭环 A：即时精修正文（零技能库配置门槛）]
打开待修正文 → 对话框输入 /基于修改记录精修正文（置顶 · 内置 · 双语）
    → 智能体 load_skill 加载精修规范 → 调用扩展后的 read 工具读取本书 manual-revisions/（修改记录与沉淀经验）及待修正文
    → 输出精修依据并调用 edit 提交 AgentEditProposalCard 审批卡 → 一键审阅接受

[闭环 B：单书经验沉淀（随书落盘、弹窗查看编辑、零技能库耦合）]
保存并沉淀经验 / 历史多选发给智能体沉淀经验 → 新开聚焦对话 + 结构化手搓附件
    → 智能体分析偏好并读取既有 manual-revisions/distilled-experience.md → 通过 AgentEditProposalCard 增量更新
    → 直接落盘至 <projectDirectory>/manual-revisions/distilled-experience.md（随书保存、备份、同步）
    → 点击「查看历史记录」打开共享弹窗并自动定位至「手搓记录」Tab；点击「查看沉淀经验」打开同一个共享弹窗并自动切换至「本书沉淀经验」Tab 直接查看、编辑、预览、复制与保存（不新开整页、不切走右侧正文）
```

### 1.2 五条硬性收敛原则

遵循 **Redesign from First Principles（从第一性原理重设计）**、**Foundational Thinking（地基思维）**、**Laziness Protocol（偷懒协议）** 与 **Experience First（体验优先）**：

1. **工具栏仅加 1 个常驻图标入口**：未开启手搓模式时，仅在 `EditorTextTools.vue` 新增 1 个标准 `27×27px` 图标按钮（接入 `EDITOR_TOOLBAR_BUTTON_IDS.manualEdit`，默认开启、支持设置页隐藏），统一收口「开始手搓记录」与「历史手搓记录」。不新增常驻侧边栏、悬浮球或完整度徽标。
2. **精修期零干扰，禁止满屏红绿删除线**：开启手搓后，仅在 `.editor-toolbar` 正下方展开 **36px 紧凑单行状态条**（视觉对齐 `AcademicReferenceCardBar.vue`）；ProseMirror 预览区仅在改动过的顶层段落左侧页边距渲染 **2px 细提示竖线**（`.is-manual-revised`），改前/改后对照统一收口到预览与保存弹窗查看。
3. **手搓记录独立随书走，临时录制态留本机**：已保存的手搓记录作为作品正式资产落盘在 `<projectDirectory>/manual-revisions/`（采用纯 UTF-8 Markdown 文件，天然兼容本地备份、云备份、多端同步与单书分享）；未保存的「录制中/挂起」基线会话与派生缓存留在 `.deepwrite/manual-revisions/`，绝不把半成品同步到其他设备。
4. **复用既有斜杠 `/` 技能菜单与各空间 `read` 工具**：不新造独立命令栏，也不为智能体新增多余的平行工具名；在现有 `/` 菜单置顶注册 1 条带「内置」标记的双语系统技能，并统一扩展 6 个创作空间既有的 `read` 工具以支持读取本书手搓修改记录与沉淀经验文本。
5. **去技能化沉淀 + 弹窗内直接查看编辑 + 极简克制文案**：
   - AI 总结沉淀的修改经验**不写入全局技能库**，不在技能库新增条目，不提供从编辑区/弹窗跳转技能库的入口，也不耦合「一键反向优化技能 / 修改团队成员」。沉淀经验以纯 Markdown 落盘在当前书籍的 `manual-revisions/distilled-experience.md` 中，随书保存、备份与同步。
   - **单弹窗双 Tab 收口、不新开整页、不切走右侧正文**：取消独立的沉淀经验弹窗，与「历史手搓记录」共享同一个双标签模态弹窗（`ManualRevisionHistoryDialog.vue`，通过 `initialTab: "records" | "experience"` 定位视图）；点击「查看历史记录」自动落在「手搓记录」Tab，点击「查看沉淀经验」自动切换至「本书沉淀经验」Tab，用户无需离开正文即可完成查看、编辑、预览、复制与保存。
   - **界面文案极简克制**：工具栏下拉菜单项、斜杠菜单项及各弹窗顶部/底部一律**不堆砌解释性小字、副标题或教程提示**，只保留干净的主名称、必要图标与简洁计数，严格贴合 DeepWrite PC 端原生菜单风格。
   - **底层文件路径全面隐藏（用户无感）**：界面各处一律不展示沉淀经验或手搓记录的底层文件地址、目录名或文件名，做到底层文件对用户完全无感；**仅当用户在 AI 对话里主动追问时，AI 才可告知对应位置**。

### 1.3 与现有机制的边界划分

| 现有机制 | 职责定位 | 与手搓记录的关系 |
| --- | --- | --- |
| **历史版本（`DocumentVersionStore`）** | 存在 `.deepwrite/versions/`，记录 AI 写入与回退的本机全量文档快照，不随书同步 | 保持独立，互不混用；手搓期间执行版本回退前弹出隔离确认 |
| **手搓修改记录与沉淀经验（`manual-revisions/`）** | 存在书籍目录 `manual-revisions/`，随书备份与多端同步的人工改稿记录（`mr_*.md`）与单书沉淀经验文本（`distilled-experience.md`） | 既是闭环 A 智能体 `read` 精修正文的直接依据源，也是闭环 B 提炼并落盘经验的唯一归宿 |
| **内置斜杠技能（`/基于修改记录精修正文`）** | 固定置顶于 6 空间 `/` 列表第 1 位、带「内置」标记的双语系统技能（仅参与 `/` 触发与按需 `load_skill`，不改动全局技能库目录与数据结构） | 触发标准精修 SOP，强制智能体先 `read` 本书手搓记录与沉淀经验、再 `read` 目标正文并提交 `edit` 提案 |
| **修改分析页（`RevisionAnalysisPage`）** | 独立的 Extras 批量修改分析任务页 | 二期顺手盘活：顶部支持「从本书手搓记录导入」，分析结果可导出或追加到本书沉淀经验 |
| **全局技能库（Skills）与智能体团队** | 现有用户自主维护的跨作品技能与团队体系 | **保持零侵入、零改动**；不自动写入手搓条目、不跳转、不做一键反向修改耦合；作者如需据此调整技能或团队，自行复制沉淀经验文本操作即可 |

### 1.4 跨 6 体裁适用范围与不可记录文档保护边界

在 UI、Core Utility、Zod Schema 三层同步校验手搓录制与内置技能的开放边界：

| 工作区 / 文档域 | 允许开启手搓 & 注入内置技能与 `read` 扩展 | 明确禁止开启手搓的文档（隐藏入口 + 后端拒绝） |
| --- | --- | --- |
| **短篇（`short`）** | 正文小节 `body`、角色/剧情等可写创作阶段文档 | 只读文档、人物状态表（`character-state` 默认排除） |
| **长篇（`long`）** | 章节正文（`chapter`）、剧情设计/卷纲等可写创作文档 | 锁定态文档、索引总览页 |
| **剧本（`script`）** | 场次/正文稿件、阶段创作文档 | 只读文档 |
| **自媒体（`wemedia`）** | `stages/body.md`、`stages/topic.md`、`stages/outline.md` 及自定义阶段 | 只读文档 |
| **学术（`academic`）** | 正文小节 `body`、提纲/综述等可写创作文档 | 文献参考卡片（`reference_card`）、仅摘要元数据页 |
| **剧本杀（`mystery`）** | 角色剧本正文、公共线索与流程可写文档 | 锁定态文档 |
| **非创作域** | 无（不注入内置技能，不扩展 `read`） | 技能库条目、素材库条目、内置示例库、只读预览文档、`AGENTS.md`、沉淀经验文件本身（`distilled-experience.md`）、子智能体编辑区（Core 统一拦截 `MANUAL_REVISION_UNSUPPORTED_TARGET`） |

---

## 2. 编辑器录制入口、状态机与弹窗交互

### 2.1 状态机建模

每个作品允许多个文档各自保留挂起的活动草稿（按 `targetKey` 索引），当前激活文档的手搓会话严格遵循如下状态机：

```text
               点击「开始手搓记录」
  [idle] ─────────────────────────────► [recording]
    ▲                                    │   │   │
    │ 放弃 / 保存完成                     │   │   ├─► 切走文档/重启 App ──► [suspended]
    │                                    │   │   │       (切回该文档自动恢复为 recording)
    │                                    │   │   │
    │                                    │   │   └─► 期间点击「接受 AI 修改」/「版本回退」/「一键排版」
    │                                    │   │           └──► [conflict_gate] (二选一弹窗)
    │                                    │   │                 ├─ 先保存手搓再执行 → saving → idle
    │                                    │   │                 └─ 直接执行并重锚基线 → recording(reset)
    │                                    │   │
    │                                    │   └─► 点击「保存记录」
    │                                    │           └──► [save_review] (保存确认弹窗)
    │                                    │                 ├─ 取消 → recording
    │                                    │                 ├─ 仅保存 → saving → idle
    │                                    │                 └─ 保存并沉淀经验 → saving → idle + 打开聚焦新对话
    └────────────────────────────────────┘
```

| 状态 | 状态不变量 | 允许操作 |
| --- | --- | --- |
| `idle` | 本机 `.deepwrite/manual-revisions/active.json` 中无当前 `targetKey` | 打开工具栏 Popover：开始手搓记录、浏览最近 3 条历史、查看沉淀经验、打开历史双栏弹窗 |
| `recording` | `active.json` 存在当前 `targetKey` 的 `baselineText` 与 `baselineSha256`；工具栏按钮 `.is-active`；36px 状态条展开 | 正常编辑（预览/源码双视图）、预览实时改动、查看历史、放弃、保存记录 |
| `suspended` | 切换到同作品其他文档或重启软件，但该文档在 `active.json` 中仍有记录 | 其他文档的工具栏 Popover 顶部展示 1 行提示「《xxx》有进行中的手搓记录 · 前往」；切回原文档自动恢复 `recording` |
| `conflict_gate` | `recording` 状态下即将发生非手工批量写入（接受 AI 提案、历史版本回退、一键排版） | 阻断外部写入，直到用户选择「先保存手搓再执行」或「重锚新基线」 |
| `save_review` | 基于 `baselineText` 与最新 `currentText` 生成冻结版 `changes[]` 并打开保存弹窗 | 改记录标题、填整体说明、勾选/排除改动、填单处理由、仅保存或保存并沉淀经验 |

### 2.2 编辑器工具栏唯一常驻入口

严格对齐 `RightEditorPane.vue`、`LongWorkspaceEditor.vue` 与 `EditorTextTools.vue`：

- **落位与尺寸**：位于 `EditorTextTools.vue` 内紧邻 `versions`（历史版本）按钮，标准 `27×27px`、`border-radius: 6px`、16px 线性图标。
- **显隐配置**：接入 `packages/contracts/src/editor-toolbar.ts` 的 `EDITOR_TOOLBAR_BUTTON_IDS` 新增 `manualEdit`（默认 `true`），支持设置页单独隐藏。
- **未开启态 / 开启态 Popover**（样式 100% 复用 `EditorAiQuickPromptPopover.vue`，宽 `226px`，**极简原生单行菜单项，所有菜单项下方一律不附带解释性小字或副标题**）：
  1. 挂起提示条（仅当同作品其他文档存在活动会话时显示）：`进行中：《第2章》` + `前往`。
  2. 主操作区：
     - 未开启态：`开始手搓记录`（EN：`Start Manual Recording`）；
     - 开启态：`保存本次记录`（右侧展示当前改动计数）与 `放弃本次记录`（EN：`Save Edits` / `Discard Recording`）。
  3. 最近记录（有已保存记录时展示最近 3 条：标题 + 改动数），点击打开历史弹窗并定位该条。
  4. 底部入口：
     - `查看沉淀经验`（EN：`View Distilled Experience`，当本书存在沉淀经验时显示）：点击打开共享弹窗并自动切换至**「本书沉淀经验」Tab**（不切走右侧正文）；
     - `查看历史记录`（右侧展示记录总数，EN：`View Revision History`）：点击打开同一个共享弹窗并自动定位至**「手搓记录」Tab**。
- **开启态反馈**：按钮应用 `.is-active` 并在右上角叠加 `6px` `--accent` 指示点。

### 2.3 录制期 36px 紧凑单行状态条与 2px 段落左竖线

- **36px 状态条（`EditorManualEditBar.vue`）**：
  - 挂载在 `.editor-toolbar` 正下方，复用 `.editor-pane:has(> .manual-edit-bar)` 网格规则与 `AcademicReferenceCardBar.vue` 视觉风格（`min-height: 36px`、`padding: 4px 13px`、`background: var(--surface-muted)`、`border-bottom: 1px solid var(--theme-line-soft)`）。
  - 左段：`6px` `--accent` 柔和脉动点 + `手搓记录中` + 实时统计按钮（`已记录 4 处改动 · +128 / -64 字`，0 改动时显示浅灰 `等待修改…`）。
  - 右段：最多 3 项操作——`历史记录`、`放弃`、`保存记录`（主强调按钮，0 改动时禁用并 hover 说明原因）。
- **正文区呈现**：
  - 预览模式（ProseMirror）：参照 `buildHeadingDecorations`（`editor.ts:60-76`）新增轻量 Decoration 插件，为改动顶层块挂 `.is-manual-revised`，在左侧页边距渲染 `2px solid color-mix(in srgb, var(--accent) 45%, transparent)` 细竖线。
  - 源码模式（`<textarea>`）：不叠加遮罩，仅通过 36px 状态条反馈改动计数。

### 2.4 保存确认弹窗（`ManualRevisionSaveDialog.vue`）

复用 `.dialog-backdrop` + `.workspace-dialog`（宽 `min(760px, calc(100vw - 48px))`，最大高 `min(740px, calc(100vh - 48px))`），去掉冗余顶栏 eyebrow 与底栏长提示：

1. **标题栏**：主标题 `保存手搓记录`（EN：`Save Revision Record`）+ 关闭按钮，不堆砌副标题。
2. **元数据区**：预填可编辑 `标题`（`<文档名> · 手搓修改（N处）`）与选填 `备注`（placeholder 仅写 `选填` / `Optional`）。
3. **改动列表操作头**：简洁计数 `共 N 处 · 已选 M 处 · +X / -Y`；命中微噪音规则时提供 `排除疑似错别字 (K)`。
4. **改动块卡片列表**（首屏最多 20 处，超出沿用 `RevisionDiffList.vue` 分页）：
   - 复选框（控制 `included`）+ `#序号` + 类型/行号标签 + `疑似错别字` 浅灰标记；
   - 柔和灰字呈现 `contextBefore` / `contextAfter`；
   - 改前/改后对照复用 `AgentEditProposalDiff` 红绿配色，并在单段替换内层叠加句内字符高亮；
   - 单行选填输入框（placeholder 简洁为 `修改理由（选填）` / `Reason (optional)`，上限 1,000 字）。
5. **底部操作栏**：右侧 3 个按钮——`取消`、`仅保存`、`保存并沉淀经验`（`includedCount === 0` 时禁用主按钮），不附带冗余存储说明小字。

### 2.5 共享「手搓修改记录 / 本书沉淀经验」双标签弹窗（`ManualRevisionHistoryDialog.vue`）

取消独立的「本书沉淀经验」弹窗组件，将「手搓记录」与「本书沉淀经验」统一收口到同一个模态弹窗 `ManualRevisionHistoryDialog.vue` 中，通过 `initialTab: "records" | "experience"` 参数按触发入口自动定位目标视图。弹窗在当前界面上方以模态层呈现，**绝不新开整页、绝不切走或覆盖右侧正文编辑区**，标题栏与底栏保持极简克制（无冗余 eyebrow / 副标题说明，不展示任何底层文件路径）：

- **双入口统一路由（共享同一弹窗实例）**：
  - 点击编辑器工具栏 Popover 的 **`查看历史记录`**（或最近记录条目）、录制期状态条的 **`历史记录`** 按钮 → 打开 `ManualRevisionHistoryDialog`（`initialTab: "records"`），自动定位至 **`手搓记录`** Tab；
  - 点击编辑器工具栏 Popover 的 **`查看沉淀经验`**，或对话中已接受沉淀经验 `AgentEditProposalCard` 上的 **`查看沉淀经验`** 按钮 → 打开同一个 `ManualRevisionHistoryDialog`（`initialTab: "experience"`），自动切换并定位至 **`本书沉淀经验`** Tab；
  - 弹窗打开期间可随时点击顶部 Tab 在「手搓记录」与「本书沉淀经验」之间自由切换，背景正文保持原样可见、不打断当前手搓会话。
- **弹窗尺寸与结构**：100% 沿用 `DocumentVersionDialog.vue` 尺寸（宽 `min(920px, calc(100vw - 48px))`，高 `min(680px, calc(100vh - 48px))`）。
- **顶部标题栏**：左侧为主标题 `手搓修改记录`（EN：`Revision Records`）紧接分段标签切换 **`手搓记录 (N)`** | **`本书沉淀经验`**（EN：`Records (N)` | `Distilled Experience`），右侧为关闭按钮。
- **标签 1 · 手搓记录（双栏视图）**：
  - **左栏（宽 `min(295px, 36%)`）**：顶部 `当前文档` / `全书` 切换与 `已选 K` 计数；列表项含复选框、标题、时间与改动统计、`已沉淀` 标签。
  - **右栏**：记录标题、来源文档与时间、视图切换 `改动对照 (N)` / `全文对照`；支持事后补写/修改单处理由与勾选 `included`。**不展示底层文件路径或文件胶囊**。
  - **底栏**：左侧 `删除`；右侧 `关闭`、`填入对话`、`发给智能体沉淀经验`。
- **标签 2 · 本书沉淀经验（查看、编辑、预览、复制、保存）**：
  - 顶部紧凑操作条：左侧提供 `编辑` / `预览`（`Edit` / `Preview`）视图切换，右侧提供 `复制`（`Copy`）按钮，**不展示任何底层文件路径或文件名**。
  - 主体区：通过「查看沉淀经验」入口进入时默认处于可编辑文本区（支持随时改写），切至预览态渲染 Markdown。
  - 底栏：有未保存修改时左侧显示 `未保存`（`Unsaved`）指示点；右侧为 `关闭` 与 `保存`（`Save`，无改动时禁用；调用 `manualRevisions.writeExperience` 原子落盘并即时同步给智能体读取源，保存反馈提示仅显示 `已保存`）。
  - **零耦合边界**：不跳转到全局技能库，不提供「一键反向优化技能 / 修改团队成员」按钮；作者需要参考这份经验调整技能或团队时，直接点 `复制` 自行处理即可。

### 2.6 UI 文案与底层路径隐藏规范（硬约束）

为保持作者创作心流纯粹、避免技术实现细节干扰写作体验，所有面向用户的界面与交互文案必须遵守以下规范：

1. **全面隐藏底层文件路径**：界面各处一律不展示沉淀经验或手搓记录的底层文件地址、相对/绝对路径、目录名或文件名（例如 `manual-revisions/`、`distilled-experience.md`、`mr_*.md`、`.deepwrite/...` 等），做到底层文件对用户完全无感。
2. **覆盖全部可见区域**：
   - 共享「手搓修改记录 / 本书沉淀经验」弹窗的标题栏、操作条、双标签页内容与底部反馈；
   - 保存手搓记录、保存/更新沉淀经验后的 Toast 提示（仅提示「已保存手搓记录」「已保存本书沉淀经验」等自然语言）；
   - 对话中的默认分析指令、附件预览内容、AI 精修依据/沉淀回复文案、可展开的工具执行轨迹摘要；
   - `AgentEditProposalCard` 提案审批卡片的标题、副标题（展示 `随书沉淀经验` / `短篇正文 · 基于本书修改记录精修`）与底部页脚、按钮 Tooltip 等。
3. **唯一披露条件（用户主动追问）**：**仅当用户在 AI 对话里主动追问「手搓记录存在哪里」「沉淀经验保存在哪个文件」等存储位置问题时，AI 才可在回复中告知对应的作品目录文件位置。**

---

## 3. 两级语义 Diff 管线与 AI 写入隔离规则

### 3.1 三层确定性语义 Diff 算法（纯函数）

封装在 `packages/shared/src/manual-revision-diff.ts`（零 DOM、零 Node 依赖，供渲染进程实时计算与 Vitest 单测共享）：

1. **第 1 层：段落对齐与连续改动合并**
   - 归一化换行符（`\r\n` / `\r` → `\n`），按空行切分逻辑段落并保留 1-based 起始行号；剥离首尾公共段后调用 `buildMyersOperations`（`packages/shared/src/bounded-myers-diff.ts`，沿用 `MAX_MYERS_EDIT_DISTANCE = 2_000` / `MAX_MYERS_WORK = 2_000_000` 硬预算）。
   - 相邻 `delete` + `insert` 归并为 `kind: "replace"`；仅增/仅删分别为 `insert` / `delete`；超预算自动降级为单个 `kind: "coarse"` 区块，绝不阻塞主线程。
   - 反复编辑同段天然合并为 1 块；改回基线原文自动抵消为 0 改动。
2. **第 2 层：前后未改动上下文锚定**
   - 取紧邻前/后的未改动公共段落作为 `contextBefore` / `contextAfter`（不足 40 字且存在相邻未改动段时顺延 1 段；每侧截断上限 **240 字**，前文保留尾部、后文保留头部并加 `…`）。
3. **第 3 层：句内精细高亮与轻量噪音提示**
   - 仅在弹窗渲染时按需对 `kind === "replace"` 且 `before.length + after.length <= 2_000` 的块计算句内字符级 Diff。
   - 去除空白与全/半角标点后相等，或单段替换编辑距离 ≤ 2 且原段 ≥ 12 字时标记 `possibleNoise: true`（默认仍 `included: true`，由作者一键决定是否排除）。
4. **标注稳定性**：重算 Diff 时按 `(before, after)` 精确指纹优先、同位置邻近次优保留已填写的 `reason` 与 `included`。

### 3.2 实时性能与双视图协同

- 与 `useEditorAutoSaveCoordinator.ts` 同频采用 **800ms 空闲防抖 + IME 组合态暂停**；
- 浮动窗（`FloatingDocumentWindow.vue`）通过 `floatingDocumentSync` 写回后自动刷新计数与 2px 左竖线。

### 3.3 AI 写入与破坏性操作隔离规则（硬约束）

绝不允许 AI 改稿、版本回退或一键排版混入手搓改动中，污染作者偏好样本：

| 冲突场景 | 拦截位置 | 状态收敛方式 |
| --- | --- | --- |
| **手搓期间接受 AI 提案（同文档）** | `proposal-coordinator`（`acceptProposal` 写入前） | 弹出二选一确认：1）**先保存手搓记录，再接受 AI 修改**（默认推荐）；2）**直接接受 AI 修改，并将结果设为新基线**（写入后幂等调用 `manualRevisions.start({ resetBaseline: true })`）。也可取消继续手搓。 |
| **手搓期间执行「历史版本恢复」** | `DocumentVersionDialog` 的 `prepareRestore` 钩子 | 同理二选一：「先保存手搓再恢复」或「放弃手搓并恢复」。 |
| **手搓期间点击「一键排版」** | `RightEditorPane` / `LongWorkspaceEditor` 的 `handleFormatBody` | 提示一键排版会产生大量格式变化，提供「先保存并排版 / 直接排版并重锚基线 / 取消」。 |
| **手搓期间切换文档 / 关闭重启** | `useManualRevisionSession` | 不打断。基线已落盘于本机 `.deepwrite/manual-revisions/active.json`，切走进入 `suspended`，切回原文档静默恢复。 |
| **与基线 0 差异** | 状态条与保存校验 | 「保存记录」置灰不可点击并提示原因。 |

---

## 4. 手搓记录独立存储（跟随书籍走）、数据结构与 IPC 契约

### 4.1 作品级独立目录布局与「跟随书籍走」架构设计

> **仅底层实现使用，不向用户界面透出**：本节及后续架构/契约章节中的内部目录与落盘路径设计（`<projectDirectory>/manual-revisions/`、`distilled-experience.md`、`mr_*.md`、`.deepwrite/manual-revisions/`）仅供开发者实现与跨端同步协议对齐使用，**严禁在任何用户界面区域展示**；仅当用户在 AI 对话里主动追问存储位置时，AI 才可告知对应位置。

经核查仓库真实源码，`.deepwrite/` 是 PC 端约定的**本机临时/内部目录**：
- 本地备份 `apps/desktop/src/utilities/local-backup/inventory.ts:45` 将 `.deepwrite` 列入 `SKIP_BASENAMES` 整目录跳过；
- 单书分享 `apps/desktop/src/utilities/book-share/archive.ts` 复用 `local-backup/inventory.ts`，同样跳过 `.deepwrite`；
- 多端同步 `apps/desktop/src/utilities/device-sync-files.ts:48` 与 `packages/contracts/src/device-sync/value.ts:32-55`（`safeSyncFile`）跳过所有点前缀路径且仅允许 UTF-8 `.md` 及白名单 `.json` 文件。

因此，遵循 **Redesign from First Principles** 与 **Separate Before Serializing Shared State**，将**「跟随书籍走的正式手搓记录」**与**「仅留本机的未保存临时录制态」**明确分层，跨 6 体裁统一经 `createBookProjectResolver`（`apps/desktop/src/utilities/book-project-resolver.ts`）解析 `<projectDirectory>`：

```text
<projectDirectory>/
├── deepwrite.json                           # 作品清单（零改动）
├── AGENTS.md                                # 作品上下文
├── images/                                  # 既有：随书图片目录（BookImageStore）
├── book-identity/                           # 既有：随书书名/封面目录（BookIdentityStore）
├── manual-revisions/                        # 新增：随书手搓修改记录与沉淀经验专属子目录（正式资产，跟随书籍走）
│   ├── distilled-experience.md              # 本书沉淀经验文本：AI 基于手搓记录总结并增量更新，支持作者直接查看、编辑与复制
│   ├── mr_20261214T212400_a1b2c3.md         # 单条记录 1 文件：UTF-8 Markdown + YAML Frontmatter
│   └── mr_20261215T101800_d4e5f6.md         # 无集中 index.json，彻底消除多端并发写入索引冲突
└── .deepwrite/                              # 既有：本机临时/事务/版本目录（不同步、不随书迁出）
    ├── versions/                            # 既有：DocumentVersionStore
    └── manual-revisions/
        ├── active.json                      # 本机进行中/挂起的未保存录制基线（类似 .draft-recovery.json）
        ├── index-cache.json                 # 纯派生本地摘要加速缓存（同步/恢复后自动从 manual-revisions/*.md 重建）
        └── snapshots/
            └── mr_<id>.json.gz              # 可选本机压缩全文快照（用于历史弹窗「改前/改后全文」对照，不膨胀同步流量）
```

**为什么在 `manual-revisions/` 中采用「单条记录 = 1 个 `mr_*.md` + 1 份 `distilled-experience.md`」且不放集中 `index.json`**：

1. **多端同步原生兼容且不破旧客户端**：核实 `packages/contracts/src/device-sync/value.ts:32-55`，`safeSyncFile(path)` 已放行任意非点目录下的 `.md` 文件（`path.endsWith(".md")`），而对未入白名单的 `.json` 文件会在旧客户端 `checkedSyncItem()` 中抛出 `"同步作品包含不受支持的文件"`。采用 `manual-revisions/mr_<ts>_<id>.md` 与 `manual-revisions/distilled-experience.md` 可做到**零协议破坏、旧端平滑兼容**，经验文件与手搓记录天然随书保存、备份与同步。
2. **天然免合并冲突与职责清晰**：两台设备分别保存不同手搓记录时生成互不重名的 `mr_<ts>_<shortId>.md`，不存在集中 `index.json` 的并发覆写冲突；`distilled-experience.md` 为固定文件名的纯 Markdown 经验文档，与 `mr_*.md` 记录列表严格区分（正则隔离），本机 `index-cache.json` 仅作记录列表加速缓存并可确定性重建。
3. **体积克制、零技能库耦合且对人和 AI 双重可读**：单条 `.md` 常规 2–15 KB，沉淀经验文档常规 2–20 KB，远低于 `device-sync-files.ts:59` 的单文件 32 MB 上限；作者既可在弹窗内直接查看/编辑/保存与复制，打开作品文件夹也可肉眼审阅，智能体也可经 `read` 工具直接低损耗读取，且完全不污染全局技能库。

### 4.2 备份、多端同步、复制与兼容边界核对表（已核实源码）

| 通道 | 核实源码路径 | 当前行为对 `manual-revisions/` 的影响 | 明确策略与必改项 |
| --- | --- | --- | --- |
| **本地备份与恢复** | `apps/desktop/src/utilities/local-backup/inventory.ts:40-90` | 扫描 `<projectDirectory>` 并跳过 `.deepwrite`、`*.tmp`、`*.part` | `manual-revisions/*.md` **自动随书备份与恢复**；`.deepwrite/manual-revisions/*` 自动跳过。无需额外白名单，仅补集成测试。 |
| **云备份与恢复** | `apps/desktop/src/extras/cloud-backup/catalog-reader.ts:63-86,148-166` | 扫描 `<projectDirectory>`，当前仅跳过 `.deepwrite/versions` 与 `.deepwrite-project-*` | `manual-revisions/*.md` **自动随书云备份**；**必改项**：在 `catalog-reader.ts` 同步跳过 `.deepwrite/manual-revisions`，避免本机 `active.json` 与 `snapshots/*.json.gz` 混入云备份。 |
| **多端同步** | `apps/desktop/src/utilities/device-sync-files.ts:45-64`<br>`packages/contracts/src/device-sync/value.ts:32-55`<br>`apps/desktop/src/utilities/project-transaction/types.ts:12` | 读取非点目录下所有满足 `safeSyncFile` 的 UTF-8 文件（含 `**/*.md`），事务文件总数上限 `MAX_TRANSACTION_FILES = 20_000` | `manual-revisions/*.md` **自动纳入 `book` / `long-book` 多端同步**（单书记录上限 200 条，占事务配额 ≤ 1%）；`.deepwrite/manual-revisions/*` 自动跳过。说明：`mystery` 工作区目前本身不参与 `device-sync`，但其本地/云备份与分享均覆盖。 |
| **单书导出/分享（`.dwbook`）** | `apps/desktop/src/utilities/book-share/archive.ts` | 复用 `local-backup/inventory.ts` 打包作品目录 | 默认跟随打包（满足个人换机迁移）；在导出界面可提供轻量开关「包含手搓修改记录」（公开分享作品给他人时可按需取消勾选保护隐私）。 |
| **复制作品（`duplicateBook`）** | `folder-catalog-store.ts:5078`<br>`long-project-store/lifecycle.ts:221`<br>`mystery-store/project-store.ts:1332` | 三套 Store 目前仅显式拷贝清单文件 + `copyBookImages` | **必改项**：参照 `apps/desktop/src/utilities/book-images/copy.ts` 新增 `copyManualRevisions(srcDir, dstDir, newBookId)`，复制 `manual-revisions/mr_*.md`（将 frontmatter 中 `target.bookId` 归一为新书 ID）与 `manual-revisions/distilled-experience.md`，跳过 `.deepwrite/manual-revisions/`。 |
| **正文索引与文档导出隔离** | `folder-catalog-store.ts`、`long-project-catalog.ts`、`mystery-store/catalog.ts` | 三套 Store 仅按 `deepwrite.json` / `long/index.json` / mystery manifest 索引正文 | `manual-revisions/*.md`（含 `distilled-experience.md`）不会被误识别为章节/阶段文档，不计入全书正文字数，也不混入 Word/TXT/EPUB 导出。 |
| **文件系统安全边界** | 参照 `book-identity/io.ts` 与 `book-images/store.ts` | 防路径穿越与符号链接逃逸 | `ManualRevisionStore` 严格校验 `projectDirectory` 与 `manual-revisions/` 非符号链接、`O_NOFOLLOW` 读写、文件名仅允许 `^mr_[A-Za-z0-9_-]+\.md$` 或固定 `distilled-experience.md`，原子写采用同目录 `.tmp-<uuid>` + `rename`。 |

### 4.3 单条记录 `.md` 文件格式规范

```markdown
---
schemaVersion: 1
id: mr_20261215T144612_a8f2c1
workspace: short
bookId: book_rainy_bookstore
targetKey: short:book_rainy_bookstore:draft_section:doc_ch3:body
target:
  workspace: short
  bookId: book_rainy_bookstore
  kind: draft_section
  documentId: doc_ch3
  fileKind: body
documentTitle: 第3章 · 雨夜重逢
documentPath:
  - 短篇
  - 雨夜旧书店
  - 第3章 · 雨夜重逢
title: 第3章 · 雨夜重逢 · 手搓修改（4处）
startedAt: "2026-12-15T14:20:00.000Z"
savedAt: "2026-12-15T14:46:12.000Z"
beforeSha256: "e3b0c442..."
afterSha256: "9f86d081..."
stats:
  changeCount: 4
  includedCount: 3
  addedChars: 128
  deletedChars: 64
analysisLinks:
  - sessionId: sess_pref_01
    experienceFile: manual-revisions/distilled-experience.md
    analyzedAt: "2026-12-15T14:48:00.000Z"
---

## 整体修改说明

压低心理说教感，加快对话推进节奏，把抽象情绪改成具体动作和声音。

## 修改明细

### change:chg_01 | kind=replace | lines=5->5 | included=true | noise=false | coarse=false

<!-- dw:field=contextBefore -->
雨点密集地敲打在卷帘门上，发出空洞而沉闷的金属回响。

<!-- dw:field=before -->
他内心感到一阵深深的悲伤与无奈，忍不住开始回忆起十年前那个改变命运的夜晚，心情久久不能平静。

<!-- dw:field=after -->
他把伞尖往门槛上磕了两下，水珠顺着指节滑进袖口。十年前那晚的门锁声，忽然在耳边响了一记。

<!-- dw:field=contextAfter -->
“还没打烊吗？”玻璃门被推开一条缝，带进一股混着樟脑和湿柏油味道的冷风。

<!-- dw:field=reason -->
去掉直白心理总结，用动作和听觉细节带出情绪
```

> **序列化健壮性**：正文块中若作者原文包含 `<!-- dw:field=... -->` 字面量，序列化器统一转义并在解析时无损还原（配对往返单测保证 `parse(serialize(record)) === record`）。同步到其他设备后，如果本机无 `.deepwrite/manual-revisions/snapshots/mr_<id>.json.gz`，`read` 返回 `fullTextAvailable: false`，历史弹窗的改动对照视图与智能体 `read` 工具完全不受影响，仅「改前与改后全文」页签展示轻提示「全文快照仅保留于原设备，改动明细已完整同步」。

### 4.4 核心数据模型与 Zod 不变量

定义在 `packages/contracts/src/manual-revisions.ts`：

```ts
export const MANUAL_REVISION_SCHEMA_VERSION = 1 as const;
export const MANUAL_REVISION_DIRECTORY_NAME = "manual-revisions" as const;
export const MANUAL_REVISION_EXPERIENCE_FILE_NAME = "distilled-experience.md" as const;
export const MANUAL_REVISION_MAX_RECORDS_PER_BOOK = 200;
export const MANUAL_REVISION_CONTEXT_LIMIT = 240;
export const MANUAL_REVISION_REASON_LIMIT = 1_000;
export const MANUAL_REVISION_OVERALL_NOTE_LIMIT = 2_000;
export const MANUAL_REVISION_ANALYSIS_CHAR_BUDGET = 60_000;

export type ManualRevisionChangeKind = "replace" | "insert" | "delete" | "coarse";

export interface ManualRevisionChange {
  id: string;                      // 稳定短 ID（重算 Diff 时匹配保留 reason/included）
  kind: ManualRevisionChangeKind;
  before: string;                  // 改前段落（insert 时为空串）
  after: string;                   // 改后段落（delete 时为空串）
  beforeStart: number;             // 1-based 起始行号（insert 时为 0）
  afterStart: number;              // 1-based 起始行号（delete 时为 0）
  contextBefore: string;           // 紧邻前文未改动上下文（≤ 240 字）
  contextAfter: string;            // 紧邻后文未改动上下文（≤ 240 字）
  reason: string;                  // 作者选填单处修改理由（≤ 1,000 字）
  included: boolean;               // 是否计入偏好分析与精修参考（默认 true）
  possibleNoise: boolean;          // 是否命中疑似空白/单字错别字微调提示
  coarse: boolean;                 // 是否触发超预算粗粒度降级
}

export interface ManualRevisionAnalysisLink {
  sessionId?: string;
  experienceFile: string;          // 固定 "manual-revisions/distilled-experience.md"
  analyzedAt: string;              // ISO 8601
}

export interface ManualRevisionExperienceDocument {
  workspace: string;
  bookId: string;
  fileName: string;                // "manual-revisions/distilled-experience.md"
  exists: boolean;
  content: string;                 // UTF-8 Markdown 文本（可直接查看、编辑、复制）
  updatedAt?: string;              // ISO 8601
}

export interface ManualRevisionStats {
  changeCount: number;
  includedCount: number;
  addedChars: number;
  deletedChars: number;
}

export interface ManualRevisionRecordSummary {
  id: string;                      // mr_<YYYYMMDDTHHMMSS>_<shortId>
  fileName: string;                // manual-revisions/<id>.md
  target: DocumentVersionTarget;   // 100% 复用既有三工作区联合类型
  documentTitle: string;
  documentPath: string[];
  title: string;                   // 1–120 字
  overallNote: string;             // ≤ 2,000 字
  startedAt: string;
  savedAt: string;
  stats: ManualRevisionStats;
  analysisLinks: ManualRevisionAnalysisLink[];
}

export interface ManualRevisionRecord extends ManualRevisionRecordSummary {
  schemaVersion: typeof MANUAL_REVISION_SCHEMA_VERSION;
  beforeSha256: string;
  afterSha256: string;
  changes: ManualRevisionChange[];
  /** 仅原设备存在本地压缩快照时有值；跨端同步后可为 undefined */
  fullTextAvailable: boolean;
  beforeText?: string;
  afterText?: string;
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

**Zod `superRefine` 核心不变量**：
1. `changes.length >= 1`（禁止保存 0 改动空记录）；
2. `kind === "insert"` 时 `before === ""` 且 `after.length > 0`；`kind === "delete"` 时 `after === ""` 且 `before.length > 0`；
3. `stats.changeCount === changes.length` 且 `stats.includedCount === changes.filter(c => c.included).length`；
4. `target` 必须通过可写创作文档边界校验。

### 4.5 精简幂等 IPC 契约（`window.deepwrite.manualRevisions`）

沿用 `document-versions` 的 `Renderer → Preload → Main → Core Utility` 单向转发与串行文件锁模式，共 10 个幂等方法（Core Utility 同时服务 Renderer IPC 与 Pi Runtime 的 `read` / 提案写入）：

| 方法名 | 核心入参 | 返回值 | 幂等与并发语义 |
| --- | --- | --- | --- |
| `getActive` | `{ target }` | `{ current: ActiveManualRevisionSession \| null; otherActiveInBook: Array<{ targetKey, target, documentTitle, startedAt }> }` | 只读查询本机 `.deepwrite/manual-revisions/active.json` |
| `start` | `{ target, documentTitle, baselineText, resetBaseline?: boolean }` | `ActiveManualRevisionSession` | 若已存在且 `resetBaseline !== true` 幂等返回原会话；`resetBaseline: true` 原子重锚基线 |
| `discard` | `{ target }` | `{ discarded: boolean }` | 从本机 `active.json` 移除对应 `targetKey`，不存在时幂等返回 `false` |
| `save` | `{ target, documentTitle, documentPath, title, overallNote, beforeText, afterText, changes }` | `ManualRevisionRecordSummary` | Core 校验非空改动、计算 SHA-256、原子写入 `<book>/manual-revisions/<id>.md`、可选写本机 `.deepwrite/manual-revisions/snapshots/<id>.json.gz`、更新本地 `index-cache.json`、清理 `active.json` |
| `list` | `{ workspace, bookId, targetKey? }` | `ManualRevisionRecordSummary[]` | 校验 `index-cache.json` 与 `manual-revisions/mr_*.md` 目录一致性（忽略 `distilled-experience.md`，有变更自动增量重建），按 `savedAt` 倒序返回摘要 |
| `read` | `{ workspace, bookId, recordId, includeFullText?: boolean }` | `ManualRevisionRecord` | 解析 `<book>/manual-revisions/<recordId>.md`；仅当 `includeFullText: true` 且本机快照存在时附带 `beforeText`/`afterText` |
| `updateMeta` | `{ workspace, bookId, recordId, title?, overallNote?, changesPatch?, appendAnalysisLink? }` | `ManualRevisionRecordSummary` | 原子重写目标 `.md` 文件并刷新 `index-cache.json` |
| `delete` | `{ workspace, bookId, recordId }` | `{ deleted: boolean }` | 删除 `<book>/manual-revisions/<recordId>.md`、同步清理本机快照与缓存，不存在时幂等返回 `false` |
| `readExperience` | `{ workspace, bookId }` | `ManualRevisionExperienceDocument` | 只读读取 `<book>/manual-revisions/distilled-experience.md`；不存在时返回 `{ exists: false, content: "" }` |
| `writeExperience` | `{ workspace, bookId, content }` | `ManualRevisionExperienceDocument` | 经 `O_NOFOLLOW` + 同目录 `.tmp-<uuid>` + `rename` 原子写入 `<book>/manual-revisions/distilled-experience.md`（供共享弹窗「本书沉淀经验」Tab 编辑保存及接受沉淀提案落盘复用） |

---

## 5. 系统内置技能（置顶 + 内置标记 + 双语）与各空间 `read` 工具统一扩展

### 5.1 系统自带内置技能：`/基于修改记录精修正文`

核实 PC 端现有斜杠命令与技能引用链路（`ConversationComposer.vue:493-586`、`utils/composerReferences.ts`、`types/conversation.ts:489`、`utils/shortLibraryReferences.ts`、`utils/longLibraryReferences.ts`、`features/mystery/mysteryAttachments.ts`、`packages/pi-runtime-adapter/src/resolve-attached-skill.ts`），设计完全对齐原生机制的内置技能注册体系：

#### 1. 标识、双语命名与 i18n 规范

在 `packages/contracts/src/builtin-workspace-skills.ts` 建立单一真源，文案同步接入 `apps/desktop/src/renderer/src/i18n/` 与 `apps/desktop/src/localization/message-catalog.ts`（确保 `pnpm lint:i18n` 零违规）：

| 字段 | 中文界面（`zh-CN`） | 英文界面（`en-US`） | 说明 |
| --- | --- | --- | --- |
| **稳定 ID** | `builtin:refine-manuscript-from-manual-revisions` | `builtin:refine-manuscript-from-manual-revisions` | 跨语言、跨版本不变 |
| **斜杠展示名与插入命令** | `/基于修改记录精修正文` | `/Refine Manuscript from Revision Records` | 选中后按 `insertComposerReference` 原生规则插入输入框 |
| **「内置」徽标文案** | `内置` | `Built-in` | 100% 对齐现有 `academicLabels.ts`、`agentTeamCatalogList` 与 `skillTreeSelect` 译法 |
| **辅助说明（`detail`）** | `读取本书手搓修改记录与沉淀经验，按你的真实改稿习惯精修当前正文` | `Read this book's manual revision records & distilled experience to refine the manuscript in your style` | 展示在菜单项第二行 `.composer-reference-copy small` |
| **搜索别名（`searchAliases`）** | `["手搓", "修改记录", "精修", "润色", "manual", "revision", "refine"]` | `["refine", "revision", "manual", "polish", "手搓", "修改记录"]` | 支持简短关键词或中英混输快速定位 |

#### 2. 固定置顶排第 1 位 + 「内置」标记的 UI 与交互规范

- **类型扩展（`apps/desktop/src/renderer/src/types/conversation.ts:489`）**：
  ```ts
  export interface ComposerReferenceOption {
    id: string;
    label: string;
    detail: string;
    teamName?: string;
    /** 系统内置技能：渲染「内置」徽标 */
    isBuiltin?: boolean;
    /** 固定置顶：在斜杠菜单排序与过滤中始终排在第一位 */
    pinned?: boolean;
    /** 搜索别名：支持短词及中英互搜 */
    searchAliases?: readonly string[];
  }
  ```
- **菜单排序与空格匹配修复（`apps/desktop/src/renderer/src/utils/composerReferences.ts`）**：
  1. `composerReferenceGroups()` 匹配 `label`、`detail`、`teamName` 与 `searchAliases`，且始终将 `pinned: true` 的匹配项置于结果数组最前方（索引 `0`）；用户输入 `/` 打开菜单时默认选中索引 `0`，直接按 `Enter` 即可上屏。
  2. **源码核查修复点（`composerReferences.ts:69`）**：当前 `findComposerReferenceMatch` 遇到空白字符时仅对 `#` 团队成员放行，对 `/` 立即终止匹配；但英文内置技能名 `/Refine Manuscript from Revision Records`（以及现有带 ` · ` 的技能标题）本身含空格。需同步扩展 `findComposerReferenceMatch`：当 `trigger === "/"` 且包含空白字符时，只要非开头空格且当前查询仍能匹配任一 `availableSkills` 的 `label` / `searchAliases`，就保持菜单打开，确保英文用户键入 `/Refine Manuscript` 过程中菜单不会中断。
- **全 6 创作空间统一前置注入（零绑定可用）**：
  - 在 `creationSkillReferences`（`shortLibraryReferences.ts`，覆盖 `short` / `script` / `wemedia` / `academic`）、`longSkillReferences`（`longLibraryReferences.ts`，覆盖 `long`）与 `buildMysteryReferenceOptions`（`mysteryAttachments.ts`，覆盖 `mystery`）三个入口中，统一将 `builtinRefineFromRevisionsOption(locale)` **前置放在索引 0**，且不受 `ATTACHED_CONTEXT_MAX_ITEMS` 截断影响。
  - **关键体验保障**：即使作品尚未绑定任何用户技能库，在创作空间输入 `/` 仍展示该置顶内置技能（不再落入空态「当前智能体没有可调用的技能」）。非创作空间（资料库管理 `library`、子智能体编辑 `subagentAuthoring`）不注入。
- **视觉样式（100% 复用 PC 端现有 Token，极简克制）**：
  - `.composer-reference-heading` 仅保留 `/` 触发符、标题 `调用技能`（`Invoke skill`）与 `Esc` 快捷键提示，不堆砌额外解释小字；
  - 菜单列表项仅展示图标 + `option.label` + `<span v-if="option.isBuiltin" class="composer-reference-builtin-badge">{{ t("builtinBadge") }}</span>` + `/` 标识，去掉菜单项下方的冗长副标题，保持单行清爽；
  - `.composer-reference-builtin-badge` 直接复用 `AgentTeamCatalogList.css:251` 的 `.type-badge.builtin-badge` 样式规范：`background: var(--accent-soft); color: var(--accent); font-weight: 600; border-radius: 999px; padding: 1px 6px; font-size: 0.678571rem; line-height: 1.35;`；
  - 若后续存在用户绑定技能，在置顶内置技能下方渲染一条 `1px solid var(--line-soft)` 轻分隔线，保持清晰层级但不打断键盘 `↑`/`↓` 连续导航。

#### 3. 运行时 `load_skill` 注册与内置技能正文 SOP

- **全空间自动挂载**：在构建运行时 `workspaceContext.attachedSkills` 时（并在 `packages/pi-runtime-adapter/src/run-tools.ts` 兜底），对 6 个创作空间统一前置注入该内置技能条目（`id: "builtin:refine-manuscript-from-manual-revisions"`、`title` 按 `promptLocale` 输出中/英文名、`kind: "builtin"`、`aliases` 同时包含中英文名称）。
- **跨语言兼容与工具保底**：
  - `packages/pi-runtime-adapter/src/resolve-attached-skill.ts` 扩展可选 `aliases?: readonly string[]` 参与精确匹配，确保用户切换中/英文界面后，旧会话中出现的 `/基于修改记录精修正文` 或 `/Refine Manuscript from Revision Records` 均能被 `load_skill` 准确命中；
  - `wemedia-agent-tools/index.ts:85` 原本仅在 `attachedSkills?.length > 0` 时挂载 `load_skill`，内置技能注入后 6 个创作空间均稳定拥有 `load_skill`。
- **内置技能正文规范（中/英双语版定义于 `packages/pi-runtime-adapter/src/builtin-workspace-skills.ts`）**：
  1. **先读手搓修改记录与沉淀经验**：调用当前工作区 `read` 工具获取本书 `manual-revisions/` 目录；若存在 `distilled-experience.md` 先读取本书沉淀经验，再读取最近 3–5 条或与目标章节最相关的 `mr_*.md` 修改记录详情（已排除的噪音改动不会返回）。若本书既无沉淀经验也无任何手搓记录，直接说明情况并引导作者先在编辑器工具栏开启「手搓修改记录」保存修改样本，**禁止凭空编造作者偏好**。
  2. **再完整读取目标正文**：确认用户指定要精修的章节/小节/文稿（未指定时默认当前打开的正文文档；若存在歧义先通过 `ask_user_question` 或简洁确认），完整 `read` 目标正文以取得写入凭证。
  3. **归纳精修准则（区分显性理由与对比观察）**：综合沉淀经验与修改记录中的「作者明示理由」及「改前/改后对比规律」，提炼 3–5 条适用于当前正文的精修抓手，在回复正文先简明列出本轮精修依据（引用「本书沉淀经验」或具体记录标题/来源章节，**不向用户主动输出底层文件名或目录路径**）。
  4. **最小侵入式精修并提交审批卡**：调用当前工作区既有 `edit` 工具对目标正文执行精修并产出 `AgentEditProposalCard`。严守事实与情节红线：只改文风、节奏、句式、动作细节与对话表达，不擅自篡改既定人物关系、关键线索、学术引文或事实数据。
  5. **绝不越权改动技能库或团队**：该内置技能只读本书手搓记录与沉淀经验并精修正文，不调用 `library_write`，也不自动改动用户的任何技能库条目或智能体团队配置。
  6. **底层路径对用户无感**：向用户回复精修说明或经验总结时，一律使用「本书沉淀经验」「手搓修改记录」等产品概念名称，不透出 `manual-revisions/`、`distilled-experience.md`、`mr_*.md` 等底层路径；仅当用户在对话中主动追问存储位置时，才告知对应路径。

---

### 5.2 各创作空间智能体 `read` 工具统一扩展

经核查仓库，PC 端 6 个创作空间的 `read` 工具分属 5 处实现。遵循 **Foundational Thinking** 与 **Laziness Protocol**，**不新增独立工具名**，而是以各空间最自然的参数风格统一扩展既有 `read` 工具，并在底层共用同一套 `ManualRevisionReader` 适配层。

#### 1. 6 个创作空间 `read` 工具现状核查与扩展矩阵

| 创作空间 | 真实 `read` 工具源码 | 现有参数形态 | 扩展方式（零破坏性） | 目录查询调用 | 单条记录 / 沉淀经验读取调用 |
| --- | --- | --- | --- | --- | --- |
| **短篇（`short`） & 剧本（`script`）** | `packages/pi-runtime-adapter/src/short-agent-tools/unified-read-tool.ts`<br>参数定义：`tool-parameters.ts` (`WRITING_READ_KINDS`) | `kind` + `id`（必填）+ `document?` + `offset?` + `limit?` + `section_scope?` | `WRITING_READ_KINDS` 增加 **`"manual_revision"`** | `read({ kind: "manual_revision", id: "list" })` | `read({ kind: "manual_revision", id: "experience" \| "latest" \| "mr_...", offset?, limit? })` |
| **长篇（`long`）** | `packages/pi-runtime-adapter/src/long-agent-tools/tool-read.ts`<br>参数：`schemas.ts`、`target.ts` | **无 `kind`**，按稳定 `id` 前缀自动路由 + `document?` + `chapter_id?` + `range?` + `max_chars?` | 沿用长篇前缀路由，新增保留单例 ID **`"manual_revisions"`**、**`"manual_revision_experience"`**、快捷 ID **`"manual_revision_latest"`** 与记录前缀 **`"mr_..."`** | `read({ id: "manual_revisions" })` | `read({ id: "manual_revision_experience" \| "manual_revision_latest" \| "mr_...", range?, max_chars? })` |
| **自媒体（`wemedia`）** | `packages/pi-runtime-adapter/src/wemedia-agent-tools/read.ts` | `kind`: `"workspace" \| "stage"` + `id?` + `offset?` + `limit?` | `kind` 扩展增加 **`"manual_revision"`** | `read({ kind: "manual_revision" })` 或 `id: "list"` | `read({ kind: "manual_revision", id: "experience" \| "latest" \| "mr_...", offset?, limit? })` |
| **学术（`academic`）** | `packages/pi-runtime-adapter/src/academic-agent-tools/read.ts` (`ACADEMIC_READ_KINDS`) | `kind` + `id?` + `document?` + `head?` + `tail?` + `offset?` + `limit?` | `ACADEMIC_READ_KINDS` 增加 **`"manual_revision"`** | `read({ kind: "manual_revision" })` 或 `id: "list"` | `read({ kind: "manual_revision", id: "experience" \| "latest" \| "mr_...", head?, tail?, offset?, limit? })` |
| **剧本杀（`mystery`）** | `packages/pi-runtime-adapter/src/mystery/tools.ts:718-818` | `kind` + `id?` + `role_id?` + `act_id?` + `document?` + `range?` + `max_chars?` + `offset?` + `limit?` | `kind` 枚举扩展增加 **`"manual_revision"`** | `read({ kind: "manual_revision" })` 或 `id: "list"` | `read({ kind: "manual_revision", id: "experience" \| "latest" \| "mr_...", range?, max_chars?, offset?, limit? })` |

> **长篇阶段权限特别说明**：`tool-read.ts:80` 对普通文档校验 `ctx.readableRoots.has(LONG_STAGE_ROOTS[target.stage])`。手搓修改记录与沉淀经验均属于全书共享创作参考，在 `tool-read.ts` 中于 `resolveLongTarget` 之前优先分支处理 `manual_revisions` / `manual_revision_experience` / `manual_revision_latest` / `mr_*`，使任何分工角色的长篇智能体与团队子智能体均可只读访问本书手搓记录与沉淀经验，同时绕过 `fullyReadDocuments` 不产生正文覆盖凭证。

#### 2. 共享运行时适配层与数据链路

```text
各空间 read 工具 (short/script | long | wemedia | academic | mystery)
        │  统一委托
        ▼
packages/pi-runtime-adapter/src/manual-revision-read.ts
  (格式化中英文目录/详情、过滤 included=false 噪音、50,000 字符分段切片、绝不写覆盖凭证)
        │  调用注入的 ManualRevisionReader
        ▼
apps/desktop/src/utilities/agent-entry.ts (Core RPC 通道，同 createWritingReader / longCommandExecutor)
        │  转发 manualRevisions.list / manualRevisions.read / manualRevisions.readExperience
        ▼
apps/desktop/src/utilities/manual-revisions/store.ts
        │  只读解析
        ▼
<projectDirectory>/manual-revisions/{mr_*.md, distilled-experience.md}
```

- **接口契约（`packages/pi-runtime-adapter/src/manual-revision-read.ts`）**：
  ```ts
  export interface ManualRevisionReader {
    list(signal?: AbortSignal): Promise<ManualRevisionRecordSummary[]>;
    read(recordId: string, signal?: AbortSignal): Promise<ManualRevisionRecord | null>;
    readExperience(signal?: AbortSignal): Promise<ManualRevisionExperienceDocument>;
  }
  ```
- **统一输出格式（对模型高信噪比、双语对齐 `promptLocale`）**：
  - **目录返回**：列出当前作品 `manual-revisions/` 下是否已有沉淀经验文件（`distilled-experience.md` 及更新时间/字数），以及按时间倒序排列的手搓修改记录（默认最多返回最近 30 条，附总数），每条包含 `id`、`title`、来源文档、`savedAt`、计入改动数（`includedCount`/`changeCount`）、`overallNote` 摘要、是否已沉淀经验。空目录时返回明确提示，防止模型反复重试。
  - **沉淀经验返回**：直接返回 `<book>/manual-revisions/distilled-experience.md` 的完整 Markdown 经验文本（超长时按工作区分段切片参数切片）；不存在时返回明确空态提示。
  - **单条记录详情返回**：输出记录头信息、作者整体说明，以及所有 `included === true` 的修改块（`[前文上下文]`、`[改前]`、`[改后]`、`[后文上下文]`、`[作者理由]`）；若存在 `included === false` 的已排除改动，末尾仅附 1 行提示「已省略 K 处作者排除的字词微调」，不输出噪音内容。
  - **安全与预算边界**：单次详情/经验返回上限 50,000 字符，超限按对应工作区的 `offset`/`limit` 或 `range`/`max_chars` 切片；始终只读，绝不污染 `fullyRead` / `fullyReadDocuments` 写入凭证；长篇自动参与 `retainedReads` 重复读取去重。
- **团队子智能体与工具轨迹展示**：
  - `packages/pi-runtime-adapter/src/run-tools.ts` 将同一 `ManualRevisionReader` 透传给主智能体与所有创作型子智能体（如精修/润色成员），使其均可按需读取本书修改记录与沉淀经验；
  - `apps/desktop/src/renderer/src/components/conversationToolStatus.ts` 对 `read` 调用参数中的手搓目标渲染面向作者的自然轨迹摘要（如 `读取手搓修改记录（2 条，含沉淀经验）`、`读取本书沉淀经验`、`读取手搓修改记录：第2章 · 匿名寄件人`），**严禁在轨迹摘要中透出底层目录名或文件名**。
- **系统提示词最小增量**：
  - 在 `prompts.ts`、`prompts-long-rules.ts`、`prompts-wemedia.ts`、`prompts-academic.ts`、`mystery/prompts-rules.ts` 的 `read` 工具说明中各补 1 句：支持按需读取本书手搓修改记录与沉淀经验（底层对应 `manual-revisions/` 与 `distilled-experience.md`，仅在参考作者改稿习惯或触发 `/基于修改记录精修正文` 时读取），同时约束智能体在面向用户回复时**不主动透出底层文件路径，仅当用户主动追问存储位置时才告知**。

---

## 6. 双闭环运行机制

### 6.1 闭环 A：`/基于修改记录精修正文` 完整执行链路

1. 作者在前序章节完成手搓精修并保存记录（落盘 `<book>/manual-revisions/mr_*.md`）。
2. 打开第 3 章（或任意待精修正文），在对话输入框键入 `/`：
   - 弹出 `.composer-reference-menu`；
   - 第 1 行固定置顶显示 **`基于修改记录精修正文`** + **`内置`** 徽标（英文界面显示 **`Refine Manuscript from Revision Records`** + **`Built-in`**）；
   - 按 `Enter` 或鼠标点击，输入框插入 `/基于修改记录精修正文 `，作者可直接发送或追加补充要求（如「重点压低开头心理独白」）。
3. 发送后，当前创作空间智能体按如下确定性轨迹执行（完整展示在 `ConversationProcessingTimeline.vue` 折叠块内）：
   - `load_skill`：加载内置技能 `builtin:refine-manuscript-from-manual-revisions`；
   - `read`（目录）：读取本书手搓修改记录目录（如短篇 `read({ kind: "manual_revision", id: "list" })`，长篇 `read({ id: "manual_revisions" })`）；
   - `read`（沉淀经验，如有）：读取 `<book>/manual-revisions/distilled-experience.md`（如短篇 `read({ kind: "manual_revision", id: "experience" })`，长篇 `read({ id: "manual_revision_experience" })`）；
   - `read`（详情）：读取最相关的 1–N 条手搓修改记录详情（仅含 `included: true` 的高信噪比修改块与作者理由）；
   - `read`（正文）：完整读取当前待修正文，获取写入凭证；
   - `edit`：按提炼出的作者真实改稿习惯精修目标正文，生成标准 **`AgentEditProposalCard.vue`** 审批卡片。
4. 智能体回复先简明列出本轮精修依据（映射沉淀经验与每条手搓记录的规律与理由），作者在审批卡片上逐行审阅 Diff，支持在线微调后点「接受」落盘（若此时正文恰处于手搓录制中，照常触发第 3.3 节隔离保护弹窗）。

### 6.2 闭环 B：单书经验沉淀与直接文本查看（去技能化、随书落盘）

当作者积累了 1 条或多条手搓修改记录、希望由 AI 提炼归纳成一份可读可复用的本书改稿经验时：

1. 在保存弹窗点 **`保存并沉淀经验`**（EN：`Save & Distill Experience`），或在历史双栏弹窗勾选 1–N 条记录点 **`发给智能体沉淀经验`**（EN：`Distill Experience with Agent`）/ **`填入对话`**；
2. 自动新开聚焦对话，将勾选记录中的 `included === true` 改动块序列化为标准 `UserPromptAttachment`（`mediaType: "text/plain; source=manual-revision"`，总预算上限 `60,000` 字，不重复塞入万字全文），在 Composer 与消息气泡中复用 `.composer-editor-reference` 与 `.message-attachment-chip` 胶囊；
3. 智能体逐处分析并明确区分「作者明示意图」与「AI 观察推断」，先通过 **`read`** 读取本书既有沉淀经验（底层位于 `manual-revisions/distilled-experience.md`，若尚无则新建草案），再发起增量合并更新提案（生成标准 **`AgentEditProposalCard`**，卡片标题/副标题展示 `本书沉淀经验` / `随书沉淀经验` 且不透出底层文件路径，**绝不调用 `library_write` 写入全局技能库**）；
4. 作者点「接受并保存」后，Core Utility 在底层原子写入 `<projectDirectory>/manual-revisions/distilled-experience.md`（仅底层实现使用，不向用户界面透出；自动随书备份与多端同步），并调用 `manualRevisions.updateMeta({ appendAnalysisLink })` 将关联信息写回源手搓记录的 frontmatter，界面仅给出简洁的「已保存本书沉淀经验」提示；
5. **查看、编辑与自由复用边界（共享单弹窗双 Tab 闭环，不切走右侧正文）**：
   - 作者在提案卡或编辑器工具栏手搓下拉菜单点击 **`查看沉淀经验`**（EN：`View Distilled Experience`）时，打开共享弹窗 `ManualRevisionHistoryDialog.vue` 并自动切换至 **`本书沉淀经验`** Tab（`initialTab: "experience"`），支持在弹窗内直接查看、编辑、预览、复制并保存，右侧正文保持不动且不展示底层文件路径；
   - 作者点击 **`查看历史记录`**（EN：`View Revision History`）或录制状态条的 **`历史记录`** 时，打开同一个共享弹窗并自动定位至 **`手搓记录`** Tab（`initialTab: "records"`），并可随时在弹窗顶部切换至「本书沉淀经验」Tab 一并维护；
   - **严禁耦合反向改技能/改团队**：界面与流程中不提供「一键反向优化技能」或「一键修改团队成员」入口；若作者希望参考这份经验去调整自己的全局技能库条目或智能体团队提示词，直接复制沉淀经验文本自行操作即可，保持原有技能库与团队机制 100% 干净可控。

### 6.3 盘活现有「修改分析」独立页（二期辅助路径）

在 `apps/desktop/src/renderer/src/extras/revision-analysis/RevisionAnalysisPage.vue` 顶部增加「从本书手搓记录导入」，可直接读取本书手搓修改记录回填分析材料，并在 `RevisionResultPanel.vue` 支持「追加合并到本书沉淀经验」或直接复制文本（底层读写 `<book>/manual-revisions/`，界面文案不透出底层路径）。

---

## 7. 现有能力复用盘点与预计改动文件清单

以下源码路径均已在当前仓库核实存在。

### 7.1 直接复用（不重写）

| 能力领域 | 核实源码路径 | 复用方式 |
| --- | --- | --- |
| 有界 Myers Diff 算法 | `packages/shared/src/bounded-myers-diff.ts` | 段落对齐与句内细粒度 Diff 直接调用 `buildMyersOperations` |
| 跨体裁作品目录与文档定位 | `apps/desktop/src/utilities/book-project-resolver.ts`、`packages/contracts/src/document-versions.ts` | 跨 6 体裁解析 `<projectDirectory>` 与 `DocumentVersionTarget` |
| 随书独立子目录安全范式 | `apps/desktop/src/utilities/book-identity/io.ts`、`apps/desktop/src/utilities/book-images/store.ts`、`copy.ts` | 复用 `O_NOFOLLOW`、防符号链接、原子写入与作品复制拷贝范式 |
| 多端同步与本地备份通道 | `apps/desktop/src/utilities/local-backup/inventory.ts`、`device-sync-files.ts`、`packages/contracts/src/device-sync/value.ts` | `manual-revisions/*.md` 原生满足 `safeSyncFile` 与本地备份扫描规则 |
| 斜杠 `/` 技能菜单与徽标样式 | `apps/desktop/src/renderer/src/components/ConversationComposer.vue`、`styles.css:2011-2209`、`AgentTeamCatalogList.css:251` | 复用 `.composer-reference-menu` 与 `.type-badge.builtin-badge` 样式体系 |
| 按需技能加载机制 | `packages/pi-runtime-adapter/src/resolve-attached-skill.ts`、各空间 `load_skill` | 扩展别名匹配，复用于内置技能按需加载 |
| 编辑器工具栏、36px 状态条与双栏弹窗 | `EditorTextTools.vue`、`EditorAiQuickPromptPopover.vue`、`AcademicReferenceCardBar.vue`、`DocumentVersionDialog.vue` | 100% 沿用既有 PC 端控件与设计 Token |
| 对话附件胶囊、执行轨迹与审批卡片 | `ConversationComposer.vue`、`ConversationProcessingTimeline.vue`、`AgentEditProposalCard.vue` | 零新造消息协议与审批流，沉淀经验更新直接复用同一套 Diff 审批卡片落盘至 `<book>/manual-revisions/distilled-experience.md`，不改动 `library_write` |

### 7.2 预计修改的现有文件清单

| 层级 | 核实文件路径 | 改动要点 |
| --- | --- | --- |
| **Contracts** | `packages/contracts/src/editor-toolbar.ts`、`renderer-primitives.ts`、`preload-api.ts` | 注册 `manualEdit` 按钮开关、`window.deepwrite.manualRevisions` API 与内置技能契约导出 |
| **Core Utility（存储与兼容）** | `apps/desktop/src/utilities/core-entry.ts`、`apps/desktop/src/extras/cloud-backup/catalog-reader.ts`、`folder-catalog-store.ts`、`long-project-store/lifecycle.ts`、`mystery-store/project-store.ts` | 挂载 `manualRevisions` 命令路由（含 `readExperience`/`writeExperience`）；云备份排除 `.deepwrite/manual-revisions`；三套 `duplicateBook` 增加 `copyManualRevisions`（连同 `distilled-experience.md` 一起复制） |
| **Agent Utility & Pi Runtime（`read` 扩展与内置技能）** | `apps/desktop/src/utilities/agent-entry.ts`、`packages/pi-runtime-adapter/src/run-tools.ts`、`resolve-attached-skill.ts`、`short-agent-tools/tool-parameters.ts`、`short-agent-tools/unified-read-tool.ts`、`long-agent-tools/tool-read.ts`、`wemedia-agent-tools/read.ts`、`wemedia-agent-tools/index.ts`、`academic-agent-tools/read.ts`、`mystery/tools.ts`、`prompts*.ts` | 注入 `ManualRevisionReader`（支持目录、单条记录与 `distilled-experience.md`）与内置精修技能；统一扩展 6 空间 `read` 工具与双语 `load_skill` 别名匹配；各空间提示词补 1 句按需读取说明；**零改动全局技能库 `library_*` 工具** |
| **Main & Preload** | `apps/desktop/src/main/index.ts`、`apps/desktop/src/preload/index.ts` | 注册 `manual-revision-commands` IPC 与暴露 `manualRevisions` API |
| **Renderer（斜杠内置技能与对话）** | `apps/desktop/src/renderer/src/types/conversation.ts`、`utils/composerReferences.ts`、`components/ConversationComposer.vue`、`styles.css`、`utils/shortLibraryReferences.ts`、`utils/longLibraryReferences.ts`、`features/mystery/mysteryAttachments.ts`、`utils/libraryAttachments.ts`、`utils/longLibraryAttachments.ts`、`components/conversationToolStatus.ts` | 扩展 `ComposerReferenceOption`（`isBuiltin`/`pinned`/`searchAliases`）、修复 `/` 空格查询匹配、置顶渲染「内置」徽标、全 6 空间注入内置技能及 `read` 轨迹文案 |
| **Renderer（编辑器与并发拦截）** | `EditorTextTools.vue`、`RightEditorPane.vue`、`LongWorkspaceEditor.vue`、`styles/right-editor.css`、`utils/richMarkdown/editor.ts`、`composables/proposal-coordinator/`、`DocumentVersionDialog.vue`、`useShortConversationCoordinator.ts`、`useLongConversationCoordinator.ts` | 接入工具栏单入口、36px 状态条、ProseMirror 2px 左竖线、冲突隔离弹窗与沉淀经验聚焦对话（不切走右侧正文） |
| **Localization** | `apps/desktop/src/localization/message-catalog.ts`、`apps/desktop/src/renderer/src/i18n/` | 补齐手搓交互、内置技能双语名称/描述/「内置」标记及工具轨迹文案，满足 `pnpm lint:i18n` |

### 7.3 预计新增的文件清单

| 层级 | 新增文件路径 | 职责 |
| --- | --- | --- |
| **Shared** | `packages/shared/src/manual-revision-diff.ts`（+ `.test.ts`） | 三层语义 Diff、前后上下文锚定、句内 Diff、噪音标记与 `reason` 稳定保留纯函数 |
| | `packages/shared/src/manual-revision-markdown.ts`（+ `.test.ts`） | `manual-revisions/mr_*.md` YAML Frontmatter + 确定性 Markdown 往返序列化与解析 |
| **Contracts** | `packages/contracts/src/manual-revisions.ts`（+ `.test.ts`） | 数据模型、Zod Schema 不变量与 IPC 契约 |
| | `packages/contracts/src/builtin-workspace-skills.ts` | 系统内置技能单一真源（稳定 ID、双语名称/描述/搜索别名） |
| **Core Utility** | `apps/desktop/src/utilities/manual-revisions/store.ts`、`copy.ts`、`commands.ts`（+ `.test.ts`） | 跨 6 体裁 `<book>/manual-revisions/{mr_*.md, distilled-experience.md}` 与 `.deepwrite/manual-revisions/` 原子读写、索引缓存重建与复制拷贝 |
| **Pi Runtime** | `packages/pi-runtime-adapter/src/builtin-workspace-skills.ts` | 内置技能 `/基于修改记录精修正文` 中英双语 SOP 正文与注入 helper |
| | `packages/pi-runtime-adapter/src/manual-revision-read.ts`（+ `.test.ts`） | 6 空间共享的 `ManualRevisionReader` 格式化（记录目录、单条详情、沉淀经验文本）、噪音过滤与分段切片纯逻辑 |
| **Main & Preload** | `apps/desktop/src/main/ipc/manual-revision-commands.ts`、`apps/desktop/src/preload/manual-revisions-api.ts` | IPC 参数边界校验与 Preload 桥接 |
| **Renderer** | `apps/desktop/src/renderer/src/composables/useManualRevisionSession.ts` | 状态机、800ms 防抖计算、冲突拦截与送入对话编排 |
| | `apps/desktop/src/renderer/src/utils/manualRevisionPrompt.ts` | 结构化 Markdown 附件序列化、预算校验与默认沉淀经验分析指令组装 |
| | `apps/desktop/src/renderer/src/components/EditorManualEditButton.vue` | 工具栏唯一常驻入口与紧凑 Popover |
| | `apps/desktop/src/renderer/src/components/EditorManualEditBar.vue` | 录制期 36px 单行状态条 |
| | `apps/desktop/src/renderer/src/components/ManualRevisionSaveDialog.vue` | 保存确认弹窗 |
| | `apps/desktop/src/renderer/src/components/ManualRevisionHistoryDialog.vue` | 共享双标签模态弹窗（支持 `initialTab: "records" \| "experience"` 参数，统一承接「查看历史记录」与「查看沉淀经验」入口，内置「手搓记录」双栏与「本书沉淀经验」查看/编辑/预览/复制/保存视图） |
| | `apps/desktop/src/renderer/src/components/ManualRevisionConflictDialog.vue` | AI 写入/回退/排版二选一拦截确认弹窗 |

---

## 8. 分期实施计划、关键取舍与待决问题

### 8.1 分期实施计划（按可验证单元交付）

| 阶段 | 里程碑 | 核心交付 | 验证手段 |
| --- | --- | --- | --- |
| **一期（核心双闭环 MVP）** | **M1 地基算法与随书独立存储** | `manual-revision-diff.ts`、`manual-revision-markdown.ts`、`manual-revisions.ts`、`ManualRevisionStore`（`<book>/manual-revisions/*.md` + 本机 `active.json`/`index-cache.json`）、`copyManualRevisions`、云备份排除 `.deepwrite/manual-revisions` | Vitest 覆盖 Diff、Markdown 往返解析、本地备份/云备份/多端同步 `safeSyncFile`/作品复制兼容，`pnpm verify:fast` |
| | **M2 编辑器录制与冲突隔离** | 工具栏单入口 + Popover、36px 状态条、ProseMirror 2px 左竖线、800ms 防抖、AI 写入/版本回退/一键排版拦截 | `pnpm -s dwtest` 在隔离实例验证双视图编辑、切文档挂起恢复、AI 接受冲突弹窗 |
| | **M3 内置技能 + 全空间 `read` 扩展（闭环 A）** | 置顶带「内置」标记的双语 `/` 技能（`/基于修改记录精修正文` / `/Refine Manuscript from Revision Records`）、`composerReferences.ts` 空格查询兼容、6 空间 `read` 工具统一扩展与 `ManualRevisionReader` | Vitest 覆盖 6 空间 `read` 工具单测 + `resolveAttachedSkill` 双语别名测试；`dwtest` 端到端验收 `/` 置顶选择、中英切换与调用 `read` + `edit` 精修正文 |
| | **M4 保存、历史与单书沉淀经验闭环（闭环 B）** | 保存确认弹窗、共享双标签弹窗（`ManualRevisionHistoryDialog`，支持按「查看历史记录 / 查看沉淀经验」入口自动切换「手搓记录 / 本书沉淀经验」Tab，不切走右侧正文）、聚焦新对话 + 手搓附件胶囊 + 增量更新 `<book>/manual-revisions/distilled-experience.md` 审批卡 + `analysisLinks` 写回 `.md` frontmatter | `dwtest` 完整跑通录制 → 保存 → 历史多选 → 沉淀经验 → 提案接受落盘 → 双入口自动切 Tab 与编辑保存全链路并留证 |
| **二期（深化打通）** | **M5 存量打通与分享隐私开关** | 1. `RevisionAnalysisPage` 支持导入 `manual-revisions/` 与追加更新本书 `distilled-experience.md`；2. 单书 `.dwbook` 分享导出增加是否携带手搓记录与沉淀经验的隐私勾选项 | 单测 + `dwtest` 端到端验收 |

### 8.2 关键设计取舍汇总

| 议题 | 采用方案 | 备选方案 | 取舍依据 |
| --- | --- | --- | --- |
| 持久化位置与格式 | 已保存记录存 `<book>/manual-revisions/mr_*.md`，本书沉淀经验存 `<book>/manual-revisions/distilled-experience.md`（均为纯 UTF-8 Markdown）；本机录制中基线与缓存留 `.deepwrite/manual-revisions/` | 写入全局技能库条目或塞进 `.deepwrite/*.json.gz` | 随书落盘不破坏原有全局技能库机制；单书 Markdown 原生通过 `safeSyncFile`（旧端不报错）、自动随书备份与多端同步、人类与模型皆可直接阅读 |
| 内置技能机制 | 复用现有 `/` 技能菜单（`pinned` 置顶第 1 位 + `isBuiltin` 徽标 + 中英双语）+ 自动挂载 `load_skill`，不改动全局技能库条目结构 | 新造独立斜杠命令引擎或把内置技能塞入用户技能库 | 与现有 `/` 技能体系同构，零额外入口，用户无绑定技能库也能直接用，且切换语言无缝生效 |
| 智能体读取接口 | 统一扩展 6 空间既有 `read` 工具（共享 `ManualRevisionReader`，同时支持读取 `mr_*.md` 与 `distilled-experience.md`） | 新增独立 `read_manual_revisions` 工具 | 不膨胀模型工具列表与 Schema Token；长篇天然契合前缀路由，其余 5 空间仅增 1 个 `kind` 枚举值，且复用各自切片/去重机制 |
| 改动采集与视觉 | 基线快照 + 800ms 防抖两级语义 Diff + AI 写入隔离；工具栏单图标 + 36px 状态条 + 2px 左竖线 | ProseMirror 逐事务录制 / 满屏红绿删除线 | 兼容预览与源码双视图及父级 `undo`/`redo`；自动抵消反复试错；精修语感纯净 |
| 沉淀经验查看与复用边界 | 取消独立弹窗，与「历史手搓记录」共享同一个双标签模态弹窗（通过 `initialTab` 参数由「查看历史记录 / 查看沉淀经验」两个入口自动切至对应 Tab，弹窗内直接查看、编辑、预览、复制与保存，不切走右侧正文）；不做技能库跳转，不耦合一键反向修改技能/团队 | 维护两套独立弹窗组件、新开整页切走右侧正文编辑区、跳转到全局技能库、或提供一键反向改技能/改团队按钮 | 消除重复弹窗组件与双份编辑态同步成本，双入口自然收敛到同一容器并自动定位目标 Tab，不打断正文编辑心流；同时彻底解耦原有技能库与团队机制，边界清晰无副作用 |
| 界面文案与菜单密度 | 工具栏下拉菜单、斜杠技能菜单及弹窗一律采用单行简洁主名称 + 图标/计数，删除所有多余解释性小字、副标题与提示段落 | 在每个菜单项和弹窗底部堆砌解释性小字与操作说明 | 贴合 DeepWrite PC 端真实原生菜单的克制视觉密度，用户一眼读懂操作，减少界面噪音 |
| 底层文件路径可见性 | 界面各处一律隐藏沉淀经验与手搓记录的底层文件地址、目录名与文件名，做到底层文件对用户完全无感；仅当用户在 AI 对话里主动追问时，AI 才可告知对应位置 | 在弹窗标题栏、历史详情或 Toast 提示中展示 `manual-revisions/*.md` 文件路径胶囊 | 创作者关注的是「改稿记录」与「本书沉淀经验」内容本身而非文件系统细节，隐藏路径可避免心智负担与界面技术噪音 |

### 8.3 待操作者拍板的 3 个细节问题

以下 3 项均已按推荐默认值反映在可交互原型中，评审无异议可直接按默认值排期实施：

1. **英文界面内置技能名称最终措辞**：
   - **推荐默认**：`/Refine Manuscript from Revision Records`（直观对应中文「基于修改记录精修正文」，同时配置 `refine` / `revision` / `manual` 搜索别名，键入 `/refine` 即可一键回车插入）。若希望更短，也可采用 `/Refine from Revision Records`。
2. **复制作品（`duplicateBook`）与 `.dwbook` 公开分享时是否默认携带 `manual-revisions/`**：
   - **推荐默认**：复制作品与本地/云备份、多端同步**默认携带**（真正跟随书籍走）；`.dwbook` 对外分享导出时提供「包含手搓修改记录」开关（个人迁移勾选、发给他人可取消勾选以保护创作过程隐私）。
3. **单作品手搓记录上限（默认 200 条）触顶时如何处理**：
   - **推荐默认**：在接近上限（如 180 条）时弹出轻量提醒，由作者在历史弹窗清理旧记录（不静默删除已同步的随书资产，避免多端同步出现意外删档）。
