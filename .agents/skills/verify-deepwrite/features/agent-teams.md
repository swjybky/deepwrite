# 智能体团队

最近实测：2026-12-23 复测新建团队、使用说明、子智能体、作品绑定、团队模式与 `#` 点名；2026-12-13 复测多团队绑定与 `#` 点名；其余路径沿用 2026-12-11 记录，全程用 dwtest 驱动。

用户在「智能体团队」管理按创作类型划分的多智能体团队。可新建团队、配置子智能体（或启用 DW 预设时「按预设添加」）、设为全局默认或将团队绑定到指定作品，在作品对话的「模型配置」中切到「团队模式」使用。

## Sub-features

- `team-create` 侧栏进入「智能体团队」，新建指定创作类型的团队并自动进入详情页。
- `team-usage` 在详情页顶部填写「团队使用说明」，主智能体在团队模式下据此判断何时委派、怎样分工。
- `team-usage-generate` 用默认模型根据已启用成员的名称、能力说明和运行模式起草使用说明，已有说明可对照后再采用。
- `team-usage-review` 打开「团队管理工具」后，在作品对话中调整生效团队的使用说明，审阅差异后保存。
- `team-subagent-add` 在团队详情页新增子智能体、填写名称/能力说明/系统提示词并保存。
- `team-add-from-preset` 开启 DW 预设实验开关后，短篇、剧本、长篇与自媒体文团队详情页提供「按预设添加」入口（学术写作与剧本杀团队页目前未接入）。
- `team-bind-work` 作品「更多操作」→「绑定」→「团队」勾选团队并保存，写入绑定配置。
- `team-mode-switch` 对话区「模型配置」→「选择智能体运行模式」切换「普通模式」/「团队模式」。
- `team-mention` 在团队模式下输入 `#`，按团队查看成员、搜索团队名并点名。
- `team-cleanup-control` 通过控制接口 `manage_agent_team` 清理测试团队。

## How to get to it (user POV)

- 左侧栏主要功能区点「智能体团队」。
- 作品行点「<书名>更多操作」→「绑定」→ 左侧栏点「团队」。
- 作品对话区底部点「模型配置」→ 下拉「选择智能体运行模式」。
- 外部控制接口：`list_agent_teams`、`save_agent_team`、`manage_agent_team`、`manage_team_preset_member`、`get_work_bindings`、`update_work_bindings`。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭；至少有一部短篇作品（如「导出验证」）。
- 若要验证「按预设添加」，需先按 [DW 预设](./dw-preset.md) 开启实验开关。
- 自动生成与对话编辑需要可用的默认文本模型。用新建测试团队和虚构的成员描述进行验证，记下「团队管理工具」的原开关状态。

