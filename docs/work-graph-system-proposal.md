# DeepWrite PC 端「作品可视化图谱系统」正式设计方案

> 日期：2026-12-15 · 状态：正式方案定稿（待评审拍板） · 范围：PC 桌面端（Main / Preload / Renderer / Core Utility / Agent Utility / Pi Runtime）
>
> 前置调研依据：[character-relationship-graph-research.md](./character-relationship-graph-research.md)
>
> 可交互单文件原型：[work-graph-system-prototype.html](./work-graph-system-prototype.html)（零外链单文件，100% 复刻当前 DeepWrite PC 端真实 CSS 变量、三栏布局、对话区、管理弹窗与中英文切换，浏览器直接打开即可操作）

---

## 1. 产品定位、范围边界与设计收敛原则

### 1.1 产品定位

「作品可视化图谱系统（Work Graph System）」是 DeepWrite PC 端面向**长篇（`long`）、短篇（`short`）与剧本（`script`）**三大核心创作体裁的统一可视化结构辅助模块（底层同时兼容剧本杀 `mystery`）。

系统定位为**贴合写作流、独立附加存储、AI 驱动抽取与增量维护的轻量多图谱工作视图**，而非脱离三栏写作区的重型独立白板软件：

1. **统一多图谱体系**：以一套统一的数据契约、画布容器与管理机制，首批原生支持三种高频创作图谱，并为未来自定义网络图预留扩展点：
   - **人物关系图（`character_relation`）**：角色群像、情感/利益/敌对/隶属/信息差多重有向关系、分卷/分集关系演变与 1-hop 焦点子图。
   - **势力/阵营关系图（`faction_relation`）**：宗门、朝堂、家族、部门、利益集团的体量权重与结盟/对立/附庸/暗控网络。
   - **地理/场景空间图（`world_map`）**：长篇呈现疆域、城池、秘境与官道/密道制约；剧本原生适配为**「场景/地理图」**，呈现主场景群落、内/外景（`INT.` / `EXT.`）拍摄场景节点、角色转场动线与出场场次统计。
2. **三体裁完整覆盖、精准求同存异**：长篇、短篇、剧本 100% 共用存储路径（`<projectDirectory>/graphs/`）、渲染画布（`WorkGraphWorkspace`）、智能体工具与管理弹窗架构；仅在数据源提取策略、阶段筛选颗粒度、文案语义（如剧本显示「场景/地理图」）及自动更新触发时机上精准适配各体裁真实创作结构。
3. **独立附加、零侵入主数据**：图谱数据不写回 `deepwrite.json`、`long/index.json` 或任何既有 Markdown 设定/正文文件；实体删除或关闭时图谱平滑降级灰显，绝不阻塞主结构任何编辑操作。
4. **双语一等公民（`zh-CN` / `en-US`）**：所有图谱界面文案、弹窗选项、内置 `/` 快捷技能命令名、技能分组与空态提示均完整接入 `vue-i18n` 与 `apps/desktop/src/localization/`，彻底消除中文硬编码。

### 1.2 四条硬性设计准则与工程原则

本方案严格遵守仓库 `playbooks/proposal.md` 四条硬性准则与 `ccs-mode` 核心工程原则：

| 准则 / 原则 | 本方案的具体落地约束 |
| --- | --- |
| **克制做减法（Subtract Before You Add / Laziness Protocol）** | 常态不在左侧目录底部新增大按钮，不新增顶级强制「图谱」目录节点污染资源树；不在长篇章节正文、短篇小节正文、剧本单集正文（`body` Tab）工具栏添加任何图谱按钮、进度条或完整度徽标。 |
| **公共机制 100% 与现有体系统一** | 作品 `⋯` 菜单沿用 `BookActionMenu.vue`；图谱管理与自动更新配置收口于 `BookManagementDialog.vue`（长篇走 `LongStructureDialog.vue`，短篇与剧本共用 `PlotStructureDialog.vue`）；对话区执行折叠条（「已处理 X秒」/「Processed for Xs」）、提案审批卡片（`AgentEditProposalCard.vue` / `ConversationFileChangeSummary`）与独立浮窗（`FloatingDocumentWindow.vue`）100% 沿用现有体系。 |
| **管理入口统一收口与保护边界明确** | 图谱的新建、重命名、排序、删除、历史回滚与自动更新策略统一收口至「作品 `⋯` → 管理 → 作品图谱」及图谱顶部轻量菜单；明确「附加存储随时可删可重建、弱引用 `sourceRef` 绝不锁死角色/世界观/剧集主结构」的四层边界（UI / Core / Agent Tools / Zod Schema）。 |
| **领域方法论归 AI（Experience First）** | 人物关系提炼（动机/秘密/信息差/控制链）、势力张力分析、地理方位与剧本场景动线聚类由主智能体与后台抽取提示词完成，前端仅保留极简画布直操与按需滑出的轻量检查器，绝不做满屏关系表单。 |
| **地基思维与类型纪律（Foundational Thinking / Model the Domain / Type System Discipline）** | 使用多态联合类型 `NetworkGraphPayload | GeoMapPayload` 统一网络拓扑与空间地图；分离图拓扑、节点手工锁定坐标（`pinned`）、删除黑名单（`suppressedKeys`）与增量水位线（`sourceCursor`），通过 Zod Schema 在边界校验。 |
| **操作幂等与边界纪律（Make Operations Idempotent / Boundary Discipline）** | 自动更新以 `(bookId, graphId, sourceCursorHash)` 幂等去重；无损合并算法严格冻结用户拖拽过的 `pinned` 节点坐标与 `suppressedKeys`，避免反复覆写用户劳动成果。 |

---

## 2. 长篇 / 短篇 / 剧本三体裁深度适配方案

### 2.1 三体裁真实结构基线与数据源映射

基于仓库真实源码核实结果（`FolderCatalogStore` 承载短篇与剧本，`LongProjectStore` 承载长篇），三体裁在统一图谱系统下的数据提取、展示语义与筛选维度对齐如下：

