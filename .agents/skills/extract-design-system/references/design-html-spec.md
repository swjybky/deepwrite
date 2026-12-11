# `design.html` 单文件展示页规范

`design.html` 是项目样式与常见 UI 元素的可视化总览页。目标是让开发者、设计师和智能体只打开这一个 HTML 文件，就能看到整个项目的设计 Token 与所有常见页面元素。

## 硬性技术要求

1. **单文件自包含**：
   - 所有 CSS 写在 `<style>` 中，所有交互脚本写在 `<script>` 中。
   - 不引入任何外部 CDN（无 Google Fonts、无外部 CSS/JS/图标链接），确保离线与 `file://` 打开零报错。
   - 图标使用内联简洁 `<svg>`，风格与项目一致（线性图标、`currentColor`、`stroke-width` 统一）。
2. **真实变量与主题同步**：
   - 直接使用项目真实的 CSS 变量名（如 `--surface-main`、`--surface-raised`、`--text-primary`、`--accent`、`--line` 等）。
   - 页面顶部提供固定工具条（Toolbar），支持：
     - **浅色 / 深色模式切换**（`light` / `dark`）
     - **主题预设切换**（完整复刻项目全部预设，例如 DeepWrite 的 Codex / 暖纸 / 海雾 / 护眼）
     - **侧栏半透明开关**（若项目支持）
     - 切换时运行与项目一致的颜色派生函数，实时更新 `:root` 变量并刷新色卡上的计算色值。
3. **清晰的信息架构**：
   - 左侧或顶部提供固定目录导航（Anchor TOC），点击平滑滚动到对应章节。
   - 每个章节有明确标题、简短说明和整齐的演示画布（Specimen Grid），便于对比各组件变体与状态。

## 必含展示分区清单

按需结合项目实际情况微调，但以下常见元素应尽可能齐全地放在同一页中：

1. **色彩与语义 Token（Colors & Tokens）**
   - 表面层级（Main / Raised / Muted / Hover / Selected / Sidebar）
   - 文字层级（Primary / Secondary / Tertiary）
   - 边框与线条（Line / Line Soft）
   - 强调色与状态色（Accent / Accent Soft / Success / Warning / Danger）
   - 每张色卡显示：色块预览、CSS 变量名、当前主题下的实际计算色值。
2. **排版与字体（Typography）**
   - UI 字体层级（页面标题、区块标题、正文、次要说明、微标/元数据）
   - 编辑器正文排版样例（中文/英文段落、引用、行内强调）
   - 等宽代码与数字样例（代码块、快捷键提示 `kbd`、`tabular-nums`）
3. **间距、圆角、边框与阴影（Layout, Radius & Elevation）**
   - 间距标尺可视化
   - 圆角阶梯卡片
   - 边框与阴影层级样例
   - 自定义滚动条预览盒
4. **按钮与操作控件（Buttons & Actions）**
   - Primary / Secondary / Ghost / Subtle / Danger / Icon-only
   - 状态并排展示：Default / Hover（可真实悬停）/ Active / Disabled / Loading
   - 按钮组与工具栏条
5. **表单与输入（Form Controls）**
   - 单行文本输入框（默认、带图标搜索框、聚焦态、错误态、禁用态）
   - 多行文本域（Textarea）
   - 下拉 / 弹出选择器（Popup Select，支持真实点击展开示例选项与分组）
   - 复选框、单选框、开关（Switch）、滑块（Slider）
6. **导航、标签页与列表（Navigation, Tabs & Lists）**
   - 侧栏导航项（默认、悬停、选中、带图标与计数徽章）
   - 树形目录 / 书籍章节列表样例
   - 分段控制器（Segmented Control）与标签页（Tabs，支持点击切换）
7. **卡片、面板、横幅与徽章（Cards, Panels, Banners & Badges）**
   - 设置分组卡片（带标题、描述、右侧操作控件）
   - 信息/成功/警告/错误提示横幅（Banner / Alert）
   - 状态胶囊、标签（Tag / Pill / Dot indicator）
8. **浮层、对话框与菜单（Dialogs, Popovers & Menus）**
   - 静态内嵌展示一个标准对话框（标题、关闭按钮、表单正文、底部操作区）和一个上下文菜单（菜单项、快捷键、分割线、危险项）
   - 提供一个可点击按钮，触发真实的模态弹窗演示（支持 ESC 与点击遮罩关闭）
9. **表格、空状态与加载态（Tables, Empty & Loading States）**
   - 紧凑型数据表格（表头、斑马/悬停行、状态列、操作列）
   - 空状态占位卡片（图标、说明、引导按钮）
   - 加载骨架屏 / Spinner
10. **项目特色工作区元素（Domain Showcase）**
    - 结合当前项目的核心页面提炼 2–4 个最具代表性的复合组件（例如 DeepWrite 的三栏工作台微缩骨架、对话输入栏 + 模型选择器 + 上下文进度条、智能体活动卡片、Markdown 文档预览片段）。

## 视觉自检清单

- 切换到每个预设的 **Light** 和 **Dark** 模式后，所有文字、边框、按钮、输入框与弹窗都有足够对比度，不存在“白底白字”或“黑底黑字”。
- 页面在 1280px 宽与 900px 宽下均无横向溢出或布局崩坏。
- 交互演示（主题切换、Tabs 切换、下拉选择、弹窗打开关闭）均真实可点且无控制台报错。