- **打标记。** `pnpm -s dwtest logs mark before-agent-teams`。
- **打开团队页并新建。** 运行 `pnpm -s dwtest ui click --role button --name 智能体团队 --exact`、`pnpm -s dwtest ui click --role button --name 新建团队`。弹窗「新建智能体团队」中运行 `pnpm -s dwtest ui fill --dialog --role textbox --name 团队名称 --value 测试验证团队`（默认类型「短篇」），截图保存至 `<日期>-agent-teams/1-new-team-dialog.png`。
- **确认创建。** 运行 `pnpm -s dwtest ui click --dialog --role button --name 确认 --exact`、`pnpm -s dwtest ui wait --role dialog --name 新建智能体团队 --gone`。界面自动进入「测试验证团队」详情页。
- **填写团队使用说明。** 核对页首「团队使用说明」初始为空，右侧是并行开关，字段下方没有提示小字。运行 `pnpm -s dwtest ui fill --role textbox --name 团队使用说明 --exact --value '讨论创意时直接回答。收到「蓝笺」标记的稿件时，请审阅助手核对时间线，再由你汇总。'`，确认出现「有未保存的更改」。
- **核对按预设添加（可选）。** 开启 DW 预设时，点 `pnpm -s dwtest ui click --role button --name 按预设添加` 可打开 `dialog "按预设添加"`，查看「选择预设」下拉后按 `Escape` 关闭。选中预设后「可用搭配」区平铺列出全部搭配，每个是可切换的 `button [pressed]`；取消勾选默认搭配时默认自动移到第一个勾选项，最后一个勾选项不可取消。保存后成员的 `dwPreset.enabledModes` 写入 `profile/config/agent-team-profiles.json`，没勾选的搭配不出现在主智能体的成员说明里，调用会报「没有在这个成员里启用」。
- **新增子智能体并保存。** 运行 `pnpm -s dwtest ui click --role button --name 新增子智能体`，依次填写：
  - `pnpm -s dwtest ui fill --role textbox --name 名称 --exact --value 审阅助手`
  - `pnpm -s dwtest ui fill --role textbox --name 能力说明 --value 负责检查剧情连续性`
  - `pnpm -s dwtest ui fill --role textbox --name 系统提示词 --value 你负责检查人物设定和剧情前后一致性。`
    然后运行 `pnpm -s dwtest ui click --role button --name 保存智能体团队`、`pnpm -s dwtest ui wait --text 所有更改已保存`。截图保存至 `<日期>-agent-teams/2-team-saved.png`，并保存 `ui snapshot --role main --name 智能体团队 --out <日期>-agent-teams/2-team-saved.aria.txt`。
- **第二视角核对团队。** 运行 `pnpm -s dwtest app call list_agent_teams`，记下「测试验证团队」的 `id`。运行 `pnpm -s dwtest app call list_agent_teams --args '{"type":"short","teamId":"<teamId>"}'`，核对 `result.team.settings.usageInstructions`。返回团队列表再打开，修改说明后点「放弃更改」，应恢复已保存的文字。
- **自动生成。** 确认至少一名成员已启用。用 `ui fill --role textbox --name 团队使用说明 --value ''` 清空草稿，点 `ui click --role button --name 自动生成 --exact`，等待 `app wait-idle --timeout 150000`，核对输入框出现按成员分工的说明，尚未保存。点「放弃更改」恢复原文，已有说明时再次生成，核对原文保留并截图 `ui screenshot --role region --name 团队设置 --out <日期>-agent-teams/5-generated.png`。选「保留原文」可关闭预览，选「采用新说明」后仍须点「保存智能体团队」。内置团队须先「复制以自定义」。
- **绑定到作品。** 运行 `pnpm -s dwtest ui click --role button --name 导出验证更多操作`、`pnpm -s dwtest ui click --role menuitem --name 绑定`、`pnpm -s dwtest ui click --dialog --role button --name 团队 --exact`、`pnpm -s dwtest ui click --dialog --role checkbox --name 测试验证团队`、`pnpm -s dwtest ui click --dialog --role button --name 保存 --exact`、`pnpm -s dwtest ui wait --role dialog --name 绑定 --gone`。核对 `~/.deepwrite-verify/envs/default/profile/config/agent-team-book-bindings.json` 中对应 `workId` 包含该团队 `id`。
- **切换团队模式。** 点开作品文档（如「导语」`--exact`），运行 `pnpm -s dwtest ui click --role button --name 模型配置`、`pnpm -s dwtest ui click --dialog --role combobox --name 选择智能体运行模式`、`pnpm -s dwtest ui click --role option --name 团队模式`。截图保存至 `<日期>-agent-teams/3-team-mode.png`。按 `Escape` 关闭模型配置。
- **实测委派。** 在团队模式下向绑定的测试作品发送 `「蓝笺」她在晚上九点出门，步行半小时后，手表正好指向当晚八点半。请按约定处理，只回复一句话，不改作品。`。消息里无需点名成员。运行 `pnpm -s dwtest app wait-idle --timeout 150000`，展开「已处理」核对「子智能体执行记录」中的审阅助手和主智能体的汇总，保存 `ui snapshot --role main --name 智能体对话 --out <日期>-agent-teams/4-delegation.aria.txt`。测完恢复原运行模式。
- **对话编辑。** 在团队列表底部确认 `switch "团队管理工具启用状态"` 已开启。给使用测试团队的作品发消息「请修改当前团队使用说明，以后只在我说终审时才调用审阅助手，其他习惯不变。不要改成员和作品。」用 `ui wait --role region --name 团队修改审阅 --timeout 110000` 等待审阅卡，保存 `ui snapshot --role region --name 团队修改审阅 --out <日期>-agent-teams/6-review.aria.txt`。核对说明的增删行和原文、新说明全文，确认控制接口仍返回原文。点 `ui click --role radio --name 接受并保存` 后再用 `app wait-idle --timeout 120000`。通过 `list_agent_teams` 和团队详情核对新说明、成员及并行开关，恢复原工具开关。
- **清理测试团队。** 运行 `pnpm -s dwtest app call manage_agent_team --args '{"action":"delete","teamId":"<teamId>"}'`（若团队已启用，先 `action: "disable"` 再 `delete`）。
- **日志。** `pnpm -s dwtest logs --errors --since before-agent-teams` 为 `clean: true`。

