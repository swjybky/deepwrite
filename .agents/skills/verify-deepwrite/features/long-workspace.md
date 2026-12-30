# 长篇作品

最近实测：2026-12-29（长篇列表刷新与错误复制、手搓记录导入与清空、连续性账本末条删除）、2026-12-28（正文朗读）。

用户在创作空间新建长篇作品后，侧栏展示五个根目录（世界观、人物设计、剧情设计、正文、连续性账本），默认自带「第一卷」和「第一章」。用户可在正文下新增分卷、在分卷下新增小节（同步生成章卡），并在长篇文件编辑器中编辑章节正文且自动保存。

## Sub-features

- `long-create` 通过「新建书籍」→「长篇」页签新建长篇，默认创建第一卷与第一章。
- `long-list` 刷新长篇列表。列表加载失败或单本作品不可读时可查看并复制原因和错误码。
- `long-add-volume` 在「正文」下新建分卷，并在剧情设计同步生成卷纲。
- `long-add-chapter` 在指定分卷下新建小节（章卡 + 正文 + 状态 + 接续包）。
- `long-edit-autosave` 打开章节正文编辑内容，停止输入约 800ms 后自动保存。
- `read-aloud` 朗读短篇或长篇正文时高亮并跟随当前段落，手动滚动后可回到朗读位置。
- `long-manual-revisions` 空白章节也能打开手搓修改记录，查看全书历史和沉淀经验，并支持 `.md` 加载/拖放导入、覆盖现有记录或经验与按范围清空。
- `long-ledger-delete` 连续性账本支持按后进先出（LIFO）仅删除最后一条章节提交记录（侧栏菜单或 AI 提议卡人工确认）。
- `long-control-read` 通过 `get_work` 和 `read_document` 核对长篇文档与内容；确认 `manage_document` 不适用于长篇结构。

## How to get to it (user POV)

- 左侧栏顶部「新建书籍」（或 `Meta+N` / `Control+N`）→ 选「长篇」页签 → 填书名 → 点「创建长篇」。
- 左侧「创作空间」旁的 `+` →「刷新长篇列表」。
- 展开长篇的「正文」→ 点「在正文新增条目」新建分卷；点「在<卷名>新增小节」新建章节。
- 点具体章节（如「第一章」）在右侧「长篇文件编辑器」中切换「章卡 / 正文 / 章末状态 / 下一章接续包」并编辑。
- 在设置的「自定义模型 → 语音朗读」配置音色，打开正文，点「朗读当前正文」或「朗读选中内容」。手动滚动后点「回到朗读位置」恢复跟随。
- 打开章节正文，点工具栏的「手搓修改记录」。在「设置 → 正文文本 → 按钮定制」中可单独控制这个按钮。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。

