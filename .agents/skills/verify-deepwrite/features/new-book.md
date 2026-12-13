# 新建书籍

最近实测：2026-12-13（创作空间分组），2026-12-02（新建书籍），全程用 dwtest 驱动。

用户在创作空间新建一部作品：选创作类型（短篇、剧本、长篇、学术写作、剧本杀），填书名，选分类，可选绑定技能库、素材库和智能体团队，点「创建书籍」后侧栏出现新作品并自动打开，工作目录下多出作品文件夹。

## Sub-features

- `book-open-button` 侧栏「新建书籍」按钮打开弹窗。
- `book-open-shortcut` `Meta+N` 或 `Control+N`（macOS 上两者都有效，焦点在输入框内也会触发）打开同一弹窗。
- `book-create-short` 填书名、选分类，创建短篇并自动打开；空书名提交提示「请输入书名」。
- `book-cancel` 点关闭/取消、按 `Escape` 或点弹窗背景关闭不建书。
- `book-create-control` 外部控制接口 `manage_work` 建书（外部智能体的入口）。
- `creation-groups` 新建分组、拖入和移出作品、组间排序、记住折叠状态、改名与删除分组保留作品。

## How to get to it (user POV)

- 「创作空间」右侧点「＋」→「新建分组」。拖作品到分组名，拖分组名调整顺序，点分组右侧「…」改名或删除。
- 左侧栏顶部点「新建书籍」。
- 按 `Meta+N` 或 `Control+N`（macOS 上两种快捷键均生效，且不要求焦点离开输入框）。
- 外部智能体调 `manage_work`，`action: "create"`。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。
- 作品列表里没有「雾港来信」，或者接受重名（见 Gotchas）。

- **打标记。** `pnpm -s dwtest logs mark before-new-book`。
- **打开弹窗。** 点「新建书籍」。运行 `pnpm -s dwtest ui click --role button --name "新建书籍 Ctrl N"`，再 `pnpm -s dwtest ui wait --role dialog --name 新建短篇书籍`。弹窗标题「新建短篇书籍」，「创作类型」页签「短篇」为 `[selected]`，分类默认「世情」。
- **填写。** 运行 `pnpm -s dwtest ui fill --dialog --role textbox --name 书名 --value 雾港来信` 和 `pnpm -s dwtest ui click --dialog --text 悬疑 --exact`。`pnpm -s dwtest ui snapshot --dialog --role group --name 短篇分类` 里 `radio "悬疑" [checked]`。
- **证据（前）。** `pnpm -s dwtest ui screenshot --out <日期>-new-book/1-dialog-filled.png`。
- **创建。** 运行 `pnpm -s dwtest ui click --dialog --role button --name 创建书籍`，再 `pnpm -s dwtest ui wait --role dialog --name 新建短篇书籍 --gone`。顶部提示「已创建短篇“雾港来信”，素材库和技能库绑定已保存」，侧栏展开新书，右侧打开「导语」。
- **证据（后）。** `pnpm -s dwtest ui screenshot --out <日期>-new-book/2-created.png` 和 `pnpm -s dwtest ui snapshot --role list --name 创作空间下的内容 --out <日期>-new-book/2-sidebar.aria.txt`。快照里有 `button "折叠雾港来信" [expanded]: 雾港来信 短篇`，下面是人物、剧情、正文（导语、第一节）。
- **第二视角。** `pnpm -s dwtest app call list_works` 里有 `type: "short"`、`title: "雾港来信"`、`genre: "悬疑"` 的作品，记下 `id`。磁盘上有 `~/.deepwrite-verify/envs/default/workspace/books/雾港来信/`，含 `deepwrite.json`、`AGENTS.md`、`stages/`、`stages/draft/intro.body.md`。
- **日志。** `pnpm -s dwtest logs --errors --since before-new-book` 为 `clean: true`。
- **快捷键与空书名校验。** `pnpm -s dwtest ui press Control+n` 后 `ui wait --role dialog --name 新建短篇书籍` 通过；直接点 `ui click --dialog --role button --name 创建书籍` 出现提示「请输入书名」。按 `pnpm -s dwtest ui press Escape` 关闭弹窗；点进「智能体消息」输入框后再按 `pnpm -s dwtest ui press Meta+n` 同样打开弹窗。
- **取消。** 点「关闭」(`--dialog`)、按 `Escape` 或点弹窗外背景都可关闭，随后 `ui wait --role dialog --name 新建短篇书籍 --gone` 通过；`app call list_works` 的作品数不变。
- **控制接口入口。** `pnpm -s dwtest app call manage_work --args '{"action":"create","type":"short","title":"雾港来信","genre":"悬疑"}'` 返回新 `id`；`list_works` 多一条。
- **新建分组。** 用上述控制接口准备一部「雾港来信」，确认侧栏显示「展开雾港来信」。依次运行 `pnpm -s dwtest ui click --role button --name 创作空间新建或导入`、`pnpm -s dwtest ui click --role menuitem --name 新建分组`、`pnpm -s dwtest ui fill --dialog --role textbox --name 分组名称 --value 写作素材`、`pnpm -s dwtest ui click --dialog --role button --name 创建分组`。重复创建「已完结」。两个空组在作品上方。
- **拖入、折叠和排序。** 运行 `pnpm -s dwtest ui drag --role button --name 展开雾港来信 --to-role button --to-name 折叠已完结`，再用 `pnpm -s dwtest ui click --role button --name 折叠已完结` 收起分组。运行 `pnpm -s dwtest ui drag --role button --name 展开已完结 --to-role button --to-name 折叠写作素材`，然后 `pnpm -s dwtest ui reload`。用上面的侧栏快照命令核对「已完结」排第一、计数为 1、书名隐藏。
- **移出与删除。** 运行 `pnpm -s dwtest ui click --role button --name 展开已完结`，再运行 `pnpm -s dwtest ui drag --role button --name 展开雾港来信 --to-role button --to-name 折叠创作空间`，作品回到两个分组下方。再次拖入「已完结」，运行 `pnpm -s dwtest ui click --role button --name 管理分组「已完结」`、`pnpm -s dwtest ui click --dialog --role button --name 删除分组`。用 `pnpm -s dwtest ui snapshot --role alertdialog` 核对确认文案，运行 `pnpm -s dwtest ui click --role button --name 删除分组 --nth 0`。侧栏只剩「写作素材」和未分组的书，`list_works` 和作品目录与分组前一致。

## Gotchas

- 分类是视觉隐藏的原生单选框，`--role radio --name 悬疑` 点不动（超时）。点它的文字：`--dialog --text 悬疑 --exact`，再用 snapshot 核对 `[checked]`。
- 快捷键监听只检查事件是否已 `defaultPrevented`，不检查当前焦点是否在输入框里；在 macOS 上 `Control+N` 和 `Meta+N` 都会弹出新建弹窗。
- 其他四种创作类型（剧本、长篇、学术写作、剧本杀）的详情和建书命令见对应功能页。
- 短篇和剧本的分类只能是 世情 / 追妻 / 科幻 / 悬疑 / 其他；`manage_work` 传别的会被拒绝，拒绝信息列出可选值。
- 同名书允许，文件夹自动加 `-2`（如 `雾港来信-2`），侧栏出现两个同名按钮，要加 `--nth`。核对时按 `get_work` 的 `id`，不按书名拼路径。
- 弹窗打开时侧栏也有同名文字（如「长篇」），弹窗内操作一律加 `--dialog`。
- 只看到成功提示不算证明，必须读回作品列表或磁盘。
