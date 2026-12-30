---
name: verify-deepwrite
description: 在隔离的 DeepWrite 桌面实例上像用户一样操作 App 并留证据。日常小改动先跑 `pnpm verify:fast` 再用 `pnpm -s dwtest` 针对受影响功能页真实验收（默认不跑全量 `pnpm verify`）；功能清单在 features/。
---

# 验证 DeepWrite

DeepWrite 是 Electron 桌面应用（Vue 界面 + Main + Utility 进程）。用户碰到的只有桌面窗口，没有 URL 路由。本技能用测试 CLI `pnpm -s dwtest` 启动一个**隔离实例**，通过窗口的调试端口点按界面，通过 App 自带的控制接口读写数据核对结果，证据存到固定目录。

本技能拥有并维护这些文件：本目录（`SKILL.md`、`features/`）和测试 CLI `tools/dwtest/`。CLI 所有输出都是 JSON；失败时 `error.nextSteps` 写了下一步，照做。命令总览：`pnpm -s dwtest help`。

## 快慢轨与验证分工

- **日常小改动 / 修 Bug（默认快轨）**：
  1. **代码快检**：运行 `pnpm verify:fast`（仅对改动文件并行执行 Prettier、ESLint、边界/i18n 守卫、增量 Typecheck 与匹配单测，通常数秒完成）。**不要**在每次小改动后跑耗时几分钟的全量 `pnpm verify`。
     - **`--related` 只在合并、发版前或用户点名时用**：`packages/contracts`、`packages/shared` 几乎被所有模块引用，加上后会拉起约 900 个测试文件，机器忙时（正式版 DeepWrite、其他 `dwtest` 实例并行）要十几分钟，且会出现大量超时假失败。日常用 `pnpm vitest run <文件>` 补跑直接引用改动模块的测试；只新增导出或搬运文案、不改已有行为时，加 `--no-tests` 再精准跑。
  2. **真实验收**：优先复用已启动的 `dwtest` 隔离实例（`electron-vite dev` 自动热更新），只驱动受影响的对应功能页路径并留证据。
- **合并、发版前的全量轨和单测边界**：见 `AGENTS.md` 的「验证」一节。

## 隔离与安全

- 实例数据全部在 `~/.deepwrite-verify/envs/<env>/`（`--env` 默认 `default`）：`profile/`（用户数据）、`workspace/`（作品）、`control/`（控制接口）、`logs/`。CLI 拒绝写这之外的路径，也拒绝和正式数据重叠的根目录。
- 与开发者的 `pnpm dev`、已安装的正式版并存，互不影响。**不要**驱动、停止或改动它们；`env doctor` 的 `developerInstance` 只读报告开发版是否在跑。
- 实例带 `DEEPWRITE_TEST_ENV=1`：本地用户数据目录与正式版完全隔离，线上请求直接发往真实服务，写请求也会生效。首次启动从正式版复制模型配置和小站登录（`models.json` 等，不含作品、同步、备份身份），默认模型设为 `deepwrite-site-official-deepseek-flash`，所以智能体能用真实模型。
- 实例是 `electron-vite dev`：改源码会热更新到实例里。别的会话同时改代码时，界面可能突然变化；需要稳定代码时用独立 git worktree 再起实例（不同 worktree 用不同 `--env`）。
- 报 `env.sandbox_blocked` 时不在沙盒里重试，把桌面验证记为受阻。

## Launch

```bash
pnpm -s dwtest env start        # 首次自动准备配置；已在跑且健康则复用（reused: true）
```

就绪的标准是可用，不是进程在：控制接口 `ready`、界面 `rendererReady: true`、调试端口可连，三者都满足才返回 `ok: true`（温启动约 3 秒，冷启动要编译，最多等 180 秒，可加 `--timeout`）。启动失败时看 `details.logTail`。

刚启动的窗口通常先弹「温馨提醒」公告，挡住其他操作，先关掉：

```bash
pnpm -s dwtest ui click --role button --name 我知道了
pnpm -s dwtest ui wait --role dialog --name 温馨提醒 --gone   # 超时就再点一次（可能排了两条公告）
```

## Doctor

```bash
pnpm -s dwtest env doctor
```

