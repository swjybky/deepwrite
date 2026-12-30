# 剧本杀作品

最近实测：2026-12-29。

用户在创作空间新建剧本杀作品，配置题材、人数规格、预计幕数与正文人称；侧栏按「真相与统筹、角色与选角、分幕人物本、线索与演绎、主持人手册」五个阶段组织。用户可直接新增角色（自动生成对应分幕剧本），并通过作品菜单打开「防剧透开本包导出」弹窗。

## Sub-features

- `mystery-create` 通过「新建书籍」→「剧本杀」页签创建剧本杀，配置人数规格与预计幕数。
- `mystery-add-role` 在「角色与选角」新增角色，直接生效并同步生成各幕视角提纲与玩家剧本。
- `mystery-manage-context` 作品「更多操作」→「管理」打开「剧本杀 · 管理」，查看盘面/设定/角色/幕次/搜证轮次、「剧本杀上下文」（`AGENTS.md`）与「沉淀经验」。
- `mystery-export-dialog` 作品「更多操作」→「导出」打开「防剧透开本包导出」弹窗，核对「导出类型」（发布导出 / 迁移分享）、格式与分本排布选项（发布导出不点原生目录框；迁移分享可用 `ui share-paths`）。

## How to get to it (user POV)

- 左侧栏「新建书籍」→「剧本杀」页签 → 填写书名、题材、人数规格、预计幕数与正文人称 → 点「创建剧本杀」。
- 侧栏在「角色与选角」行点「在角色与选角新增条目」新增角色。
- 作品行点「<书名>更多操作」→「管理」打开「剧本杀 · 管理」；点「导出」打开「防剧透开本包导出」。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。

- **打标记。** `pnpm -s dwtest logs mark before-mystery`。
- **新建剧本杀。** 运行 `pnpm -s dwtest ui click --role button --name "新建书籍 Ctrl N"`、`pnpm -s dwtest ui click --dialog --role tab --name 剧本杀`、`pnpm -s dwtest ui fill --dialog --placeholder 请输入剧本杀名称 --value 迷雾庄园`（默认硬核推理、6 人、4 幕、第二人称，可按需修改 `spinbutton "人数规格"` / `spinbutton "预计幕数"`）。截图保存至 `<日期>-mystery/1-create-dialog.png`。
- **确认创建。** 运行 `pnpm -s dwtest ui click --dialog --role button --name 创建剧本杀`、`pnpm -s dwtest ui wait --role dialog --name 新建剧本杀 --gone`。侧栏展开五阶段目录。
- **新增角色。** 运行 `pnpm -s dwtest ui click --role button --name 在角色与选角新增条目`，在 `dialog "新建角色"` 中运行 `pnpm -s dwtest ui fill --dialog --label 名称 --exact --value 林管家`、`pnpm -s dwtest ui click --dialog --role button --name 新增条目`、`pnpm -s dwtest ui wait --role dialog --name 新建角色 --gone`（无预览确认步，直接生效）。保存侧栏快照至 `<日期>-mystery/2-after-role.aria.txt`。
- **检查防剧透导出弹窗。** 运行 `pnpm -s dwtest ui click --role button --name 迷雾庄园更多操作`、`pnpm -s dwtest ui click --role menuitem --name 导出`。`ui snapshot --dialog` 显示 `dialog "防剧透开本包导出"`，顶部有「导出类型」（默认选中「发布导出」，可切「迁移分享」）；发布导出下含「文件格式」（Word 文档 `.docx` / Markdown 文本 `.md`）、「玩家分本排布」（按角色 / 按角色和幕）与「选择导出位置」。运行 `pnpm -s dwtest ui click --dialog --text 迁移分享 --exact` 后切换为「迁移分享范围」（导出本书 / 导出所有）与「选择保存位置」。截图保存至 `<日期>-mystery/3-export-dialog.png`，按 `Escape` 关闭（发布导出不点「选择导出位置」）。
- **检查「剧本杀 · 管理」上下文。** 运行 `pnpm -s dwtest ui click --role button --name 迷雾庄园更多操作`、`pnpm -s dwtest ui click --role menuitem --name 管理`、`pnpm -s dwtest ui wait --role dialog --name "剧本杀 · 管理"`，核对左侧「上下文」下包含「剧本杀上下文」与「沉淀经验」，点 `pnpm -s dwtest ui click --dialog --role button --name 剧本杀上下文` 核对 `AGENTS.md` 编辑区，按 `Escape` 关闭。
- **第二视角核对。** `pnpm -s dwtest app call list_works` 查到 `type: "mystery"`、`title: "迷雾庄园"` 的 `id`；`app call get_work --args '{"workId":"<id>"}'` 返回的文档包含「林管家 / 第一幕~第四幕 · 视角提纲与玩家剧本」；磁盘目录位于 `~/.deepwrite-verify/envs/default/workspace/mystery-books/迷雾庄园/`。
- **日志。** `pnpm -s dwtest logs --errors --since before-mystery` 为 `clean: true`。

## Gotchas

- 剧本杀作品单独存放在 `workspace/mystery-books/`，不在 `workspace/books/` 下。
- 新增角色弹窗标题是「新建角色」，字段定位用 `--dialog --label 名称 --exact`，提交按钮是「新增条目」，点完直接写入，没有 preview 步骤。
- 「防剧透开本包导出」中「发布导出」的「选择导出位置」会弹出系统原生目录选择框，无法用 dwtest 驱动（`verified-unreachable`）；切换到「迁移分享」后的「选择保存位置」可通过 `ui share-paths --save` 驱动（见 [作品导出](./export.md)）。
