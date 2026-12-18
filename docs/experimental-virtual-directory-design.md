# 实验性功能：虚拟目录（Virtual Directory）产品与技术落地方案

> 状态：架构重修评审稿（不改业务源码）  
> 适用范围：DeepWrite PC 端（Electron Main + Preload + Renderer + Utility）  
> 标注约定：**【已确认】** 已核对当前仓库源码、Gemini App 实测结论或操作者已拍板定稿；**【设计】** 本方案新增架构与契约；**【待验】** 实现阶段需在目标平台实测验证。

---

## 0. 目标、核心架构定位与收敛原则

### 0.1 核心目标与定位重修

在 DeepWrite PC 端「设置 → 实验性功能」提供「虚拟目录」能力，服务于 **Gemini App（Task 模式）** 及其他支持绑定本机文件夹的 AI 智能体（Claude Cowork、Cursor、Codex、Antigravity 等）。

本方案遵循 **Redesign from First Principles（从第一性原理重设计）**，明确摒弃「把全软件所有作品一股脑投影进一个大目录」的旧模型，收敛为以下两大核心机制：

1. **按单本书籍选择性映射（专注单书、不串书）**
   - 用户在「设置 → 实验性功能 → 虚拟目录」开启总开关并指定根目录（默认 `~/Documents/DeepWrite-Virtual`）后，按需为创作空间里的**每一本书单独开启或停止映射**（既可在设置页统一管理，也可在左侧创作空间书籍的 `⋯` 更多菜单 / 右键菜单一键开启或打开）。
   - 每本开启映射的书在根目录下各自拥有独立、自包含的子文件夹（例如 `~/Documents/DeepWrite-Virtual/雨夜茶馆/`）。
   - Gemini App（Task 模式）每次只挂载**某一本具体书籍的文件夹**，上下文严格聚焦这本书，避免多部作品混杂串书。
2. **单书目录内的双向创作闭环（正向用资源写书 + 反向改资源优化）**
   - 虽然 Gemini 只挂载单书文件夹，但在这一个文件夹内，AI 既能读写本书所有稿件与设定，又能直接访问、使用并修改技能库、素材库、DW 预设、智能体团队及离线操作脚本，无需切目录或触发网络弹窗。
   - **正向写作**：根目录自动生成贴合本书的 `AGENTS.md` 与 `GEMINI.md`，首屏明确标出本书当前已绑定生效的技能、素材、预设与团队路径（`active/` 与 `.agents/skills/`），AI 挂载后立刻按本书规范写作。
   - **反向优化**：AI 写作或复盘时，可直接编辑单书目录内的技能、素材、预设文件，或调用预置离线脚本 `tools/dw.py` 新增条目、调整本书绑定与测试预设；改动实时回写 DeepWrite 本体。若多本书同时开启映射，共享资产变更由中心枢纽做串行化防冲突与多目录扇出广播，保证全目录一致。

### 0.2 三项已定稿产品结论【已确认】

以下 3 项关键行为已由操作者拍板定稿，作为本方案与交互原型的硬约束：

| 编号 | 定稿项 | 已拍板结论 | 落地约束 |
| --- | --- | --- | --- |
| **D1** | **总开关默认态** | 默认**关闭**（`enabled: false`） | 必须由用户在「设置 → 实验性功能 → 虚拟目录」手动开启后才启用映射能力与书籍菜单快捷项；开启总开关也不会自动全量映射所有书，仍由用户逐本选择开启 |
| **D2** | **关闭/停止时本地目录处置** | **仅停止同步监听，保留本地文件夹** | 无论是关闭总开关还是停止单书映射，均只停止文件监听与队列消费并将 `tasks/status.json` 置为 `offline`，绝不自动删除 `<RootDir>` 或任何 `<书名>/` 文件夹，保护 AI 在目录内生成的报告、Excel、临时脚本 |
| **D3** | **直接删除映射文件策略** | **允许直接删除普通章节/条目文件，自动转入 30 天外部回收站** | 同步引擎将普通可删文件的删除同步转为 `TrashStore` 软删除（保留 30 天 + 审计日志），同时强制配备**批量误删熔断保护**（3 秒超过 5 文件即熔断拦截并自愈），并对作品根目录、核心必选框架和只读内置库实施硬保护 |

### 0.3 Gemini App Task 模式实测硬约束【已确认】

| 能力维度 | 实测结论 | 对单书虚拟目录的硬约束 |
| --- | --- | --- |
| **读写与脚本执行** | 支持通过 `bash`、`python3`（预装 `pandas`、`openpyxl`、`python-docx`、`python-pptx`、`pypdf`、`pillow` 及标准库）运行挂载目录内脚本，对目录内文件做批量读写、格式转换与生成 | 每本映射书的目录内均自包含零第三方依赖的 `tools/dw.py`（+ `dw` / `dw.cmd`），AI 可直接用 `python3` 批处理文档并联动 DeepWrite |
| **单目录沙箱隔离** | 脚本默认仅能访问当前挂载目录及 `/tmp`；读写目录外路径（含应用内部库、控制 Socket 或跨目录 symlink）会被沙箱拦截 | **严禁使用指向挂载目录外的符号链接（symlink）**；本书稿件、已绑定资源、其他全局库、说明书、CLI 与通信队列必须全部以真实文件落在 `<RootDir>/<书名>/` 内部 |
| **网络与弹窗分级** | 纯离线本地脚本**静默免确认弹窗**运行；访问网络（含 `http://127.0.0.1:<port>`）会弹出网络授权确认框 | **主联动通道全离线**：每本书内置独立 `tasks/inbox` + `tasks/outbox` 文件队列，CLI 仅做本地文件读写，0 网络弹窗；HTTP MCP 仅作可选补充 |

### 0.4 产品与架构收敛原则

1. **克制做减法（Subtract Before You Add）**：设置页严格复用「设置 → 实验性功能」现有卡片与控件体系；左侧创作空间不新增底部按钮、进度条、完整度徽标或独立侧栏标签，单书快捷操作全部收口到现有 `BookActionMenu.vue`（`⋯` 菜单与右键菜单复用同一菜单项），且仅在总开关开启后显示。
2. **领域分层清晰（Model the Domain）**：单书文件夹内将共享资产严格划分为互斥的 `active/`（本书已绑定生效）与 `library/`（软件内其余未绑定资产），单书内每个条目只有一个可读可写实体路径，兼顾「一眼分清当前生效资源」与「同目录查看、切换绑定、反向优化全部库」两大需求，且不产生单书自冲突。
3. **公共机制零分叉（Laziness Protocol）**：进程内直接复用 `apps/desktop/src/extras/external-control/tool-routes.ts` 的 42 个工具路由（单书作用域裁剪）、`queueExternalOperation`、`TrashStore`、`AuditLog` 与 `externalControl.resource_changed` 广播，不复制第二套写库逻辑或 HTTP 服务。
4. **安全与结构保护四层对齐（Boundary Discipline & Type System Discipline）**：绝不投影任何模型 API Key、登录态、同步密钥或内部数据库；自媒体默认三阶段、学术基座、内置只读库等核心结构在 UI、同步引擎、队列工具、Schema 四层保持一致的不可破坏边界。

---

## 1. 现有 PC 端源码核对与复用盘点【已确认】

下表所有路径均已对照当前仓库核实存在，作为实现阶段真源依据：

