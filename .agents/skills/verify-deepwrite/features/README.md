# DeepWrite 验证地图

这里是验证 DeepWrite 用户可见行为的维护来源。驱动前先读这一页，再按对应功能页操作。所有命令来自测试 CLI `pnpm -s dwtest`（见上级 `SKILL.md`）。

## Baseline preconditions

- 实例由本次验证用 `pnpm -s dwtest env start` 启动，数据在 `~/.deepwrite-verify/envs/default/`。不驱动不是本 CLI 启动的实例。
- `pnpm -s dwtest env doctor` 返回 `healthy: true`。
- 首次准备环境会复制已有的小站登录状态。先用 `ui snapshot` 查看左下角作者按钮，已登录时将示例中的「作 作者」替换成实际可访问名。仅在未登录时验证登录弹窗。
- 「温馨提醒」公告已关闭（`ui click --role button --name 我知道了`，直到 `ui wait --role dialog --name 温馨提醒 --gone` 通过）。
- 空环境出厂就有：内置技能库「基础长篇团队操作技能库」、内置素材分组「基础长篇」（3 个库）、默认模型 Deepseek-v4.1-flash。没有任何作品。全新配置中 `experimentalAntigravity` 与 `experimentalDwPreset` 默认为 `true`；复用旧 `env`（`env reset` 会保留 `profile/config/`）时先核对开关状态。
- 需要干净状态时：`env stop` → `env reset` → `env start`。

## Driving conventions

- 每个功能页从基线状态开始，除非它的 Preconditions 另有要求。
- 先 `ui snapshot` 再点；定位用 `--role` + `--name`，弹窗内加 `--dialog`。不用坐标。
- 示例中的作品名、作者昵称与模型名按当前隔离实例的快照填写。
- 操作前 `logs mark before-<功能>`，操作后 `logs --errors --since before-<功能>`。
- 改了数据后不必还原：下一次需要干净状态就 `env reset`。证据不在环境里，reset 不会删。

## Proof and skip reporting

- 记录用户动作和动作后的状态，不只是最后一屏。
- 界面证据：一张截图（含 DeepWrite 窗口）加一份 ARIA 快照。
- 变更证据：控制接口或磁盘的第二视角读回，加上日志 clean。
- 每份证据放在 `~/.deepwrite-verify/evidence/<日期>-<功能>/`，报告里写明功能和走的入口。
- 走不到的入口写明尝试的命令和缺的前置条件；不能用另一条入口的结果冒充这条入口已验证。

## Feature entry contract

每页以 H1 标题加一段用户可见行为说明开头，然后按顺序恰好四个 H2：

1. `Sub-features`：短 ID，每条一行。
2. `How to get to it (user POV)`：用户能走的每个入口。
3. `Driving it with dwtest`：先写 `Preconditions:`，再用带标签的条目把用户动作、确切命令和可观察结果配对。
4. `Gotchas`：会浪费或作废一次验证的坑。

不写实现细节，只写用户路径、稳定的可访问名、需要的状态、命令和可观察的证据。每页标题下注明最近一次实测日期。

## Features

- [新建书籍](./new-book.md)：从侧栏按钮或快捷键新建短篇，设置短篇默认剧情阶段，管理模板与按模板新建，图谱入口与浮窗，选分类、空书名校验、取消与创作空间分组，侧栏、控制接口、磁盘三处核对。
- [长篇作品](./long-workspace.md)：新建长篇、新增分卷与小节、空白章节手搓修改记录、章节正文编辑自动保存与控制接口读回。
- [剧本杀作品](./mystery.md)：新建剧本杀、直接新增角色、「剧本杀 · 管理」上下文与防剧透开本包导出/迁移分享弹窗。
- [学术写作作品](./academic.md)：新建学术作品、正文新建小节、研究底座新建文献/证据卡、「学术写作 · 管理」与学术稿件导出弹窗。
- [剧本作品](./script.md)：新建剧本、选分类、在剧集末尾新建剧集、正文/状态页签与导出剧集正文弹窗。
- [自媒体文作品](./wemedia.md)：新建自媒体文、选题/提纲/正文三阶段、「自媒体 · 管理」阶段结构与上下文及正文发布/迁移导出。
- [素材库与技能库](./libraries.md)：新建素材库与技能库、新增与编辑条目、管理智能体对话、绑定到作品及复制内置库。
- [智能体写作](./workspace-agent.md)：查看上下文用量，用真实模型在自动批准与审批模式下改稿、查看版本记录、多次写入记录及停止生成。
- [智能体团队](./agent-teams.md)：新建团队、使用说明与自动生成、新增子智能体、按预设添加、多团队绑定、切换团队模式与 `#` 点名。
- [DW 预设](./dw-preset.md)：默认开启的 DW 预设工作台、新建预设、编辑掌世者/部件/搭配及试运行本地请求预览与回收站。
- [Antigravity 集成](./antigravity.md)：查看本机 CLI、系统代理、Google 账号与模型状态、新书默认及模型选择器 Antigravity 页签。
- [设置与模型](./settings-models.md)：作者菜单（联系作者 QQ 群、版本更新、登录）、侧栏布局切换、六类创作空间与资料库提示词、默认审批方式、外观主题、官方小站三页签（模型/智能体/官方 MCP）、10 条分页「加载更多」、本机 Codex/Claude Code/Pi、Gemini APP 虚拟目录与会话级模型选择器。
- [作品导出](./export.md)：在发布导出中切换五种格式，核对各创作类型导出弹窗、迁移分享范围与跨环境导入、原生保存框与剪贴板边界。
- [外部智能体与回收站](./external-control.md)：本机与 HTTP MCP 接入、10 条分页列表、撤销测试客户端、从回收站恢复外部删除的作品、结构预览凭证与书籍上下文/绑定工具。
- [本地备份与迁移](./local-backup.md)：使用 `ui backup-paths` 导出 `.dwbackup.zip`、坏项目容错提示并核对导入预览弹窗。
- [更多功能](./more-features.md)：独立聊天助手、风向标、拆书分析（含 EPUB 导入）、6 项隐藏工具配置与恢复默认，以及双端同步（含官方同步直传/3 天中转）和资源广场的账号与网络前提。
