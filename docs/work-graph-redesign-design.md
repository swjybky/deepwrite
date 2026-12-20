# 作品图谱改版设计

> 状态：方案评审稿，未改业务代码。
> 交互原型：[work-graph-redesign-prototype.html](work-graph-redesign-prototype.html)（单文件，浏览器直接打开）。
> 原型样式来源：从 DeepWrite 2.0.5 隔离测试实例的运行窗口原样导出 `document.styleSheets` 全量规则与真实 DOM 骨架，只替换图谱区与对话消息。
> 标注约定：**【已确认】** 已对照当前源码或实机；**【设计】** 本方案新增；**【待定】** 等操作者拍板。

---

## 0. 目标与结论

图谱页只用来看和手动编辑。所有 AI 操作（生成、增量更新、全量重建）都发到智能体对话，在对话里跑、在对话里审。

| 编号 | 问题 | 结论 |
| --- | --- | --- |
| G1 | 「⋯」看不见 | 删掉 36px 原生下拉框。AI 操作收进「智能体更新」菜单，导出与图谱管理收进「⋯」图标菜单，菜单沿用目录树 `⋯` 菜单样式 |
| G2 | 工具栏挤、看不清、「返回文档」难看 | 图谱区改用长篇编辑区同一套两行结构：上行图谱切换标签，下行视图切换加 27px 图标按钮。返回改为右上角关闭图标 |
| G3 | 没有全屏 | 新增全屏按钮，收起左栏，图谱占满对话栏以外的区域，Esc 退出。删掉「↔ 宽视口」 |
| G4 | 增量更新和审核不在对话里 | 增量更新、全量重建、空图谱生成全部改为向对话发送内置技能指令。删掉图谱页「待确认更新」横条和「应用/忽略」 |
| G5 | 图谱提案卡片和审核卡片不一样 | 图谱提案卡片改用 `AgentEditProposalCard` 的卡片结构与全局样式，变更明细复用 `LongProposalChangeDetails` |

![改前：真实界面](images/work-graph-redesign/0-before.png)

改前（实机截图）。工具栏横向溢出且隐藏滚动条，「适应画布」之后的缩放、宽视口、浮窗、导出都看不到；「⋯」只剩一个下拉箭头。

---

## 1. 现状核对【已确认】

### 1.1 工具栏

`apps/desktop/src/renderer/src/components/work-graphs/WorkGraphWorkspace.vue` 的 `.graph-toolbar` 一行放了 15 个控件：返回文档、图谱选择、画布/列表、阶段、关系极性、分组、增量更新、`⋯`（全量重建）、布局、适应画布、缩小、百分比、放大、宽视口、浮窗、导出。

- 所有下拉都是原生 `<select>`，同一种灰底，分不出导航、筛选和操作。
- `.graph-toolbar` 设了 `overflow-x: auto` 并隐藏滚动条，在 512px 宽的右栏里后半截直接不可见，也没有可滚动的提示。
- `⋯` 是 `select.compact { width: 36px }`，macOS 原生下拉箭头把「⋯」字符挤没了，里面只有「全量重建」一项。
- 图谱区不是长篇编辑区那套 `editor-file-tabs-bar` 加 `editor-toolbar` 的结构，违反 `DESIGN.md`「右侧编辑区以长篇编辑区为视觉基准」的约束。

### 1.2 AI 操作的两条路径

| 入口 | 走向 | 结果怎么审 |
| --- | --- | --- |
| 工具栏「增量更新」、空图谱「基于本作品生成」、管理面板「立即增量更新」 | `store.triggerManualUpdate` 调 `workGraphs.triggerAutoUpdate`，主进程 `WorkGraphAutoUpdateCoordinator` 用 `BackgroundGraphRuns` 起一次 extras 运行，**不进对话** | `applyMode` 为 `stage_pending` 时写入 `document.pendingPatch`，在图谱页顶部横条点「应用/忽略」；为 `auto_merge` 时静默合并 |
| 每章或每集写完后的自动更新 | 同上，由 `signals.ts` 触发 | 同上 |
| `⋯` →「全量重建」 | 经 `graphRebuildKey` 向对话发送 `/生成人物关系图 …` 技能指令 | 对话里出 `GraphApprovalCard`，接受或拒绝 |

同一件事两套审法，后台那条用户看不到过程。

### 1.3 图谱提案卡片

