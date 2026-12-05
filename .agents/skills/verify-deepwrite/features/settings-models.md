# 设置与模型

最近实测：2026-12-02，全程用 dwtest 驱动。

用户通过左下角作者菜单进入设置中心（共 21 个分类按钮），调整智能体默认审批方式、版本控制、外观主题与模型配置；未登录时也可通过作者菜单查看账号登录表单。对话输入框下的「模型配置」只切换当前会话的模型与思考等级，不改动全局默认模型。

## Sub-features

- `settings-entry` 左下角作者菜单进入设置，点「返回应用」回到上一个主视图。
- `settings-permission-mode` 常规页切换「请求批准」/「替我审批」，即时同步到控制接口状态。
- `settings-version-history-toggle` 常规页开关「保存对话修改的版本」，控制编辑器是否保留对话修改版本。
- `settings-appearance-theme` 外观页在「系统 / 浅色 / 深色」间切换并落盘到 `appearance.json`。
- `models-session-selector` 创作空间「模型配置」切换当前对话模型，不改写 `models.json` 的 `defaultModelId`。
- `settings-official-models` 设置 →「官方小站」查看「模型」/「智能体」双 Tab、共享密钥、多主机节点状态、CNY→USD 单向转额与云端项目缓存（只读核对或连接本地桩验收）。
- `account-login-dialog` 作者菜单「登录」打开账号登录弹窗（只读核对，不输入真实凭据）。

## How to get to it (user POV)

- 左侧栏左下角点「作者」（可访问名「作 作者」）→「设置」进入设置中心；左上角点「返回应用」离开。
- 左侧栏左下角点「作者」→「登录」打开「登录 DeepWrite 账号」弹窗（测试实例默认未登录）。
- 作品或资料库对话底部点「模型配置」打开会话级模型与权限弹窗。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭；若测模型选择器，至少有一部已打开文档的作品。

- **打标记。** `pnpm -s dwtest logs mark before-settings-models`。
- **只读查看登录弹窗。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 登录`。`ui snapshot` 出现 `dialog "登录 DeepWrite 账号"`，含「用户名密码」「邮箱密码」「邮箱验证码」切换按钮。截屏后 `pnpm -s dwtest ui press Escape` 关闭（不填真实凭据、不点发码或登录）。
- **进入设置。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 设置`。左侧 `navigation "设置分类"` 列出个人、模型与用量、创作设置、已归档、实验性功能共 21 个按钮，右侧默认停在「常规」。
- **切换默认审批方式。** 在常规页运行 `pnpm -s dwtest ui click --role radio --name 请求批准 --exact`；`pnpm -s dwtest app call get_app_status` 返回 `permissionMode: "request-approval"`。截图保存至 `<日期>-settings-models/2-general-permission.png`。测完运行 `pnpm -s dwtest ui click --role radio --name 替我审批 --exact`，再次核对 `permissionMode: "auto-approve"`。
- **版本控制开关。** 运行 `pnpm -s dwtest ui click --role switch --name 保存对话修改的版本`，检查 `~/.deepwrite-verify/envs/default/profile/config/general-settings.json` 中 `versionHistoryEnabled` 变为 `true`（测完可按需关回）。
- **切换外观主题。** 运行 `pnpm -s dwtest ui click --role button --name 外观`、`pnpm -s dwtest ui click --role radio --name 深色 --exact`。检查 `~/.deepwrite-verify/envs/default/profile/config/appearance.json` 中 `"mode": "dark"`，截图保存至 `<日期>-settings-models/3-appearance-dark.png`。测完运行 `pnpm -s dwtest ui click --role radio --name 系统 --exact` 恢复。
- **查看官方小站。** 运行 `pnpm -s dwtest ui click --role button --name 官方小站 --exact`，`ui snapshot` 可见「模型」「智能体」两个 Tab 与共享密钥额度区域（只读检查时不点「移除密钥」「更换密钥」「测试联通」）。
- **返回应用并测会话级模型选择器。** 运行 `pnpm -s dwtest ui click --role button --name 返回应用`，打开作品文档后运行 `pnpm -s dwtest ui click --role button --name 模型配置`、`pnpm -s dwtest ui click --dialog --role tab --name 官方小站`、`pnpm -s dwtest ui click --dialog --role option --name Qwen3.8-Flash`。`ui text --role button --name 模型配置` 变为新模型名，同时 `~/.deepwrite-verify/envs/default/profile/config/models.json` 的 `defaultModelId` 仍保持 `deepwrite-site-official-deepseek-flash`（会话选择保存在 `profile/renderer-state/conversations.sqlite`）。测完选回 `Deepseek-v4.1-flash --exact` 并按 `Escape`。
- **日志。** `pnpm -s dwtest logs --errors --since before-settings-models` 为 `clean: true`。

## Gotchas

- 作者按钮的可访问名是 `作 作者`（含头像首字），直接传 `作者` 也可子串匹配，但完整名称最稳。
- 常规页的 `请求批准` / `替我审批` 与外观页的 `系统` / `浅色` / `深色` 建议加 `--exact`，避免误匹配描述文字。
- 测试实例虽然复制了小站模型配置，但账号默认处于未登录状态，作者菜单第一项为「登录」。不要在验证中登录真实账号、退出登录、改密钥或发验证码。
- 「模型配置」弹窗底部的「选择正文修改权限」会改写全局 `permissionMode`，而模型选择只改当前会话；别把两者混为一谈。
