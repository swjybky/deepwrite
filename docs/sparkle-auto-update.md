# macOS 应用内自动更新（Sparkle）

> 操作步骤（含截图）见 [docs/sparkle-auto-update-guide.md](sparkle-auto-update-guide.md)。

> 2026-12-17 初稿，2026-12-19 更新。macOS 的应用内更新从 electron-updater 换成
> Sparkle（经 `electron-release-kit` 1.9.0），解决 ad-hoc 签名包在 Squirrel.Mac
> 上装不上更新的问题（上游 issue #89）。Windows 与 Linux 的更新链路不变。

## 现状与问题

- 官方更新源 `https://update.deepwrite.download` 已经在为 electron-updater 提供
  `update.json` 和 `releases/<tag>/` 下的安装包。
- 但 Squirrel.Mac 拒绝安装 ad-hoc 签名的包，所以 macOS 用户一直收不到应用内更新，
  只能手动下载 DMG/ZIP。
- Windows/Linux 打包任务里钩子是空操作，日常 verify CI（Ubuntu + Windows）不受影响。

## 方案

- 依赖 `electron-release-kit` 1.9.0（npm 公共包）：
  - `afterPack: electron-release-kit/after-pack` 钩子在 macOS 打包后嵌入 Sparkle
    framework（官方 2.10.1 universal）与按架构编译的原生桥，并把更新源地址烙进
    `Info.plist`：`appcast-arm64.xml` / `appcast-x64.xml` 按包架构取对应文件。
  - `release-kit.config.json` 只声明 `{"sparkleOnly": true}`：只借 Sparkle，不改变
    产物命名与发布目录。
- 运行时：`createSparkle({ ui: "custom" })` 在 `app.whenReady()` 之后 `init()`
  （Sparkle 要求）。`custom` 驱动下 Sparkle 不弹任何自己的窗口：
  - 下载、验签、解压、替换重启仍由 Sparkle 完成；包被改坏一个字节会被 EdDSA
    签名校验拒绝。
  - “发现更新”与“可以安装”两个询问由应用应答：发现更新后应用调
    `acceptUpdate()` 开始下载，用户点弹窗里的“重启并安装”再调一次 `acceptUpdate()`
    进入安装。
  - 下载与解压进度通过 `download-progress` / `extraction-progress` 事件交给应用，
    显示在“版本更新”弹窗里。
  - Sparkle 不可用时（例如未配公钥的旧包）展示发布页链接，不再回退到
    electron-updater。
- CI：mac 打包任务产出 appcast，作为 Release 附件随 zip 一起上传；`sync-r2.yml`
  下载全部附件、`publish-r2-release.mjs` 激活时把 appcast 写到桶根路径——正是
  应用里烙的地址。Windows/Linux 链路无任何变化。

## 维护者启用步骤（一次性）

1. 生成密钥对（在 `apps/desktop` 下执行，私钥路径必须在项目目录之外）：
   `pnpm -s exec erk keys generate --out ~/sparkle-keys/deepwrite.key --lang zh-CN`。
   私钥必须妥善保管（丢失 = 已发布用户永远收不到更新），公钥将烙进第一个 Sparkle
   版本，发布后不可更换。
2. GitHub 仓库 `Settings → Secrets and variables → Actions`：
   - Secrets 新增 `SPARKLE_PRIVATE_KEY`（私钥）；
   - Variables 新增 `SPARKLE_PUBLIC_ED_KEY`（公钥）。
3. 可选：把两个值分别放进环境变量 `SPARKLE_PUBLIC_ED_KEY`、`SPARKLE_PRIVATE_KEY`，
   执行 `pnpm -s exec erk keys check`，确认公私钥相互匹配。
4. 下一次打 tag 发版时自动生效：mac 打包任务嵌入 Sparkle → 签名生成
   `appcast-<arch>.xml` → 随附件上传 → sync-r2 写到桶根路径。

## 发布流程变化

- 附件新增（CI 自动生成）：`appcast-arm64.xml`、`appcast-x64.xml`、
  `release-notes-v<版本>-mac-<架构>.md`（当前是 CI 生成的占位模板，指向发布页；
  应用自绘的更新弹窗不读取它，弹窗里的更新说明来自 `update.json` 的
  `releaseNotes`）。
- 桶根路径新增两个文件：`appcast-arm64.xml` / `appcast-x64.xml`（随版本更新）。
- 存量用户（2.0.4 之前安装）需要手动下载安装一次 2.0.4+，之后即可应用内更新；
  建议在发布说明里写明。
- 更新后的首次启动，macOS 会弹一次钥匙串授权（「…想要使用你储存在钥匙串中的
  "Safe Storage" 中的机密信息」）：应用用 safeStorage 加密的本机数据存于登录钥匙串，
  ad-hoc 签名的二进制更新后指纹变化，需要用户重新确认。让用户输入登录密码点
  「始终允许」即可，拒绝不影响使用；每次应用内更新后都会再弹一次，升级为
  Developer ID 签名后不会再出现。建议同样写入发布说明。

## 验证情况

- electron-release-kit 1.9.0 的 CI 在 GitHub macOS（arm64）与 Intel（x64）runner 上
  演练「打包 → 签名 → 真实升级 1.0.0 → 1.0.1」通过，含篡改包拒绝、私钥泄漏扫描；
  1.9.0 已发布到 npm。
- 应用自绘更新界面（`custom` 驱动）在 fork 上做过端到端演练：旧版本 2.0.6 经应用内
  更新升到由 CI 构建并签名的 2.0.7，事件链 found → download-progress →
  extraction-progress → ready-to-install，进度条与“重启并安装”都出现在弹窗里，
  全程无 Sparkle 原生窗口。
- 早先在 Sparkle 标准窗口流程下的演练：2.0.3 → 2.0.5 应用内升级（无界面与有界面
  各一遍）通过，事件链 found → downloaded → will-install → 重启为新版本。
- Intel（x64）包在本机交叉打包后核对：架构切片、`appcast-x64.xml` 更新源、
  签名校验、双架构发布目录加载全部通过。
- 本分支在 fork 上的 Verify（Ubuntu + Windows）与发布流 build-only（四平台）通过。
