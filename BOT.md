# DeepWrite PC 端项目速览（BOT.md）

本文档面向常驻 Bot，用于快速建立对 DeepWrite PC 端仓库（`/home/swj/project/swj/deepwrite`）的准确认知。所有事实均核对自当前源码，与历史文档冲突时以代码为准。

## 1. 项目是什么

DeepWrite 是一款源码可用（PolyForm Perimeter License 1.0.1）、本地优先的 AI 写作智能体桌面工作台，包名为 `@deepwrite/desktop`。

- **核心形态**：三栏桌面工作区（左资源树、中智能体对话与审阅、右正文编辑器），无浏览器路由。
- **创作体裁**：支持五类作品，类型为 `short`（短篇）、`script`（剧本）、`long`（长篇）、`academic`（学术）、`mystery`（推理）。
- **核心能力**：本地作品以 `deepwrite.json` 与 UTF-8 Markdown 存储；智能体改动以 Diff 呈现并经用户确认后落盘；支持素材库/技能库绑定、多智能体团队与 DW 预设、拆书与写作分析、本地/云端备份、多端同步、语音朗读及外部控制 MCP。
- **模型接入**：支持自配 OpenAI Completions / Responses、Anthropic Messages、Google Generative AI，以及 Official Agent 与 Antigravity 通道；API 密钥不暴露给渲染进程。

## 2. 技术栈与进程架构

### 技术栈（以 `pnpm-workspace.yaml` 与 `package.json` 为准）

- **运行时与构建**：Node.js `>=24`、pnpm `>=11`（`pnpm@11.7.0`）、Electron `42.5.0`、electron-vite `5.0.0`、Vite `8.1.0`、TypeScript `6.0.3`、electron-builder `26.15.3`。
- **界面层**：Vue `3.5.39`、Pinia `3.0.4`、vue-i18n `11.4.12`、ProseMirror、markdown-it、pdfjs-dist、自定义 CSS 样式系统（不使用 Naive UI）。
- **智能体与协议**：`@earendil-works/pi-agent-core` / `pi-ai` `1.7.0`、`@modelcontextprotocol/sdk` `1.32.2`、Zod `4.4.3`、TypeBox `1.3.27`、ws `8.21.1`。
- **质量与测试**：ESLint `10.8.1`、Prettier `3.9.6`、Vitest `4.1.9`、Playwright Core `1.65.1`。

### Electron 多进程划分（见 `apps/desktop/electron.vite.config.ts`）

- **Main（`src/main/index.ts`）**：窗口生命周期、安全 IPC、设置与账号存储、自动更新、原生能力与外部集成协调。
- **Preload（`src/preload/index.ts`）**：以 CJS 编译，向渲染层暴露受控桥接 API。
- **Renderer（`src/renderer/`）**：Vue 3 界面与编辑器，禁止接触 Node、Electron 或底层运行时。
- **Utility 与 Worker 进程**：
  - `utilities/core-entry`：本地作品、目录、素材/技能库、文档版本、本地备份与写回事务。
  - `utilities/agent-entry`：模型连接测试、Pi 运行时、Official Agent 与 Antigravity 运行执行。
  - 专项 Worker/桥接入口：`utilities/conversation-storage/worker-entry`、`utilities/storage-migration-entry`、`extras/external-control/bridge-entry`、`extras/external-relay/connector-entry`、`extras/antigravity/bridge-entry`、`extras/cloud-backup/worker-entry`。

## 3. 目录结构与主要模块

```text
deepwrite/
├── apps/desktop/                 # Electron 桌面主应用（@deepwrite/desktop）
│   └── src/
│       ├── main/                 # 主进程（IPC、团队配置、Antigravity、语音、生图、联网搜索等）
│       ├── preload/              # Preload 桥接层（按领域拆分的 *-api.ts）
│       ├── renderer/src/         # Vue 3 前端（WorkspaceShell.vue、components、composables、stores、features、extras、i18n、styles）
│       ├── utilities/            # 后台进程（core-entry、agent-entry、长篇/推理存储、会话存储、备份、预设、迁移）
│       ├── extras/               # 附加子系统（external-control MCP、external-relay、cloud-backup、device-sync、antigravity、agents、book-identity、feedback）
│       └── localization/         # 跨进程共享本地化工具与文案
├── packages/
│   ├── contracts/                # 跨进程命令、事件与 Zod 契约（含 renderer/preload/system/external-control 子入口）
│   ├── shared/                   # 跨进程纯工具（diff、zip 等；Node 专用部分在 @deepwrite/shared/node）
│   └── pi-runtime-adapter/       # Pi 智能体运行时适配、工具集封装与事件映射
├── tools/                        # 验证、构建、发布脚本与 dwtest 桌面测试 CLI
├── docs/                         # 设计文档（当前仅含反重力实验性功能设计稿）
├── .agents/skills/               # 仓库内置技能真源（.claude/skills 与 .pi/skills 软链至此）
├── .github/workflows/            # CI（verify.yml）、发版（release.yml）、R2 同步（sync-r2.yml）
└── .githooks/                    # 本地 Git 钩子（pre-push 保护规则）
```