| 领域 | 仓库真实文件路径 | 现状能力与本方案复用方式 |
| --- | --- | --- |
| **设置页框架与实验性入口** | `apps/desktop/src/renderer/src/components/SettingsPage.vue`<br>`apps/desktop/src/renderer/src/components/settingsCategories.ts`（`L208-243`） | 末尾 `experimental` 分节含 `antigravity`、`codex`、`claude-code`、`dw-preset`；新增 `virtual-directory` 分类并在 `SettingsPage.vue` 挂载独立面板 |
| **创作空间书籍菜单** | `apps/desktop/src/renderer/src/components/BookActionMenu.vue`<br>`apps/desktop/src/renderer/src/components/TreeNodeItem.vue`<br>`apps/desktop/src/renderer/src/components/LeftSidebar.vue` | 全部 6 种体裁的书籍节点统一走 `BookActionMenu.vue`（置顶、作品图谱、管理、复制、绑定、导出、移除、删除）；在总开关开启时于菜单中部插入「虚拟目录」快捷项，并在书籍行绑定 `@contextmenu.prevent` 打开同一菜单 |
| **PC 端真实样式真源** | `apps/desktop/src/renderer/src/styles.css`<br>`apps/desktop/src/renderer/src/styles/left-nav.css`<br>`apps/desktop/src/renderer/src/components/settings-page.css`<br>`apps/desktop/src/renderer/src/components/local-agent-settings.css`<br>`apps/desktop/src/renderer/src/components/storage-settings.css`<br>`apps/desktop/src/renderer/src/extras/external-control/external-control-settings.css` | 100% 沿用现有 CSS 变量、`--sidebar-surface`、`.settings-card`、`<AgentTeamSwitch>`、`.antigravity-status[data-tone]`、`.storage-paths`、`.tree-node-action-menu` 与 `.workspace-dialog` |
| **作品、库与绑定查询** | `apps/desktop/src/utilities/folder-catalog-store.ts`<br>`apps/desktop/src/utilities/long-project-catalog.ts`<br>`apps/desktop/src/utilities/mystery-store/catalog.ts`<br>`apps/desktop/src/utilities/builtin-libraries/index.ts`<br>`apps/desktop/src/extras/external-control/book-settings-tools.ts` | `book-settings-tools.ts` 已封装跨 6 种体裁的 `getWorkContext`、`updateWorkContext`、`getWorkBindings`、`updateWorkBindings`，可直接获取单书绑定的技能库、素材库与生效智能体团队 |
| **团队与 DW 预设存储** | `apps/desktop/src/main/agent-team-config-store.ts`<br>`apps/desktop/src/utilities/dw-preset/store.ts` | 团队配置与单书团队绑定由 `AgentTeamConfigStore` 托管；DW 预设由 `DwPresetStore` 托管，提供 `parseDwPresetText` 与 `DwPresetSchema` 强校验回写 |
| **映射与回写成熟先例** | `apps/desktop/src/utilities/antigravity-mapping.ts`<br>`apps/desktop/src/utilities/antigravity-writeback.ts` | 直接复用 `inspectMappingPath`（拒 symlink）、`mappedLibraryContent`（技能转 `.agents/skills/<name>/SKILL.md`）、`skillSourceContent`（保留 frontmatter 安全回写）、`materials/INDEX.md` 生成与 `sha256` 基线比对思路 |
| **外部控制 42 工具与回收站** | `apps/desktop/src/extras/external-control/index.ts`<br>`apps/desktop/src/extras/external-control/tool-routes.ts`<br>`apps/desktop/src/extras/external-control/operation-queue.ts`<br>`apps/desktop/src/extras/external-control/trash-store.ts`<br>`apps/desktop/src/extras/external-control/audit-log.ts` | `tool-routes.ts` 实核共 42 个工具（16 只读 + 20 受保护写 + 5 应用/智能体控制 + 1 `restart_app`）；复用 `TrashStore`（`TRASH_RETENTION_DAYS = 30`）、`AuditLog` 与 `externalControl.resource_changed` |
| **目录护栏与敏感边界** | `apps/desktop/src/main/workspace-directory-store.ts`<br>`apps/desktop/src/main/installation-directory-guard.ts`<br>`apps/desktop/src/main/model-config-persistence.ts` | 复用安装目录/符号链接护栏；所有 API Key、OAuth Token、同步密钥留在 `<configurationPath>` / `<userDataPath>`，虚拟目录严格白名单隔离 |

---

## 2. 整体架构与技术取舍

### 2.1 粒度与映射路线对比

| 对比维度 | 旧方案：全软件大目录投影 | 新方案：按单本书籍选择性映射 + 共享资产中心广播（采用） |
| --- | --- | --- |
| **Gemini 挂载对象** | 整个 `DeepWrite-Virtual/`（全部作品混在一起） | 单个书籍目录 `DeepWrite-Virtual/<书名>/` |
| **上下文纯净度** | AI 易扫到其他作品，容易串书、污染上下文与检索结果 | 100% 聚焦当前一本书，根目录 `AGENTS.md` / `GEMINI.md` 直接写清本书目标与绑定资源 |
| **技能/素材/预设可用性** | 全部堆在根目录，AI 分不清哪些是当前书生效的 | 单书目录内互斥分 `active/`（本书生效）与 `library/`（全局其他库），`.agents/skills/` 仅放本书生效技能 |
| **多书同时映射一致性** | 单目录无跨目录同步问题 | 引入 `SharedAssetSyncHub`（中心单点回写 + 多目录扇出广播 + 并发冲突保留） |
| **空间与监听开销** | 书架上百本书全量扫描投影，冷启动慢 | 只投影与监听用户开启的几本在写书籍，开销降低一个数量级 |
| **与 FUSE / Symlink 对比** | 均否决：FUSE 需内核驱动，跨目录 symlink 被 Gemini 沙箱与 DeepWrite `paths-io.ts` 双重拦截 | 100% 普通本地目录与真实文件，零驱动、零越界、全平台开箱即用 |

### 2.2 多书映射与共享资产中心架构【设计】

```mermaid
flowchart LR
  subgraph GeminiA["Gemini App (挂载《沧海纪》)"]
    AIA["AI 会话 A"]
    CLIA["tools/dw.py<br/>(锁定 bookId=long_01)"]
    AIA -->|"正向读写稿件 / 反向优化技能素材预设"| DirA
    AIA -->|"离线调用脚本"| CLIA
  end

  subgraph DirA["<RootDir>/沧海纪/"]
    DocsA["AGENTS.md · GEMINI.md · TOOLS.md"]
    BookA["book/ (本书稿件与设定)"]
    ActA["active/ + .agents/skills/<br/>(本书已绑定生效资源)"]
    LibA["library/ (其他未绑定全局库)"]
    QueueA["tasks/{status,inbox,outbox}"]
    CLIA <-->|"纯本地文件 I/O (0弹窗)"| QueueA
  end

  subgraph DirB["<RootDir>/雨夜茶馆/ (同时映射的另一本书)"]
    BookB["book/"]
    ActB["active/ + .agents/skills/"]
    LibB["library/"]
    QueueB["tasks/{status,inbox,outbox}"]
  end

  subgraph DW["DeepWrite PC 端 (Electron Main + Core Utility)"]
    Watchers["Per-Book Watchers<br/>(单书内容监听 + 批量删除熔断 + 队列监听)"]
    Hub["SharedAssetSyncHub<br/>(共享技能/素材/预设串行回写 + 多目录扇出广播)"]
    Router["ScopedToolRuntime<br/>(复用 42 工具 + 单书作用域隔离 + TrashStore 30天)"]
    Stores["Core Stores<br/>Catalog / Long / Mystery / Team / DwPreset"]
    UI["Renderer UI<br/>(编辑器实时刷新 + 设置页 + 左侧书籍菜单)"]

    DirA <-->|"单书内容同步 & 队列"| Watchers
    DirB <-->|"单书内容同步 & 队列"| Watchers
    Watchers -->|"本书稿件"| Router
    Watchers -->|"共享资源变更"| Hub
    Hub -->|"校验 & 单点写库"| Router
    Hub -->|"扇出更新 / 冲突副本"| DirA
    Hub -->|"扇出更新 / 冲突副本"| DirB
    Router --> Stores
    Router -->|"resource_changed"| UI
    Stores -->|"软件内保存/改绑定"| Hub
  end
```