| 适配维度 | 长篇（`long`） | 短篇（`short`） | 剧本（`script`） |
| --- | --- | --- | --- |
| **底层作品存储** | `long/index.json` + `long/characters/` + `long/worldbuilding/` + `long/volumes/` | `deepwrite.json`（`bookType: "short"`）+ `stages/` + 可选 `characters/*.md` | `deepwrite.json`（`bookType: "script"`）+ `stages/` + 可选 `characters/*.md` + `stages/draft/<ep>.body.md` & `.state.md` |
| **人物关系图数据源** | 1. `long/index.json` `characters[]`（天然带 4 类分组与 `aliases` 消歧）<br>2. 每角色 `relationships.md`<br>3. 章节账本 `relationship` 记录与正文 | 1. 文本样式：`stages/character_design.md`<br>2. 条目样式：`characters/<itemId>.md`<br>3. 剧情细化/正文小节 `.body.md` 与 `.state.md` | 1. 文本样式或条目样式角色卡（与短篇同构）<br>2. 各集 `stages/draft/<ep>.state.md`（**含该集人物关系、已知/隐瞒信息差与未解决冲突**）<br>3. 各集 `body.md` 同场对白角色共现 |
| **势力/阵营图数据源** | 1. `worldbuilding/world_factions` 分类与条目<br>2. 人物归属与正文势力冲突 | `stages/worldbuilding.md`（若启用）及剧情设计/正文中的组织与家族（按需生成，不强迫） | `stages/worldbuilding.md`（若启用）及权谋/悬疑/商战剧本中的阵营、家族、部门、利益集团与内鬼链路 |
| **地理/场景图定位与显示名** | **中文**：`地理图`<br>**英文**：`World Map`<br>源于 `worldbuilding/world_geography` 与正文方位词（疆域 / 城池 / 宗门 / 秘境 / 官道 / 密道） | **中文**：`地理/场景图`<br>**英文**：`World / Scene Map`<br>源于世界观与正文关键地点（适合悬疑案发空间、奇幻/科幻短篇格局） | **中文**：`场景/地理图`<br>**英文**：`Scene / Location Map`<br>原生支持现代/悬疑/古装剧的**主场景群落 + 内/外景（`INT.` / `EXT.`）拍摄场景 + 角色转场动线 + 出场场次统计** |
| **时间/阶段演变筛选器** | 按 **分卷（Volume）** 筛选关系与势力变化（如「全书 / 第一卷 / 第二卷」） | 按 **全书 / 阶段标签** 或关系极性筛选 | 按 **分集（Episode）** 筛选关系/信息差演变与场景出现范围（如「全剧 / 第 1 集 … 第 4 集」），场景图额外支持按 **内景（INT.）/ 外景（EXT.）** 过滤 |
| **正文编辑区纯净保护** | 章节正文编辑页**不显示**「图谱」Tab，不叠加任何图谱浮条 | 正文小节「正文（`body`）」Tab **不显示**「图谱」Tab | 单集「正文（`body`）」Tab **严格保持纯净无图谱按钮**；仅在「状态（`character-state`）」Tab 允许原地切换按当前集筛选的人物关系图 |

### 2.2 剧本专属：零 Token 场次头与角色共现预解析器

经核实，当前 PC 端剧本并无独立 `scenes/` 目录，分场（Scene）均按 `SCRIPT_SCREENPLAY_FORMAT_REQUIREMENTS`（`packages/contracts/src/script-agent-settings.ts:22-29`）内嵌于各集 `stages/draft/<episodeId>.body.md` 中，且 `packages/pi-runtime-adapter/src/short-agent-tools/draft-feedback.ts:66-83` 已有验证过的场次头正则。

因此新增纯函数模块 `packages/shared/src/script-scene-parser.ts`，在剧本生成或更新图谱前零 Token 本地执行：

1. **场次头提取**：匹配 `^\s*(\d+)[.．、]\s*(内景|外景|内外景|INT\.|EXT\.|INT\.\/EXT\.)\s*(.+?)\s*[-–—]\s*(.+)$`，自动归一为：
   - 场景名（`locationLabel`）
   - 内/外景类别（`interior` / `exterior` / `set_hub`）
   - 出现剧集列表（`episodes[]`）与累计场次数（`sceneCount`）
   - 相邻场次的自然转场边候选（`adjacentTransitions`）
2. **角色同场共现统计**：在两相邻场次头之间扫描对白角色行，输出「同场共现角色对 + 共现场次频次」紧凑摘要，连同各集 `.state.md` 注入 AI 上下文。
3. **收益**：将剧本图谱生成的输入 Token 降低约 50% 以上，确保场景节点与真实剧集场次 100% 对齐，不漏场、不幻觉编造未出场地点。

---

## 3. 统一入口、图模式切换与管理收口交互设计

### 3.1 入口全景收口矩阵（三体裁逐项对齐）

所有入口严格复用现有组件，不新增常驻侧栏底部按钮，不破坏左树「每行最多 1 个 Hover 操作图标」的视觉纪律：

