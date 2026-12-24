# 本地备份与迁移

最近实测：2026-12-23，全程用 dwtest 驱动（使用 `ui backup-paths` 预设测试环境内文件路径）。

用户在「设置 → 存储与备份」将工作目录数据（作品、素材库、自建技能库、DW 预设、拆书来源/任务/长篇素材包）与用户数据目录配置（智能体团队与作品绑定、模型与服务配置及可选 API 密钥、创作空间与资料库智能体、新建作品模板、常规/正文/上下文/外观与自定义字体、对话历史与用量记录）打包导出为 `.dwbackup.zip`（格式 v2，兼容 v1）；清单不完整的损坏项目会被自动跳过并在导出弹窗顶部告警而不阻断其他项目导出。也可从备份包导入并先在预览弹窗中核对冲突与差异。

## Sub-features

- `backup-export` 勾选要导出的工作目录与用户目录数据（支持「全选全部 / 仅选核心 / 清空」及「包含模型与服务 API 密钥」开关），通过 `ui backup-paths --save` 指定环境内路径并生成 `.dwbackup.zip`。
- `backup-import-preview` 通过 `ui backup-paths --open` 指定刚导出的备份包，打开「导入本地备份包」预览弹窗核对识别结果、API 密钥提示、冲突策略与空间预估。

## How to get to it (user POV)

- 「作 作者」→「设置」→「存储与备份」→「本地备份与迁移」卡片。
- 点「导出备份包…」→ 在「选择要迁移与备份的数据」弹窗勾选项目 → 点「导出为文件…」。
- 点「从备份包导入…」→ 选择 `.dwbackup.zip` 文件 → 在「导入本地备份包」弹窗预览后导入或取消。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭；工作目录里至少有一部作品或自建资料库/预设/配置。
- 仅在测试实例（`DEEPWRITE_TEST_ENV=1`）下可用 `ui backup-paths` 跳过系统原生文件框；路径被强制限定在当前 env 目录内。

- **打标记。** `pnpm -s dwtest logs mark before-local-backup`。
- **进入存储与备份页。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 设置`、`pnpm -s dwtest ui click --role button --name 存储与备份`。
- **预设导出路径并导出。** 运行：
  - `pnpm -s dwtest ui backup-paths --save backups/verify.dwbackup.zip`
  - `pnpm -s dwtest ui click --role button --name 导出备份包…`
  - `pnpm -s dwtest ui wait --role dialog --name 选择要迁移与备份的数据`
  - `pnpm -s dwtest ui click --dialog --role button --name 导出为文件…`
  - `pnpm -s dwtest ui wait --role dialog --name 选择要迁移与备份的数据 --gone`
  页面出现「已导出备份（N 项，…）」与「打开导出位置」按钮。截图保存至 `<日期>-local-backup/1-after-export.png`，并保存 `ui snapshot --role main --nth 1 --out <日期>-local-backup/1-after-export.aria.txt`。
- **第二视角核对压缩包。** 检查 `~/.deepwrite-verify/envs/default/backups/verify.dwbackup.zip` 存在且 `unzip -l` 列出对应打包内容（如 `bundles/...`；有作品或自建资料库时含 `items/...`，有自建预设/团队时分别含 `presets/...`、`teams/...`）。
- **预设导入路径并核对预览弹窗。** 运行：
  - `pnpm -s dwtest ui backup-paths --open backups/verify.dwbackup.zip`
  - `pnpm -s dwtest ui click --role button --name 从备份包导入…`
  - `pnpm -s dwtest ui wait --role dialog --name 导入本地备份包`
  弹窗显示文件名、来源平台、空间预估、API 密钥提示（若含密钥）以及每项的状态。截图保存至 `<日期>-local-backup/2-import-preview.png`，保存 `ui snapshot --dialog --out <日期>-local-backup/2-import-preview.aria.txt`。
- **收尾清理。** 按 `Escape` 关闭预览弹窗，运行 `pnpm -s dwtest ui backup-paths --clear`。
- **日志。** `pnpm -s dwtest logs --errors --since before-local-backup` 为 `clean: true`。

## Gotchas

- `ui backup-paths` 设置的 `savePath` / `openPath` 是一次性的，每次触发导出或导入后会被 App 消费清空；重测时需重新设置。
- 切勿在未先跑 `ui backup-paths` 时点击「导出为文件…」或「从备份包导入…」，否则会弹出无法驱动的系统原生文件框。也不要点击「打开导出位置」「打开工作目录」「更改工作目录」「打开用户数据目录」「更改用户数据目录」等原生系统操作按钮。
- `ui backup-paths` 拒绝指向 env 根目录之外的路径（`guard.outside_env`），传相对路径（如 `backups/verify.dwbackup.zip`）会自动创建父目录并落到 `~/.deepwrite-verify/envs/<env>/` 下。
- 若同一会话前面刚跑过长对话且「导出为文件…」停在「正在打包…」超过几秒（renderer 状态刷新未响应），先 `pnpm -s dwtest ui reload` 再重新进入「存储与备份」重试；此现象应作为产品问题记录，不绕过。