`GraphApprovalCard.vue` 是细边框加一段文字摘要加一行统计，按钮用 `dialog-*-button`。对话里其他提案（`AgentEditProposalCard.vue`）有图标、标题行、状态胶囊、`+/−` 统计、定位按钮、底部状态文案和 `edit-review-button`。两者在同一条对话里并排出现，观感割裂。

---

## 2. 功能与交互设计

### 2.1 图谱区结构【设计】

图谱区的外框直接用长篇编辑区的 `section.long-workspace-editor`（`controls / document / footer` 三行网格），工具栏用同一组全局类。

```
┌ editor-file-tabs-bar ───────────────────────────────────────┐
│ [人物关系图|势力关系图|地理图]  +                              │
├ editor-toolbar ─────────────────────────────────────────────┤
│ [画布|列表] │ 筛选 布局 浮窗 全屏        ✦智能体更新▾  ⋯   ✕ │
├ 画布 ───────────────────────────────────────────────────────┤
│                                                              │
│                                              [− 100% + │ ⛶] │
├ long-editor-footer ─────────────────────────────────────────┤
│ 6 个人物 · 6 条关系                                           │
└──────────────────────────────────────────────────────────────┘
```

旧控件去向：

| 旧控件 | 新位置 | 说明 |
| --- | --- | --- |
| ← 返回文档 | 工具栏最右 `✕`（`icon-button`），Esc 同效 | 对话标题栏的图谱开关按钮保持不变，仍可再次打开 |
| 图谱选择下拉 + 新建 | 上行 `draft-file-tabs` 标签 + `section-tabs-add` | 标题完整显示，不再截断 |
| 画布 / 列表 | `view-tabs`，与「编辑/预览」同款 | |
| 阶段、关系极性、分组、场景类别 | 「筛选」图标菜单，分组小标题加单选勾 | 有筛选时图标右上角亮强调色小点，底栏显示「显示 n / m 条关系」 |
| 布局 / 地图样式 | 「布局」图标菜单 | 地理图下菜单项换成地图样式与底图 |
| 增量更新、`⋯` 全量重建 | 「✦ 智能体更新 ▾」菜单 | 见 2.3 |
| 导出 | `⋯` 菜单 | 与「图谱管理」放一起 |
| 适应画布、缩小、百分比、放大 | 画布右下角浮层 | 不占工具栏 |
| ↔ 宽视口 | 删除 | 由全屏取代 |
| 浮窗 | 保留，图标与正文「悬浮」一致 | |

所有图标按钮都是 `text-tool-button`（27px），菜单统一沿用目录树 `tree-node-action-menu` 的外观。工具栏只剩 1 行。原型实测右栏 395px、410px、460px、512px 下都不换行、不溢出；右栏窄于 450px 时「智能体更新」只留图标（容器查询）。

### 2.2 全屏、浮窗与返回【设计】

- **全屏**：收起左栏（复用 `is-left-collapsed`），右栏宽度取「窗口宽度减去对话栏」，对话栏保留在最小可读宽度。按钮切换为「退出全屏」，Esc 退出。理由是审核全部在对话里，全屏时也要能看到提案。
- **浮窗**：沿用现有 `FloatingWorkGraphWindow`，浮窗里同样是新工具栏，只是不显示全屏和关闭。
- **返回文档**：`✕` 关闭图谱，回到原文档。Esc 依次关闭菜单、退出全屏、关闭图谱。

### 2.3 AI 操作全部走智能体对话【设计】

入口与发送的指令：

| 入口 | 发到对话的内容 | 依据的内置技能 |
| --- | --- | --- |
| 智能体更新 → 增量更新 | `/更新作品图谱 人物关系图` | `builtin.work_graph.update`（已有） |
| 智能体更新 → 全量重建 | `/生成人物关系图 基于全书重新检查「人物关系图」，保留手动编辑与锁定位置。` | `builtin.work_graph.character` 等（已有，现有 `rebuildPrompt`） |
| 空图谱 → 让智能体生成 | `/生成势力关系图` | 对应图谱类型的内置技能 |

流程：

1. 点击入口，指令作为一条用户消息发出，和用户自己在输入框里敲 `/` 技能完全一样。按钮进入「更新中…」并禁用，直到这次运行结束。
2. 对话里出现「正在处理 n秒」折叠条，过程（读图谱、读正文、出补丁）都在折叠条里可展开查看。
3. 运行结束后，提案卡片出现在这条助手消息里，正文给一句总结。
4. 用户在卡片上接受或拒绝。接受后图谱立即更新，新增节点和关系闪烁两次；卡片出现「在图谱中查看」，点击打开图谱并定位到新增内容。