| 入口层级 | 长篇（`long`） | 短篇（`short`） | 剧本（`script`） | 点击后行为 |
| --- | --- | --- | --- | --- |
| **1. 作品级 `⋯` 菜单**<br>（`BookActionMenu.vue`） | 置顶 / **作品图谱** / 管理 / 复制 / 绑定 / 导出 / 移除 / 删除 | **完全一致** | **完全一致** | 在右侧区打开本书统一图谱工作视图（记忆上次打开的图谱；首次默认打开人物关系图） |
| **2. 左侧树节点 Hover `⋯` 菜单**<br>（`TreeNodeItem.vue`） | • **人物根 / 人物概览** → `查看人物关系图`<br>• **具体人物节点** → 原菜单追加 `在关系图中定位`<br>• **世界观 · 势力** → `查看势力关系图`<br>• **世界观 · 地理** → `查看地理图` | • **人物（文本模式）** → `查看人物关系图`、`查看作品图谱`<br>• **人物目录（条目模式）** → Hover 统一收口为 `⋯`（含 `新建人物条目` / `查看人物关系图` / `作品图谱`）<br>• **单个人物卡** → 原菜单追加 `在关系图中定位`<br>• **世界观（若启用）** → `查看势力/地理图` | • **人物（文本/条目模式）** 与短篇 100% 同构；单角色卡 `⋯` 追加 `在关系图中定位`（聚焦该角色 1-hop 对手戏子图）<br>• **世界观（若启用）** → `查看势力/场景地理图`<br>• **剧集目录与单集节点**：**不加图谱菜单**，保持新建/排序/删除剧集主路径纯净 | 打开对应图谱；若为「在关系图中定位」，自动切到人物关系图并高亮该角色 1-hop 焦点子图、展开右侧检查器 |
| **3. 右侧编辑区 `.view-tabs` 原地切换**<br>（`RightEditorPane.vue` / `LongWorkspaceEditor.vue`） | 仅以下 4 类文档顶部由 `编辑 \| 预览` 扩展为 **`编辑 \| 预览 \| 图谱`**：<br>1. 人物概览<br>2. 单人物「人物关系」Tab<br>3. 世界观 · 势力<br>4. 世界观 · 地理 | 仅以下文档顶部扩展为 **`编辑 \| 预览 \| 图谱`**：<br>1. 人物（总稿 / 概览 / 单人物卡）<br>2. 世界观（若启用） | 仅以下文档/Tab 顶部扩展为 **`编辑 \| 预览 \| 图谱`**：<br>1. 人物（总稿 / 概览 / 单角色卡）<br>2. 世界观（若启用）<br>3. **单集「状态（`character-state`）」Tab**（自动按当前集筛选）<br>**单集「正文（`body`）」Tab 绝不显示「图谱」标签** | 原地切换为对应图谱（保持左侧树选中项不变），随时点击「编辑 / 预览」秒切回 Markdown 文档 |
| **4. 作品管理弹窗收口**<br>（`BookManagementDialog.vue`） | `LongStructureDialog.vue` 左侧 `settings` 分组新增 **「作品图谱」** | `PlotStructureDialog.vue` 左侧 `settings` 分组新增 **「作品图谱」** | 与短篇共用 `PlotStructureDialog.vue` 同一 **「作品图谱」** 分组，触发时机选项自动映射剧本语义 | 统一管理全部图谱（新建 / 重命名 / 排序 / 删除 / 清空忽略名单 / 回滚快照）与配置自动更新策略 |
| **5. 对话输入框 `/` 内置快捷技能** | 见第 7 节双语技能映射 | 见第 7 节双语技能映射 | 见第 7 节双语技能映射 | 触发主智能体调用 `graph_*` 工具并生成提案卡片 |

### 3.2 右侧「文档 ⇄ 图谱」与宽屏协同交互

- **原地切换无跳屏**：用户在查看人物设定或剧本集末状态时，点击 `.view-tabs` 中的「图谱（`Graph`）」，右侧内容区无缝切换为 `WorkGraphWorkspace.vue`；点击「编辑（`Edit`）」或「预览（`Preview`）」即刻回到原文档与原滚动位置。
- **独立图谱查看态**：从作品 `⋯ → 作品图谱` 进入时，右栏展示完整多图谱工作视图，提供「返回文档」按钮及「独立浮窗（复用 `FloatingDocumentWindow.vue`）」按钮，支持作者把图谱弹出成独立大窗，边在主窗口写正文/剧本边实时对照关系网与场景动线。
- **右栏宽度弹性适配**：复用 `WorkspaceShell.vue` 既有可拖拽分隔条（`.pane-resizer`）与图谱顶栏一键「宽视口展开 / 还原」开关，缓解默认 410–650px 宽度下查看大型关系图的局促感。

---

## 4. 多图谱统一画布交互、渲染架构与视觉主题规范

### 4.1 渲染管线与画布引擎选型

遵循调研定论，采用 **自研轻量 Vue 3 SVG 画布壳（`GraphCanvasHost.vue`）+ 纯 TS 确定性布局引擎（`packages/shared/src/work-graph-layout.ts`）**：

- **零第三方重型图库**：不引入 Cytoscape.js、AntV G6、ECharts 或 Leaflet，避免黑盒样式割裂、双引擎维护成本与打包体积膨胀，100% 满足 `pnpm lint:boundary`。
- **原生高分屏中文锐度 + 动态主题零闪烁**：SVG 图元全部绑定 DeepWrite 运行时动态 CSS 变量（`var(--surface-main)`、`var(--surface-raised)`、`var(--surface-muted)`、`var(--theme-line)`、`var(--text-primary)`、`var(--accent)`、`var(--success)`、`var(--warning)`、`var(--danger)`），在 `codex` / `paper` / `ocean` / `eye-care` 四套预设与浅/深双色模式间切换瞬间生效。
- **双图层插件架构**：
  - `NetworkGraphLayer.vue`：承接人物关系图、势力/阵营关系图与自定义网络图。支持分组聚类底框、按重要度分级节点尺寸、多重贝塞尔曲线边（同对节点多条关系自动错开曲率不重叠）、关系极性配色（正向 `success` / 敌对 `danger` / 复杂暗线 `warning` / 中性 `accent`/`text-secondary`）、有向箭头、悬停/选中 1-hop 高亮并淡化无关节点。
  - `GeoMapLayer.vue`：承接长篇地理图与剧本场景/地理图。支持逻辑坐标系（`1600 × 1000`）、多边形疆域/主场景群落区域、地标/内景(`INT.`)/外景(`EXT.`)分级图标与剧本场次频次微标（仅在选中/画布图元内克制展示）、官道/密道/转场动线虚实路径，以及可选叠加作品 `images/` 中的手绘地图或场景平面图底图。

### 4.2 画布核心交互规范

1. **顶部单行精简工具条（36–40px）**：
   - 左侧：**图谱切换下拉框**（快速切换人物关系图 / 势力关系图 / 地理或场景图 / `+ 新建图谱`）。
   - 中部：**`画布 | 列表`** 视图切换分段控件 + **体裁自适应轻筛选器**（长篇按分卷、剧本按分集与内/外景、通用按关系极性/阵营；全部为轻量下拉，不堆砌过滤条）。
   - 右侧：**`增量更新`** 按钮（有待应用自动更新时显示轻量圆点或单行横幅提示）、**布局切换**（聚类力导向 / 焦点径向 / 分层谱系，地理图切换网格/羊皮纸/极简风格）、**适应画布（Fit）**、**缩放（`+` / `-` / 滚轮）** 与 **独立浮窗 / 导出（SVG / PNG / Markdown 摘要）**。
