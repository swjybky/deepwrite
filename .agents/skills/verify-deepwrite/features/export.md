# 作品导出

2026-12-14 用 dwtest 实测了短篇的 TXT 格式切换与迁移分享范围。

用户在侧栏作品菜单选择「导出」后，弹出「导出正文」对话框，提供 DOCX、TXT、EPUB、Markdown 与「复制正文」五种导出方式。文件保存依赖系统原生保存框，「复制正文」会写入系统剪贴板，均在边界处停步核对。

## Sub-features

- `export-open-dialog` 通过「<书名>更多操作」→「导出」打开「导出正文」弹窗并查看五种格式选项。
- `export-select-format` 在弹窗内切换导出格式单选框（如 TXT 纯文本）。
- `export-share` 选择「迁移分享」后，核对「导出本书」和「导出所有」两种 ZIP 打包范围。
- `export-save-native` 「选择保存位置」调用系统原生保存框（`verified-unreachable`）。
- `export-copy-clipboard` 「复制正文」写入系统剪贴板（未经用户同意不点击）。

## How to get to it (user POV)

- 左侧栏创作空间在目标作品行点「<书名>更多操作」→「导出」。
- 在「导出正文」弹窗选择格式，点「选择保存位置」保存文件（或选「复制正文」复制到剪贴板），点「取消」关闭。
- 需要跨设备导入时，在同一弹窗选择「迁移分享」。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭；至少有一部短篇作品（如「导出验证」）。

- **打标记。** `pnpm -s dwtest logs mark before-export`。
- **打开导出弹窗。** 运行 `pnpm -s dwtest ui click --role button --name 导出验证更多操作`、`pnpm -s dwtest ui click --role menuitem --name 导出`、`pnpm -s dwtest ui wait --role dialog --name 导出正文`。
- **核对五种格式并切换。** `ui snapshot --dialog` 列出五个单选框：`DOCX 文档`（默认 `[checked]`）、`TXT 纯文本`、`EPUB 电子书`、`Markdown（.md）`、`复制正文`。运行 `pnpm -s dwtest ui click --dialog --text "TXT 纯文本" --exact`，再 `ui snapshot --dialog` 核对 `TXT 纯文本` 为 `[checked]`。
- **核对迁移分享。** 运行 `pnpm -s dwtest ui click --dialog --text 迁移分享 --exact`、`pnpm -s dwtest ui snapshot --role dialog --name 导出正文`。核对「导出本书」默认选中，「导出所有」说明中包含关联的素材库、技能库、智能体团队和团队关联的 DW 预设。
- **关闭弹窗。** 运行 `pnpm -s dwtest ui click --dialog --role button --name 取消`、`pnpm -s dwtest ui wait --role dialog --name 导出正文 --gone`。
- **日志。** `pnpm -s dwtest logs --errors --since before-export` 为 `clean: true`。

## Gotchas

- 格式单选框与新建书籍分类类似，推荐点选项文字（如 `--dialog --text "TXT 纯文本" --exact`）再用 snapshot 核对 `[checked]`。
- 「选择保存位置」会弹出系统原生保存框，Playwright 无法操控，属于 `verified-unreachable`，不要点击。
- 未经用户同意不要点击「复制正文」，避免覆盖用户的系统剪贴板。
- 剧本杀作品的「导出」打开的是专属的「防剧透开本包导出」弹窗，见 [剧本杀作品](./mystery.md)。
