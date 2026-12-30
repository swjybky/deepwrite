# 素材库与技能库

最近实测：2026-12-29。

素材库存放人设、设定、案例等参考资料，技能库存放写作方法。每个库是工作目录下的一个文件夹，条目是 Markdown 文件。库可以绑定到作品，作品的智能体就能查素材、加载技能。出厂自带只读的内置库，带「内置」标签。

## Sub-features

- `library-create-material` 从「素材库新建或导入」菜单新建素材库，选分类。
- `library-create-skill` 从「技能库新建或导入」菜单新建技能库（默认分类「通用」）。
- `library-entry-add` 菜单「新增条目」给库加条目，在编辑器写入正文并自动保存。
- `library-agent` 在库对话中用 `@` 引用条目，直接要求管理智能体维护库说明、创建或整理条目。
- `library-bind` 作品「更多操作」→「绑定」把整库、分组或单个条目（含库内展开单选与未入库的「单个技能 / 单个素材」）绑到作品，控制接口读回绑定 ID 与条目映射。
- `library-builtin-readonly` 内置库菜单只有「置顶」「复制」「导出」，点「复制」生成可编辑副本（`…copy1`）。

## How to get to it (user POV)

- 左侧栏「素材库」标题右边的「+」（可访问名「素材库新建或导入」），菜单六项：新增条目、新建素材库、新建分组、打开已存在素材库、导入素材包…、从文件或文件夹导入素材。
- 左侧栏「技能库」标题右边的「+」（「技能库新建或导入」）。
- 点可编辑的库进入管理对话。要调整默认行为，见[设置与模型](./settings-models.md)的资料库提示词。
- 作品行的「<书名>更多操作」→「绑定」。

## Driving it with dwtest

Preconditions:

- 基线状态，公告已关闭。
- 素材库列表里没有「港口人物」。