2. **画布直操（Direct Manipulation）**：
   - **平移与缩放**：拖动画布空白处平移；鼠标滚轮以指针为中心缩放（`35% – 220%`）；点击 `Fit` 一键居中适配视口。
   - **拖拽节点与坐标锁定（`pinned`）**：拖拽任意人物/势力/地标/场景节点即自动将 `position.pinned = true`（显示轻微图钉态），800ms 防抖静默保存坐标；后续 AI 增量更新与自动重排**绝对不移动已锁定节点**。用户可随时在检查器或右键菜单解锁单个节点，或在布局菜单点击「解锁并重排全部」。
   - **1-hop 焦点子图**：双击任意节点或点击检查器「仅看关联（1-hop）」，一键隔离查看该节点及其直接相连关系网；点击「显示全部」退出聚焦。
3. **画布 ⇄ 列表双视角互补（`WorkGraphListView.vue`）**：
   - 同一份图谱数据支持秒切「列表视图」：以紧凑结构化表格展示节点清单与关系/路线边表，支持关键词过滤、快速新增/编辑/删除节点与边，兼顾空间拓扑洞察与批量校对效率。
4. **按需滑出轻量检查器（`WorkGraphInspector.vue`）**：
   - 默认收起，保持画布最大视野；点击任意节点、边、区域或路线后从画布右侧平滑滑出（宽 `268px`）。
   - 展示核心摘要、分组/极性/阶段标签、原文依据摘录（`evidence`）、可内联微调的名称/说明/解锁坐标开关，以及最关键的**一键回跳链接**：
     - 人物节点 → 跳转打开对应人物设定卡（长篇 `core-profile.md` / 短篇与剧本 `characters/<id>.md` 或 `character_design.md`）
     - 势力/地理节点 → 跳转打开对应世界观条目
     - 关系边 / 剧本场景节点 → 跳转打开对应章节、小节或出场剧集（如「跳转至 第 3 集 · 正文」或「跳转至 第 3 集 · 状态」）

---

## 5. 独立附加存储、契约模型与导出/同步隔离设计

### 5.1 磁盘目录结构（三体裁 100% 同构）

```text
<projectDirectory>/
  deepwrite.json                      # 短篇/剧本既有主清单（零改动）
  long/index.json                     # 长篇既有主索引（零改动）
  graphs/                             # 新增：独立附加图谱目录（三体裁目录结构完全一致）
    index.json                        # 图谱清单 + 自动更新策略（刻意不存 bookId，备份 keep_both 零重映射）
    graph_<shortId>.json              # 单张图谱文档（多态 Payload + sourceCursor + suppressedKeys + pendingPatch）
  .deepwrite/
    graph-history/                    # 新增：纯本地回滚快照（上限 30 份/图，不入同步与分享包）
      <graphId>/snap_<seq>.json.gz
```

### 5.2 跨通道隔离与兼容矩阵

| 系统通道 | 现有真实行为（已核实） | 本方案处理规则与改动点 |
| --- | --- | --- |
| **发布导出（DOCX / TXT / EPUB / MD / 复制）** | 长篇走 `long-manuscript-export.ts`，短篇/剧本走 `short-manuscript-export.ts`，仅拼接正文稿 | **天然 100% 隔离**：`graphs/*.json` 绝不混入对外交付的成稿与剧本；导图走图谱内显式「导出 SVG / PNG / Markdown 关系摘要」。 |
| **本地全量备份 & 云备份** | 走 `collectSafeProjectFiles`，自动纳入非点号目录文件 | **自动纳入备份与恢复**；由于 `graphs/*.json` 不在文件内冗余存储 `bookId`，冲突策略 `keep_both` 重命名作品 ID 时图谱零需改写即可合法加载。 |
| **迁移分享（Book Share）** | `book-share/archive.ts` 打包作品可见文件，跳过 `.deepwrite/` | **自动随作品打包分享与导入**，同时自动排除 `.deepwrite/graph-history/` 本地快照避免包体膨胀。 |
| **双端同步（Device Sync）** | `packages/contracts/src/device-sync/value.ts` 中 `safeSyncFile` 白名单校验 | 在 `safeSyncFile` 追加 1 条白名单正则 `/^graphs\/[a-zA-Z0-9_-]+\.json$/`，长篇、短篇与剧本三体裁同时原生接入双端同步；`.deepwrite/graph-history/` 留在本地不同步。 |
| **作品复制（Duplicate）** | `folder-catalog-store.ts:5072-5080` 与 `long-project-store/lifecycle.ts` 采用显式槽位复制 | 同步补充 `copyWorkGraphs(sourceDir, targetDir)`，复制作品时完整拷贝 `graphs/*.json`（不复制本地历史快照）。 |
| **存储位置迁移** | `storage-migration-files.ts` 整目录迁移 | 零改造原样迁移。 |

### 5.3 核心契约与保护边界（`packages/contracts/src/work-graphs.ts`）

核心 Schema 延续调研文档第 4.4 节的多态定义并补充双语技能标识与四层保护边界：

```ts
export const WORK_GRAPH_SCHEMA_VERSION = 1 as const;

export type WorkGraphKind =
  | "character_relation"
  | "faction_relation"
  | "world_map"
  | "custom_network";

export type WorkGraphAutoUpdateTrigger =
  | "manual"
  | "on_continuity_settled" // 长篇：每章提交账本后；剧本：每写完一集并更新状态后
  | "on_unit_written";      // 长篇：每写完一章；短篇：每写完一节；剧本：每写完一集（可选新开场次）

export type WorkGraphAutoUpdateApplyMode = "stage_pending" | "auto_merge";

export interface WorkGraphAutoUpdateSettings {
  trigger: WorkGraphAutoUpdateTrigger;
  applyMode: WorkGraphAutoUpdateApplyMode;
  enabledGraphIds: string[];
  minDraftChars: number;           // 长篇默认 800，短篇/剧本默认 600
  scriptPerSceneTrigger: boolean;  // 仅 script + on_unit_written 生效，默认 false
}
```

