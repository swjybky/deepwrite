# 设置与模型

最近实测：2026-12-29（官方小站四页签、自定义模型、外部提供商）、2026-12-28（官方 MCP 锁屏与休眠）。

用户通过左下角作者菜单进入设置中心，调整智能体默认审批方式、版本控制、外观主题与模型配置；未登录时也可通过作者菜单查看账号登录表单。对话输入框下的「模型配置」只切换当前会话的模型与思考等级，不改动全局默认模型。

## Sub-features

- `settings-entry` 左下角作者菜单进入设置，点「返回应用」回到上一个主视图；侧栏顶部快捷布局按钮在「目录｜智能体｜文本内容」与「目录｜文本内容｜智能体」间切换。
- `contact-author` 作者菜单「联系作者」弹窗显示 QQ 交流群号（`630947471`），不含旧微信号。
- `version-update` 作者菜单中查看当前版本、公告最新版本和更新源版本。
- `custom-models` 自定义模型分大模型（含 JEV）、语音识别、语音朗读和图片四个标签。切换保留草稿，离开分类丢弃草稿，运行期间记住上次查看的标签。
- `codex-local` 在外部提供商中查看短篇、剧本、自媒体和长篇共用的 Codex 开关。
- `pi-local` 在「外部提供商 → Pi」启用本机 Pi，核对自动准备的 pi-subagents、两种 ChatGPT 登录方式、模型与新书默认设置。
- `virtual-directory-skill` 在 Gemini APP 设置中核对默认安全根目录、启用拦截时的「更改根目录」（「保存并开启」）护栏与跨作品通用写作技能「复制技能」。
- `settings-permission-mode` 常规页切换「请求批准」/「替我审批」，即时同步到控制接口状态。
- `settings-version-history-toggle` 常规页开关「保存对话修改的版本」，控制编辑器是否保留对话修改版本。
- `settings-appearance-theme` 外观页在「系统 / 浅色 / 深色」间切换并落盘到 `appearance.json`。
- `workspace-prompts` 分别编辑、保存和恢复短篇、剧本、长篇、自媒体文、学术写作、剧本杀的主智能体系统提示词。
- `library-prompts` 分别编辑、保存和恢复技能库与素材库管理智能体的系统提示词。
- `models-session-selector` 创作空间「模型配置」切换当前对话模型，不改写 `models.json` 的 `defaultModelId`。
- `claude-local` 沿用本机 Claude Code 的已有订阅登录，刷新订阅额度，查看模型并在测试作品中选择。
- `settings-official-models` 设置 →「官方小站」查看「模型」「语音与搜索」「智能体」「官方 MCP」四个 Tab、共享密钥、多主机节点状态、CNY→USD 单向转额、每百万 Token 价格展示、DeepSeek 语音/搜索开关与最近用量回执、官方 MCP 订阅/远程连接状态（只读核对或连接本地桩验收）。
- `service-list` 语音和图片按服务行内编辑，官方小站语音必须先确认价格。图片用量和外部提供商的模型列表每页 20 条。
- `settings-progressive-lists` 「用量」「Gemini APP」「对外操作」与「官方 MCP」等长列表按每步 10 条分页展示，超过 10 条时显示柔和文字按钮「加载更多」。
- `antigravity-accounts` 设置 →「外部提供商」→「Antigravity」→「Google 账号」添加独立账号、导入 RT、切换与移除。
- `antigravity-quota` 检测或重新登录后查看当前账号的额度，刷新失败时保留同一账号的上次读数。
- `account-login-dialog` 作者菜单「登录」打开账号登录弹窗（只读核对，不输入真实凭据）。

## How to get to it (user POV)