图谱页删掉：「待确认更新」横条、「应用 / 忽略」、增量更新按钮上的 `•` 待确认标记。

边界：

- **智能体正在运行**：入口给出提示「智能体正在运行，请稍候」，不排队。
- **当前对话不是这本书**：沿用现有 `rebuild` 的处理，提示先切换到当前作品。
- **审核期间图谱被手动改了**：接受时带上智能体读到的 `updatedAt`，不一致就把卡片置为「变更冲突」（复用 `is-conflict` 样式），不覆盖手动编辑。现有 `settleGraphApproval` 没有传 `expectedUpdatedAt`，这是要补的。
- **增量的范围**：智能体需要知道「上次更新后哪些章节变了」。给图谱工具桥补一个读取变更来源的方法，复用 `auto-update.ts` 里已有的 `sources()` 和 `graphEvidence()`，返回与后台路径相同的证据片段。补丁被接受时写入新的 `sourceCursor`，下一次增量从这里接着算。

### 2.4 图谱提案卡片【设计】

卡片外形就是 `AgentEditProposalCard` 的 card 变体，用全局类，不再有图谱专属样式：

- 头部：图谱图标（`edit-proposal-icon`）、图谱标题、状态胶囊（待审阅 / 已接受 / 已拒绝 / 变更冲突）、`+新增 −移除` 统计（`edit-proposal-stats`）、一行依据摘要。
- 明细：`LongProposalChangeDetails`，标题「图谱变更」，按「新增人物 / 新增关系 / 修改关系 / 移除关系」分行，移除行用 `is-danger`。
- 底部：`edit-proposal-footer` 状态文案加 `edit-review-button` 的「拒绝 / 接受」。
- 已接受：标题行出现 `approval-target-button`「在图谱中查看」。

![对话里的图谱提案（待审阅）](images/work-graph-redesign/2-proposal-pending.jpg)

![接受后图谱同步更新](images/work-graph-redesign/3-proposal-accepted.jpg)

### 2.5 章节写完后的自动更新【待定】

自动更新现在在后台跑，与「AI 操作都在对话里」冲突。三个方向：

| 方向 | 做法 | 好处 | 代价 |
| --- | --- | --- | --- |
| A（推荐一期） | 先下线后台自动更新，只保留手动入口 | 一套机制，最省 | 失去「写完一章自动更新」 |
| B | 写完一章后自动在对话里发 `/更新作品图谱` | 体验最完整 | 会在用户写作时插进对话，和正在跑的写作智能体抢运行位 |
| C | 后台照跑，结果作为提案卡片插进对话 | 不打断写作 | 卡片出现在用户没发起的对话里，来源不直观，后台路径仍要维护 |

推荐一期按 A 做，管理面板里的「自动更新」设置一起收掉，二期再评估 B。

---

## 3. 数据与协议形状【设计】

```ts
// 不变：对话里的图谱提案仍是 GraphApproval
interface GraphApproval {
  toolCallId: string;
  details: WorkGraphToolDetails; // kind: "work-graph-patch-proposal" | "work-graph-patch-applied"
  graphId?: string;
  state: "waiting" | "saved" | "rejected" | "conflict"; // 新增 conflict
}

// 新增：卡片明细的纯函数，渲染层用
function graphPatchChangeRows(
  patch: WorkGraphPatch,
  before: WorkGraphPayload
): LongProposalChangeRow[];

// 新增：图谱工具桥，增量证据与后台路径同源
interface WorkGraphToolBridge {
  changedSources(graphId: string): Promise<{ evidence: string; sourceCursor: WorkGraphSourceCursor }>;
}

// 接受时补上乐观锁
api.applyPatch({ book, graphId, patch, expectedUpdatedAt });
```

随后续方向 A 一起删除（遵循 Outcome-Oriented Execution，不留兼容中间态）：

- `WorkGraphDocument.pendingPatch`、`workGraphs.discardPendingPatch`、`applyMode`（`stage_pending` / `auto_merge`）。
- 主进程 `WorkGraphAutoUpdateCoordinator`、`BackgroundGraphRuns`、`signals.ts` 的图谱触发，以及 `workGraphs.triggerAutoUpdate`。
- 旧文件里残留的 `pendingPatch` 在读取时丢弃，不迁移成提案（它没有对应的对话）。

