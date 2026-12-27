# 更多功能

最近实测：2026-12-23。资源广场：2026-12-26。

侧栏「更多功能」收纳独立聊天助手、资源广场、风向标、拆书分析、双端同步与可按需开启的 6 项扩展工具（长篇整书拆解、长篇转素材库、修改分析、文风比对、书名·简介·封面、朱雀检测）；底部「配置更多功能」直达设置页，可开关显示与排序并一键恢复默认。旧版「云端备份」已无界面入口。

## Sub-features

- `more-default-items` 展开「更多功能」并打开默认显示的独立聊天助手、短篇拆书分析、长篇拆书分析与双端同步页。
- `more-marketplace-browse` 「广场」：未登录也能浏览技能、团队、预设、经验、试笔五类；点赞、评分和进入「发布」时弹出登录框。
- `more-marketplace-publish` 「发布」：五个发布入口和一张合并的「我的发布」，可按类型筛选、开关广场展示、编辑和删除。
- `more-rank-radar` 「风向标」抓取番茄四个榜和起点两个榜，按分类和书籍展示，并把榜单交给聊天助手；智能体可用 `query_book_ranks` 查榜。
- `more-device-sync` 「双端同步」先选同步方式，连上后有「同步」「记录」「设置」三个标签页（不提交真实凭据；连上后的功能用本机测试网盘验证）。「同步」页有两项以上冲突时，「两边改了同一处」标题旁出现「全部用本机的」「全部用云端的」，确认框是 `alertdialog`，用 `--nth 1` 点它的同名按钮。
- `more-configure-hidden` 通过「配置更多功能」在设置里用 `switch "显示<标题>"` 开启隐藏项、逐项验证页面渲染，并用「恢复默认」还原。

## How to get to it (user POV)

- 左侧栏主要功能区点「更多功能」展开子菜单。
- 点击任意条目打开对应页面（其中「聊天」以浮动窗口打开）。
- 子菜单底部点「启用其他功能」（可访问名「配置更多功能」），或直接进入「设置 → 更多功能」管理显隐与顺序。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。

- **打标记。** `pnpm -s dwtest logs mark before-more`。
- **展开更多功能。** 运行 `pnpm -s dwtest ui click --role button --name 更多功能 --exact`。截图保存至 `<日期>-more-features/1-more-menu.png`。全新配置下默认列出：聊天、资源广场、风向标、短篇拆书分析、长篇拆书分析、双端同步、DW 预设（`experimentalDwPreset` 默认开启；关闭时隐藏）与「配置更多功能」。
- **独立聊天助手。** 运行 `pnpm -s dwtest ui click --role button --name 打开独立聊天助手`，`ui snapshot` 出现浮动 `dialog "独立聊天助手"`；点 `pnpm -s dwtest ui click --role button --name 最小化聊天助手` 收起。
- **资源广场。** 发布、点赞和评分会真实写入，只连本机小站验证：启动时加 `MAIN_VITE_DEEPWRITE_PUBLIC_DATA_API_BASE_URL=http://127.0.0.1:<端口> MAIN_VITE_DEEPWRITE_PUBLIC_DATA_API_KEY=<本机公共凭据>`，用本机测试账号登录。
  - 未登录：`pnpm -s dwtest ui click --role button --name 资源广场` 直接打开 `main "资源广场"`。依次点 `技能`、`团队`、`预设`、`经验`、`试笔` 都有列表；点 `点赞` 或标签 `发布` 弹出 `dialog "登录 DeepWrite 账号"`，登录后继续刚才的动作。关闭 DW 预设开关后，广场和发布入口都没有预设，「我的发布」里已有的预设仍在。
  - 分页：每页 20 条，只有一页时只显示「共 N 条」。翻到第 2 页看详情或切到「发布」再回来，页码和筛选不变；改筛选回到第 1 页。
  - 账号：右上角 `button "账号 <昵称>"` 里是绑定邮箱和「退出登录」；退出后回到「广场」。
  - 发布区：`发布技能`、`发布团队`、`发布预设`、`发布经验`、`发布试笔` 打开对应表单，提交后回到「我的发布」第 1 页并显示「待审核」；填到一半切到「广场」再回来，内容还在。`编辑` 打开同类表单，`删除` 先弹 `alertdialog`。
  - 预设：小站收到的内容里 `samples` 为空；审核通过后在广场点「安装」，`presets/` 多出 `mkt_<编号>_v<版本>.json`。
  - 经验：「来源作品」只列有沉淀经验的书；正文删改后提交，原书的 `manual-revisions/distilled-experience.md` 不变。「加载」可选多本书，内容追加在「来自《名称》」标题下。
- **默认主视图项。** 依次按描述子串点击并核对右侧 `main` 出现（不点「开始分析」等真实模型调用按钮，也不点调用原生文件框的导入按钮）：
  - `pnpm -s dwtest ui click --role button --name "整篇分析，支持最多 10 本联合提炼"` → `main "短篇拆书分析"`（核对「导入文本」按钮及空态支持 `TXT` / `Markdown` / `EPUB` 提示）
  - `pnpm -s dwtest ui click --role button --name "分批提炼长篇剧情、人物与文风"` → `main "长篇拆书分析"`（核对「导入 TXT / EPUB」与「章节文件夹」按钮及 `TXT / Markdown / EPUB` 提示）
  - `pnpm -s dwtest ui click --role button --name "电脑和手机接着写"` → `main "双端同步"`（未连接时列出官方同步、坚果云、其他 WebDAV；点「其他 WebDAV」出现服务器地址、账号、应用密码、高级设置、连接；官方同步连上后支持其他在线设备直传提示、3 天云端中转过期提示与免费额度显示。截图保存至 `<日期>-more-features/2-device-sync.png`）
