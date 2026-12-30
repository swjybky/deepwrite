# 对外操作与回收站

最近实测：2026-12-29（手搓修改记录工具与回收站、单条目绑定）。

用户在「设置 → 对外操作」管理本机与局域网 MCP 接入：开关外部控制权限、查看 7 个客户端 stdio 接入命令与 HTTP 接入地址/令牌、安装操作指南 Skill、管理已允许的智能体列表（支持撤销）、查看外部智能体操作日志，以及在「回收站」恢复外部智能体删除的作品、资料库或团队。远程 MCP 已迁至「设置 → 官方小站 → 官方 MCP」（见 [设置与模型](./settings-models.md)），本页不再包含旧「对外 MCP（实验性）」与本机配对批准弹窗。

## Sub-features

- `external-panel-inspect` 打开「设置 → 对外操作」，核对总开关、7 个客户端接入方式标签、7 个 Skill 安装目标（含 WorkBuddy）+ 其他下载、已允许列表与最近操作记录（客户端、回收站、最近操作均按 10 条分页，超出时显示「加载更多」）。
- `external-http-mcp` 「HTTP 接入」卡片：开关打开时显示本机 `http://127.0.0.1:<端口>/mcp`、各局域网地址（仅 10/172.16-31/192.168 私网段，监听 `0.0.0.0`）与打码令牌（显示/复制/重新生成）；端口和令牌存于 `profile/config/external-control-http.json`（dwtest 实例端口通常为 39218，被占用时随机）。用 MCP SDK 客户端以 `deepwrite-dwtest` 作为 clientInfo 名称连接（避免触发原生批准框），核对 `get_app_status`；重新生成后旧令牌返回 401。确认框是 `alertdialog`，确认按钮用 `--role button --name 重新生成令牌 --exact --nth 1`（`--dialog` 找不到它）。
- `external-revoke-client` 对非 `deepwrite-dwtest` 的已允许客户端点击「撤销」，列表与 `external-control.json` 同步移除。
- `external-trash-restore` 外部智能体通过 `manage_work` 删除作品或通过 `delete_manual_revisions` / `import_manual_revisions(replace)` 清空手搓修改记录与经验后，在「回收站」（或 `restore_trash_item`）恢复，`list_trash` 清空且数据还原。
- `external-work-structure` 外部 MCP 读写短篇、剧本、长篇结构，校验全局剧情阶段、版本冲突、长篇影响确认和恢复。
- `external-work-settings` 外部 MCP 读写书籍上下文及素材、技能（含整库与单条目 `linkedMaterialEntries` / `linkedSkillEntries`）、团队绑定，并核对保存与界面刷新。
- `external-manual-revisions` 外部 MCP 读写手搓修改记录与沉淀经验（`get_manual_revisions`、`write_manual_experience`、`import_manual_revisions`、`delete_manual_revisions`、`run_manual_revision_optimize`），删除与覆盖会先备份进回收站（`kind: "manual_revisions"`，「手搓修改记录与经验」）。
- `external-approval-native` 新外部客户端首次接入的系统原生批准框（`verified-unreachable`，会弹在用户屏幕上且默认拒绝）。

## How to get to it (user POV)

- 「作 作者」→「设置」→「对外操作」。也可在设置里搜索旧名称「外部智能体」。
- 在「已允许的智能体」右侧点「撤销」移除客户端授权。
- 在「回收站」对应条目的右侧点「恢复」还原被外部智能体删除的项目。
- 远程 MCP 接入入口在「设置 → 官方小站 → 官方 MCP」（见 [设置与模型](./settings-models.md)）。
- 外部控制接口：`list_trash`、`restore_trash_item`，以及作品结构、上下文及绑定工具（无需点 UI）。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。`external-control.json` 中已包含 `deepwrite-dwtest`（**绝不撤销**）。

- **打标记。** `pnpm -s dwtest logs mark before-external`。
- **准备回收站测试作品。** 用控制接口创建并删除一部临时短篇：
  - `pnpm -s dwtest app call manage_work --args '{"action":"create","type":"short","title":"回收站测试","genre":"悬疑"}'`（记下返回 `id`）
  - `pnpm -s dwtest app call manage_work --args '{"action":"delete","workId":"<id>"}'`（返回值含 `trashId`）
  - 第二视角：`pnpm -s dwtest app call list_trash` 中出现 `title: "回收站测试"`、`kind: "project"`。