- 左侧栏左下角点「作者」（可访问名「作 作者」）→「设置」进入设置中心；左上角点「返回应用」离开。
- 点左下角作者菜单 →「版本更新」或「联系作者」。未登录时，还可点「登录」打开「登录 DeepWrite 账号」弹窗。
- 左侧栏顶部点「切换页面布局为：目录｜文本内容｜智能体」/「切换页面布局为：目录｜智能体｜文本内容」快速对调智能体与文本内容栏。
- 设置 → 创作空间 → 选择类型 → 编辑「主智能体系统提示词」或点「恢复默认」，点「保存」写入当前类型。短篇默认剧情阶段和模板管理见[新建书籍](./new-book.md)。
- 设置 → 技能库或素材库 → 编辑系统提示词并保存。点「恢复默认设置」立即恢复当前页的提示词。
- 作品或资料库对话底部点「模型配置」打开会话级模型与权限弹窗。
- 设置 → 模型与用量 → 自定义模型，或在「官方小站 → 语音与搜索」点已启用语音服务旁的「设置」。在「更多功能 → 书名·简介·封面」点「配置图片模型」或「图片模型：服务名称」进入图片标签。
- 设置 → 模型与用量 → 外部提供商 → Antigravity、Codex、Claude Code 或 Pi。启用后，在短篇、剧本、自媒体或长篇的「模型配置」中选择对应来源。[Antigravity](./antigravity.md) 还支持剧本杀和学术写作。
- 设置 → 实验性功能 → Gemini APP → Gemini 通用写作技能 → 复制技能。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭；若测模型选择器，至少有一部已打开文档的作品。

