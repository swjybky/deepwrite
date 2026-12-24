# DW 预设

2026-12-23 用 dwtest 全流程复测新建预设、编辑掌世者/部件/搭配、请求预览、1024 窄屏抽屉与回收站。2026-12-04 巡检了 1024/1200/1440 三种宽度和深浅色布局。

「DW 预设」实验开关在全新配置下默认开启（`experimentalDwPreset: true`）。用户可进入「DW 预设工作台」编写掌世者提示词、可搭配的部件与搭配方案，并在「试运行」页签做本地请求预览（不调用模型）。预设以 JSON 保存在工作目录的 `presets/` 下，也可通过「按预设添加」加入短篇、剧本、长篇与自媒体文智能体团队。

## Sub-features

- `preset-enable` 在「设置 → DW 预设」核对「启用 DW 预设」（全新配置默认开启）并进入「DW 预设工作台」。
- `preset-create` 在工作台新建预设，落盘到 `workspace/presets/` 且 `list_presets` 可读回。
- `preset-edit-master` 在「掌世者」页签编辑提示词并保存，版本号 `version` 递增。
- `preset-edit-module` 在「部件」页签新增部件版本、填写名称与内容，在「搭配」页签勾选必填输入与版本映射并保存。
- `preset-dry-run-preview` 在「试运行」右侧切到「请求预览」页签，核对本地编译出的 system 全文（不点「运行」）。
- `preset-trash` 预设库底部「最近删除 <N>」（或顶栏「更多操作 → 回收站」）打开回收站弹窗，列出已删预设（名称、删除时间、恢复）与无法读取的文件。
- `preset-layout` 工作台宽度 < 980px 或收起预设库（未钉住）且已打开预设时，顶栏出现「切换预设」下拉；≥ 980px 可用顶栏列表按钮钉住或收起预设库。

## How to get to it (user POV)

- 「作 作者」→「设置」→「DW 预设」→ 打开「启用 DW 预设」→ 点「打开 DW 预设工作台」。
- 开启后也可从侧栏「更多功能」→「DW 预设」进入工作台。
- 外部控制接口：`list_presets`、`save_preset`、`manage_preset`、`preset_test`。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭。

- **打标记。** `pnpm -s dwtest logs mark before-preset`。
- **核对实验开关并进入工作台。** 新装默认已开启，也可直接从侧栏「更多功能 → DW 预设」进入；若复用旧 `env` 被关过，先运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 设置`、`pnpm -s dwtest ui click --role button --name "DW 预设"`，核对 `switch "启用 DW 预设"`（未勾选时点击开启），再点 `pnpm -s dwtest ui click --role button --name "打开 DW 预设工作台"`。右侧出现 `main "DW 预设工作台"`。
- **空库入口。** 如果快照中只有「展开预设库」和「新建预设」，用 `pnpm -s dwtest ui click --role button --name 新建预设 --exact` 打开弹窗，直接从下一步的填写名称开始。
- **新建预设。** 运行 `pnpm -s dwtest ui click --role button --name 新建 --exact`，在「新建预设」弹窗 `ui fill --dialog --placeholder 预设名称 --value 测试预设A`（可选 `ui fill --dialog --role textbox --name "说明（可选）" --value …`），再 `ui click --dialog --role button --name 创建 --exact`。预设库出现「测试预设A」且自动打开；`list_presets` 读回名称与说明。
- **编辑掌世者提示词并保存。** 在「掌世者」页签填写 `textbox "掌世者提示词"`，状态栏变为「有未保存的修改」；点「保存」(`--exact`) 或在输入框上 `ui press Meta+s --role textbox --name 掌世者提示词`，之后 `ui wait --text 所有修改已保存`。第二视角核对：`pnpm -s dwtest app call list_presets` 中对应预设的 `version` 递增。
- **新增部件版本、配置搭配并保存。** 切到「部件」页签，点左侧树里当前组下的 `ui click --role button --name 新增版本 --nth 0`，填写 `textbox "版本名称"` 和 `textbox "版本内容"`。切到「搭配」页签，点 `--text 规则 --exact` 勾选必填输入、点 `--text 冷静规则 --exact` 选中部件版本，再点「保存」(`--exact`) 并等「所有修改已保存」。磁盘上 `~/.deepwrite-verify/envs/default/workspace/presets/dwp-*.json` 包含已保存的部件与搭配内容。
- **试运行本地请求预览。** 切到「试运行」页签，运行 `pnpm -s dwtest ui click --role tab --name 请求预览`，页面显示「按当前草稿在本地编译，不调用模型」、各段来源条形列表以及完整编译后的 system 文本。缺必填输入时顶部提示条列出字段，点字段名会聚焦左侧对应输入框。截图保存至 `<日期>-dw-preset/`。**不要点「运行」**（会调用真实模型）。
- **多宽度巡检。** `pnpm -s dwtest ui resize --width 1024|1200|1440 --height 800` 后逐页截图；1024 会放宽窗口最小宽度来模拟小屏。
- **清理与收尾。** 若测完需清理测试数据，用 `app call manage_preset` 删除测试预设；保持「启用 DW 预设」为默认开启状态（无需关闭）。
- **日志。** `pnpm -s dwtest logs --errors --since before-preset` 为 `clean: true`。

## Gotchas

- 「新建」「创建」「保存」按钮都需加 `--exact`（新建弹窗里加 `--dialog`）。带字数统计的输入框（如 `掌世者提示词 0 / 20,000`、`版本内容 0 / 20,000`、`搭配说明 0 / 20,000`）与带计数的「最近删除 0」按钮不要加 `--exact`。
- 「搭配」页签的「必填输入」复选框与「各部件组用哪个版本」单选框都是视觉隐藏的原生控件，直接点选项文字（如 `--text 规则 --exact`、`--text 冷静规则 --exact`）。
- 部件组没有版本时，左侧树和右侧空状态各有一个「新增版本」，用 `--nth` 区分。
- 删除确认框是 `alertdialog`，`--dialog` 定位不到；页面上仅在「基本信息」页签或展开「更多操作」时才同时存在另一个「删除」按钮，其他位置可能只有一个精确「删除」按钮，点前先用 `ui snapshot` 确认 `--nth`。
- 工作台宽度 < 980px（例如 1200 宽且主侧栏展开）或主动收起预设库时，预设库不在页面上，点预设前先 `ui click --role combobox --name 切换预设`，或点「展开预设库」打开抽屉。
- `ui click --role button --name 预设库` 会模糊命中「展开预设库/收起预设库」，需要时加 `--exact`。
- 不要点试运行里的「运行」按钮，它会发起真实模型请求；核对编译结果只需切到「请求预览」页签（`--role tab --name 请求预览`）。
- 全新配置下 `experimentalDwPreset` 默认为 `true`；仅在刻意测试关闭态时才切换开关，测完记得恢复开启，避免残留到 `env reset` 保留的 `general-settings.json` 中。