只读。`healthy: true` 才驱动。逐项看 `checks`：`seeded`、`launcher_running`、`electron_running`、`control_ready`、`renderer_ready`、`cdp_reachable`。`startedAtRevision` 与 `repoRevisionNow` 告诉你实例启动时和现在的代码版本。任何一步出乎意料（超时、界面对不上、点了没反应）后，先跑 doctor 再继续；界面卡在异常状态而 doctor 健康时，`ui reload` 或 `env restart`，不要硬点。

## Drive

**界面**（Playwright 经调试端口连到真实窗口，每条命令连一次、断开不影响 App）：

```bash
pnpm -s dwtest ui snapshot [--role R --name N]        # 无障碍树：先看界面上有什么，再决定点哪里
pnpm -s dwtest ui click  --role button --name 新建书籍 Ctrl N
pnpm -s dwtest ui hover  --role button --name 雾港来信
pnpm -s dwtest ui wheel  --role textbox --name 第一章正文 --y=-800   # 在目标上滚动鼠标滚轮，负数向上
pnpm -s dwtest ui drag   --role button --name 展开书名 --to-role button --to-name 折叠分组 [--edge top|bottom]
pnpm -s dwtest ui fill   --dialog --role textbox --name 书名 --value 雾港来信
pnpm -s dwtest ui click  --dialog --text 悬疑 --exact
pnpm -s dwtest ui press  Meta+n
pnpm -s dwtest ui wait   --role dialog --name 新建短篇书籍 [--gone]
pnpm -s dwtest ui text   [--role R --name N] [--max 4000]
pnpm -s dwtest ui resize --width 1200 --height 800      # 调整窗口内容区尺寸，验证多宽度布局（可低于 App 最小宽度以模拟小屏）
pnpm -s dwtest ui reload
pnpm -s dwtest ui native-window state                  # 原生窗口可见性、PID 与 Quit 角色
pnpm -s dwtest ui native-window close                  # 原生关窗操作，不强制销毁
pnpm -s dwtest ui native-window move [--x X --y Y]     # 移动原生窗口位置
pnpm -s dwtest ui backup-paths [--save <路径>] [--open <路径>] [--clear]   # 本地备份预设测试对话框路径（限定在当前 env 内）
pnpm -s dwtest ui share-paths  [--save <路径>] [--open <路径>] [--clear]   # 作品迁移分享预设测试对话框路径（限定在当前 env 内）
pnpm -s dwtest ui export-paths --save <文件> | --open <目录> | --clear      # 发布导出预设一次对话框路径（限当前 env 内，60 秒有效）
```

定位顺序：`--role` + `--name`（可访问名，从 `ui snapshot` 里抄）→ `--label` → `--text` → `--placeholder`。`--dialog` 只在最上层弹窗里找，弹窗和侧栏有同名文字时必加；`--exact` 精确匹配；仍有多个时 `--nth <序号>`（从 0 起）；操作独立功能窗口时加 `--window <main|agent-teams|more-feature:功能ID>`。不用坐标。报 `ui.ambiguous` 就收窄定位；报 `ui.timeout` 先 `ui snapshot` 看现状，多半是被弹层挡住或元素名变了。

原生关窗通过隔离 Main 的 BrowserWindow.close() 走生产 close 事件（与标题栏关闭按钮相同），不绕过保存或否决。验证自然退出不得用带信号升级的 env stop 代替；关窗到托盘后用 native-window state 核对 visible: false。

**数据**（App 的外部控制接口，与外部智能体用的是同一套工具）：

```bash
pnpm -s dwtest app call list_works
pnpm -s dwtest app call get_work --args '{"workId":"book-…"}'
pnpm -s dwtest app call manage_work --args '{"action":"create","type":"short","title":"样例","genre":"悬疑"}'
pnpm -s dwtest app wait-idle [--timeout 300000]      # 等智能体运行全部结束
```