- **风向标。** 会真实访问番茄和起点。番茄一次约 75 个请求、20 到 40 秒；起点约 265 个请求、50 到 60 秒。
  - 运行 `pnpm -s dwtest ui click --role button --name 看哪个分类最火` → `main "风向标"`。首次显示「正在抓取番茄榜单」和「更新中 n/74」，完成后右上角变成榜单时间。
  - 运行 `pnpm -s dwtest ui click --text 男频 --exact` 切换频道（单选框本身不可点，要点文字）。点表头「近 7 日」「第 30 名在读」排序，点书籍行展开封面和简介。没有历史数据时「近 7 日」显示「—」。
  - 运行 `pnpm -s dwtest ui click --role tab --name 起点`。月票榜约 5 秒就先显示，此时右上角仍是「更新中 n/28」；点 `--text 签约新书榜 --exact` 后等它抓完。月票榜第一天就有「较上月」，签约新书榜第一天的「近 7 日」是「—」。重启后仍停在起点标签。
  - 点「问聊天助手」，聊天窗口带上 `<榜单>·<分类>.md` 附件和一句提问，不自动发送。
  - 数据在 `profile/rank-radar/fanqie/` 和 `qidian/`。当天重新打开或重启都不应改动 `boards/*.json` 的修改时间。
  - 智能体查榜需要真实模型：`pnpm -s dwtest app call run_agent` 问「番茄男频新书榜哪些分类在读最多」，`get_agent_run` 的 `toolUsage` 应有 `query_book_ranks`，数字与页面一致。
- **开启并核对 6 个隐藏项。** 运行 `pnpm -s dwtest ui click --role button --name 配置更多功能`，截图保存至 `<日期>-more-features/3-more-settings.png`。依次开启 6 个开关：`显示长篇整书拆解`、`显示长篇转素材库`、`显示修改分析`、`显示文风比对`、`显示书名·简介·封面`、`显示朱雀检测`。点 `返回应用`，重新点 `更多功能 --exact`，依次按描述子串点击并核对右侧 `main`：
  - `把长篇转成方便主智能体仿写的素材库` → `main "长篇转素材库"`
  - `从文稿修改中学习可复用技能` → `main "修改分析"`
  - `比较两份文本的文风与相似度` → `main "文风比对"`
  - `读取作品内容，批量设计书名、简介与封面` → `main "书名·简介·封面"`
  - `检测文本中的 AI 生成内容` → `main "朱雀检测"`（内嵌外网 `<webview>`，不提交检测）
  - `逐章通读、确认名册` → `main "长篇整书拆解"`（核对「导入 TXT / EPUB」与「章节文件夹」按钮）
    截图保存至 `<日期>-more-features/4-hidden-enabled.png`。
- **恢复默认。** 运行 `pnpm -s dwtest ui click --role button --name 配置更多功能`、`pnpm -s dwtest ui click --role button --name 恢复默认`、`pnpm -s dwtest ui click --role button --name 返回应用`。
- **日志。** `pnpm -s dwtest logs --errors --since before-more` 为 `clean: true`。

## Gotchas

- 风向标断网：`state.json` 里有 `inspectPort`，可在隔离实例的主进程里用 `session.defaultSession.setProxy` 指向不通的端口，刷新后应显示「连不上番茄 重试」或「连不上起点 重试」，旧榜单仍在。`profile/diagnostics/startup.log` 里 `rank-radar.refresh-failed` 的 `errorCode` 区分连不上（`RANK_NETWORK`）和页面变化（`RANK_FORMAT`）。`ELECTRON_CLI_ARGS` 会被 dwtest 的启动参数覆盖，不能用它断网。
- 侧栏「更多功能」必须加 `--exact`，否则会同时匹配「配置更多功能」。
- 从设置页点「返回应用」后，侧栏「更多功能」会恢复折叠状态，必须重新点一次 `更多功能 --exact`。
- 「聊天」打开的是 `dialog "独立聊天助手"` 而不是替换主视图；不最小化它会遮挡界面。
- 日常巡检不输入真实网盘凭据或触发模型分析。
- 「双端同步」未连接时只能验证接入表单。其余功能需要已连接的测试网盘：「同步」页看 `同步`、`拉取到本机`、`推送到云端` 和需要处理的项；「记录」页恢复旧版本；「设置」页换同步方式（确认后自动跳到「同步」页显示进度，同步完成才真正切换，中途取消则不切换）、按条开关同步内容（团队和作品绑定都在「智能体团队」一组）、检查云端文件、整体覆盖。
- 自动同步在打开应用 5 秒后和停笔 60 秒后各跑一次，验证手动按钮前先在「设置」里关掉「自动同步」，否则改动可能已被自动发走。
- `general-settings.json` 中仍有 `cloud-backup` 配置项，但界面已无云端备份入口。
