# 智能体写作

2026-12-23 用 dwtest 复测绑定栏、上下文窗口、权限切换与发送流程（默认小站密钥返回 400 额度不足，实时改稿受外部额度前置限制）。2026-12-14 实测默认模型的上下文窗口。

2026-12-09 使用已保存的 32 轮测试对话验收了同一文件的多次写入记录。2026-12-02 使用真实模型 Deepseek-v4.1-flash 验收了自动批准、审批模式（「接受并保存」）、版本记录查看与「停止生成」。

在作品里打开一篇文档，给智能体发消息；智能体用读写工具改文档，改动以提案形式提交，按审批模式保存（测试实例默认自动批准）。开启版本控制后，每轮对话修改会在编辑器生成「版本记录」；运行期间可随时点「停止生成」中断。

## Sub-features

- `agent-send` 在「智能体消息」输入框发消息并运行。
- `agent-context` 查看当前模型的上下文用量和剩余量。
- `agent-write-auto` 自动批准模式下改稿直接落盘，文件卡片显示「已接受」。
- `agent-write-review` 「请求批准」模式下暂停等待用户审批，点「接受并保存」后落盘。
- `agent-write-history` 在「本轮修改」展开文件和「更早的写入」，可逐次查看旧稿的差异。
- `agent-stop` 生成中途点「停止生成」立即中止运行并显示「已停止生成」。
- `agent-version-history` 常规设置开启「保存对话修改的版本」后，编辑器工具栏出现「版本记录」按钮，可查看历史版本差异与回退入口。
- `agent-question` 智能体提问时用户作答（未实测）。

## How to get to it (user POV)

- 侧栏展开作品，点一篇文档（如「正文」下的「导语」）；空对话时输入框上方显示可点击切换的绑定栏「<书名> / 正文」（`group "当前绑定：…"`）。
- 开启「上下文使用显示」后，点对话底部右侧工具区的用量按钮（可访问名含「已使用」）查看「上下文窗口」。
- 点底部「模型配置」→「选择正文修改权限」切换「替我审批 / 请求批准」（会同步修改全局权限设置）。
- 在底部「智能体消息」输入框写需求，点「发送消息」；运行中可点「停止生成」；审批模式下在修改卡片点「接受并保存」「修改」或「拒绝」。
- 同一轮多次写入同一文件时，点文件名 →「更早的写入」。有多份旧稿时，用「选择写入记录」切换。
- 外部智能体可用控制接口 `run_agent`（另一入口，未实测）。

## Driving it with dwtest

Preconditions:

- 基线状态，公告已关闭，模型配置可用（`env start` 的 `seeded.defaultModel` 或 doctor 正常；界面「模型配置」按钮显示模型名）。
- 有一部短篇「雾港来信」（按 [新建书籍](./new-book.md) 建，或 `app call manage_work` 建）。