**四层安全边界（UI / Core / Agent Tools / Zod Schema）**：

1. **弱引用不锁主数据**：图谱中所有 `sourceRef` 均为单向弱引用。删除/关闭角色卡、世界观条目或剧集时，Core 绝不因图谱存在而阻止删除；图谱加载时检测失效引用，将对应节点标记为 `sourceMissing: true`（温和灰显提示「原设定已移除，可保留或清理」）。
2. **附加存储全量可删可重建**：没有任何强制不可删除的图谱；用户可在「作品管理 → 作品图谱」中删除任意图谱甚至清空整个 `graphs/` 目录，作品主数据零损伤。
3. **原子落盘与快照回滚**：所有图谱写入经 Core Utility `WorkGraphStore` 走 `.tmp + fsync + rename` 原子写盘；每次执行 `applyPatch`（无论对话审批还是后台自动合并）前自动将旧版本压缩存入 `.deepwrite/graph-history/<graphId>/`，支持一键撤销。
4. **渲染进程边界零违规**：渲染层仅通过 `window.deepwrite.workGraphs`（Preload 桥接）调用 Core Utility，绝不触碰文件系统或 Node 模块。

---

## 6. 生成机制、手动更新与可配置按章/节/集自动更新

### 6.1 三条统一生成与手动更新路径

1. **中栏对话 `/` 内置快捷技能（推荐协作流）**：输入 `/` 弹出分组补全列表（顶部分组为「内置图谱技能 / Built-in Graph Skills」，下接作品已绑定技能库）→ 选中技能并可附带范围说明（如「仅前 4 集」「合并沈宅内景」）→ 发送给主智能体 → 智能体调用 `graph_list` / `graph_read` / `graph_propose_patch` → 在对话区以既有 `ConversationFileChangeSummary` + `AgentEditProposalCard` 呈现可读语义差异（如 `+ 新增节点` / `+ 新增关系` / `~ 更新标签`）→ 用户点击「接受」后原子写盘并即时刷新右栏画布（`auto-approve` 模式下自动串行落盘）。
2. **图谱工作视图一键生成 / 增量更新（零命令门槛）**：
   - 空态画布中央呈现克制空态卡片：**「基于本作品生成」**（主按钮）与 **「手动新建节点」**（次按钮）。
   - 非空图谱顶部工具条提供 **「增量更新」**（默认基于 `sourceCursor` 仅读取新增/变动章节、集末状态与设定）及下拉项 **「全量重建」**。
3. **编辑器 AI 快捷指令（`EditorAiQuickPromptPopover`）**：在人物、世界观或剧本集末状态文档中一键触发「从当前文档提取关系/场景到图谱」。

### 6.2 可配置自动更新机制（每写完一章 / 一节 / 一集）

策略配置统一收口在 **「作品 `⋯` → 管理 → 作品图谱」**，默认保守为 `manual`（绝不偷跑用户模型额度），用户可按需一键开启：

| 策略枚举 | 长篇（`long`）文案与挂接信号 | 短篇（`short`）文案与挂接信号 | 剧本（`script`）文案与挂接信号 |
| --- | --- | --- | --- |
| **`manual`**（默认） | **仅手动更新** | **仅手动更新** | **仅手动更新** |
| **`on_continuity_settled`**（长篇 & 剧本推荐） | **每章提交账本后**<br>挂接：`finishChapterCommit` 成功落盘后派发事件 | *短篇无此档（隐藏，避免多余概念）* | **每写完一集并更新状态后**<br>挂接：任意剧集 `stages/draft/<ep>.state.md` 提案采纳，或人工编辑非空保存稳定（60s 防抖 + SHA-256 相对 `sourceCursor` 变化） |
| **`on_unit_written`** | **每写完一章后**<br>挂接：`long.writeChapter` / 写章提案采纳；或手写满足「≥ 800 字 + 切章/空闲 180s + SHA-256 变化」 | **每写完一节后**<br>挂接：小节 AI 写入 `agent.run_drained`；或手写满足「≥ 600 字 + 切节/空闲 180s + SHA-256 变化」 | **每写完一集后**<br>挂接：单集 `body.md` AI 写入采纳且 `agent.run_drained`；或手写满足「≥ 600 字 + 切集/空闲 180s + SHA-256 变化」。<br>**附可选复选框（默认关闭）**：`写完一场（新开场次头）后即增量更新`（经场次正则检测到合规场次净增 + 180s 冷却/累计新增 ≥ 2 场） |

**后台执行、落盘偏好与防打扰铁律**：

1. **绝不挂在 800ms 自动保存热路径**；严格经 `(bookId, graphId, sourceCursorHash)` 幂等校验与单书串行合并队列（连写多章/多集自动合并为 1 次增量抽取）。
2. **后台静默通道**：统一走既有 `runExtrasAgent`（`apps/desktop/src/extras/agents/run-service.ts`，全局并发上限 `MAX_ACTIVE_EXTRAS_RUNS = 3`），**绝不向用户当前写作对话插入消息，绝不抢占编辑器焦点**。
3. **两种落盘偏好**：
   - **`stage_pending`（生成待确认更新，推荐默认）**：补丁写入 `document.pendingPatch`，图谱工具条呈现克制单行提示条（如「第 12 章落账后发现 2 处新增关系 · 查看并应用」），作者随时审阅后一键合并或忽略。
   - **`auto_merge`（静默自动合并）**：自动保存 `.deepwrite/graph-history/` 快照后直接合入画布，支持一键撤销。
4. **无损合并三原则**：`sourceRef` 与 `aliases` 优先匹配防重复建点 → `pinned: true` 坐标绝对冻结 → `suppressedKeys` 黑名单永不复活用户手工删除的边缘角色或过渡场景。

---

## 7. 中英文双语内置 `/` 快捷技能与完整 i18n 规范

> **重点补充约束**：当用户将界面语言切换为英文（`en-US`）时，图谱相关内置技能在 `/` 补全菜单、输入框插入结果、发送意图卡片与提示文案中**必须显示地道英文命令名，严禁硬编码中文**。

### 7.1 关键源码技术约束（为什么英文命令名采用无空格 `kebab-case`）