### 多团队绑定与点名

- 准备同类型的两个自建团队，每组各有两名可用成员，再加一名停用成员。只为一组设置全局默认，开关的可访问名为「<团队名>，设为全局默认」或「<团队名>，取消全局默认」。
- 在作品「绑定」的「团队」页选中两组，确认「已选 2 个团队，共 4 名可用成员」。保存后重新打开应显示「本作品已绑定 2 个团队」，只有默认团队带「全局默认」标签。用 `pnpm -s dwtest app call get_work_bindings --args '{"workId":"<workId>"}'` 核对 `teamSource` 为 `bound`，`effectiveTeamIds` 与 `teamIds` 顺序一致。
- 打开该作品，在团队模式下运行 `pnpm -s dwtest ui fill --role textbox --name 智能体消息 --value '#'`。用 `pnpm -s dwtest ui snapshot --role listbox --name 指派团队成员` 核对两个 `group` 按绑定顺序显示、每组各两个 `option`，停用成员不出现。截图留证。
- 连按两次 `pnpm -s dwtest ui press ArrowDown --role textbox --name 智能体消息`，应选中第二组第一位成员。用 `Tab` 插入并核对输入框。再输入 `#<团队名>`，点击匹配组中的成员，确认插入的是 `#<成员名>`。清空测试草稿。
- 复测复制团队时，完全相同的成员在两组均可选择，总数只计一次。重名但配置不同的成员按合并后的名称插入，第二个名字带团队后缀。

## Gotchas

- 侧栏「智能体团队」必须加 `--exact`，避免匹配设置或其他区域的同类文字；弹窗「确认」「保存」、表单「名称」与绑定弹窗的「团队」按钮也要加 `--exact`（作品已绑定名称含「团队」的团队时，重开弹窗会出现「解除绑定 …团队」按钮，不加 `--exact` 会报 `ui.ambiguous`）。
- 状态提示「所有更改已保存」是 `status` 元素的文本内容而非可访问名，用 `ui wait --text 所有更改已保存`，不要用 `--role status --name 所有更改已保存`。
- `list_agent_teams` 不接受 `workType` 字段，直接无参调用即可。
- DW 预设开关打开后，团队详情页按钮名称是「按预设添加」（不是「从预设添加」）。
- 「选择智能体运行模式」的下拉选项弹在弹窗外，选 `option` 时不要加 `--dialog`。
- 「导语」在短篇作品的「正文」下，必要时先点「选择并展开正文」。高级配置中切换无工具模式用 `ui click --text 纯净·无工具 --exact`。