## 4. 启动、构建与测试

### 常用命令（在仓库根目录运行）

```bash
pnpm install                      # 安装依赖
pnpm dev                          # 确保 Electron 运行时并启动开发实例
pnpm build                        # 构建桌面端产物并校验渲染包（check-renderer-build）
pnpm verify:fast                  # 日常默认快检：仅对改动文件并行跑格式、lint、守卫、增量类型检查与匹配单测
pnpm verify:fast --related        # 改动公共模块时附带相关单测（仅静检可加 --no-tests）
pnpm verify                       # 全量校验：format:check + lint + typecheck + vitest + build
pnpm test                         # 运行全量 Vitest 单测（约 1,165 个测试文件）
pnpm typecheck                    # 全量 TypeScript / vue-tsc 检查
pnpm lint                         # 等价于 lint:eslint && lint:boundary && lint:i18n
```

### 真实桌面验收（`dwtest`）

- 详细操作见 `.agents/skills/verify-deepwrite/SKILL.md`，CLI 位于 `tools/dwtest/`，输出均为 JSON。
- 数据完全隔离在 `~/.deepwrite-verify/envs/<env>/`（默认 `default`），走 `electron-vite dev` 热更新。
- 常用流程：`pnpm -s dwtest env start` 启动或复用实例 → `env doctor` 查健康 → `ui snapshot / click / fill` 驱动界面 → `app call <tool>` 核对数据 → `logs --errors` 检查报错。

### 安装包打包（需在对应目标平台执行）

- `pnpm pack:test`（当前宿主支持的全部测试包），或按平台运行 `pack:test:linux`、`pack:test:win`、`pack:test:mac:arm64`、`pack:test:mac:x64`。产物输出至 `apps/desktop/release/`。

## 5. 关键约定与硬约束

参考 `AGENTS.md`（`CLAUDE.md` 为其软链）与实际守卫脚本：

1. **渲染进程边界（`pnpm lint:boundary`，见 `tools/check-renderer-boundary.mjs`）**
   - `apps/desktop/src/renderer/` 禁止导入 `electron`、`node:*`、`@deepwrite/shared/node`、Node 内置模块、`better-sqlite3`、`sqlite3`、`conversation-storage`、`pi-agent-core`、`pi-ai`、`pi-runtime-adapter`。
   - 渲染层从 `@deepwrite/contracts` 运行时导入的值必须在 `packages/contracts/src/renderer.ts` 导出，否则窗口加载失败白屏。
2. **界面国际化（`pnpm lint:i18n`，见 `tools/check-i18n.mjs`）**
   - `apps/desktop/src/renderer/src/` 下 `.vue` 与 `.template.html` 禁止硬编码中文文本及常见展示属性（`title`、`placeholder`、`aria-label`、`label`、`description`、`empty-text`、`confirm-label`、`cancel-label` 等）。
   - 界面支持 `zh-CN` 与 `en-US`，语言包在 `apps/desktop/src/renderer/src/i18n/messages/`，跨进程文案在 `apps/desktop/src/localization/`。
3. **代码质量与跨平台**
   - ESLint 零警告（`--max-warnings=0`），Prettier 校验（`*.md` 在 `.prettierignore` 忽略）。
   - CI（`.github/workflows/verify.yml`）同时在 `ubuntu-24.04` 与 `windows-2025` 执行 `pnpm verify`，路径与换行须跨平台兼容。
4. **开发流与测试分工**
   - 主分支 `main`，常规开发直接修改、验证后提交，提交信息遵循 Conventional Commits 英文写法；多智能体改同批文件时才用 git worktree。
   - 日常改动走 `pnpm verify:fast` + `dwtest` 定向验收，不默认跑全量 `pnpm verify`。
   - UI 交互流程用 `dwtest` 验收；纯逻辑、存储迁移、并发锁、跨进程协议写 Vitest 单测。

## 6. 当前状态与注意事项

- **当前版本与分支**：`main` 分支，版本号 `2.0.2`（根 `package.json`、`apps/desktop/package.json`、`update.json` 与 tag `v2.0.2` 对齐）。
- **v2.0.2 之后最新提交**：已合入外部控制本地与局域网 HTTP MCP（`extras/external-control/http-server.ts`）、创作侧栏可折叠/可排序作品分组、Antigravity 多账号隔离切换（`main/antigravity-accounts.ts`），以及一批旧文档清理。
- **已知文档漂移**：`AGENTS.md` 中仍提及 Naive UI、`docs/verification.md` 与 `website/`，当前仓库均已不存在，勿按旧文档假设。
- **本地保护规则**：`.githooks/pre-push` 严禁将 `tavern` 分支及酒馆预设文件（`*tavern*preset*`、`agent-team-preset-store.ts` 等）推送到远程。
- **环境隔离红线**：严禁驱动、关闭或修改开发者自己的 `pnpm dev` 实例及正式版用户数据。
- **不可逆操作**：推送、强推、发版（推 `vMAJOR.MINOR.PATCH` tag 触发 `release.yml`，公开后再更新 `update.json`）、删除正式数据前，必须先获用户确认。