经核实 `apps/desktop/src/renderer/src/utils/composerReferences.ts:69-82`：

```ts
if (/\s/u.test(query)) {
  // A space normally ends a mention. Keep team names like "Review Team"
  // searchable while the whole query still matches a known name.
  if (value[start] !== "#" || !teamMembers || /^\s/u.test(query)) return null;
  ...
}
```

在现有 `/` 技能引用匹配逻辑中，**任何空白字符都会立即结束 `/` 补全匹配并作为命令与后续参数的分界符**（如 `/generate-character-graph Episodes 1-4`）。因此：

- **中文命令名**：天然无空格，采用直观动宾短语（如 `/生成人物关系图`）。
- **英文命令名**：严格采用简洁、地道、无空格的 `kebab-case`（如 `/generate-character-graph`），既符合 CLI / 编辑器斜杠命令的国际直觉，又能 100% 兼容 `findComposerReferenceMatch` 与 `insertComposerReference` 的空格分词机制，且允许用户在命令后加空格自由补充参数（例如 `/generate-scene-map merge interior rooms`）。

### 7.2 中英文内置技能命令映射规范表

所有内置图谱技能以**稳定逻辑 ID** 注册于共享描述表（`WORK_GRAPH_BUILTIN_SKILLS`），渲染层按当前 `locale`（`zh-CN` / `en-US`）和当前作品体裁（`long` / `short` / `script`）动态解析展示名与说明，绝不把译文持久化进配置或项目文件。

| 稳定技能 ID（`skillId`） | 适用体裁 | 中文界面（`zh-CN`）命令名 | 英文界面（`en-US`）命令名 | 对应图谱类型 | 跨语言搜索别名（`searchAliases`） |
| --- | --- | --- | --- | --- | --- |
| `builtin.work_graph.character` | 长篇 / 短篇 / 剧本 | `/生成人物关系图` | `/generate-character-graph` | `character_relation` | `character`, `relation`, `renwu`, `人物`, `关系`, `角色`, `cast` |
| `builtin.work_graph.faction` | 长篇 / 短篇 / 剧本 | `/生成势力关系图` | `/generate-faction-graph` | `faction_relation` | `faction`, `organization`, `camp`, `shili`, `势力`, `阵营`, `宗门`, `家族` |
| `builtin.work_graph.world_map` | 长篇 / 短篇 | `/生成地理图` | `/generate-world-map` | `world_map` | `map`, `world`, `geography`, `dili`, `地理`, `地图`, `疆域` |
| `builtin.work_graph.scene_map` | **剧本（`script`）** | `/生成场景地理图` | `/generate-scene-map` | `world_map`（剧本语义） | `scene`, `location`, `set`, `map`, `changjing`, `场景`, `地理`, `内景`, `外景` |
| `builtin.work_graph.update` | 长篇 / 短篇 / 剧本 | `/更新作品图谱` | `/update-work-graphs` | 全图/指定图增量更新 | `update`, `sync`, `refresh`, `graph`, `gengxin`, `更新`, `图谱`, `增量` |

> **已有图谱时的动态语义提示**：当目标图谱已存在非空数据时，命令名保持稳定不变（便于肌肉记忆与快捷输入），仅副标题说明动态提示「增量更新已有图谱，保留手动锁定位置 / Incrementally update existing graph while preserving pinned positions」。

### 7.3 `composerReferences.ts` 与 `ConversationComposer.vue` 双语分组扩展设计

1. **数据结构扩展**（`apps/desktop/src/renderer/src/types/conversation.ts`）：
   - 为 `ComposerReferenceOption` 增加可选字段：
     - `groupKey?: "builtin-work-graphs" | "bound-skills" | "team"`
     - `groupLabel?: string`（通过 `computed` 读取 `vue-i18n`，切语言实时刷新，绝不在模块初始化缓存）
     - `builtinSkillId?: WorkGraphBuiltinSkillId`
     - `searchAliases?: readonly string[]`
2. **双语别名检索**（`composerReferenceGroups`）：
   - 过滤时同时匹配 `option.label`、`option.detail`、`option.groupLabel` 与 `option.searchAliases`；例如在英文模式下用户输入 `/map` 或 `/地理` 均能命中 `/generate-world-map`（剧本下命中 `/generate-scene-map`），插入输入框的始终是**当前语言对应的规范英文命令名**。
3. **分组标题展示**（`ConversationComposer.vue`）：
   - 现有 `composerReferenceGroups` 已原生支持分组头且将其排除出键盘 `↑`/`↓` 选中索引；将其从仅 `#` 团队触发扩展至 `/` 技能触发（当存在内置技能与已绑定技能两组时分别渲染分组头）：
     - `zh-CN`：**「内置图谱技能」** / **「已绑定技能」**
     - `en-US`：**「Built-in Graph Skills」** / **「Bound Skills」**
4. **运行时双语命令解析（Pi Runtime 边界纪律）**：
   - 用户发送消息时，若消息首段匹配任意受支持语言的内置图谱命令（如 `/生成人物关系图` 或 `/generate-character-graph`），渲染层在请求 payload 中附加结构化 `builtinSkillHint: { id: "builtin.work_graph.character", graphKind: "character_relation" }`；同时 Pi Runtime 侧保留双语命令正则兜底解析。
   - 如此既保证模型收到清晰的领域意图与目标语言回复约束（英文界面下提案摘要、节点补充说明跟随作品或用户语言），又保证切换界面语言后历史命令依然可识别。

### 7.4 全量 i18n 命名空间与静态门禁（`pnpm lint:i18n`）

严格遵循 `apps/desktop/src/renderer/src/i18n/README.md` 规范：

- 新增资源目录 `apps/desktop/src/renderer/src/i18n/messages/components/workGraphs/{zh-CN,en-US}.ts`，并纳入 `messages.test.ts` 双语键结构与插值参数一致性自动校验。
- **翻译边界清晰**：
  - **必须翻译**：全部 UI 标签、按钮、空态、管理弹窗、自动更新触发文案、筛选器占位、内置 `/` 技能命令名与说明、工具执行状态、待应用更新提示条。
  - **保持原值不翻译**：作品名称、正文内容、用户自定义图谱标题、角色姓名/别名与用户手工编写的关系标签。
