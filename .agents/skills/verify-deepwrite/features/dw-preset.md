# DW 预设

2026-12-14 用 dwtest 实测了空库首个预设的创建和读回。2026-12-04 巡检了 1024/1200/1440 三种宽度和深浅色布局。

用户在设置中开启「DW 预设」实验开关后，可进入「DW 预设工作台」编写掌世者提示词、可搭配的部件与搭配方案，并在「试运行」页签做本地请求预览（不调用模型）。预设以 JSON 保存在工作目录的 `presets/` 下，也可通过「按预设添加」加入智能体团队。

## Sub-features

- `preset-enable` 在「设置 → DW 预设」开启「启用 DW 预设」并进入「DW 预设工作台」。
- `preset-create` 在工作台新建预设，落盘到 `workspace/presets/` 且 `list_presets` 可读回。
- `preset-edit-master` 在「掌世者」页签编辑提示词并保存，版本号 `version` 递增。
- `preset-edit-module` 在「部件」页签新增部件版本、填写名称与内容并保存。
- `preset-dry-run-preview` 在「试运行」右侧切到「请求预览」页签，核对本地编译出的 system 全文（不点「运行」）。
- `preset-trash` 预设库底部「最近删除」打开回收站弹窗，列出已删预设（名称、删除时间、恢复）与无法读取的文件。
- `preset-layout` 工作台宽度 < 980px 时预设库收为抽屉，顶栏出现「切换预设」下拉；≥ 980px 可用顶栏列表按钮钉住或收起预设库。

## How to get to it (user POV)

- 「作 作者」→「设置」→「DW 预设」→ 打开「启用 DW 预设」→ 点「打开 DW 预设工作台」。
- 开启后也可从侧栏「更多功能」→「DW 预设」进入工作台。
- 外部控制接口：`list_presets`、`save_preset`、`manage_preset`、`preset_test`。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。

- **打标记。** `pnpm -s dwtest logs mark before-preset`。
- **开启实验开关并进入工作台。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 设置`、`pnpm -s dwtest ui click --role button --name "DW 预设"`、`pnpm -s dwtest ui click --role switch --name "启用 DW 预设"`（若未勾选）、`pnpm -s dwtest ui click --role button --name "打开 DW 预设工作台"`。右侧出现 `main "DW 预设工作台"`。
- **空库入口。** 如果快照中只有「展开预设库」和「新建预设」，用 `pnpm -s dwtest ui click --role button --name 新建预设 --exact` 打开弹窗，直接从下一步的填写名称开始。
- **新建预设。** 运行 `pnpm -s dwtest ui click --role button --name 新建 --exact`，在「新建预设」弹窗 `ui fill --dialog --placeholder 预设名称 --value 测试预设A`（可选 `ui fill --dialog --role textbox --name "说明（可选）" --value …`），再 `ui click --dialog --role button --name 创建 --exact`。预设库出现「测试预设A」且自动打开；`list_presets` 读回名称与说明。
- **编辑掌世者提示词并保存。** 在「掌世者」页签填写 `textbox "掌世者提示词"`，状态栏变为「有未保存的修改」；点「保存」(`--exact`) 或在输入框上 `ui press Meta+s --role textbox --name 掌世者提示词`，之后 `ui wait --text 所有修改已保存`。第二视角核对：`pnpm -s dwtest app call list_presets` 中对应预设的 `version` 递增。
- **新增部件版本并保存。** 切到「部件」页签，点左侧树里当前组下的 `ui click --role button --name 新增版本 --nth 0`，填写 `textbox "版本名称"` 和 `textbox "版本内容"` 后点「保存」(`--exact`) 并等「所有修改已保存」。磁盘上 `~/.deepwrite-verify/envs/default/workspace/presets/dwp-*.json` 包含已保存的部件内容。
- **试运行本地请求预览。** 切到「试运行」页签，运行 `pnpm -s dwtest ui click --role tab --name 请求预览`，页面显示「按当前草稿在本地编译，不调用模型」、各段来源条形列表以及完整编译后的 system 文本。缺必填输入时顶部提示条列出字段，点字段名会聚焦左侧对应输入框。截图保存至 `<日期>-dw-preset/`。**不要点「运行」**（会调用真实模型）。
- **多宽度巡检。** `pnpm -s dwtest ui resize --width 1024|1200|1440 --height 800` 后逐页截图；1024 会放宽窗口最小宽度来模拟小屏。
- **清理与收尾。** 若测完需恢复默认，用 `app call manage_preset` 删除测试预设，并回「设置 → DW 预设」关掉「启用 DW 预设」。
- **日志。** `pnpm -s dwtest logs --errors --since before-preset` 为 `clean: true`。

## Gotchas

- 「新建」「创建」「保存」按钮都需加 `--exact`（新建弹窗里加 `--dialog`）。
- 部件组没有版本时，左侧树和右侧空状态各有一个「新增版本」，用 `--nth` 区分。
- 删除确认框是 `alertdialog`，`--dialog` 定位不到，用 `ui click --role button --name 删除 --exact --nth 1`。
- 工作台宽度 < 980px（例如 1200 宽且主侧栏展开）时预设库不在页面上，点预设前先 `ui click --role combobox --name 切换预设`，或点「展开预设库」打开抽屉。
- `ui click --role button --name 预设库` 会模糊命中「展开预设库/收起预设库」，需要时加 `--exact`。
- 不要点试运行里的「运行」按钮，它会发起真实模型请求；核对编译结果只需展开「请求预览」。
- 「启用 DW 预设」会写入 `profile/config/general-settings.json` 的 `experimentalDwPreset`，验证完记得关闭以免污染默认侧栏与团队页。