- **打标记。** `pnpm -s dwtest logs mark before-agent`。
- **打开文档。** 运行 `pnpm -s dwtest ui click --role button --name 展开雾港来信`（已展开则跳过），再 `pnpm -s dwtest ui click --role button --name 导语 --exact`。`pnpm -s dwtest ui text --role group --name 当前绑定` 返回「雾港来信」「正文」。
- **查看上下文。** 选用默认模型，运行 `pnpm -s dwtest ui click --role button --name 已使用`、`pnpm -s dwtest ui snapshot --role dialog --name 上下文窗口`，核对模型名、已使用和剩余量。按 `Escape` 关闭。选择本机 Codex 或 Claude Code 时不显示该按钮。
- **发消息。** 运行 `pnpm -s dwtest ui fill --role textbox --name 智能体消息 --value "把导语写成一句话：雾港的灯塔在午夜熄灭了。只写这一句，不要改别的文档。"`，再 `pnpm -s dwtest ui click --role button --name 发送消息`。
- **等运行结束。** `pnpm -s dwtest app wait-idle --timeout 300000` 返回 `idle: true`。
- **证据。** `pnpm -s dwtest ui screenshot --out <日期>-workspace-agent/1-after-run.png`：对话区有回复和「修改了 1 个文件」卡片，「导语」行显示「已接受」，右侧编辑区是那句话。
- **第二视角。** 磁盘上 `~/.deepwrite-verify/envs/default/workspace/books/雾港来信/stages/draft/intro.body.md` 内容是「雾港的灯塔在午夜熄灭了。」；其他文档未变。
- **审批模式（「请求批准」）。** 打开「模型配置」→ `ui click --dialog --role combobox --name 选择正文修改权限` → `ui click --role option --name 请求批准` → `Escape`（`get_app_status.permissionMode` 变为 `"request-approval"`）。发一条短改稿指令后，用 `pnpm -s dwtest ui wait --role button --name 接受并保存 --timeout 90000` 等待提案卡片出现（此时 `get_app_status.activeRunCount` 为 `1`，底部输入框和停止键照常可用；只有一项修改时没有别的审批入口，同一步有多项时输入框上方出现「还有 N 项修改等你审批」和「全部拒绝 / 全部接受」）。截图保存至 `<日期>-workspace-agent/1-awaiting-approval.png`，再运行 `pnpm -s dwtest ui click --role button --name 接受并保存` 和 `pnpm -s dwtest app wait-idle --timeout 120000`。核对磁盘文件已更新。**测完切回「替我审批」**，并用 `get_app_status` 核对 `permissionMode: "auto-approve"`。
- **版本记录（前置：常规设置已开启「保存对话修改的版本」）。** 对话改稿保存后，右侧编辑器「文本操作」出现 `button "版本记录"`；运行 `pnpm -s dwtest ui click --role button --name 版本记录`，出现 `dialog "版本记录 · <文档名>"`，左侧列出「当前内容」与 `v1 对话修改`。截图保存至 `<日期>-workspace-agent/2-version-history.png` 后按 `Escape` 关闭。
- **停止生成。** 发一条纯文本生成指令（例如「只输出文字，不要修改任何文件：写一段300字雾港夜景描写。」），运行 `pnpm -s dwtest ui wait --role button --name 停止生成 --timeout 15000`、`pnpm -s dwtest ui click --role button --name 停止生成`、`pnpm -s dwtest app wait-idle --timeout 30000`。对话区出现「已停止生成」，截图保存至 `<日期>-workspace-agent/3-after-stop.png`。
- **查看多次写入。** 使用同一轮对同一文件写入 24 次并已保存的测试对话。运行 `pnpm -s dwtest ui click --role button --name '写入 24 次'`，再点 `ui click --text '更早的写入（23）' --exact`。默认显示第 23 次的差异。点 `ui click --role combobox --name 选择写入记录`，再点 `ui click --role option --name '第 1 次 已接受' --exact`。核对第 1 次的原文、改文和行号，第 24 次的对比仍在文件卡片中。收起「更早的写入」后只显示当前稿。
- **日志。** `pnpm -s dwtest logs --errors --since before-agent` 为 `clean: true`。

## Gotchas

- 一定用真实模型，消耗小站额度；需求写短、写死，减少不确定性和花费。若测试账号小站额度耗尽（接口返回 `400 insufficient credits`），实时改稿与停止生成需记为外部额度前置受阻，不要改用其他付费账号。模型回复的措辞每次不同，只核对文件内容和卡片状态，不核对回复原文。
- 「当前绑定」工具栏只在空对话里出现；发过第一条消息后该区域隐藏，不要在非空对话里找 `--role group --name 当前绑定`。
- 在「模型配置」里改「选择正文修改权限」会直接改写全局设置，验证完「请求批准」必须恢复为「替我审批」，否则后续依赖自动保存的用例会卡住。
- 审批模式下运行到提案阶段会停在等待审批（`activeRunCount: 1`），`app wait-idle` 不会返回；必须先 `ui wait --role button --name 接受并保存` 并点击后，再调 `app wait-idle`。
- 刚建完素材库时绑定停在素材库上，「导语」也可能不止一个（多部作品）；先展开目标作品再点，`当前绑定` 核对对了再发。
- `--role button --name 导语` 要加 `--exact`，否则会同时匹配「导语更多操作」。
- 发送后马上读 `activeRunCount` 可能还是 0；用 `app wait-idle`，它要求连续两次空闲才返回。