---

## 4. 复用盘点与预计改动文件【已确认路径存在】

| 文件 | 改动 |
| --- | --- |
| `apps/desktop/src/renderer/src/components/work-graphs/WorkGraphWorkspace.vue` | 重写工具栏为两行结构；删待确认横条、宽视口；增全屏、筛选/布局/智能体/更多菜单、缩放浮层、底栏 |
| `apps/desktop/src/renderer/src/components/work-graphs/graph.css` | 删除与全局按钮/下拉重复的规则，保留画布相关 |
| `apps/desktop/src/renderer/src/components/work-graphs/GraphApprovalCard.vue` | 改用 `edit-proposal-card` 结构与 `LongProposalChangeDetails`；增冲突态与「在图谱中查看」 |
| `apps/desktop/src/renderer/src/components/work-graphs/FloatingWorkGraphWindow.vue` | 浮窗内隐藏全屏与关闭 |
| `apps/desktop/src/renderer/src/components/work-graphs/WorkGraphManagementPanel.vue` | 删「立即增量更新」和自动更新设置（方向 A） |
| `apps/desktop/src/renderer/src/stores/workGraphStore.ts` | 增 `fullscreen`；删 `wide`、`triggerManualUpdate`、`applyPatch` 的待确认用法、`discardPendingPatch` |
| `apps/desktop/src/renderer/src/composables/agent-conversation/graph-approval.ts` | 接受时传 `expectedUpdatedAt`，冲突置 `conflict` |
| `apps/desktop/src/renderer/src/utils/workGraphView.ts` | 增 `graphPatchChangeRows` 纯函数（配 Vitest） |
| `apps/desktop/src/renderer/src/WorkspaceShell.vue` | 全屏时收左栏；删 `graph-wide` |
| `apps/desktop/src/utilities/work-graphs/agent-bridge.ts` | 增 `changedSources` |
| `apps/desktop/src/main/work-graphs/auto-update.ts` | 抽出 `sources` / `graphEvidence` 供桥复用，其余随方向 A 删除 |
| `apps/desktop/src/main/work-graphs/background.ts`、`signals.ts` | 随方向 A 删除 |
| `packages/contracts/src/work-graphs.ts` | 删 `pendingPatch`、`applyMode`、`discardPendingPatch`、`triggerAutoUpdate` |
| `apps/desktop/src/renderer/src/i18n/messages/components/workGraphs/zh-CN.ts`、`en-US.ts` | 文案增删 |

复用而不新造：`editor-file-tabs-bar`、`draft-file-tabs`、`editor-toolbar`、`view-tabs`、`text-tool-button`、`toolbar-separator`、`icon-button`、`tree-node-action-menu`、`edit-proposal-card` 全套、`LongProposalChangeDetails`、内置技能 `builtin.work_graph.*`。

---

## 5. 原型说明

打开 [work-graph-redesign-prototype.html](work-graph-redesign-prototype.html) 可以操作：

- 智能体更新 → 增量更新 / 全量重建：对话里发指令、显示处理中、出提案卡片。
- 卡片接受 / 拒绝：接受后图谱新增两人三条关系，修改一条，移除一条，新增项闪烁；「在图谱中查看」定位。
- 筛选、布局、`⋯` 导出、全屏、关闭返回文档、对话标题栏图谱开关、画布/列表、三张图谱标签切换（势力关系图为空，可演示「让智能体生成」）、拖拽平移、缩放浮层。

![工具栏与智能体更新菜单](images/work-graph-redesign/1-toolbar-agent-menu.jpg)

![全屏与筛选菜单](images/work-graph-redesign/4-fullscreen-filter.jpg)

![1100px 窗口下工具栏仍为一行](images/work-graph-redesign/5-narrow-1100.jpg)

---

## 6. 分期

- **一期**：G1 到 G5 全部，加方向 A 的后台自动更新下线与数据清理。
- **二期**：评估方向 B（写完一章后在对话里自动发起增量更新）。

## 7. 待决问题

1. 自动更新按方向 A 先下线，可以吗？
2. 「智能体更新」用文字加图标按钮，还是和其他一样只用图标？原型用文字，是因为它是图谱页唯一的 AI 入口，需要一眼认出。
3. 全屏时保留对话栏，还是连对话栏一起盖住？原型保留。
