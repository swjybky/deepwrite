# DeepWrite 验证速查

DeepWrite 采用 **「日常快轨（快检 + 真实验收）+ 合并/发布全量门禁」** 的精简验证体系。

## 日常小改动（默认走这条，秒级完成）

1. **增量代码快检（3~10 秒）**

   ```bash
   pnpm verify:fast                     # 仅校验当前未提交改动（并行：Prettier + ESLint + 边界/i18n + 增量 Typecheck + 匹配单测）
   pnpm verify:fast --base HEAD~1       # 校验最近一次提交及未提交改动
   pnpm verify:fast --related           # 额外用 vitest related 扫导入依赖图（改动公共模块时使用）
   pnpm verify:fast --no-tests          # 仅跑静态与类型检查
   ```

2. **真实桌面验收（核心）**

   按 [.agents/skills/verify-deepwrite/SKILL.md](../.agents/skills/verify-deepwrite/SKILL.md) 复用常驻隔离实例（`electron-vite dev` 自动热更新），只跑受影响的 1 条功能页路径：

   ```bash
   pnpm -s dwtest env start
   pnpm -s dwtest logs mark before-<功能>
   # 按 features/<功能>.md 驱动 UI，截屏 + 控制接口读回核对
   pnpm -s dwtest logs --errors --since before-<功能>
   ```

> **规则**：日常小改动**不要**默认跑全量 `pnpm verify`（全量 1,100+ 单测含单线程磁盘集成测试 + 生产构建）。

## 合并主干 / 发版前（全量门禁）

| 场景 | 命令 / 入口 | 作用 |
| :--- | :--- | :--- |
| 全量代码与单测门禁 | `pnpm verify` / `.github/workflows/verify.yml` | Ubuntu + Windows 双平台全量 format、lint、并行 typecheck、1,100+ Vitest、build + 启动体积预算 |
| 全量桌面功能巡检 | `/maintain-verification-skill` | 源码审计 + 15 个功能页真实桌面巡检 |
| 多端安装包与打包冒烟 | `pnpm pack:test:<目标>` / `.github/workflows/release.yml` | win-x64 / mac-arm64 / mac-x64 / linux-x64 打包、完整性校验与打包产物冒烟 |

## 测试编写边界

- **优先用 `dwtest` 验收**：界面交互、弹窗、表单、主题、智能体流程、本地备份等用户可见行为。
- **优先写单测**：纯算法、数据持久化与迁移、同步引擎、事务锁、跨进程协议解析、跨平台路径/编码边界。
- **不再新增**：针对简单 UI 粘合代码的脆弱 mock 单测，以及独立于 `dwtest` / 打包冒烟之外的临时 Electron smoke/probe 脚本。
