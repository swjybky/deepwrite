# 作品导出

最近实测：2026-12-29（短篇正文格式规范联动导出）。

用户在侧栏作品菜单选择「导出」后，可发布为 DOCX、TXT、EPUB、Markdown，复制正文，或用「迁移分享」将作品打包到 ZIP 文件。

## Sub-features

- `export-open-dialog` 通过「<书名>更多操作」→「导出」打开「导出正文」弹窗并查看五种格式选项。
- `export-select-format` 在弹窗内切换导出格式单选框（如 TXT 纯文本）；短篇 TXT / Markdown / 复制正文导出遵循「设置 → 正文文本 → 短篇正文格式规范」的紧凑或空行排版。
- `export-share` 选择「迁移分享」后，核对「导出本书」和「导出所有」两种 ZIP 打包范围。
- `share-roundtrip` 导出完整分享包，通过「导入已有作品」预览和导入，核对当前作品和关联资源。
- `long-publish` 长篇发布导出提供 TXT、Markdown、Word 和 EPUB。合并 Word 按番茄规则设置章名，合并 EPUB 按章生成目录。
- `export-save-native` 用 `ui export-paths` 预设一次发布导出的文件或目录，核对保存结果。
- `export-copy-clipboard` 「复制正文」写入系统剪贴板（未经用户同意不点击）。

## How to get to it (user POV)

- 左侧栏创作空间在目标作品行点「<书名>更多操作」→「导出」。
- 在「导出正文」弹窗选择格式，点「选择保存位置」保存文件（或选「复制正文」复制到剪贴板），点「取消」关闭。
- 长篇在「导出长篇」的「发布导出」中选择文件格式和导出方式，按需勾选资料、分卷和章节，点「选择导出位置」或「选择导出文件」。
- 需要跨设备导入时，在同一弹窗选择「迁移分享」。
- 在目标设备点「创作空间新建或导入」→「导入已有作品」→「迁移分享包（ZIP 压缩包）」。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭；短篇路径准备一部短篇作品（如「导出验证」），长篇路径准备一部多章长篇（如「雾港来信」）。