可用工具：`get_app_status`、`list_works`、`get_work`、`manage_work`、`get_catalog_structure`、`manage_catalog_structure`、`create_catalog_item`、`get_long_structure`、`preview_long_structure`、`manage_long_structure`、`restore_long_structure`、`create_long_item`、`get_work_context`、`update_work_context`、`get_work_bindings`、`update_work_bindings`、`read_document`、`write_document`、`manage_document`、`search_text`、`list_libraries`、`get_library`、`manage_library`、`read_entry`、`write_entry`、`manage_entry`、`list_agent_teams`、`save_agent_team`、`manage_agent_team`、`manage_team_preset_member`、`list_presets`、`save_preset`、`manage_preset`、`preset_test`、`run_agent`、`get_agent_run`、`stop_agent_run`、`answer_agent_question`、`get_manual_revisions`、`write_manual_experience`、`import_manual_revisions`、`delete_manual_revisions`、`run_manual_revision_optimize`、`list_trash`、`restore_trash_item`、`open_in_app`、`restart_app`。参数不对时拒绝信息会写明可选值。

控制接口适合**准备前置数据**和**从第二个视角核对结果**；被验证的那一步本身要走用户路径（界面），不要用控制接口代替界面去“证明”界面功能。

**日志**：

```bash
pnpm -s dwtest logs mark before-<功能>                 # 操作前打标记
pnpm -s dwtest logs --errors --since before-<功能>     # 操作后：clean: true 才算没报错
pnpm -s dwtest logs --tail 80
```

日志含 Main、Utility 和界面 console（`[renderer:error]`）。

## Evidence

证据根目录：`~/.deepwrite-verify/evidence/`，在所有环境之外，`env stop` 和 `env reset` 都不会删。`--out` 只接受这下面的相对路径，按 `<日期>-<功能>/<序号>-<步骤>` 命名：

```bash
pnpm -s dwtest ui screenshot --out 2026-12-02-new-book/1-dialog-filled.png     # 整个窗口（窗口被遮挡也能截）
pnpm -s dwtest ui screenshot --role dialog --out 2026-12-02-new-book/1-dialog.png   # 只截某个元素
pnpm -s dwtest ui snapshot --role list --name 创作空间下的内容 --out 2026-12-02-new-book/2-sidebar.aria.txt
```

证明的标准：

- 走真实的用户路径，不调内部 setter、不用测试专用入口。
- 记录动作和动作后的状态，不只是最后一屏：操作前截一张，操作后截一张，再加一份 ARIA 快照。
- 核对副作用：控制接口读回（`list_works`、`get_work`、`read_document`…）和磁盘文件（`~/.deepwrite-verify/envs/<env>/workspace/`）至少一种，加上 `logs --errors --since` 为 clean。
- 只在已有生产边界处用替身；测试实例与正式版隔离本地数据目录，线上请求默认直接发往配置的服务地址，执行会产生真实线上副作用的操作前先确认测试账号与额度影响。
- 智能体相关改动用真实模型跑。

向用户汇报：

- 截图直接显示在对话里（Claude Code 用 `SendUserFile`，`display: render`；其他工具用各自的发图能力），不要只贴证据目录的绝对路径让用户自己去开。
- 界面可见的改动发改前、改后各一张；只有一张时说明缺哪张、为什么。
- 文字里按图描述看到了什么，不复述文件名或路径；用户要求存档或复现时再给路径。

## Cleanup

**谁启动谁停。** 自己启动的实例，验收取完证据就在同一轮里 `env stop`；`reused: true` 的实例可能是别的会话在用，不要停。忘了停也有兜底：60 分钟没有任何 `dwtest` 命令，实例会自己保存并退出，数据保留，`env start` 可再启动。智能体还在运行时会推迟，最多到 3 小时。直接连调试端口的脚本不算使用；要连着跑超过一小时，用 `env start --idle <分钟>` 放宽。

```bash
pnpm -s dwtest env stop          # 只停本 CLI 启动的实例（按记录的 pid，先 SIGINT 让 App 保存）
pnpm -s dwtest env reset         # 实例停止后：删作品和 App 数据，保留配置和日志
pnpm -s dwtest env reset --all   # 连配置一起删，下次 start 重新准备
```

从不按进程名杀进程。停实例和重置都不碰证据目录；收尾后确认证据文件还在。macOS 上实例由 launchd 托管（避免宿主在一轮对话结束时杀掉它，所以会话结束不会带走实例），`env stop` 会一并移除 launchd 任务。

## 功能清单

先读 [features/README.md](features/README.md)，再按对应功能页驱动。改了功能入口、名称或可访问名，同步更新功能页；功能页和实际界面对不上时，以实际界面为准并修正页面。定期维护用 `/maintain-verification-skill`。
