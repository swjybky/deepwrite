# 自媒体文作品

最近实测：2026-12-23，全程用 dwtest 驱动。

用户在创作空间新建自媒体文作品，选定分类（行业分析、观点评论、干货教程、人物故事、产品评测、其他）后默认创建「选题」「提纲」「正文」三个阶段；可通过作品菜单的「管理」调整本作品阶段结构与编辑「自媒体上下文」（`AGENTS.md`），并在「导出」弹窗中仅发布导出正文阶段或进行 ZIP 迁移分享。

## Sub-features

- `wemedia-create` 通过「新建书籍」→「自媒体文」页签填书名、选分类并创建作品，侧栏展开「选题」「提纲」「正文」。
- `wemedia-manage` 通过「<书名>更多操作」→「管理」打开「自媒体 · 管理」，查看「阶段结构」与「自媒体上下文」（`AGENTS.md`）。
- `wemedia-export-dialog` 通过「<书名>更多操作」→「导出」打开「导出正文」，核对「发布导出」（说明仅导出正文阶段）与「迁移分享」分支。

## How to get to it (user POV)

- 左侧栏顶部「新建书籍」（或 `Meta+N` / `Control+N`）→ 选「自媒体文」页签 → 填书名、选「自媒体文分类」→ 点「新建自媒体文」。
- 侧栏在作品行点「<书名>更多操作」→「管理」打开「自媒体 · 管理」，切换「阶段结构」和「自媒体上下文」。
- 侧栏在作品行点「<书名>更多操作」→「导出」打开「导出正文」弹窗。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。

- **打标记。** `pnpm -s dwtest logs mark before-wemedia`。
- **新建自媒体文。** 运行 `pnpm -s dwtest ui click --role button --name "新建书籍 Ctrl N"`、`pnpm -s dwtest ui click --dialog --role tab --name 自媒体文`、`pnpm -s dwtest ui fill --dialog --role textbox --name 书名 --value 自媒体验证`、`pnpm -s dwtest ui click --dialog --text 观点评论 --exact`。点 `pnpm -s dwtest ui click --dialog --role button --name 新建自媒体文`，等 `pnpm -s dwtest ui wait --role dialog --name 新建自媒体文 --gone`。
- **证据（创建后）。** 截图保存至 `<日期>-wemedia/1-created.png`，运行 `pnpm -s dwtest ui snapshot --role list --name 创作空间下的内容 --out <日期>-wemedia/1-sidebar.aria.txt`，可见 `button "折叠自媒体验证" [expanded]: 自媒体验证 自媒体` 下的「选题」「提纲」「正文」。
- **核对「自媒体 · 管理」。** 运行 `pnpm -s dwtest ui click --role button --name 自媒体验证更多操作`、`pnpm -s dwtest ui click --role menuitem --name 管理`、`pnpm -s dwtest ui wait --role dialog --name "自媒体 · 管理"`。核对左侧「阶段结构」与「自媒体上下文」，点 `pnpm -s dwtest ui click --dialog --role button --name 自媒体上下文` 核对 `AGENTS.md` 编辑区后按 `Escape` 关闭。
- **核对导出弹窗。** 运行 `pnpm -s dwtest ui click --role button --name 自媒体验证更多操作`、`pnpm -s dwtest ui click --role menuitem --name 导出`、`pnpm -s dwtest ui wait --role dialog --name 导出正文`。`ui snapshot --dialog` 显示「导出类型」（发布导出 / 迁移分享）及「仅导出正文阶段，不包含选题、提纲及自定义阶段」说明。点 `pnpm -s dwtest ui click --dialog --role button --name 取消`。
- **第二视角核对。** `pnpm -s dwtest app call list_works` 查到 `type: "wemedia"`、`title: "自媒体验证"`、`genre: "观点评论"` 的 `id`；磁盘目录位于 `~/.deepwrite-verify/envs/default/workspace/books/自媒体验证/`（含 `stages/topic.md`、`stages/outline.md`、`stages/body.md`、`AGENTS.md`）。
- **日志。** `pnpm -s dwtest logs --errors --since before-wemedia` 为 `clean: true`。

## Gotchas

- 新建弹窗的标题输入框可访问名是「书名」（不是「文章标题」），提交按钮名称是「新建自媒体文」（不是「创建自媒体文」）。
- 「自媒体文分类」与短篇/剧本分类一样是视觉隐藏的单选框，用 `--dialog --text <分类> --exact` 点击文字。
- 自媒体文也支持「按模板新建」、智能体团队的「按预设添加」，以及 Antigravity / Codex / Claude Code 本地智能体来源。
