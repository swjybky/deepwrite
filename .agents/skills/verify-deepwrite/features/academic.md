# 学术写作作品

最近实测：2026-12-23（含「学术写作 · 管理」上下文与「导出学术稿件」弹窗），全程用 dwtest 驱动。

用户在创作空间新建学术写作作品，按「研究底座、论证框架、正文编写」三个阶段组织；正文默认提供摘要、标准论文小节与参考文献，支持在正文编写中新增小节/章，并在研究底座中新建文献/证据卡。

## Sub-features

- `academic-create` 通过「新建书籍」→「学术写作」页签新建学术作品。
- `academic-add-section` 通过「正文编写更多操作」→「新建小节」新增三联结构小节（写作指引/正文/节末状态）。
- `academic-add-card` 通过「研究底座」→「文献与证据卡更多操作」→「新建文献/证据卡」创建带 `citeKey` 的文献或证据卡。
- `academic-manage-context` 通过「<书名>更多操作」→「管理」打开「学术写作 · 管理」，查看「框架阶段」「写作设置」与「学术上下文」（`AGENTS.md`）。
- `academic-export-dialog` 通过「<书名>更多操作」→「导出」或「正文编写更多操作」→「导出稿件」打开「导出学术稿件」（支持「发布导出」与「迁移分享」）。

## How to get to it (user POV)

- 左侧栏「新建书籍」→「学术写作」页签 → 填书名、选「学术文体子类型」与「引用与参考文献体例」→ 点「创建学术作品」。
- 侧栏在「正文编写」行点「正文编写更多操作」→「新建小节」「新建章」或「导出稿件」。
- 侧栏展开「研究底座」→「文献与证据卡更多操作」→「新建文献/证据卡」。
- 作品行点「<书名>更多操作」→「管理」打开「学术写作 · 管理」；点「导出」打开「导出学术稿件」。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。

- **打标记。** `pnpm -s dwtest logs mark before-academic`。
- **新建学术作品。** 运行 `pnpm -s dwtest ui click --role button --name "新建书籍 Ctrl N"`、`pnpm -s dwtest ui click --dialog --role tab --name 学术写作`、`pnpm -s dwtest ui fill --dialog --role textbox --name 书名 --value 学术验证`。截图保存至 `<日期>-academic/1-create-dialog.png`。点 `pnpm -s dwtest ui click --dialog --role button --name 创建学术作品`，等 `pnpm -s dwtest ui wait --role dialog --name 新建学术作品 --gone`。
- **新建小节。** 运行 `pnpm -s dwtest ui click --role button --name 正文编写更多操作`、`pnpm -s dwtest ui click --role menuitem --name 新建小节`。在 `dialog "新建小节"` 中运行 `pnpm -s dwtest ui fill --dialog --role textbox --name 小节标题 --value "4.1 消融实验"`、`pnpm -s dwtest ui click --dialog --role button --name 创建 --exact`、`pnpm -s dwtest ui wait --role dialog --name 新建小节 --gone`。
- **新建文献/证据卡。** 运行 `pnpm -s dwtest ui click --role button --name 选择并展开研究底座`、`pnpm -s dwtest ui click --role button --name 文献与证据卡更多操作`、`pnpm -s dwtest ui click --role menuitem --name 新建文献/证据卡`。在 `dialog "新建文献 / 证据卡"` 中运行：
  - `pnpm -s dwtest ui fill --dialog --placeholder "例如：vaswani2017、exp_ablation_main" --value vaswani2017`
  - `pnpm -s dwtest ui fill --dialog --role textbox --name 展示标题 --value "Vaswani et al., 2017"`
  - `pnpm -s dwtest ui click --dialog --role button --name 创建 --exact`
  - `pnpm -s dwtest ui wait --role dialog --name "新建文献 / 证据卡" --gone`
- **核对「学术写作 · 管理」与「导出学术稿件」。** 运行 `pnpm -s dwtest ui click --role button --name 学术验证更多操作`、`pnpm -s dwtest ui click --role menuitem --name 管理`、`pnpm -s dwtest ui wait --role dialog --name "学术写作 · 管理"`，点 `pnpm -s dwtest ui click --dialog --role button --name 学术上下文` 核对 `AGENTS.md` 编辑区后按 `Escape` 关闭。运行 `pnpm -s dwtest ui click --role button --name 正文编写更多操作`、`pnpm -s dwtest ui click --role menuitem --name 导出稿件`、`pnpm -s dwtest ui wait --role dialog --name 导出学术稿件`，核对「导出类型」（发布导出 / 迁移分享）、格式与导出小节列表后点「取消」。
- **证据（后）。** 截图保存至 `<日期>-academic/3-with-card.png`，保存 `ui snapshot --role list --name 创作空间下的内容 --out <日期>-academic/3-with-card.aria.txt`，可见「文献与证据卡 1」及「4.1 消融实验」。
- **第二视角核对。** `pnpm -s dwtest app call list_works` 查到 `type: "academic"`、`title: "学术验证"` 的 `id`；`app call get_work --args '{"workId":"<id>"}'` 返回的文档含 `4.1 消融实验 · 写作指引 / 正文 / 节末状态`；磁盘目录在 `~/.deepwrite-verify/envs/default/workspace/books/学术验证/`。
- **日志。** `pnpm -s dwtest logs --errors --since before-academic` 为 `clean: true`。

## Gotchas

- 新建弹窗提交按钮名称是「创建学术作品」，弹窗标题为「新建学术作品」。
- 「新建文献 / 证据卡」对话框标题里斜杠两侧有空格；`citeKey` 输入框的可访问名包含说明文字，直接用 `--placeholder "例如：vaswani2017、exp_ablation_main"` 定位最稳。
- 弹窗内的「创建」按钮需加 `--dialog --exact`。
- 「选择并展开研究底座」仅在研究底座处于折叠态时匹配；已展开时其可访问名为「选择并折叠研究底座」。