- 持续显示的选项与内置技能列表全部通过 `computed` 读取 `t(...)`，确保在设置中切换 `zh-CN ⇄ en-US` 时**无需刷新工作区**即可瞬间完成界面与 `/` 补全列表的全量切换。

核心双语 UI 词表对照示例：

| i18n 语义键（`components.workGraphs.*`） | `zh-CN` | `en-US` |
| --- | --- | --- |
| `menuEntry` | `作品图谱` | `Work Graphs` |
| `viewTabGraph` | `图谱` | `Graph` |
| `modeCanvas` / `modeList` | `画布` / `列表` | `Canvas` / `List` |
| `kindCharacter` | `人物关系图` | `Character Graph` |
| `kindFaction` | `势力关系图` | `Faction Graph` |
| `kindWorldMap` | `地理图` | `World Map` |
| `kindSceneMapScript` | `场景/地理图` | `Scene / Location Map` |
| `locateInGraph` | `在关系图中定位` | `Locate in Graph` |
| `focusOneHop` | `仅看关联 (1-hop)` | `Focus 1-hop` |
| `incrementalUpdate` | `增量更新` | `Incremental Update` |
| `autoUpdateManual` | `仅手动更新` | `Manual only` |
| `autoUpdateLongSettled` | `每章提交账本后` | `After chapter ledger commit` |
| `autoUpdateScriptSettled` | `每写完一集并更新状态后` | `After episode state update` |
| `autoUpdateLongWritten` | `每写完一章后` | `After each chapter is written` |
| `autoUpdateShortWritten` | `每写完一节后` | `After each section is written` |
| `autoUpdateScriptWritten` | `每写完一集后` | `After each episode is written` |
| `autoUpdateScriptPerScene` | `写完一场（新开场次头）后即增量更新` | `Also update after each new scene heading` |
| `applyModeStagePending` | `生成待确认更新（推荐）` | `Stage pending review (Recommended)` |
| `applyModeAutoMerge` | `静默自动合并（保留历史快照）` | `Auto-merge silently (keep snapshot)` |
| `composerBuiltinGroup` | `内置图谱技能` | `Built-in Graph Skills` |
| `composerBoundGroup` | `已绑定技能` | `Bound Skills` |

---

## 8. 现有能力复用盘点与预计改动文件清单

所有路径均已核实真实存在于当前仓库：

### 8.1 直接复用模块

- **三栏布局与浮窗**：`apps/desktop/src/renderer/src/WorkspaceShell.vue`、`apps/desktop/src/renderer/src/components/FloatingDocumentWindow.vue`、`apps/desktop/src/renderer/src/composables/useFloatingDocuments.ts`
- **统一菜单与管理弹窗**：`apps/desktop/src/renderer/src/components/BookActionMenu.vue`、`apps/desktop/src/renderer/src/components/book-management/BookManagementDialog.vue`、`apps/desktop/src/renderer/src/components/PlotStructureDialog.vue`、`apps/desktop/src/renderer/src/components/LongStructureDialog.vue`
- **左树 Hover 菜单与右栏分段切换**：`apps/desktop/src/renderer/src/components/TreeNodeItem.vue`、`apps/desktop/src/renderer/src/components/RightEditorPane.vue`、`apps/desktop/src/renderer/src/components/LongWorkspaceEditor.vue`
- **对话 `/` 补全与审批卡片**：`apps/desktop/src/renderer/src/utils/composerReferences.ts`、`apps/desktop/src/renderer/src/components/ConversationComposer.vue`、`apps/desktop/src/renderer/src/composables/useConversationComposer.ts`、`apps/desktop/src/renderer/src/components/AgentEditProposalCard.vue`
- **后台静默代理与剧本正则**：`apps/desktop/src/extras/agents/run-service.ts`、`packages/pi-runtime-adapter/src/short-agent-tools/draft-feedback.ts`
- **主题变量与细线图标**：`apps/desktop/src/renderer/src/composables/appearanceThemeRuntime.ts`、`apps/desktop/src/renderer/src/components/AppIcon.vue`

### 8.2 预计新增与修改文件清单（实施阶段参考）

| 层次 | 新增文件 | 修改文件 |
| --- | --- | --- |
| **Contracts & Shared** | • `packages/contracts/src/work-graphs.ts`<br>• `packages/shared/src/work-graph-layout.ts`（+ 单测）<br>• `packages/shared/src/work-graph-merge.ts`（+ 单测）<br>• `packages/shared/src/script-scene-parser.ts`（+ 单测） | • `packages/contracts/src/index.ts`、`renderer.ts`<br>• `packages/contracts/src/device-sync/value.ts`（`safeSyncFile` 增加 `graphs/*.json` 白名单） |
| **Main / Preload / Utilities** | • `apps/desktop/src/utilities/work-graphs/{store,commands,history}.ts`<br>• `apps/desktop/src/main/ipc/work-graph-commands.ts`<br>• `apps/desktop/src/preload/work-graphs-api.ts` | • `apps/desktop/src/utilities/core-entry.ts`<br>• `apps/desktop/src/utilities/long-project-store/lifecycle.ts` & `commit-chapter-common.ts`<br>• `apps/desktop/src/utilities/folder-catalog-store.ts`<br>• `apps/desktop/src/main/index.ts`、`apps/desktop/src/preload/index.ts` |
| **Pi Runtime** | • `packages/pi-runtime-adapter/src/work-graph-tools/index.ts`（`graph_list`、`graph_read`、`graph_propose_patch` 及三体裁抽取提示词） | • `packages/pi-runtime-adapter/src/short-agent-tools/index.ts`<br>• `packages/pi-runtime-adapter/src/long-agent-tools/index.ts` |
| **Renderer & i18n** | • `apps/desktop/src/renderer/src/stores/workGraphStore.ts`<br>• `apps/desktop/src/renderer/src/utils/workGraphBuiltinSkills.ts`<br>• `apps/desktop/src/renderer/src/components/work-graphs/{WorkGraphWorkspace,GraphCanvasHost,NetworkGraphLayer,GeoMapLayer,WorkGraphListView,WorkGraphInspector,WorkGraphManagementPanel}.vue`<br>• `apps/desktop/src/renderer/src/i18n/messages/components/workGraphs/{zh-CN,en-US}.ts` | • `apps/desktop/src/renderer/src/components/BookActionMenu.vue`<br>• `apps/desktop/src/renderer/src/components/TreeNodeItem.vue`<br>• `apps/desktop/src/renderer/src/components/RightEditorPane.vue` & `LongWorkspaceEditor.vue`<br>• `apps/desktop/src/renderer/src/components/PlotStructureDialog.vue` & `LongStructureDialog.vue`<br>• `apps/desktop/src/renderer/src/components/ConversationComposer.vue`<br>• `apps/desktop/src/renderer/src/utils/composerReferences.ts` & `composables/useConversationComposer.ts`<br>• `apps/desktop/src/renderer/src/components/AppIcon.vue` |

