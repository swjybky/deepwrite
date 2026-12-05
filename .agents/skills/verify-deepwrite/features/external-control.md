# 外部智能体与回收站

最近实测：2026-12-02，全程用 dwtest 驱动。

用户在「设置 → 外部智能体」管理本机 MCP 接入：开关外部控制权限、查看各客户端接入命令、管理已允许的智能体列表（支持撤销）、查看外部智能体操作日志，以及在「回收站」恢复外部智能体删除的作品、资料库或团队。

## Sub-features

- `external-panel-inspect` 打开「设置 → 外部智能体」，核对总开关、7 个客户端接入方式标签、已允许列表与最近操作记录。
- `external-revoke-client` 对非 `deepwrite-dwtest` 的已允许客户端点击「撤销」，列表与 `external-control.json` 同步移除。
- `external-trash-restore` 外部智能体通过 `manage_work` 删除作品后，在「回收站」点「恢复」，作品回到列表且从 `list_trash` 消失。
- `external-approval-native` 新外部客户端首次接入的系统原生批准框（`verified-unreachable`，会弹在用户屏幕上且默认拒绝）。

## How to get to it (user POV)

- 「作 作者」→「设置」→「外部智能体」。
- 在「已允许的智能体」右侧点「撤销」移除客户端授权。
- 在「回收站」对应条目的右侧点「恢复」还原被外部智能体删除的项目。
- 外部控制接口：`list_trash`、`restore_trash_item`。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。`external-control.json` 中已包含 `deepwrite-dwtest`（**绝不撤销**）。

- **打标记。** `pnpm -s dwtest logs mark before-external`。
- **准备回收站测试作品。** 用控制接口创建并删除一部临时短篇：
  - `pnpm -s dwtest app call manage_work --args '{"action":"create","type":"short","title":"回收站测试","genre":"悬疑"}'`（记下返回 `id`）
  - `pnpm -s dwtest app call manage_work --args '{"action":"delete","workId":"<id>"}'`（返回值含 `trashId`）
  - 第二视角：`pnpm -s dwtest app call list_trash` 中出现 `title: "回收站测试"`、`kind: "project"`。
- **进入外部智能体设置页。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 设置`、`pnpm -s dwtest ui click --role button --name 外部智能体`。`ui snapshot --role main --nth 1` 显示「允许外部智能体操作软件 `[checked]`」、接入方式 7 个 tab（Claude Code / Codex / DeepSeek Harness / ZCode / Kimi Code / Antigravity / 其他）、已允许的智能体（含 `deepwrite-dwtest`）、回收站（含「回收站测试」）与最近操作记录。截图保存至 `<日期>-external-control/1-trash-list.png`。
- **从回收站恢复作品。** 找到「回收站测试」对应的「恢复」按钮（位于首项时为 `--nth 0`），运行 `pnpm -s dwtest ui click --role button --name 恢复 --nth 0`。截图保存至 `<日期>-external-control/2-after-restore.png`，保存 `ui snapshot --role main --nth 1 --out <日期>-external-control/2-after-restore.aria.txt`。
- **第二视角核对恢复。** `pnpm -s dwtest app call list_trash` 不再包含「回收站测试」；`pnpm -s dwtest app call list_works` 重新列出 `title: "回收站测试"`。
- **验证撤销客户端（使用测试桩客户端）。** 若需测撤销，先在 `~/.deepwrite-verify/envs/default/profile/config/external-control.json` 的 `clients` 末尾追加一个假客户端（如 `probe-client`），在设置里切到其他分类再切回「外部智能体」刷新列表，对 `probe-client` 对应的「撤销」按钮（`--nth 1`）点击后，核对界面与 `external-control.json` 中该项消失，且 `dwtest app call get_app_status` 仍正常。
- **日志。** `pnpm -s dwtest logs --errors --since before-external` 为 `clean: true`。

## Gotchas

- **安全红线**：不要点「操作指南 Skill」区域的任何「安装」或「下载」按钮（它们会写入用户真实的 `~/.claude`、`~/.codex` 等目录）；不要点接入命令旁的「复制」（会写剪贴板）；不要点 `deepwrite-dwtest` 的「撤销」（会切断 dwtest 控制接口）；不要点回收站的「清空」。
- 外部智能体设置页只在挂载时读取一次配置；如果你在磁盘改了 `external-control.json` 或在外部删了作品，需先点左侧另一个设置分类再切回「外部智能体」刷新。
- 回收站可能有多个条目（例如之前删过的团队），点「恢复」前先看 `ui snapshot` 确认 `--nth` 序号对应目标条目。