- **进入对外操作设置页。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 设置`、`pnpm -s dwtest ui click --role button --name 对外操作`。`ui snapshot --role main --nth 1` 显示「允许外部智能体操作软件 `[checked]`」、接入方式 7 个 tab（Claude Code / Codex / DeepSeek Harness / ZCode / Kimi Code / Antigravity / 其他）、已允许的智能体（含 `deepwrite-dwtest`）、回收站（含「回收站测试」）与最近操作记录。截图保存至 `<日期>-external-control/1-trash-list.png`。
- **从回收站恢复作品。** 找到「回收站测试」对应的「恢复」按钮（位于首项时为 `--nth 0`），运行 `pnpm -s dwtest ui click --role button --name 恢复 --nth 0`。截图保存至 `<日期>-external-control/2-after-restore.png`，保存 `ui snapshot --role main --nth 1 --out <日期>-external-control/2-after-restore.aria.txt`。
- **第二视角核对恢复。** `pnpm -s dwtest app call list_trash` 不再包含「回收站测试」；`pnpm -s dwtest app call list_works` 重新列出 `title: "回收站测试"`。
- **验证撤销客户端（使用测试桩客户端）。** 若需测撤销，先在 `~/.deepwrite-verify/envs/default/profile/config/external-control.json` 的 `clients` 末尾追加一个假客户端（如 `probe-client`），在设置里切到其他分类再切回「对外操作」刷新列表（若已有超过 10 个客户端需先点「加载更多」），先用 `ui snapshot` 确认 `probe-client` 对应的「撤销」序号（仅含 `deepwrite-dwtest` 与 `probe-client` 时为 `--nth 1`），点击后核对界面与 `external-control.json` 中该项消失，且 `dwtest app call get_app_status` 仍正常。
- **外部结构变更。** 对隔离实例的短篇/剧本调用 `get_catalog_structure`，记录 `projectRevision`，以 `manage_catalog_structure` 的 `domain: "draft", mutation: {type: "createSection", title: "MCP新建小节"}` 创建小节；用返回的小节 id、最新 revision 改名及删除，删除结果的 `trashId` 可恢复。剧情阶段 `domain: "plot"` 的定义变更影响所有短篇、剧本，删除需 `confirmDelete: true`。第二视角检查 `get_work` 和创作空间侧栏。
- **长篇结构变更。** 先调用 `get_long_structure({workId})`，取卷、章等 id。将 `workId` 和操作数组 `operations` 传给 `preview_long_structure`，例如新卷操作 `{type: "volume.create", volume: {id: "volume_mcp", title: "MCP新卷", order: 2, summary: ""}}`（order 使用当前卷数 + 1）。核对影响后，使用同一客户端调用 `manage_long_structure({previewToken})`，直接复制预览结果顶层的凭证。`requiresConfirmation` 为 false 时也要传凭证。有效期见 `previewExpiresAt`，最长 10 分钟。再次提交同一个凭证应返回 `external.stale_revision`。删除操作返回恢复点时可调 `restore_long_structure`。在对应目录核对标题和磁盘文档。
- **旧客户端与并发保护。** 对同一个条目预览两个不同的改名操作。用第二次的 `workId`、`operations`、`updatedAt` 和 `expectedImpact: preview.confirmation` 调 `manage_long_structure`，应成功。再提交第一次的凭证，应返回 `external.stale_revision`，读回仍为第二次的名称。凭证和不匹配的作品或操作一起提交时应返回 `external.invalid_input`。
- **书籍上下文和绑定。** 调用 `get_work_context`，以返回 revision 调用 `update_work_context` 写入测试内容，再次读取并核对书籍目录的 `AGENTS.md`。调用 `get_work_bindings`，从 `list_libraries`、`list_agent_teams` 选择 id，以 `update_work_bindings` 和最新 revision 替换相应 `linkedMaterialLibraryIds`、`linkedSkillLibraryIds`、单条目映射 `linkedMaterialEntries` / `linkedSkillEntries`（长篇另含 `linkedResourceStageScopes`）或单独的 `teamIds`；空列表解绑。第二视角通过 `get_work` 和书籍绑定详情核对。旧 revision、跨类型团队和错误库 id 应被拒绝。
- **手搓修改记录工具与回收站恢复。** 调用 `write_manual_experience` 为测试作品写入沉淀经验，用 `get_manual_revisions` 读回 `experience.content`；调用 `delete_manual_revisions`（`{"workId":"<id>","clearExperience":true}`，也可传 `recordIds` 或 `clearAllRecords: true`）清空后，核对返回值含 `trashId` 且 `list_trash` 出现 `kind: "manual_revisions"`、`title: "<书名> · 手搓修改记录与经验"`；再调用 `restore_trash_item`（或在「对外操作 → 回收站」点「恢复」）还原并再次用 `get_manual_revisions` 核对内容恢复。`import_manual_revisions` 支持 `append` / `replace`（后者同样备份旧数据到回收站），`run_manual_revision_optimize` 走真实模型优化指定文档。
- **并发刷新。** 打开测试短篇的「管理 → 短篇上下文」，先通过外部工具更新，确认面板直接显示新内容。再输入未保存草稿并从外部更新，草稿仍在，单击「保存上下文」不会覆盖外部版本；通过「放弃草稿并重新加载」显示最新文本。打开「绑定」面板时从外部解绑及重绑团队，核对「团队」数量与项实时更新。
- **日志。** `pnpm -s dwtest logs --errors --since before-external` 为 `clean: true`。

## Gotchas

- **安全红线**：不要点「操作指南 Skill」区域的任何「安装」或「下载」按钮（它们会写入用户真实的 `~/.claude`、`~/.codex` 等目录）；不要点接入命令旁的「复制」（会写剪贴板）；不要点 `deepwrite-dwtest` 的「撤销」（会切断 dwtest 控制接口）；不要点回收站的「清空」。
- 对外操作设置页只在挂载时读取一次配置；如果你在磁盘改了 `external-control.json` 或在外部删了作品，需先点左侧另一个设置分类再切回「对外操作」刷新。
- 回收站可能有多个条目（例如之前删过的团队），点「恢复」前先看 `ui snapshot` 确认 `--nth` 序号对应目标条目。