- **打标记。** `pnpm -s dwtest logs mark before-export`。
- **长篇合并 Word。** `ui click --role button --name 雾港来信更多操作` → `ui click --role menuitem --name 导出` → `ui click --dialog --text 'Word（.docx）' --exact` → `ui click --dialog --text 合并为单个文件 --exact`。用 `ui snapshot --role dialog --name 导出长篇` 核对四种格式、默认只选正文和番茄 5 MB 提醒。运行 `ui export-paths --save exports/雾港来信.docx`、`ui click --dialog --role button --name 选择导出文件`。核对成功提示及文件中 `word/document.xml` 的 `Heading1` 段落，按所选章节顺序显示「第1章 章名」。再选后两章并加选「剧情」，确认剧情不是一级标题，章节不从 1 重新编号。
- **长篇合并 EPUB。** 重新打开导出，选择 `ui click --dialog --text 'EPUB 电子书' --exact` 和「合并为单个文件」，用 `ui export-paths --save exports/雾港来信.epub` 预设文件后点「选择导出文件」。核对 `OEBPS/nav.xhtml` 中的目录按原章名依次链接到正文，顺序与 `OEBPS/content.opf` 中的阅读顺序一致。
- **长篇分文件。** 分别选 Word 和 EPUB，保持「分文件导出」，运行 `ui export-paths --open exports/folder`、`ui click --dialog --role button --name 选择导出位置`。核对成功条数及导出目录的「正文」文件夹中每章一个对应格式的文件。
- **打开导出弹窗。** 运行 `pnpm -s dwtest ui click --role button --name 导出验证更多操作`、`pnpm -s dwtest ui click --role menuitem --name 导出`、`pnpm -s dwtest ui wait --role dialog --name 导出正文`。
- **核对导出类型、五种格式并切换。** `ui snapshot --dialog` 顶部显示「导出类型」（`发布导出` `[checked]` / `迁移分享`），下方列出五个发布格式单选框：`DOCX 文档`（默认 `[checked]`）、`TXT 纯文本`、`EPUB 电子书`、`Markdown（.md）`、`复制正文`（选中「复制正文」时底部按钮变为「复制正文」并显示全文字数）。运行 `pnpm -s dwtest ui click --dialog --text "TXT 纯文本" --exact`，再 `ui snapshot --dialog` 核对 `TXT 纯文本` 为 `[checked]`。
- **核对短篇正文格式规范联动导出。** 准备含正文段落的短篇，在默认空行格式（`设置 → 正文文本 → 选择短篇正文格式规范` 为「不缩进，段间空一行」）下用 `ui export-paths --save exports/short-default.txt` 导出 `TXT 纯文本`，核对章节标题与首段间有空行（`\n\n`）；切为紧凑格式（「不缩进，段间不空行」或「缩进两字，段间不空行」）后再次导出到 `exports/short-compact.txt`，核对章节标题与正文间变为单换行（`\n`，无多余空行）。Markdown（`.md`）与「复制正文」遵循同一规则。
- **核对迁移分享。** 运行 `pnpm -s dwtest ui click --dialog --text 迁移分享 --exact`、`pnpm -s dwtest ui snapshot --role dialog --name 导出正文`。核对「导出本书」默认选中，「导出所有」说明中包含关联的素材库、技能库、智能体团队和团队关联的 DW 预设，切换「导出所有」后展示「本次将打包的内容」明细。
- **导出完整包。** 运行 `pnpm -s dwtest ui click --dialog --text 导出所有 --exact`、`pnpm -s dwtest ui share-paths --save shares/current.zip`、`pnpm -s dwtest ui click --dialog --role button --name 选择保存位置`。确认提示已导出完整分享包。用 `unzip -l` 检查包内没有 `.deepwrite/versions/`，用 `unzip -p` 核对 `manifest.json` 和作品 `deepwrite.json` 都没有其他作品继承来的未启用且空白的自定义剧情阶段。
- **导入分享包。** 将测试 ZIP 复制到目标隔离环境的 `shares/current.zip`，在该环境用 `--env <目标环境>` 执行 `ui share-paths --open shares/current.zip`、`ui click --role button --name 创作空间新建或导入`、`ui click --role menuitem --name 导入已有作品`、`ui click --dialog --role button --name 迁移分享包`、`ui snapshot --role dialog --name 导入迁移分享包`。核对「新增」，执行 `ui click --dialog --role button --name 开始导入`，用 `app call list_works` 核对作品。立即重复导入相同包会显示「内容一致（跳过）」。
- **仅查看时关闭弹窗。** 运行 `pnpm -s dwtest ui click --dialog --role button --name 取消`、`pnpm -s dwtest ui wait --role dialog --name 导出正文 --gone`。
- **日志。** `pnpm -s dwtest logs --errors --since before-export` 为 `clean: true`。

## Gotchas

- 格式单选框与新建书籍分类类似，推荐点选项文字（如 `--dialog --text "TXT 纯文本" --exact`）再用 snapshot 核对 `[checked]`。
- `ui share-paths` 只适用于迁移分享。发布导出用 `ui export-paths --save <带正确扩展名的文件>` 或 `--open <目录>`，仅在当前隔离环境内生效一次，60 秒后失效，`--clear` 可撤销。未预设时不要点会打开原生对话框的按钮。
- 未经用户同意不要点击「复制正文」，避免覆盖用户的系统剪贴板。
- 不同创作类型的导出弹窗标题各异，但均内置「发布导出 / 迁移分享」双分支：短篇与自媒体文为「导出正文」，剧本为「导出剧集正文」，长篇为「导出长篇」，学术写作为「导出学术稿件」，剧本杀为「防剧透开本包导出」（见对应功能页）。
