# macOS 应用内自动更新（Sparkle）

> 操作步骤（含截图）见 [docs/sparkle-auto-update-guide.md](sparkle-auto-update-guide.md)。

> 2026-12-17。macOS 的应用内更新从 electron-updater 换成 Sparkle
> （经 `electron-release-kit` 1.8.0），解决 ad-hoc 签名包在 Squirrel.Mac
> 上装不上更新的问题（上游 issue #89）。Windows 与 Linux 的更新链路不变。

## 现状与问题

- 官方更新源 `https://update.deepwrite.download` 已经在为 electron-updater 提供
  `update.json` 和 `releases/<tag>/` 下的安装包。
- 但 Squirrel.Mac 拒绝安装 ad-hoc 签名的包，所以 macOS 用户一直收不到应用内更新，
  只能手动下载 DMG/ZIP。
- Windows/Linux 打包任务里钩子是空操作，日常 verify CI（Ubuntu + Windows）不受影响。

## 方案

- 依赖 `electron-release-kit` 1.8.0（npm 公共包）：
  - `afterPack: electron-release-kit/after-pack` 钩子在 macOS 打包后嵌入 Sparkle
    framework（官方 2.10.1 universal）与按架构编译的原生桥，并把更新源地址烙进
    `Info.plist`：`appcast-arm64.xml` / `appcast-x64.xml` 按包架构取对应文件。
  - `release-kit.config.json` 只声明 `{"sparkleOnly": true}`：只借 Sparkle，不改变
    产物命名与发布目录。
- 运行时：`createSparkle()` 在 `app.whenReady()` 之后 `init()`（Sparkle 要求）。
  macOS 检查/下载/安装走 Sparkle 自己的更新窗口；包被改坏一个字节会被 EdDSA
  签名校验拒绝。Sparkle 不可用时（例如未配公钥的旧包）展示发布页链接，不再回退
  到 electron-updater。
- CI：mac 打包任务产出 appcast，作为 Release 附件随 zip 一起上传；`sync-r2.yml`
  下载全部附件、`publish-r2-release.mjs` 激活时把 appcast 写到桶根路径——正是
  应用里烙的地址。Windows/Linux 链路无任何变化。

## 维护者启用步骤（一次性）

1. `npx erk keys generate` 生成密钥对：私钥必须妥善保管（丢失 = 已发布用户永远
   收不到更新），公钥将烙进第一个 Sparkle 版本，发布后不可更换。
2. GitHub 仓库 `Settings → Secrets and variables → Actions`：
   - Secrets 新增 `SPARKLE_PRIVATE_KEY`（私钥）；
   - Variables 新增 `SPARKLE_PUBLIC_ED_KEY`（公钥）。
3. 下一次打 tag 发版时自动生效：mac 打包任务嵌入 Sparkle → 签名生成
   `appcast-<arch>.xml` → 随附件上传 → sync-r2 写到桶根路径。

## 发布流程变化

- 附件新增（CI 自动生成）：`appcast-arm64.xml`、`appcast-x64.xml`、
  `release-notes-v<版本>-mac-<架构>.md`（Sparkle 更新窗口里的说明文字，当前是
  CI 生成的占位模板，指向发布页；想显示完整更新内容时，把 `release.yml` 里
  "Sign Sparkle update feeds" 步骤的说明文件换成项目自己的更新日志即可）。
- 桶根路径新增两个文件：`appcast-arm64.xml` / `appcast-x64.xml`（随版本更新）。
- 存量用户（2.0.4 之前安装）需要手动下载安装一次 2.0.4+，之后即可应用内更新；
  建议在发布说明里写明。- 更新后的首次启动，macOS 会弹一次钥匙串授权（「…想要使用你储存在钥匙串中的
  "Safe Storage" 中的机密信息」）：应用用 safeStorage 加密的本机数据存于登录钥匙串，
  ad-hoc 签名的二进制更新后指纹变化，需要用户重新确认。让用户输入登录密码点
  「始终允许」即可，拒绝不影响使用；推测每次应用内更新都会再弹一次，升级为
  Developer ID 签名后不会再出现。建议同样写入发布说明。

## 验证情况

- electron-release-kit 的 CI 在 GitHub macOS（arm64）与 Intel（x64）runner 上
  演练「打包 → 签名 → 真实升级 1.0.0 → 1.0.1」通过，含篡改包拒绝、私钥泄漏扫描。
- DeepWrite 本地演练：2.0.3 → 2.0.5 应用内升级（无界面与有界面各一遍）通过，
  事件链 found → downloaded → will-install → 重启为新版本。
- Intel（x64）包在本机交叉打包后核对：架构切片、`appcast-x64.xml` 更新源、
  签名校验、双架构发布目录加载全部通过。