### 2.3 与现有 `external-control` 的复用与解耦

- **独立开关**：开启虚拟目录无需开启「设置 → 个人 → 外部智能体」，不监听任何本机 HTTP 端口，彻底免除网络弹窗。
- **共享执行内核**：从 `apps/desktop/src/extras/external-control/index.ts` 抽出进程内 `ExternalToolRuntime`，虚拟目录的文件同步、直接软删除与离线队列全部走同一套 `callExternalControlTool`、`queueExternalOperation`、`assertNoActiveRun`、`TrashStore`（`external-trash/`，30 天）与 `AuditLog`（`logs/external-control.jsonl`，client 记为 `virtual-directory:<bookId>`）。
- **回收站统一收口**：用户在虚拟目录直接删掉的章节或条目，可在「设置 → 外部智能体 → 回收站」或通过 `dw.py trash restore <id>` 一键恢复，不重复造第二套回收站。

---

## 3. 单书虚拟目录结构设计【设计】

默认根路径（不含全库文件，仅存放用户已开启映射的单书子文件夹）：
- macOS / Linux：`~/Documents/DeepWrite-Virtual/`
- Windows：`%USERPROFILE%\Documents\DeepWrite-Virtual\`

根目录结构极其干净：
```text
~/Documents/DeepWrite-Virtual/
├── 沧海纪/                          # 用户开启映射的长篇小说（Gemini 挂载此目录）
├── 雨夜茶馆/                        # 用户开启映射的短篇小说（Gemini 挂载此目录）
└── AI 写作效率指南/                 # 用户开启映射的自媒体文（Gemini 挂载此目录）
```

> **单书文件夹命名规范**：默认使用经 `sanitizeFileName` 清洗后的 `<书名>`；若根目录下已存在同名文件夹（如不同体裁有同名作品），自动追加 `__<bookId前8位>` 避免碰撞。文件夹一旦创建，其 `folderName` 固定记录在 `virtual-directory.json` 中；后续在软件内改书名不会强行改磁盘文件夹名（防止打断运行中的 Gemini Task），仅在设置页提供可选的「同步文件夹名」操作。

### 3.1 单书文件夹完整内部树（以长篇《沧海纪》为例）

每本开启映射的书都是一个**完全自包含、零跨目录 symlink** 的独立工作区：

```text
<RootDir>/沧海纪/
├── AGENTS.md                           # [只读生成] 通用 AI 写作与工具手册（贴合本书体裁与当前绑定清单）
├── GEMINI.md                           # [只读生成] Gemini App 原生入口说明书（与 AGENTS.md 核心同步，<= 6 KB）
├── TOOLS.md                            # [只读生成] 离线 CLI (tools/dw.py) 完整命令速查（默认锁定本书）
├── README.md                           # [只读生成] 人类 30 秒挂载说明
│
├── .agents/                            # [受管投影] Agent 标准技能自动发现目录
│   └── skills/
│       ├── deepwrite-bridge/
│       │   └── SKILL.md                # [只读内置] 教 AI 优先读 AGENTS.md / GEMINI.md 并用 tools/dw.py
│       └── <已绑定技能slug>/
│           └── SKILL.md                # [双向同步] 仅投影「本书当前已绑定生效」的技能，防止未绑定技能污染上下文
│
├── book/                               # [双向同步] 本书全部正文与设定（消除内部 <sha256_32> 哈希路径）
│   ├── _meta.json                      # [只读] bookId、type、title、保护边界与文件映射摘要
│   ├── CONTEXT.md                      # [双向] 本书写作上下文（对应 DeepWrite 书级 AGENTS.md，与根目录手册分离）
│   ├── plot/
│   │   ├── book-line.md                # [双向] 全书主线
│   │   └── story-plots/01-东海起兵__sp_01.md
│   ├── worldbuilding/
│   │   └── 势力/01-潮汐阁__wb_01.md
│   ├── characters/
│   │   ├── overview.md
│   │   └── 01-沈青崖__ch_01.profile.md
│   ├── volumes/
│   │   └── 01-第一卷-雾起东海/
│   │       ├── 01-第一章-残灯__sec_01.card.md
│   │       ├── 01-第一章-残灯__sec_01.body.md
│   │       ├── 01-第一章-残灯__sec_01.state.md
│   │       └── 01-第一章-残灯__sec_01.handoff.md
│   └── ledger/
│       └── continuity-summary.json     # [只读] 连续性总账摘要
│
├── active/                             # [双向同步] 本书「当前已绑定生效」的技能、素材、预设与团队
│   ├── _bindings.json                  # [只读] 本书生效绑定关系摘要（切换绑定请调 dw.py bindings）
│   ├── skills/                         # 本书已绑定技能库（人类/脚本可读视图，与 .agents/skills/ 同真源）
│   │   └── 悬疑节奏润色__sk_01/
│   │       ├── _meta.json
│   │       └── 01-结尾钩子自检__e_01.md
│   ├── materials/                      # 本书已绑定素材库（附 _index.md 精确路径摘要）
│   │   ├── _index.md
│   │   └── 东海航海志__mt_01/
│   │       └── 01-明清海船术语__e_11.md
│   ├── presets/                        # 本书生效智能体团队正在使用的 DW 预设（Schema 校验回写）
│   │   └── 长篇细纲伴写预设__pr_01.json
│   └── teams/                          # 本书当前生效的智能体团队（脱敏 JSON，不含任何密钥）
│       └── 长篇默认创作团队__tm_01.json
│
├── library/                            # [双向同步 / 可按需关闭] 软件内「未绑定到本书」的其他全局资源
│   ├── _catalog.json                   # [只读] 全软件技能/素材/预设/团队总目录（标明 boundToThisBook 状态）
│   ├── skills/                         # 其他未绑定技能库（可直接查看、反向优化或调 dw.py bindings 绑定给本书）
│   │   ├── 古风对话打磨__sk_02/
│   │   └── [只读] 官方写作技法库__builtin_sk/
│   ├── materials/                      # 其他未绑定素材库
│   │   └── 民国民俗参考__mt_02/
│   ├── presets/                        # 其他未关联本书团队的 DW 预设
│   │   └── 短篇强冲突预设__pr_02.json
│   └── teams/                          # 其他同体裁可选团队
│       └── 悬疑精修团队__tm_02.json
│
├── tools/                              # [只读生成] 预置零依赖 Python 3 离线工具箱
│   ├── dw.py                           # 纯 Python 标准库 CLI，默认读取 .book-context.json 锁定当前书
│   ├── dw                              # macOS/Linux POSIX 入口（chmod 0755）
│   ├── dw.cmd                          # Windows 入口
│   └── .book-context.json              # [只读] 本目录绑定的 bookId、title、bookType、rootId
│
├── tasks/                              # [离线队列桥接] 单书独立文件队列，免网络授权弹窗
│   ├── status.json                     # [DeepWrite 写入] 心跳、同步态、当前书运行态、多书共享队列健康度
│   ├── inbox/                          # [AI/CLI 写入] 请求单 <reqId>.json（原子 .tmp -> rename）
│   └── outbox/                         # [DeepWrite 写入] 回执单 <reqId>.json（带 syncFlushed: true）
│
├── conflicts/                          # [按需生成] 并发冲突或 Schema 校验失败保留副本，永不静默丢稿
│   └── <原相对路径>.conflict-<YYYYMMDD-HHmmss>.md
│
└── .deepwrite/                         # [只读隐藏元目录] 单书只读加速索引（权威同步状态存沙箱外 userDataPath）
    ├── marker.json                     # 托管标识（rootId, bookId, folderName, protocolVersion）
    ├── catalog.json                    # path <-> (domain, targetId, entryId, readOnly, deletable) 只读索引
    └── notices.jsonl                   # 拦截、回收站 trashId、批量删除熔断、Schema 报错、多书广播告警