- **打标记。** `pnpm -s dwtest logs mark before-settings-models`。
- **核对联系作者与版本。** 按快照中的昵称点作者按钮，运行 `pnpm -s dwtest ui click --role menuitem --name 联系作者`、`pnpm -s dwtest ui snapshot --role dialog --name 联系作者`，核对显示 QQ 群号 `630947471` 且无微信号，按 `Escape` 退出。再点作者按钮运行 `pnpm -s dwtest ui click --role menuitem --name 版本更新`、`pnpm -s dwtest ui wait --role button --name 重新检查`、`pnpm -s dwtest ui snapshot --role dialog --name 版本更新`。用 `pnpm -s dwtest app call get_app_status` 的 `appVersion` 核对当前版本。发版前公告和更新源可仍为上一版，发布后重新检查两处版本与更新说明。按 `Escape` 退出。
- **只读查看登录弹窗。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 登录`。`ui snapshot` 出现 `dialog "登录 DeepWrite 账号"`，含「用户名密码」「邮箱密码」「邮箱验证码」切换按钮。截屏后 `pnpm -s dwtest ui press Escape` 关闭（不填真实凭据、不点发码或登录）。
- **进入设置。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 设置`。左侧 `navigation "设置分类"` 列出个人、模型与用量、创作设置、已归档、实验性功能等分类，右侧默认停在「常规」。
- **切换类型与保存。** 运行 `ui click --role button --name 创作空间 --exact`，`ui snapshot` 核对六个页签和单个提示词编辑框。用 `ui fill --role textbox --name 主智能体系统提示词 --value 测试提示词` 修改短篇，点 `ui click --role tab --name 剧本 --exact` 后切回短篇，确认草稿仍在。空白内容禁用「保存」。依次切到各类型并保存不同的提示词，重开后核对。自媒体文与学术写作的旧独立模型即使不可用，也能保存。
- **恢复与数据隔离。** 在隔离实例点 `ui click --role button --name 恢复默认 --exact`，再点 `ui click --role button --name 保存 --exact`。比对提示词与相同语言的初始值，核对隔离配置中其他类型、旧快捷提问、分类、模型和短篇默认阶段不变。主智能体使用当前会话的模型与思考设置。
- **资料库提示词。** 运行 `ui click --role button --name 技能库 --exact`、`ui snapshot --role region --name 技能库管理智能体`。只有一个「技能库管理智能体系统提示词」文本框，无「可用技能」列表。清空后「保存技能库配置」禁用。分别为技能库和素材库填写不同内容并保存，逐页点「恢复默认设置」，核对隔离配置 `profile/config/library-agents.json` 中另一页的提示词不变。默认提示词应涵盖库说明、创建和整理条目。
- **模型标签。** `ui click --role button --name 自定义模型 --exact` 后 `ui click --role tab --name 图片 --exact`，填写「测试提示词」，用左右方向键切换后切回，文本应保留。点「常规」再回到「自定义模型」，仍选中「图片」但草稿已丢弃。用 `ui fill --role searchbox --value 麦克风` 搜索，点「自定义模型」直达「语音识别」；同样搜索「封面」直达「图片」，搜索 Codex 后点「外部提供商」直达 Codex。用 `ui fill --role searchbox --value ''` 清空搜索。
- **服务列表。** 在「语音识别」点「添加识别服务」，修改模型名，切到「图片」再回来，确认草稿保留后取消。录音测试中切走应取消录音，试听同理。点官方小站的「确认价格」后取消，当前服务不变。图片服务可逐行编辑和删除。图片用量或外部提供商的模型列表超过 20 条时，点「下一页」「上一页」核对页码、行数和首尾禁用状态。
- **查看 Codex。** 运行 `pnpm -s dwtest ui click --role button --name 外部提供商 --exact`、`pnpm -s dwtest ui click --role tab --name Codex --exact`、`pnpm -s dwtest ui snapshot --role main --nth 1`，核对「在短篇、剧本、自媒体和长篇中使用 Codex」开关和账号用量提示。查看入口无需切换账号或发送消息。
- **隔离 Pi。** 在启动专用环境前，把 `PI_CODING_AGENT_DIR` 和 `CODEX_HOME` 分别指向该环境下单独的测试目录。只给测试用的 Pi 配置模型。测试更新时，让 `PATH` 优先指向临时 npm 前缀下的 Pi，先核实选中的程序。不要更新开发者的 CLI 或插件。后续命令始终带同一个 `--env`。
- **启用与登录。** 在外部提供商点 `ui click --role tab --name Pi --exact`，打开「在短篇、剧本、自媒体和长篇中使用 Pi」。首次启用会自动安装缺失或不兼容的 pi-subagents，点「更新 Pi」会同时更新插件。检查登录区、模型列表和「设为新书默认」，切换亮暗主题与中英文后留图。用测试 Codex 凭据点「复用 Codex 登录」，核对脱敏账号、模型、来源文件未变和其他服务商仍在。点「独立登录 ChatGPT」，已有登录时先点「确认替换」。在系统浏览器完成授权或在设置页取消。取消后原登录应保持。证据中不要保存令牌、授权链接或回调参数。
- **Pi 写作。** 在新书「模型配置」选择 Pi 模型与档位，按[创作空间对话](./workspace-agent.md)验证「请求批准」下正文从提案到保存。绑定测试素材与技能，让 Pi 先读后改两份副本，分别确认和放弃，通过 `app call read_entry` 核对来源库。按[智能体团队](./agent-teams.md)切到团队模式，输入 `#成员名` 和具体任务，展开「已处理」及成员卡核对实际回执。检查作品映射下的 `.pi/settings.json` 与 `.pi/agents/*.md`，确认未出现内置编程角色。恢复原审批方式和运行模式。
- **Gemini APP 虚拟目录与通用写作技能。** 进入设置后运行 `pnpm -s dwtest ui click --role button --name "Gemini APP" --exact`，核对总开关、安全默认根目录（「更改根目录」/「恢复默认」/「打开根目录」；若启用时根目录被护栏拦截会直接弹出「更改根目录」弹窗并显示本地化报错与「保存并开启」按钮）及下方的「Gemini 通用写作技能」。在可覆盖系统剪贴板的环境中运行 `pnpm -s dwtest ui click --role button --name 复制技能 --exact`，应提示「技能已复制，可粘贴到 Gemini APP」。核对剪贴板中有 `name`、`description`、README、读取和使用已绑定技能的步骤及写作说明，不含本机路径或具体书名。页面仅顶部有一个「复制技能」按钮。有映射书籍时，运行 `pnpm -s dwtest ui click --role button --name 目录预览 --exact --nth 0`，核对书籍行和预览弹窗都没有复制按钮。
- **沿用本机 Claude Code 登录。** 本机原版 Claude Code 已用订阅登录时，在外部提供商运行 `pnpm -s dwtest ui click --role tab --name "Claude Code" --exact`。若开关未选中，点 `ui click --role switch --name "在短篇、剧本、自媒体和长篇中使用 Claude Code"`。点「重新检测」，核对「本机账号」只显示脱敏邮箱、「使用中」和「沿用本机 Claude.ai 订阅」，没有登录按钮。点「刷新模型」核对可用模型数。重启隔离实例后复查。未登录时只检查提示，不操作本机认证。
- **Claude Code 订阅额度。** 运行 `ui click --role button --name 刷新额度 --exact`，用 `ui wait --text 正在获取额度 --gone --timeout 18000` 等待刷新。用 `ui snapshot` 核对「5 小时剩余额度」「每周剩余额度」进度条和更新、重置时间。用 `ui press Tab` 让下方额度卡与模型列表同时入镜。Claude Code 的 `/usage` 返回已用比例，页面显示剩余比例。服务未返回额度时核对上次读数时间或 `/usage` 提示。若仅为隔离实例启动命令设置 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`，应显示流量限制提示，「刷新额度」禁用，模型仍可刷新。此项不需要发送模型消息。
- **Claude Code 会话。** 返回应用，展开空白测试短篇。若看不到「导语」，先点「选择并展开正文」。打开「导语」，点「模型配置」，执行 `ui click --dialog --role tab --name "Claude Code" --exact`，核对选项与设置页数量一致。选择可用模型，例如 `ui click --dialog --role option --name Haiku --exact`，按 Escape 检查「模型配置」显示来源与模型。确认测试账号和用量后可按[智能体写作](./workspace-agent.md)发送「只回复“收到”，不要调用工具或修改任何内容。」核对回复、空白正文和错误日志。
- **切换默认审批方式。** 在常规页运行 `pnpm -s dwtest ui click --role radio --name 请求批准 --exact`；`pnpm -s dwtest app call get_app_status` 返回 `permissionMode: "request-approval"`。截图保存至 `<日期>-settings-models/2-general-permission.png`。测完运行 `pnpm -s dwtest ui click --role radio --name 替我审批 --exact`，再次核对 `permissionMode: "auto-approve"`。
- **版本控制开关。** 运行 `pnpm -s dwtest ui click --role switch --name 保存对话修改的版本`，检查 `~/.deepwrite-verify/envs/default/profile/config/general-settings.json` 中 `versionHistoryEnabled` 变为 `true`（测完可按需关回）。
- **切换外观主题。** 运行 `pnpm -s dwtest ui click --role button --name 外观`、`pnpm -s dwtest ui click --role radio --name 深色 --exact`。检查 `~/.deepwrite-verify/envs/default/profile/config/appearance.json` 中 `"mode": "dark"`，截图保存至 `<日期>-settings-models/3-appearance-dark.png`。测完运行 `pnpm -s dwtest ui click --role radio --name 系统 --exact` 恢复。
- **查看官方小站（含语音与搜索、官方 MCP）与用量分页。** 运行 `pnpm -s dwtest ui click --role button --name 官方小站 --exact`，`ui snapshot --role main --nth 1` 可见 `tablist "官方小站功能切换"` 下的「模型」「语音与搜索」（工具目录加载后显示）「智能体」「官方 MCP」四个 Tab 与共享密钥额度区域，模型价格按「每百万 Token」显示在模型名下方（只读检查时不点「移除密钥」「更换密钥」「测试联通」）。点 `pnpm -s dwtest ui click --role tab --name 语音与搜索` 核对「DeepSeek 服务」（语音识别 / 语音朗读 / 联网搜索与「使用小站」按钮）及「最近用量」分组回执；点 `pnpm -s dwtest ui click --role tab --name "官方 MCP" --exact` 核对远程 MCP 订阅/连接说明（未登录时显示「登录后开通」）。运行 `pnpm -s dwtest ui click --role button --name 用量 --exact` 核对用量面板（超过 10 条记录时显示「加载更多」）。
- **返回应用并测布局切换与会话级模型选择器。** 运行 `pnpm -s dwtest ui click --role button --name 返回应用`，可点 `pnpm -s dwtest ui click --role button --name "切换页面布局为：目录｜文本内容｜智能体"` 再点 `切换页面布局为：目录｜智能体｜文本内容` 恢复默认。打开作品文档后运行 `pnpm -s dwtest ui click --role button --name 模型配置`、`pnpm -s dwtest ui click --dialog --role tab --name 官方小站`、`pnpm -s dwtest ui click --dialog --role option --name Qwen3.8-Flash`。`ui text --role button --name 模型配置` 变为新模型名，同时 `~/.deepwrite-verify/envs/default/profile/config/models.json` 的 `defaultModelId` 仍保持 `deepwrite-site-official-deepseek-flash`（会话选择保存在 `profile/renderer-state/conversations.sqlite`）。测完选回 `Deepseek-v4.1-flash --exact` 并按 `Escape`。
- **官方 MCP 锁屏与休眠。** 仅用隔离实例、本地小站桩和本地中继，在「官方 MCP」确认「在线」。用 `pnpm -s dwtest ui power-event lock-screen` 模拟锁屏，跨过一个心跳周期后从中继调用 `get_app_status`，核对仍在线且未重连。依次发送 `suspend`、`resume`，应先断开再自动上线，无需 `unlock-screen`。点「暂时断开」后再发 `unlock-screen`，应保持断开。电源事件仅发给隔离实例，不操作宿主系统。
- **小站模型的思考等级。** 在独立环境用本地 HTTP/WS 模拟目录和会话。在作品中选择 `execution_mode: official_agent`、默认 `high` 的模型，确认「默认（深度）」与「深度」分开，前者的 `run.start` 不含 `thoughtLevel`，后者发送 `high`。新建对话、刷新后原档位失效时都应回到默认。多主机无固定默认时显示「默认」；无档位时不猜测档位、不显示温度。普通模型仍可关闭思考并选温度。
- **反重力账号管理（2026-12-13）。** 使用单独的 dwtest 环境。通过 `DEEPWRITE_ANTIGRAVITY_BIN` 指向模拟的 CLI，在 CLI 边界提供不同账号的授权、邮箱、模型和额度。在外部提供商中以 `ui click --role tab --name Antigravity --exact` 进入设置，启用后在「Google 账号」点「导入 RT」，用 `ui fill --label "Refresh Token" --value demo-rose` 填入模拟值，点「验证并添加」。再点「添加账号」，用模拟授权码完成「验证」。核对「使用中」邮箱和额度，点另一行「切换」确认无需登录。重启同一隔离环境后核对选中账号。切走后点「移除」再「确认移除」，核对 `profile/antigravity/accounts.json` 和对应目录。无效 RT 不应改变原账号。不要把真实 RT 或授权码填入命令行、日志或截图，避免在真实 CLI 上操作本机账号。
- **反重力账号额度（2026-12-13）。** 沿用上面的隔离环境和模拟 CLI，让本机账号仅在 ACP 目录保存模拟登录信息。用 `ui click --role button --name 刷新额度 --exact` 核对每周和 5 小时的剩余额度。让模拟 CLI 连续两次返回需要登录，再刷新，确认页面仍显示已登录和上次读数。恢复模拟 CLI 后点 `ui click --role button --name 检测 --exact`，确认额度自动更新。再让一次刷新延迟返回失败，在它结束前用模拟授权码完成「重新登录」，等旧请求返回后核对新额度仍在，且 `profile/antigravity/pending-accounts/` 已清空。
- **日志。** `pnpm -s dwtest logs --errors --since before-settings-models` 为 `clean: true`。

## Gotchas

- 作者按钮的可访问名包含头像首字和昵称。未登录时一般是 `作 作者`，已登录的隔离实例按 `ui snapshot` 中的实际名称定位。
- 常规页的 `请求批准` / `替我审批` 与外观页的 `系统` / `浅色` / `深色` 建议加 `--exact`，避免误匹配描述文字。
- 测试实例虽然复制了小站模型配置，但账号默认处于未登录状态，作者菜单第一项为「登录」。不要在验证中登录真实账号、退出登录、改密钥或发验证码。
- 「模型配置」弹窗底部的「选择正文修改权限」会改写全局 `permissionMode`，而模型选择只改当前会话；别把两者混为一谈。