- **打标记。** `pnpm -s dwtest logs mark before-long`。
- **新建长篇。** 运行 `pnpm -s dwtest ui click --role button --name "新建书籍 Ctrl N"`、`pnpm -s dwtest ui click --dialog --role tab --name 长篇`、`pnpm -s dwtest ui fill --dialog --placeholder 请输入长篇书名 --value 长篇验证`。截图保存至 `<日期>-long-workspace/1-create-dialog.png`。点击 `pnpm -s dwtest ui click --dialog --role button --name 创建长篇`，等 `pnpm -s dwtest ui wait --role dialog --name 新建长篇作品 --gone`。侧栏出现「世界观」「人物设计」「剧情设计」「正文」「连续性账本」。
- **刷新长篇列表。** `pnpm -s dwtest ui click --role button --name 创作空间新建或导入` → `pnpm -s dwtest ui click --role menuitem --name 刷新长篇列表`。成功时提示「长篇列表已刷新」，用 `pnpm -s dwtest app call list_works` 核对书目。
- **复制错误。** 仅在独占的隔离环境里，确认 `profile/long-project-registry.lock` 不存在后，在该位置临时创建同名空目录。刷新长篇列表，提示应含「长篇项目注册表锁文件不安全」和 `catalog.command_failed`。点 `pnpm -s dwtest ui click --role button --name 复制错误 --exact`，应提示「已复制错误信息」。用 `rmdir` 仅移除自己创建的空目录，再刷新确认恢复。不要动已有锁文件。
- **展开正文并新增分卷。** 运行 `pnpm -s dwtest ui click --role button --name 选择并展开正文`，可见「第一卷 1 章」。点 `pnpm -s dwtest ui click --role button --name 在正文新增条目`，在 `dialog "新建分卷"` 中运行 `pnpm -s dwtest ui fill --dialog --role textbox --name 分卷名称 --value 第二卷`、`pnpm -s dwtest ui click --dialog --role button --name 确认新建 --exact`、`pnpm -s dwtest ui wait --role dialog --name 新建分卷 --gone`。顶部提示同步生成卷纲。
- **在第一卷新增小节。** 运行 `pnpm -s dwtest ui click --role button --name 在第一卷新增小节`，在 `dialog "新建小节"` 中运行 `pnpm -s dwtest ui fill --dialog --role textbox --name 小节名称 --value 第二章`、`pnpm -s dwtest ui click --dialog --role button --name 确认新建 --exact`、`pnpm -s dwtest ui wait --role dialog --name 新建小节 --gone`。第一卷自动展开并列出「第一章」「第二章」。
- **空白章节的手搓修改记录与导入/清空。** 在新书中运行 `pnpm -s dwtest ui click --role button --name 第一章 --exact`。本章 0 字时点 `pnpm -s dwtest ui click --role button --name 手搓修改记录`，用 `pnpm -s dwtest ui snapshot --role dialog --name 手搓修改记录` 核对「开始手搓记录」「查看沉淀经验」「查看历史记录 0」。点 `pnpm -s dwtest ui click --dialog --role button --name 查看沉淀经验`，应选中「本书沉淀经验」并显示「暂无沉淀经验」。历史记录弹窗支持「加载」（从 `.md` 文件导入、拖放 `.md` 文件或选择「覆盖现有记录 / 覆盖现有经验」并二次确认）、「分享」与「清空」（可选「仅清空手搓记录」「仅清空本书沉淀经验」「全部清空（记录与经验）」后点「确认清空」）。关闭后再次打开菜单，0 字时点「开始手搓记录」提示「请先输入内容，再开始手搓记录。」。
- **连续性账本末条删除（LIFO）。** 当「连续性账本 → 章节记录」存在多条提交记录时，仅最新一条记录的更多操作菜单中「删除记录」可点，其余更早记录显示禁用的「删除记录（请先删除最后一条）」。由智能体发起删除提议时，对话区出现「删除连续性账本记录」卡片（「待人工确认」），需手动点「确认删除」后才执行删除。
- **编辑正文并等待自动保存。** 在 `region "长篇文件编辑器"` 中运行 `pnpm -s dwtest ui fill --role textbox --name 第一章正文 --value "长篇第一章测试正文内容。"`，等待 1.5 秒。截图保存至 `<日期>-long-workspace/2-chapter-edited.png`，并保存 `ui snapshot --role list --name 创作空间下的内容 --out <日期>-long-workspace/2-sidebar.aria.txt`。
- **正文朗读。** 准备超过两屏的多段正文，点「朗读当前正文」和「切换朗读语速」，等高亮随进度跨屏。运行 `pnpm -s dwtest ui wheel --role textbox --name 第一章正文 --y=-800` 向上浏览，短篇用 `--name 文本内容编辑器`。等进度再走两段，截图确认没有拉回。改用正数向下滚动，再点「回到朗读位置」，截图核对当前段落重新可见且继续跟随。暂停后切到预览，核对高亮仍在同一段。点「停止朗读」，核对高亮消失、正文未变。
- **第二视角核对。** `pnpm -s dwtest app call list_works` 查到 `type: "long"`、`title: "长篇验证"` 的 `id`；`app call get_work --args '{"workId":"<id>"}'` 返回的文档中含 `title: "第一章 · 正文"` 与 `title: "第二章 · 正文"`；`app call read_document` 读回 `第一章 · 正文` 内容与输入一致。磁盘上 `~/.deepwrite-verify/envs/default/workspace/books/长篇验证/` 已生成。
- **日志。** `pnpm -s dwtest logs --errors --since before-long` 为 `clean: true`。

## Gotchas

- 长篇正文编辑器的输入框可访问名随章名变化，格式为 `<章名>正文`（如 `第一章正文`），不是短篇的 `文本内容编辑器`。
- 新建分卷和新小节的确认按钮名称都是「确认新建」，必须加 `--dialog --exact`。
- 自动保存防抖约 800ms，填完正文后至少等待 1 秒再读控制接口或磁盘。
- 外部控制接口的旧 `manage_document` 仍不支持长篇结构化文档。新增长篇结构变更须通过 `create_long_item`（单项新建）或 `get_long_structure`、`preview_long_structure`、`manage_long_structure`、`restore_long_structure`，具体步骤见 [外部智能体与回收站](./external-control.md)。长篇正文仍用 `read_document` / `write_document`。