- **打标记。** `pnpm -s dwtest logs mark before-library`。
- **打开菜单。** 运行 `pnpm -s dwtest ui click --role button --name 素材库新建或导入`。`pnpm -s dwtest ui snapshot --role menu` 列出六个 `menuitem`。
- **打开弹窗。** 运行 `pnpm -s dwtest ui click --role menuitem --name 新建素材库`，再 `pnpm -s dwtest ui wait --role dialog --name 新建素材库`。弹窗有 `textbox "素材库名称"`、`combobox "素材库分类"`（默认「文献」）、「取消」「创建素材库」。
- **填写。** 运行 `pnpm -s dwtest ui fill --dialog --role textbox --name 素材库名称 --value 港口人物`、`pnpm -s dwtest ui click --dialog --role combobox --name 素材库分类`、`pnpm -s dwtest ui click --role option --name 人设`。
- **证据（前）。** `pnpm -s dwtest ui screenshot --out <日期>-libraries/1-dialog.png`。
- **创建。** 运行 `pnpm -s dwtest ui click --dialog --role button --name 创建素材库`，再 `pnpm -s dwtest ui wait --role dialog --name 新建素材库 --gone`。
- **证据（后）。** `pnpm -s dwtest ui snapshot --role list --name 素材库下的内容 --out <日期>-libraries/2-sidebar.aria.txt`，里面有 `button "港口人物 · 人设"`。
- **第二视角（素材库）。** `pnpm -s dwtest app call list_libraries` 有 `title: "港口人物"`、`domain: "material"`、`kind: "character"`、`entryCount: 0`；磁盘上 `~/.deepwrite-verify/envs/default/workspace/materials/` 下多出这个库。
- **新建技能库。** 运行 `pnpm -s dwtest ui click --role button --name 技能库新建或导入`、`pnpm -s dwtest ui click --role menuitem --name 新建技能库`、`pnpm -s dwtest ui fill --dialog --role textbox --name 技能库名称 --value 悬疑技法库`、`pnpm -s dwtest ui click --dialog --role button --name 创建技能库`、`pnpm -s dwtest ui wait --role dialog --name 新建技能库 --gone`（默认分类「通用」）。
- **新增并编辑条目。** 运行 `pnpm -s dwtest ui click --role button --name 技能库新建或导入`、`pnpm -s dwtest ui click --role menuitem --name 新增条目`、`pnpm -s dwtest ui fill --dialog --role textbox --name 条目名称 --value 反转设计法`、`pnpm -s dwtest ui click --dialog --role combobox --name 所属库`、`pnpm -s dwtest ui click --role option --name 悬疑技法库`、`pnpm -s dwtest ui click --dialog --role button --name 创建条目`、`pnpm -s dwtest ui wait --role dialog --name 新建条目 --gone`。随后用 `pnpm -s dwtest ui fill --role textbox --name 文本内容编辑器 --value "先埋三条真假交错的伏笔，结尾反转。"` 写入正文并等 1.5 秒自动保存。截图保存至 `<日期>-libraries/3-skill-entry.png`。
- **绑定到作品（整库与单条目）。** 运行 `pnpm -s dwtest ui click --role button --name <书名>更多操作`、`pnpm -s dwtest ui click --role menuitem --name 绑定`。搜索框可访问名为 `搜索分组、技能库或条目`（素材库页为 `搜索分组、素材库或条目`）。整库绑定直接勾选 `ui click --dialog --role checkbox --name 悬疑技法库`；单条目绑定先点 `ui click --dialog --role button --name "展开「悬疑技法库」"` 展开库内条目，只勾部分条目时库复选框显示 `[checked=mixed]`、计数变为 `1/2`，左侧「当前绑定」显示 `<条目名> · 悬疑技法库`；未入库独立条目显示在下方 `group "单个技能"`（或 `group "单个素材"`）中，可直接勾选。点 `pnpm -s dwtest ui click --dialog --role button --name 保存 --exact`、`pnpm -s dwtest ui wait --role dialog --name 绑定 --gone`。第二视角：`pnpm -s dwtest app call get_work --args '{"workId":"<id>"}'` 与 `get_work_bindings` 中，整库绑定落在 `linkedSkillLibraryIds`，单条目绑定落在 `linkedSkillEntries`（素材对应 `linkedMaterialEntries`），且部分勾选的库不会出现在整库 ID 数组中。
- **复制内置库。** 运行 `pnpm -s dwtest ui click --role button --name 基础长篇团队操作技能库更多操作`，`ui snapshot --role menu` 只列出「置顶」「复制」「导出」三项（无删除/重命名）。点 `ui click --role menuitem --name 复制`，`ui snapshot --role list --name 技能库下的内容 --out <日期>-libraries/4-skills-sidebar.aria.txt` 与 `app call list_libraries` 中出现副本 `基础长篇团队操作技能库copy1`。
- **管理对话。** 在各有一条测试数据的两个可编辑库中，运行 `ui fill --role textbox --name 智能体消息 --value '/'`，核对没有方法菜单。改为输入 `@条目名`，用 `ui snapshot --role listbox --name 引用技能` 或「引用素材」核对候选。选中后直接要求追加一句、创建另一条并初始化库说明。用 `app call get_library --args '{"libraryId":"<id>"}'` 和条目文件核对新旧内容与库说明。绑定到作品后，在作品对话输入 `/` 仍能看到「调用技能」列表。
- **日志。** `pnpm -s dwtest logs --errors --since before-library` 为 `clean: true`。

## Gotchas

- 分类下拉与「所属库」下拉的选项列表都弹在弹窗外，选 `option` 不要加 `--dialog`。
- 「新增条目」弹窗里的「所属库」默认是「暂不放入库」，如果不手动选库，条目会变成未入库的独立条目（侧栏显示 `<条目名> · 未绑定`，在绑定弹窗和新建书籍弹窗中归入「单个技能 / 单个素材」分组）。库行三点菜单里新增条目按钮名称为「新建条目」，而顶部「+」菜单里名称为「新增条目」。
- 绑定弹窗中库内条目超过 50 条时先展示前 50 条并提供「显示其余 N 条」按钮；新建书籍与模板编辑页复用同一套单条目绑定选择器。
- 技能条目的正文格式校验要求首行有 frontmatter `---`；输入纯文本时编辑区顶部会提示 `技能格式错误 · 首行缺少 ---`，但仍会正常自动保存。
- 建好后对话区会切到「素材库管理智能体」或「技能库管理智能体」，绑定变成这个库；接着验证作品功能前，先在侧栏点开作品。
- 分类显示名和控制接口的 `kind` 不同：「人设」对应 `character`，「通用」对应 `general`；默认标签「文献」及其他自定义标签在 `list_libraries` 中记为 `kind: "other"`。
- 作品「绑定」弹窗默认打开「技能库」页签；绑定素材库前先点左侧「素材库」按钮。
- 已有条目的库在侧栏按钮名会带「选择并展开/选择并折叠」前缀（如 `选择并展开基础长篇团队操作技能库 · 通用`），空库无该前缀。
- `list_libraries` 也列出内置库（`id` 以 `builtin-` 开头），按标题找新库。
