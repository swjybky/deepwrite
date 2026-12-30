# Antigravity 集成

最近实测：2026-12-29（剧本杀、学术写作的模型来源）、2026-12-27（设置入口、设为默认）。

「设置 → 外部提供商 → Antigravity」开关与「系统代理」在全新配置下默认开启（`experimentalAntigravity: true`）。启用后，DeepWrite 会读取本机 Antigravity CLI 状态、Google 账号、账号额度与可用模型列表，并在短篇、剧本、自媒体、学术写作、剧本杀和长篇创作空间的「模型配置」弹窗中增加「Antigravity」来源页签与原生智能体模型分组。

## Sub-features

- `antigravity-enable` 在「设置 → 外部提供商 → Antigravity」核对「在短篇、剧本、自媒体和长篇中使用 Antigravity」与「系统代理」（默认开启），展示本机 CLI 版本、Google 账号登录状态、账号额度与可用模型数。
- `antigravity-model-tab` 返回创作空间，在作品中打开「模型配置」，核对「Antigravity」来源页签与 `group "Antigravity"`（带「原生智能体」标签）模型列表。
- `new-book-default` 在 Antigravity、Codex、Claude Code 或 Pi 的「模型列表」把一个模型设为新书默认，四处共用一个默认。

## How to get to it (user POV)

- 「作 作者」→「设置」→「外部提供商」→「Antigravity」→ 核对开关「在短篇、剧本、自媒体和长篇中使用 Antigravity」与「系统代理」。
- 返回应用，打开任一作品文档，点对话底部「模型配置」→ 选「Antigravity」页签。

## Driving it with dwtest

Preconditions:

- 基线状态（见 README），公告已关闭；本机已安装并登录 Antigravity CLI（本机环境如缺失，该页将只显示未安装/未登录提示）。
- 已打开一部作品。核对「官方智能体」时，还需已配置小站密钥。

- **打标记。** `pnpm -s dwtest logs mark before-agy`。
- **核对开关并只读查看状态。** 运行 `pnpm -s dwtest ui click --role button --name "作 作者"`、`pnpm -s dwtest ui click --role menuitem --name 设置`、`pnpm -s dwtest ui click --role button --name 外部提供商 --exact`、`pnpm -s dwtest ui click --role tab --name Antigravity --exact`。`ui snapshot --role main --nth 1` 核对 `switch "在短篇、剧本、自媒体和长篇中使用 Antigravity"` 与 `switch "系统代理"` 默认 `[checked]`（若被旧环境关过再点击开启），以及 CLI 已安装版本（如 `1.6.2`）、Google 账号「已登录」、账号额度与可用模型数量（如 8 个）。截图保存至 `<日期>-antigravity/`。
- **在模型选择器中核对 Antigravity 页签。** 运行 `pnpm -s dwtest ui click --role button --name 返回应用`，打开作品文档，运行 `pnpm -s dwtest ui click --role button --name 模型配置`。截图保存至 `<日期>-antigravity/2-model-selector.png`。点击 `pnpm -s dwtest ui click --dialog --role tab --name Antigravity --exact`，保存 `ui snapshot --dialog --out <日期>-antigravity/3-antigravity-tab.aria.txt`，可见 `group "Antigravity"`（带「原生智能体」标签）下的全部可用模型。按 `Escape` 关闭。
- **剧本杀与学术写作。** 分别打开[剧本杀](./mystery.md)和[学术写作](./academic.md)作品，点「模型配置」，运行 `pnpm -s dwtest ui snapshot --role dialog --name 模型配置` 核对「官方小站」「官方智能体」「Antigravity」三个来源。点 `pnpm -s dwtest ui click --dialog --role tab --name 官方智能体 --exact`，有可用节点时核对模型列表。只查入口时不要选模型，以免触发作品同步。
- **设为默认。** 在「模型列表」运行 `pnpm -s dwtest ui click --role button --name 设为默认 --nth 0`，该行显示「新书默认」和「取消默认」，`general-settings.json` 的 `defaultExternalAgent` 为对应来源和模型，`models.json` 的 `defaultModelId` 不变。返回应用新建短篇、自媒体或长篇，「模型配置」直接显示 `Antigravity · <模型名>`。技能库仍显示自定义默认模型。在新书里改选自定义模型，`env restart` 后仍保持。测完点「取消默认」。
- **第二视角核对配置。** 检查 `~/.deepwrite-verify/envs/default/profile/config/general-settings.json` 中 `experimentalAntigravity: true`。
- **收尾恢复。** 保持「在短篇、剧本、自媒体和长篇中使用 Antigravity」为默认开启状态（无需关闭）；仅确保已取消测试用的「新书默认」。
- **日志。** `pnpm -s dwtest logs --errors --since before-agy` 为 `clean: true`。

## Gotchas

- 设置页中的「重新检测」「更新版本」「在 DeepWrite 中安装」「检查更新」「检测」「登录 Google」「重新登录」「添加账号」「导入 RT」「刷新额度」「刷新」均涉及本机 CLI、登录态或外部网络操作，只读巡检时**不要点击**。
- 新书默认只用于没有对话记录的作品，首次打开时写定。已有对话的书保持原选择。关闭某来源的开关会同时清除它的默认。
- 设置开关的文字仍只列出四种体裁，学术写作与剧本杀的模型选择器也支持 Antigravity。资料库不支持。
- 如果测试机未安装或未登录 Antigravity CLI，可用模型列表为空，属于外部环境前置条件缺失（需在报告中注明）。