```

> **核心隔离决策（Foundational Thinking）**：
> 1. 书籍自带的写作上下文文件映射为 `book/CONTEXT.md`，与根目录由系统生成的 `AGENTS.md` / `GEMINI.md` 物理分离，既避免命名冲突，又允许 AI 直接双向修改本书写作上下文而不破坏系统引导手册。
> 2. 权威同步状态库 `sync-state.json` 与三路基线 `bases/<sha256>.md` 统一存放在沙箱外的 `<userDataPath>/virtual-directory/`，彻底防止 AI 脚本误删或篡改状态元数据。

### 3.2 六种作品体裁在 `book/` 下的标准化投影

所有 6 种体裁在 `<RootDir>/<书名>/book/` 下均消除内部哈希路径，同时明确可删与不可删保护边界：

| 体裁（`bookType`） | `book/` 内部投影结构 | 允许直接编辑 | 允许直接删除（转 30 天回收站） | 硬保护不可删除（自动自愈） |
| --- | --- | --- | --- | --- |
| **短篇（`short`）** / **剧本（`script`）** | `CONTEXT.md`、`stages/01-<阶段>__<docId>.md`、`draft/01-<小节>__<secId>.{md,state.md}`、`images/*` | `CONTEXT.md`、`stages/*.md`、`draft/*.{md,state.md}` | `draft/` 下的普通小节文件 | `_meta.json`、`CONTEXT.md`、`images/*`、共享默认剧情阶段 |
| **长篇（`long`）** | `CONTEXT.md`、`plot/*`、`worldbuilding/<分类>/*.md`、`characters/*`、`volumes/01-<卷>/01-<章>.{card,body,state,handoff}.md`、`ledger/continuity-summary.json` | `CONTEXT.md`、`plot/`、`worldbuilding/`、`characters/`、`volumes/**.md` | 普通章节四件套、普通世界观/角色条目、普通剧情点 | `_meta.json`、`CONTEXT.md`、`plot/book-line.md`、`characters/overview.md`、`ledger/*`、卷目录本身 |
| **自媒体文（`wemedia`）** | `CONTEXT.md`、`01-选题__topic.md`、`02-大纲__outline.md`、`03-正文__body.md`、`04-<自定义>__stage_xxx.md` | `CONTEXT.md`、全部阶段 `.md` | 仅限用户新增的自定义阶段 `stage_*` | `01-选题__topic.md`、`02-大纲__outline.md`、`03-正文__body.md`（核心三阶段四层护栏禁删） |
| **学术（`academic`）** | `CONTEXT.md`、`foundation/{thesis-overview,terminology}.md`、`foundation/cards/*.md`、`framework/*.md`、`manuscript/01-<节>.{brief,body,state}.md` | `CONTEXT.md`、`foundation/`、`framework/`、`manuscript/` | 普通参考卡片、普通正文小节 | `foundation/thesis-overview.md`、`foundation/terminology.md`、核心大纲框架 |
| **剧本杀（`mystery`）** | `CONTEXT.md`、`truth/*.md`、`characters/*.md`、`scripts/<角色>/<幕>.{brief,body}.md`、`clues/*.md`、`dm/manual.md` | `CONTEXT.md`、全部 5 阶段 `.md` | 普通线索条目、普通自定义条目 | `_meta.json`、`CONTEXT.md`、`truth/` 必选底稿、`dm/manual.md` |

---

## 4. 单书双向创作闭环与多书共享一致性设计【设计】

### 4.1 正向写作链路（AI 按本书生效资源专注创作）

当用户在 Gemini App Task 模式挂载 `<RootDir>/<书名>/` 后：
1. **自动读入本书上下文**：Gemini 自动读取根目录 `GEMINI.md`（其他工具读 `AGENTS.md`）并自动扫描 `.agents/skills/`（只含 `deepwrite-bridge` 与本书已绑定生效的技能）。
2. **一屏看清生效资源**：`GEMINI.md` / `AGENTS.md` 在顶部清晰列出：
   - 本书体裁、书名、当前写作目标摘要（指向 `book/CONTEXT.md`）；
   - **当前已绑定生效技能**（`active/skills/` 与 `.agents/skills/` 精确路径）；
   - **当前已绑定生效素材**（`active/materials/_index.md` 精确路径与条目摘要）；
   - **当前已生效团队与 DW 预设**（`active/presets/`、`active/teams/`）；
   - **可用扩展库**（`library/_catalog.json`，明确注明「未绑定，按需查阅或调用 `dw.py bindings` 绑定」）。
3. **直接写作与批处理**：AI 修改 `book/` 下任意 Markdown 正文或用 Python 脚本（`python-docx` / `openpyxl` / `pypdf`）做批量校对、拆书分析与导出，正文改动 `250ms` 内回写 DeepWrite 并在 PC 端编辑器实时刷新。

### 4.2 反向修改与优化链路（在单书内直接进化技能/素材/预设）

AI 在写作复盘时发现某个技能规则不够好、素材缺新设定、或 DW 预设提示词需要微调，无需切出单书目录即可完成反向闭环：

| 反向优化动作 | AI 操作方式（单书目录内） | DeepWrite 内部处理与校验 |
| --- | --- | --- |
| **直接修改已绑定技能或素材** | 直接编辑 `active/skills/**.md`、`.agents/skills/**/SKILL.md` 或 `active/materials/**.md` | 走 `write_entry`（带 `baseRevision` 乐观锁；技能复用 `skillSourceContent` 保留合法 frontmatter），实时回写 DeepWrite 本体 |
| **直接修改其他全局技能或素材** | 直接编辑 `library/skills/**.md` 或 `library/materials/**.md` | 同上；只读内置库（`[只读]` 前缀）修改会被拦截恢复并记录 `notices.jsonl`，提示先调 `dw.py` 复制为个人库 |
| **直接修改 DW 预设或团队配置** | 直接编辑 `active/presets/*.json`、`library/presets/*.json` 或 `active/teams/*.json` | 经 `parseDwPresetText` + `DwPresetSchema`（或团队 Schema）严格校验后调用 `save_preset` / `save_agent_team`；若 JSON 语法或字段不合法，拒绝入库，保存坏稿到 `conflicts/*.invalid-<ts>.json`，恢复上一次合法版本并在 `notices.jsonl` 写明精确 Zod 错误供 AI 自我修复 |
| **新增技能/素材条目、新建预设、切换本书绑定** | 执行 `python3 tools/dw.py create-entry` / `dw.py bindings add-skill <libId>` / `dw.py preset-test` | 走单书独立 `tasks/inbox` 离线队列（0 网络弹窗），执行完毕且投影落盘完成（`syncFlushed: true`）后立即返回新路径 |
| **绑定变化后的自动目录迁移** | 用户在软件 UI 或 AI 调 `dw.py bindings` 为本书新绑定/解绑某个库 | 同步引擎自动把该库文件在 `library/` 与 `active/` 间迁移，同步增删 `.agents/skills/` 对应条目，并即时刷新 `AGENTS.md`、`GEMINI.md`、`active/_bindings.json` 与 `library/_catalog.json` |

### 4.3 多书并发映射时的共享资产一致性与防冲突机制

遵循 **Separate Before Serializing Shared State（先拆分再串行化共享状态）** 与 **Make Operations Idempotent（操作幂等）**：不同书籍的 `book/` 彼此完全独立并发，而共享的技能、素材、预设与团队通过全局唯一的 **`SharedAssetSyncHub`** 协调同步。

#### 核心数据结构（存 `<userDataPath>/virtual-directory/shared-asset-index.json`）

```ts
export type SharedAssetKey =
  | `skill:${string}:${string}`     // skill:<libraryId>:<entryId>
  | `material:${string}:${string}`  // material:<libraryId>:<entryId>
  | `preset:${string}`              // preset:<presetId>
  | `team:${string}`;               // team:<teamId>

export interface SharedAssetSubscriber {
  bookId: string;
  bookFolderName: string;
  relPaths: string[];               // 例: ["active/skills/xxx.md", ".agents/skills/xxx/SKILL.md"]
  bucket: "active" | "library";
  baseRevision: string;
  syncedSha256: string;
}

export interface SharedAssetRegistryEntry {
  key: SharedAssetKey;
  currentRevision: string;
  currentSha256: string;
  updatedAt: string;
  subscribers: Record<string, SharedAssetSubscriber>; // key = bookId
}
```

#### 多目录变更扇出与防冲突协议

假设《沧海纪》与《雨夜茶馆》同时处于映射态，两者均包含技能条目 `S1`：

1. **按资源键串行化写锁**：无论哪个单书目录或软件内编辑器触发对 `S1` 的修改，均进入以 `SharedAssetKey` 为键的串行队列，杜绝并发交错写盘。
2. **乐观锁回写软件真源**：《沧海纪》的变更携带其 `baseRevision` 提交 `SharedAssetSyncHub`。校验匹配后写入 DeepWrite Core Store，真源版本号推进至 `rev_new`，广播 `externalControl.resource_changed` 刷新软件界面。
3. **多目录扇出广播（Fan-out Broadcast）**：
   - **源目录（《沧海纪》）**：更新其 `baseRevision = rev_new` 与 `syncedSha256`；若该条目在源目录同时有镜像路径（`active/skills/` 与 `.agents/skills/`），命中内存写围栏单向对齐另一路径。
   - **其他订阅目录（《雨夜茶馆》）**：读取磁盘文件计算规范化 `diskSha256`：
     - **未发生并发编辑（`diskSha256 === subscriber.syncedSha256`）**：写入内存写围栏 `echoSuppressMap` → 原子替换磁盘文件为 `rev_new` → 更新 `subscriber.baseRevision = rev_new`，约 `100ms` 内全部映射书自动保持一致。
     - **已收敛同改（`diskSha256 === newSha256`）**：直接对齐版本号与哈希，无冲突。
     - **真实并发冲突（`diskSha256 !== subscriber.syncedSha256 && diskSha256 !== newSha256`）**：绝不覆盖《雨夜茶馆》里的未提交改动！立即将《雨夜茶馆》本地改动另存为 `<雨夜茶馆>/conflicts/<原路径>.conflict-<时间戳>.md`，主路径同步为软件最新真源 `rev_new`，在 `sync-state.json` 登记 `shared_asset_conflict`，写入 `<雨夜茶馆>/.deepwrite/notices.jsonl`，并在设置页对应书籍行弹出非阻塞冲突入口（支持「以冲突副本覆盖软件真源 / 保留软件最新真源 / 对比查看」）。

---

## 5. 实时双向同步、三层防循环与直接删除回收站机制【设计】

### 5.1 双通道隔离监听与平台策略

仅对当前处于 `enabled: true`（同步中）的单书目录启动监听，已停止映射的单书占 0 句柄、0 轮询：

1. **内容同步通道（`BookContentWatcher`）**
   - 监听范围：`book/`、`active/`、`.agents/skills/` 及（若开启）`library/`，严格忽略 `tasks/`、`conflicts/`、`.deepwrite/`、`tools/` 与 `.dw-tmp-*` / 系统垃圾文件。
   - 平台实现：macOS（FSEvents）与 Windows（ReadDirectoryChangesW）使用 Node 24+ 原生 `fs.watch({ recursive: true })`；Linux 按子目录注册监听，遇 `ENOSPC`/`EMFILE` 自动无缝降级为 2.5s 轻量 `stat` 指纹扫描并在状态栏提示。
   - 去抖与兜底：`250ms` 路径尾部去抖（正确吸收原子 `rename` 替换事件，不误判为删除），每 `60s` 及窗口 `focus` / 电脑休眠唤醒时做一次轻量 `stat` 对账。
2. **离线队列通道（`BookQueueWatcher`）**
   - 每本同步中的书监听各自 `tasks/inbox/` 单层目录（每书仅占 1 个 watch 句柄），`20ms` 合并 + `500ms` 轻量 `readdir` 兜底，保证 CLI 请求 `30ms–100ms` 内响应。

### 5.2 三层防循环写入（Echo Suppression）

1. **原子临时文件过滤**：DeepWrite 写盘统一先写同目录 `.dw-tmp-<uuid>` 再原子 `rename`，Watcher 硬编码忽略 `.dw-tmp-*`、`.DS_Store`、`Thumbs.db`、`*.swp`、`~$*`。
2. **内存写围栏（`echoSuppressMap`）**：写盘前登记 `(bookId, relPath) -> { sha256, expiresAt: now + 2000ms }`，Watcher 命中则静默刷新 `diskStat` 并跳过。
3. **规范化内容哈希幂等比对**：读取文件后统一将 `\r\n` 规范为 `\n` 计算 SHA-256，若等于 `entry.syncedSha256` 则直接跳过。

### 5.3 直接删除普通文件 → 30 天回收站与批量误删熔断（落实 D3）【已确认 + 设计】

结合已拍板的定稿结论 D3，对外部文件系统删除建立**分级判定 + 批量熔断 + 四层硬保护**模型：

| 外部删除对象 | 判定级别 | 同步引擎行为 | 恢复与审计 |
| --- | --- | --- | --- |
| **普通可删章节与条目**（短篇/剧本小节、长篇章节、学术普通小节、自媒体自定义阶段、剧本杀普通条目、用户素材/技能条目） | **直接允许（软删）** | 1. 经过 `250ms` 去抖确认文件确实消失（非编辑器 `rename` 替换）<br>2. 送入**批量误删熔断器**检查<br>3. 通过后调用统一删除路由，将原稿快照写入 `TrashStore`（30 天外部回收站），从软件内移除对应条目并广播刷新编辑器 | 1. 记录 `AuditLog`（`client: "virtual-directory:fs"`）<br>2. 向 `.deepwrite/notices.jsonl` 写入可恢复 `trashId`<br>3. 可在「外部智能体 → 回收站」或 `dw.py trash restore <id>` 30 天内无损还原 |
| **批量连续删除**（同一本书或同一共享库在 **3 秒滑动窗口内**删除文件数 **> 5 个**） | **触发批量熔断保护** | 1. **拦截整批删除**（窗口内待提交删除全部中止，已落入本窗口但未超阈值的单条也会给出高优恢复提示）<br>2. 自动从真源/回收站自愈恢复被拦截文件到磁盘<br>3. 该书同步状态切为 `warning`（熔断暂停保护），设置页弹出醒目告警条「检测到批量删除已拦截」 | 需用户点击「确认继续同步」或通过 `dw.py` / 软件界面明确执行批量清理，彻底免疫 AI 误执行 `rm -rf` |
| **核心必选框架与只读内置库**（单书根目录、`book/`、`book/_meta.json`、`book/CONTEXT.md`、自媒体三阶段 `topic/outline/body`、学术 `thesis-overview/terminology`、长篇 `ledger/*`、`[只读]` 内置库、系统生成手册与 `tools/*`） | **硬保护禁止删除** | 1. 绝不触碰真源，立即从 DeepWrite 真源自动自愈重建该文件<br>2. 在 `.deepwrite/notices.jsonl` 写入拦截原因（含规则说明），让 AI 读到后明白受保护边界 | 零数据损失，四层护栏（UI / SyncEngine / CLI Tool / Schema）完全一致 |
| **重命名已映射文件** | **防错位保护** | 若 `rename` 发生在系统保留短 ID 之外，旧路径自愈保留原名并在 `notices.jsonl` 提示改用 `dw.py manage-document --action rename` | 防止文件名内嵌短 ID 被破坏导致映射断链 |
| **在目录内新建未登记临时文件**（如 `report.docx`、`notes.xlsx`、`analyze.py`） | **完全放行、不入库** | 引擎忽略未登记路径，绝不覆盖也不删除；AI 如需正式新建作品章节或素材/技能条目，调用 `dw.py` 自动入库并同步落盘 | 保护 AI 数据分析与导出中间产物 |

---

## 6. 单书上下文预置 CLI 工具箱与离线文件队列【设计】

### 6.1 离线队列协议（每书独立 `tasks/`，零网络弹窗）

1. **心跳文件 `tasks/status.json`**（每 5s 及状态变更时原子刷新）：
   ```json
   {
     "protocolVersion": 1,
     "state": "online",
     "bookId": "long_01",
     "bookTitle": "沧海纪",
     "bookType": "long",
     "appVersion": "2.0.4",
     "pid": 41208,
     "updatedAt": "2026-12-17T14:32:08.120Z",
     "syncState": "watching",
     "includeGlobalLibrary": true,
     "activeRunOnThisBook": false
   }
   ```
   当用户关闭总开关、停止该书映射或退出 DeepWrite 时，立即写入 `state: "offline"`。CLI 启动先检查此文件，离线时只读本地索引命令仍可用，写操作立刻返回 `bridge.app_offline` 而不死等。
2. **原子投递与 `syncFlushed: true`**：
   - CLI 先写 `tasks/inbox/.tmp-<reqId>.json`，`flush` 后 `os.replace` 为 `tasks/inbox/<reqId>.json`；
   - DeepWrite 执行完并**等当前书（及受影响共享库订阅目录）投影落盘完毕**后，再原子写入 `tasks/outbox/<reqId>.json` 并附带 `syncFlushed: true` 与新的 `virtualPath`，彻底消除 AI「刚创建完立刻 `cat` 找不到文件」的竞态。

### 6.2 单书锁定 CLI（`tools/dw.py`）常用语义命令

`tools/dw.py`（纯 Python 3 标准库）自动读取同目录 `tools/.book-context.json`，所有书籍操作默认作用域锁定为当前书：

- **状态与目录定位**：`dw status`、`dw info`（查看本书绑定技能/素材/预设清单）、`dw search <query> [--scope book|active|all-libs]`
- **本书内容结构操作**：`dw create-item --kind <section|chapter|character|worldbuilding|...> --title "..." [--content-file ...]`、`dw manage-doc --action rename|move|delete ...`、`dw long-structure preview|apply|restore ...`
- **反向绑定与资产优化**：
  - `dw bindings list` / `dw bindings bind-skill <libId>` / `dw bindings unbind-skill <libId>` / `dw bindings bind-material <libId>` / `dw bindings set-team <teamId>`
  - `dw library create-entry --lib <libId> --title "..." --content-file ...`（新建技能/素材条目并立即投影）
  - `dw preset list|save|test`（新增/校验保存/运行测试 DW 预设）
- **内置智能体与回收站**：`dw run-agent --prompt "..." [--wait]`（默认作用于当前书）、`dw trash list` / `dw trash restore <trashId>`
- **通用透传**：`dw tools`、`dw call <tool_name> --json '{...}'`

### 6.3 42 个工具在单书队列中的作用域白名单【已确认 + 设计】

对照 `apps/desktop/src/extras/external-control/tool-routes.ts` 实核全部 42 个工具，单书队列实施「**锁单书 + 开放共享资产优化 + 禁高危重启**」策略：

| 分组 | 数量 | 工具列表 | 单书队列作用域约束 |
| --- | :---: | --- | --- |
| **本书读与结构工具** | 10 | `get_app_status`, `get_work`, `get_catalog_structure`, `get_long_structure`, `preview_long_structure`, `get_work_context`, `get_work_bindings`, `read_document`, `search_text`, `list_trash` | 除 `get_app_status`、`list_trash` 外，其余均**强制注入/校验 `workId === currentBookId`**，拒绝读取其他未挂载书籍 |
| **本书写与结构变更工具** | 10 | `write_document`, `manage_document`, `create_catalog_item`, `manage_catalog_structure`, `create_long_item`, `manage_long_structure`, `restore_long_structure`, `update_work_context`, `update_work_bindings`, `restore_trash_item` | 强制 `workId === currentBookId`；走 `queueExternalOperation` 串行排队、`assertNoActiveRun` 冲突保护与 `TrashStore` 30 天保护 |
| **共享资产正向查询与反向优化工具** | 14 | `list_libraries`, `get_library`, `read_entry`, `write_entry`, `manage_entry`, `manage_library`, `list_agent_teams`, `save_agent_team`, `manage_agent_team`, `manage_team_preset_member`, `list_presets`, `save_preset`, `manage_preset`, `preset_test` | 全量开放！支持在单书目录内查看、新建、修改、测试技能库、素材库、智能体团队与 DW 预设；写操作触发 `SharedAssetSyncHub` 多书扇出广播 |
| **应用与内置智能体控制** | 5 | `open_in_app`, `run_agent`, `get_agent_run`, `answer_agent_question`, `stop_agent_run` | `run_agent` / `open_in_app` 默认绑定当前书或共享库目标，不允许跨书启动其他作品的智能体 |
| **单书模式禁用工具** | 3 | `list_works`（仅返回当前书摘要）、`manage_work`（禁止创建/删除/改名其他书）、`restart_app`（**完全禁用**） | 彻底防止单书会话串书、误删其他作品或意外重启主程序 |

---

## 7. 安全边界、路径禁区与跨平台细节【设计】

### 7.1 敏感资产零泄露白名单

虚拟目录采用**严格白名单投影**，以下本地敏感文件永不读取、永不投影、永不经队列返回：
- 各类模型与外部服务密钥：`config/models.json`、`image-models.json`、`voice.json`、`voice-tts.json`、`web-search.json`；
- 账号与同步凭据：`marketplace-session.json`、`device-sync-secret.json`、`device-sync.json`、`external-relay/settings.json`、`antigravity/` OAuth Token；
- 外部控制本机令牌：`control.json`、`external-control-http.json`；
- 会话聊天历史 SQLite 与归档对话。

### 7.2 根目录合法性校验（`validateVirtualDirectoryRoot`）

复用 `apps/desktop/src/main/installation-directory-guard.ts` 与 `workspace-directory-store.ts`：
1. 必须是真实目录，拒绝符号链接并解析 `realpath`。
2. 禁止等于或嵌套于系统根目录、`$HOME` 本身、系统目录、DeepWrite 安装目录、`userDataPath`、`configurationPath`、`workspaceDirectory`（`DeepWriteBooks`）以及任何 `.git` 仓库内部。
3. 若选中的根目录非空且其中既无托管子书目录标记，要求选择空目录或自动在其下新建 `DeepWrite-Virtual` 子目录。

### 7.3 跨平台兼容策略（macOS / Windows / Linux）

| 维度 | macOS | Windows | Linux |
| --- | --- | --- | --- |
| **默认根目录** | `~/Documents/DeepWrite-Virtual` | `%USERPROFILE%\Documents\DeepWrite-Virtual` | `~/Documents/DeepWrite-Virtual` |
| **CLI 入口** | `python3 tools/dw.py` 或 `./tools/dw` | `python tools\dw.py` 或 `tools\dw.cmd` | `python3 tools/dw.py` 或 `./tools/dw` |
| **原子写与文件锁** | POSIX `rename` 原子覆盖 | 遇编辑器/杀毒软件短暂锁文件 `EPERM`/`EBUSY` 时 5 次指数退避重试（`20ms → 200ms`） | POSIX `rename`，临时文件强制与目标同目录防 `EXDEV` |
| **路径与大小写** | APFS 大小写不敏感 + NFD 兼容：统一 `normalize("NFC")` + 小写去重键 | 清洗 `<>:"/\|?*`、尾点/空格与 `CON`/`NUL` 保留名；总路径 `< 220` 字符防 `MAX_PATH` | 区分大小写，内部仍用统一小写去重键 |
| **换行符规范** | UTF-8 无 BOM + LF | 回写哈希前 `\r\n -> \n`，防止 Windows 编辑器仅改换行触发假回环 | UTF-8 无 BOM + LF |

---

## 8. 界面与双入口交互设计【设计】

遵循 **Subtract Before You Add（先减后加）** 与 **Experience First（体验优先）**，虚拟目录在 PC 端只有**两处克制且完全同源的交互入口**（完整可交互原型见同目录 [experimental-virtual-directory-prototype.html](file:///home/swj/project/swj/deepwrite/docs/experimental-virtual-directory-prototype.html)）：

### 8.1 入口一：设置 → 实验性功能 → 虚拟目录（集中配置与单书管理）

界面文案遵循**极简克制原则**：不设置顶部功能介绍段落、开关解释性小字或卡片说明副标题，仅在界面保留必要的关键提醒（关闭不删本地文件夹、直接删除进 30 天回收站及批量误删拦截、关键路径与同步状态）。

- **入口位置**：`设置 → 实验性功能 → 虚拟目录`（标题旁带 `[实验性]` 角标，下方无长段介绍文案）。
- **总开关关闭态（默认态，落实 D1）**：仅展示「启用」卡片（单行 `<AgentTeamSwitch>`），其余配置卡片折叠隐藏，与 `AntigravitySettingsPanel.vue` / `DwPresetSettingsPanel.vue` 完全一致。
- **总开关开启态（4 组克制卡片）**：
  1. **启用**：`开启虚拟目录` 总开关，下方仅保留单句关键提醒「关闭后仅停止同步，保留本地文件夹。」（落实 D2）。
  2. **根目录与映射**：
     - 路径卡片（复用 `.storage-paths`）：标签仅展示 `虚拟目录根路径` 与绝对路径 + `[更改根目录]`、`[恢复默认]`、`[打开根目录]`；更改路径弹窗仅保留「不可与工作区、安装目录或 Git 仓库重叠。」一条边界提醒；
     - 单行开关：`包含未绑定的技能、素材与预设（library/）`（默认开启，不附带额外解释小字；关闭后仅保留 `library/_catalog.json` 索引）。
  3. **已映射书籍**：
     - 头部仅展示状态计数（`同步中 X 本 · 已暂停 Y 本`）与 `[+ 添加书籍]` 按钮；添加书籍弹窗不放副标题说明，每行仅展示书名、体裁标签与目标路径；
     - 每本已添加书籍占一行 `.settings-item`：
       - 左侧：书名 + 极简体裁标签（长篇 / 短篇 / 自媒体 / 学术 / 剧本 / 剧本杀）+ 7px 状态点（`--success` 同步中 / `--warning` 冲突或熔断告警 / `--text-tertiary` 已暂停）+ 本地相对路径（`<书名>/`），不堆砌已绑定资源计数等次要小字；
       - 右侧：`[目录预览]`（弹窗顶部仅展示书名与挂载路径，不加技术说明文案）、`[打开文件夹]`、`[复制提示词]`、`[同步]`、`[移除]`（仅移出列表，保留本地文件夹）与 `<AgentTeamSwitch>` 单书启停开关。
     - 若某本书存在冲突或批量删除熔断告警，仅在该书行下方按需展开一条紧凑告警行（`文件冲突：<相对路径>（已保留本地副本）` + `[处理冲突]` / `[恢复同步]`）。
  4. **回收站与动态**：
     - 外部回收站行仅保留防误删核心提醒「直接删除章节将移入 30 天回收站；3 秒内删除超过 5 个文件自动拦截保护。」+ `[查看回收站]` 快捷跳转；
     - 最近同步、多书共享广播、回收站与队列操作记录（复用 `.external-control-activity` 紧凑列表，支持按书籍过滤）。

### 8.2 入口二：左侧创作空间书籍菜单快捷入口（不污染主界面）

- **总开关关闭时**：左侧创作空间与书籍菜单 **0 改动**，不打扰未使用实验性功能的用户。
- **总开关开启时**：
  - 在 `BookActionMenu.vue`（点击书籍行右侧 `⋯` 或右键点击书籍行弹出，覆盖全部 6 种体裁）的「导出」下方、分割线上方，插入克制的虚拟目录快捷项：
    - **该书未开启映射时**：单一项 `开启虚拟目录映射`（曾映射并暂停时为 `恢复虚拟目录映射`）。点击后立即在根目录下创建 `<书名>/`、完成首次投影并启动监听，弹出简短轻提示并附带快捷入口。
    - **该书已开启映射时**：展示 `打开虚拟目录`、`预览目录结构`、`复制 Gemini 提示词` 与 `停止虚拟目录映射`（停止监听但保留本地文件夹）。
  - 书籍列表行、侧栏底部账号区与对话区顶栏**不新增引导性小字、胶囊按钮或工具条**，仅在已映射书名旁保留 6px 状态点（悬停 Tooltip 显示本地路径），编辑器顶栏仅保留极短状态词（`同步中` / `已暂停` / `已保存`）。

---

## 9. 配置契约、数据结构与预计改动文件清单【设计】

### 9.1 持久化配置 Schema（`<configurationPath>/config/virtual-directory.json`）

```ts
export const MappedBookEntrySchema = z.object({
  bookId: z.string().min(1),
  bookType: z.enum(["short", "script", "long", "wemedia", "academic", "mystery"]),
  folderName: z.string().min(1),         // 锁定在根目录下的单书子文件夹名（如 "沧海纪"）
  enabled: z.boolean().default(true),    // 单书启停态（false 时仅停监听，保留本地目录）
  createdAt: z.string(),
  lastSyncedAt: z.string().nullable().default(null)
});

export const VirtualDirectorySettingsSchema = z.object({
  version: z.literal(2),
  enabled: z.boolean().default(false),   // D1：总开关默认关闭
  rootPath: z.string().nullable().default(null), // null 时使用 <documents>/DeepWrite-Virtual
  includeGlobalLibrary: z.boolean().default(true), // 是否在单书目录内投影未绑定的 library/
  mappedBooks: z.array(MappedBookEntrySchema).default([])
});
```

### 9.2 预计新增/修改文件清单（均已核对现有目录与文件真实存在）

| 分层 | 文件路径（新建/修改） | 职责 |
| --- | --- | --- |
| **Contracts** | `packages/contracts/src/virtual-directory.ts`（新建）<br>`packages/contracts/src/preload-api.ts`（修改）<br>`packages/contracts/src/index.ts`（修改） | 定义单书映射配置、运行态快照、共享资产冲突、批量熔断状态、IPC 命令与事件 Schema |
| **External Control 复用抽出** | `apps/desktop/src/extras/external-control/index.ts`（小改） | 抽出进程内 `ExternalToolRuntime` 并提供带 `scopedBookId` 校验的 `dispatchVirtualDirectoryCall`，复用 42 工具、串行队列、`TrashStore` 与 `AuditLog` |
| **Virtual Directory 核心引擎** | `apps/desktop/src/extras/virtual-directory/settings-store.ts`（新建）<br>`apps/desktop/src/extras/virtual-directory/path-guard.ts`（新建）<br>`apps/desktop/src/extras/virtual-directory/book-projector.ts`（新建）<br>`apps/desktop/src/extras/virtual-directory/shared-asset-hub.ts`（新建）<br>`apps/desktop/src/extras/virtual-directory/deletion-guard.ts`（新建）<br>`apps/desktop/src/extras/virtual-directory/sync-engine.ts`（新建）<br>`apps/desktop/src/extras/virtual-directory/file-queue-bridge.ts`（新建）<br>`apps/desktop/src/extras/virtual-directory/templates.ts`（新建）<br>`apps/desktop/src/extras/virtual-directory/cli/dw.py`（新建，静态资源） | 持久化配置、根目录安全校验、单书 `book/`+`active/`+`library/`+`.agents/skills/` 互斥投影、`SharedAssetSyncHub` 多书广播与防冲突、直接删除进 30 天回收站 + 3 秒 >5 文件熔断器、单书离线队列、`AGENTS.md`/`GEMINI.md`/`TOOLS.md`/`dw.py` 生成 |
| **Main & Preload** | `apps/desktop/src/main/index.ts`（修改）<br>`apps/desktop/src/preload/virtual-directory-api.ts`（新建）<br>`apps/desktop/src/preload/index.ts`（修改） | 生命周期托管、根目录选择弹窗、单书启停/打开文件夹/复制提示词 IPC、状态变更广播 |
| **Renderer UI & i18n** | `apps/desktop/src/renderer/src/components/settingsCategories.ts`（修改）<br>`apps/desktop/src/renderer/src/components/SettingsPage.vue`（修改）<br>`apps/desktop/src/renderer/src/components/VirtualDirectorySettingsPanel.vue`（新建）<br>`apps/desktop/src/renderer/src/components/BookActionMenu.vue`（修改）<br>`apps/desktop/src/renderer/src/components/TreeNodeItem.vue`（小改）<br>`apps/desktop/src/renderer/src/components/virtualDirectoryLabels.ts`（新建） | 设置页「实验性功能 → 虚拟目录」单书管理面板、单书目录结构预览弹窗、冲突处理弹窗、左侧创作空间书籍 `⋯` / 右键菜单快捷入口与中英文文案 |

---

## 10. 分阶段落地计划

| 阶段 | 范围与核心交付 | 验收标准 |
| --- | --- | --- |
| **一期（MVP，单书双向闭环完整可用）** | 1. 设置页「实验性功能 → 虚拟目录」总开关、根目录校验、单书添加/启停/打开/目录预览/提示词复制<br>2. 左侧创作空间 `BookActionMenu`（`⋯` 与右键）快捷开启/打开/停止映射<br>3. 单书自包含目录投影（`AGENTS.md`、`GEMINI.md`、`TOOLS.md`、`book/` 6 体裁、`active/`、`.agents/skills/`、`library/`、`tools/dw.py`、`tasks/`）<br>4. 双向实时同步、三层防循环、`SharedAssetSyncHub` 多书广播防冲突、直接删普通文件进 30 天回收站 + 3 秒 >5 文件熔断 + 核心框架与只读内置库保护 | 1. Vitest 覆盖三层防循环、多书共享资产扇出广播与并发冲突副本、直接删除转 `TrashStore` 与批量熔断器、核心三阶段/内置只读库自愈、DW 预设 Schema 校验失败恢复、单书队列越权拦截<br>2. 在 Gemini App Task 模式挂载单书目录，0 网络弹窗完成：读 `GEMINI.md` 写正文回显编辑器 → 反向优化已绑定技能并广播到另一本映射书 → 删普通章节进入回收站并还原 → `dw.py` 绑定新素材库自动迁入 `active/` |
| **二期（体验增强）** | 1. 冲突弹窗内置可视化 Diff（复用 `packages/shared/src/bounded-myers-diff.ts`）<br>2. 改书名后在设置页提供一键「重命名本地映射文件夹」辅助动作<br>3. 队列支持流式进度文件（`tasks/progress/<reqId>.jsonl`），供 `dw.py run-agent --wait --stream` 实时回显内置智能体执行轨迹 | 冲突对比与长耗时智能体进度均可在单书内零弹窗完整闭环 |

---

## 11. 已定稿结论与剩余可选取舍

### 11.1 已定稿结论回顾【已确认】

- **D1**：总开关默认关闭，手动开启后按单本书籍选择性开启映射。
- **D2**：关闭总开关或停止单书映射时仅停止同步监听并置 `offline`，保留本地文件夹不自动删除。
- **D3**：普通可删章节/条目文件允许直接删除并自动转入 30 天外部回收站，配 3 秒 >5 文件批量误删熔断；作品根、核心必选框架与只读内置库保留硬保护自愈。

### 11.2 重修后新增的 3 项架构细节取舍（方案已按推荐项落地，进入编码前可随时微调）

| 编号 | 决策点 | 选项 A（推荐，已写入本方案与原型） | 选项 B | 取舍依据 |
| --- | --- | --- | --- | --- |
| **N1** | **单书内未绑定全局库（`library/`）的默认策略** | 默认**投影全部未绑定技能/素材/预设**到 `library/`（与 `active/` 互斥不重复），并在设置页提供开关可关闭为仅留 `_catalog.json` | 默认只投影 `active/`，查看其他库必须先调 `dw.py` | 选项 A 让 Gemini 在单书目录内可直接阅读、对比、反向优化任何软件技能/素材/预设，完全贴合双向创作闭环；开关兜底大库性能 |
| **N2** | **单书内 `tools/dw.py` 是否允许操作其他书** | **严格锁定当前书**（只允许读写本书 + 全部共享技能/素材/预设/团队），拒绝读写删除其他未挂载作品 | 允许通过 `dw.py` 跨书读写任意作品 | 选项 A 彻底贯彻「挂载一本书就专注这一本书、不串书」，把误操作爆炸半径严格限制在单书内 |
| **N3** | **单书本地文件夹命名方式** | 优先使用清洗后的 `<书名>/`（如 `沧海纪/`），仅同名碰撞时追加 `__<id8>`，并在配置中锁定 `folderName` | 一律强制 `<体裁>-<书名>__<id8>/` | 选项 A 对人类在 Finder/Explorer 和 Gemini 选文件夹最友好，锁定 `folderName` 避免改书名时打断正在进行的 Gemini Task |
