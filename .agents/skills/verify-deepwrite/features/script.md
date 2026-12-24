# 剧本作品

最近实测：2026-12-23（含正文/状态页签与导出剧集正文弹窗），全程用 dwtest 驱动。

用户在创作空间新建剧本作品，选定剧本分类后自动创建人物、剧情与剧集（默认带「第一集」）；用户可在「剧集」下新建后续剧集并在右侧编辑器撰写正文与状态。

## Sub-features

- `script-create` 通过「新建书籍」→「剧本」页签选分类并创建剧本。
- `script-add-episode` 在「剧集」末尾新建剧集并保存到正文文件夹，可在右侧切换「正文」与「状态」页签。
- `script-export-dialog` 作品「更多操作」→「导出」打开「导出剧集正文」弹窗（支持「发布导出」与「迁移分享」）。

## How to get to it (user POV)

- 左侧栏「新建书籍」→「剧本」页签 → 填书名、选分类 → 点「创建剧本」。
- 展开剧本的「剧集」→ 点「在剧集末尾新建剧集」打开弹窗创建新剧集。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。

- **打标记。** `pnpm -s dwtest logs mark before-script`。
- **新建剧本。** 运行 `pnpm -s dwtest ui click --role button --name "新建书籍 Ctrl N"`、`pnpm -s dwtest ui click --dialog --role tab --name 剧本 --nth 0`、`pnpm -s dwtest ui fill --dialog --role textbox --name 书名 --value 剧本验证`、`pnpm -s dwtest ui click --dialog --text 悬疑 --exact`。截图保存至 `<日期>-script/1-create-dialog.png`。点 `pnpm -s dwtest ui click --dialog --role button --name 创建剧本`，等 `pnpm -s dwtest ui wait --role dialog --name 新建剧本 --gone`。
- **新建剧集并核对页签与导出弹窗。** 运行 `pnpm -s dwtest ui click --role button --name 在剧集末尾新建剧集`，在 `dialog "新建剧集"` 中运行 `pnpm -s dwtest ui fill --dialog --role textbox --name 剧集名称 --value 第二集`、`pnpm -s dwtest ui click --dialog --role button --name 确认新建 --exact`、`pnpm -s dwtest ui wait --role dialog --name 新建剧集 --gone`。运行 `pnpm -s dwtest ui click --role tab --name 状态 --exact` 与 `pnpm -s dwtest ui click --role tab --name 正文 --exact` 核对右侧页签切换。运行 `pnpm -s dwtest ui click --role button --name 剧本验证更多操作`、`pnpm -s dwtest ui click --role menuitem --name 导出`、`pnpm -s dwtest ui wait --role dialog --name 导出剧集正文`，核对后点「取消」。
- **证据（后）。** 截图保存至 `<日期>-script/2-after-episode.png`，保存 `ui snapshot --role list --name 创作空间下的内容 --out <日期>-script/2-after-episode.aria.txt`，剧集下列出「第一集」「第二集」。
- **第二视角核对。** `pnpm -s dwtest app call list_works` 查到 `type: "script"`、`title: "剧本验证"`、`genre: "悬疑"` 的 `id`；`app call get_work --args '{"workId":"<id>"}'` 返回的文档含 `第二集 · 正文` 与 `第二集 · 状态`；磁盘目录在 `~/.deepwrite-verify/envs/default/workspace/books/剧本验证/`。
- **日志。** `pnpm -s dwtest logs --errors --since before-script` 为 `clean: true`。

## Gotchas

- 「新建书籍」弹窗里 `tab "剧本"` 与 `tab "剧本杀"` 名称都包含「剧本」，且页签可访问名带副标题，`--role tab --name 剧本` 会报 `ui.ambiguous`；必须加 `--nth 0`（剧本排在剧本杀之前）。
- 剧本分类和短篇一样是视觉隐藏的原生单选框，点分类文字：`--dialog --text 悬疑 --exact`。
- 「在剧集末尾新建剧集」会弹出「新建剧集」对话框，提交按钮是「确认新建」（需 `--dialog --exact`）。
