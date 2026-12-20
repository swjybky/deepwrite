# AGENTS.md

DeepWrite 是基于 Electron + Vue 3 + TypeScript 的桌面端创作应用（Main + Preload + Renderer + Utility 进程）。本文件定义仓库级开发约定、架构硬约束与验证方式，所有智能体在本仓库工作时均需遵守。

## 仓库结构

包管理器为 `pnpm`（Node `>=24`，pnpm `>=11`），monorepo 目录如下：

- `apps/desktop/` — Electron 桌面主应用
  - `src/main/` — 主进程（窗口、存储、IPC、核心服务）
  - `src/preload/` — Preload 桥接层
  - `src/renderer/` — Vue 3 + Naive UI + Pinia + ProseMirror 界面层
  - `src/utilities/` — Electron Utility 进程（智能体运行时等后台执行）
  - `src/localization/` — 国际化文案资源
  - `src/extras/` — 附加模块
- `packages/contracts/` — 跨进程 IPC / 协议契约与渲染层允许引入的类型
- `packages/shared/` — 跨进程共享纯逻辑与工具（Node 专用部分在 `@deepwrite/shared/node`）
- `packages/pi-runtime-adapter/` — Pi 智能体运行时适配层
- `tools/` — 开发与验证工具（`dwtest/`、`verify-fast.mjs`、`check-renderer-boundary.mjs`、`check-i18n.mjs` 等）
- `docs/` — 设计方案与验证速查（详见 `docs/verification.md`）
- `website/` — 官网相关代码

## 开发方式

- **默认按 ccs-mode 工作**：用户交给的需求一律按 `.agents/skills/ccs-mode/SKILL.md` 执行，不需要用户每次点名 `/ccs-mode`。第一条消息先说目标和最小改动；改了界面或接口必须按「验证」一节用 `dwtest` 做真实桌面验收并留证，交付时附改前改后截图；工作区有他人未提交的改动时，只提交本次改动。
- **分支与提交**：主分支为 `main`。默认直接在当前工作分支修改、验证后提交；仅在多智能体并行修改同一批文件或需要稳定代码基线隔离时使用 git worktree，用完清理。
- **提交信息**：沿用仓库 Conventional Commits 英文写法（`feat:` / `fix:` / `chore:` / `test:` / `docs:`），简明说明改了什么。
- **本地保护规则**：`.githooks/pre-push` 保护 `tavern` 分支及酒馆预设相关文件仅留本地，禁止推送到远程。
- **不可逆操作**：推送到远程、强推、发版、删除用户正式数据前必须先向用户确认。

## 架构与代码硬约束

1. **渲染进程边界（`pnpm lint:boundary`）**
   - `apps/desktop/src/renderer/` 禁止引入 `electron`、`node:*`、`@deepwrite/shared/node`、Node 内置模块（`fs`/`path`/`os`/`child_process`/`net`/`http` 等）、SQLite 以及 `pi-agent-core` / `pi-ai` / `pi-runtime-adapter`。
   - 渲染层访问主进程或后台能力必须经由 `src/preload/` 与 `packages/contracts/`。
2. **国际化约束（`pnpm lint:i18n`）**
   - `apps/desktop/src/renderer/src/` 下的 `.vue` 与 `.template.html` 禁止硬编码中文文本及展示属性（`title`、`placeholder`、`aria-label`、`label`、`description`、`empty-text` 等），用户可见文案统一接入 `vue-i18n` 与 `apps/desktop/src/localization/`。
3. **代码质量与跨平台**
   - ESLint 零警告（`eslint . --max-warnings=0`），格式以 Prettier 为准。
   - CI 同时跑 Ubuntu 与 Windows（`.github/workflows/verify.yml`），路径、换行与测试必须保持跨平台兼容。

## 验证

遵循 **「日常快轨 + 合并/发版全量轨」**（完整说明见 `docs/verification.md`）：

### 日常改动（默认）

1. **增量代码快检（秒级）**：
   - `pnpm verify:fast` — 并行检查未提交改动的 Prettier、ESLint、边界/i18n 守卫、增量 Typecheck 与匹配单测。
   - 改了公共模块已有行为或签名时加 `--related`（会拉起约 900 个测试文件，先确认机器空闲）；只新增导出或搬运文案时改用 `--no-tests` 加精准 `pnpm vitest run <文件>` 跑改动文件及直接调用方的测试；检查最近提交用 `--base HEAD~1`。
   - 日常小改动**不要**默认跑耗时数分钟的全量 `pnpm verify`。
2. **真实桌面验收**：
   - 按 `.agents/skills/verify-deepwrite/SKILL.md` 使用 `pnpm -s dwtest` 驱动隔离桌面实例（数据在 `~/.deepwrite-verify/envs/<env>/`，`electron-vite dev` 自动热更新），只验证受影响功能页路径并留证（截图、控制接口核对、`dwtest logs --errors`）。
   - **禁止**驱动、停止或改动开发者的 `pnpm dev` 实例或正式版数据。

### 合并主干 / 大重构 / 发版前

- `pnpm verify` — 全量格式化检查、lint、typecheck、1,100+ 单测与生产构建（也可交由 CI `.github/workflows/verify.yml`）。
- `/maintain-verification-skill` — 全量桌面功能巡检与验证技能维护。
- `pnpm pack:test:<目标>` — 安装包打包与冒烟（`mac:arm64` / `win:x64` / `linux:x64` 等）。

### 测试编写边界

- **优先用 `dwtest` 真实验收**：界面交互、弹窗、表单、主题、智能体流程、本地备份等用户可见行为；不为简单 UI 粘合代码补脆弱 mock 单测，也不新增独立于 `dwtest` 的临时 Electron 探测脚本。
- **优先写 Vitest 单测**：纯逻辑算法、数据持久化与迁移、同步引擎、并发/事务锁、跨进程协议与跨平台路径/编码边界。

## 项目内置技能与多工具接入

项目规范与技能只维护一份真源，跨工具通过原生发现或软链共享，避免分叉：

- **规范真源**：`AGENTS.md`（Antigravity、Codex、Pi 原生读取；`CLAUDE.md -> AGENTS.md` 供 Claude Code 读取）。
- **技能真源**：`.agents/skills/`（Antigravity、Codex、Pi 原生读取；`.claude/skills -> ../.agents/skills` 与 `.pi/skills -> ../.agents/skills` 通过软链同步）。

当前内置技能：

- `.agents/skills/ccs-mode/SKILL.md` — 个人开发工作风格与任务剧本（`/ccs-mode`）
- `.agents/skills/automate-me/SKILL.md` — 基于历史会话整理或更新个人 `-mode` 技能
- `.agents/skills/verify-deepwrite/SKILL.md` — 隔离桌面实例操作与留证验收
- `.agents/skills/maintain-verification-skill/SKILL.md` — 维护验证技能与全量桌面巡检
- `.agents/skills/create-verification-skill/SKILL.md` — 创建或演进项目验证技能
- `.agents/skills/extract-design-system/SKILL.md` — 抽取项目样式设计，产出 `DESIGN.md` 与单文件元素总览 `design.html`