---

## 9. 分阶段实施范围与验收里程碑

| 阶段 | 范围与核心交付 | 验收标准 |
| --- | --- | --- |
| **一期（核心可用 MVP · 全覆盖长/短/剧本与双语技能）** | 1. 落地独立存储 `graphs/*.json` + 历史快照 `.deepwrite/graph-history/` + 双端同步白名单 + 复制/备份/分享/导出隔离。<br>2. 落地轻量 SVG 画布 `WorkGraphWorkspace`（人物关系图、势力关系图、地理/剧本场景空间图，支持拖拽锁定、缩放平移、1-hop 聚焦、右侧检查器回跳、画布⇄列表切换、SVG/PNG 导出）。<br>3. 打通作品 `⋯`、人物/世界观节点 `⋯`、右侧 `.view-tabs` 原地切换（含剧本集末状态 Tab 切图、正文 Tab 保持纯净）。<br>4. 打通中英文双语 `/` 内置图谱快捷技能 + 剧本零 Token 场次头预解析 + `graph_propose_patch` 提案审批写回 + 手动增量更新。 | 长篇、短篇、剧本均可一键生成与维护三类图谱；中英文切换后 `/` 技能命令与界面同步切换且通过 `pnpm lint:i18n` 与 `pnpm lint:boundary`；拖拽锁定节点在增量更新后位置不丢失。 |
| **二期（自动化更新与深度创作协同）** | 1. 上线收口于「作品管理 → 作品图谱」的可配置自动更新策略（长篇落账/写章、剧本集末状态/写集/可选新场次、短篇写节），基于 `runExtrasAgent` 后台静默抽取 + `stage_pending` / `auto_merge` 双落盘模式与一键回退。<br>2. 完善长篇按分卷、剧本按分集与内/外景筛选演变、独立浮窗（`FloatingDocumentWindow`）大图对照、地理/场景图叠加作品 `images/` 平面图底图。<br>3. 开放自定义网络图（如伏笔因果图、线索图）并平滑兼容剧本杀 `mystery`。 | 连载写章或剧集更新状态后，后台自动无打扰沉淀待确认图谱更新；支持浮窗对照写稿与按集/卷回看关系演变。 |

---

## 10. 方案取舍对比与待拍板问题

### 10.1 关键设计取舍汇总

| 决策维度 | 推荐方案 | 备选方案 | 选用理由 |
| --- | --- | --- | --- |
| **展现形态** | 复用右栏原地「编辑 \| 预览 \| 图谱」切换 + 统一图谱工作视图 + 独立浮窗 | 独立全屏重型白板页 / 纯 Mermaid 静态块 | 融入三栏边聊边看心智，兼顾可拖拽编辑与克制视觉 |
| **渲染与布局引擎** | 自研轻量 SVG 画布 + 纯 TS 确定性布局（后期 >80 节点按需可无痛换 `d3-force`） | 引入 Cytoscape.js / AntV G6 / Leaflet | 零黑盒、高分屏汉字锐利、4 套浅/深 CSS 变量零闪烁、统一关系图与空间图 |
| **英文 `/` 技能命令名** | 无空格 `kebab-case`（如 `/generate-character-graph`、`/generate-scene-map`）+ 双语别名检索 | 带空格英文短语（如 `/Generate character graph`） | 严格契合 `composerReferences.ts:69` 空格分词边界，支持命令后加空格写参数 |
| **附加存储位置** | 作品根 `graphs/*.json`（不含 `bookId`）+ `.deepwrite/graph-history/` | 放 `.deepwrite/graphs/` 或塞入 `deepwrite.json` | 零侵入主清单、天然纳入备份/分享/同步且与发布导出隔离、冲突重映射零成本 |

### 10.2 待拍板确认清单（已给出推荐默认值）

| 编号 | 待拍板点 | 推荐默认结论 | 备选方向 |
| --- | --- | --- | --- |
| **Q1** | 短篇与剧本条目模式下，左树「人物」目录节点如何放置图谱入口？ | Hover 统一收口为单个 `⋯` 菜单（内含「新建人物条目」「查看人物关系图」「作品图谱」），坚持每行最多 1 个图标。 | 保留 `+` 并在旁并排增加 `⋯`（每行 2 个图标）。 |
| **Q2** | 新建作品的自动更新默认策略与默认落盘模式？ | 默认 `manual`（不偷跑用户模型额度）；开启自动更新后默认 `stage_pending`（待确认更新，下次看图一键应用）。 | 长篇/剧本新书默认开启 `on_continuity_settled` + `stage_pending`。 |
| **Q3** | 剧本选择「每写完一集后」时，是否默认勾选「写完一场（新开场次头）后即增量更新」？ | 默认不勾选（`scriptPerSceneTrigger: false`），作为可选复选框按需开启，避免单集高频写场消耗过多 Token。 | 默认勾选开启。 |
| **Q4** | 英文内置技能命令风格是否采用动词前缀 `kebab-case`（`/generate-character-graph`）？ | 推荐动词前缀 `/generate-character-graph`、`/generate-faction-graph`、`/generate-world-map`、`/generate-scene-map`、`/update-work-graphs`，与中文 `/生成人物关系图` 动作语义 1:1 对应。 | 采用极短名词命令（`/character-graph`、`/faction-graph`、`/world-map`、`/scene-map`）。 |
