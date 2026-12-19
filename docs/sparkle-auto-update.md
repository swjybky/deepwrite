# macOS 应用内自动更新（Sparkle）

> 操作步骤和截图见 [维护者指南](sparkle-auto-update-guide.md)。2026-12-17 初稿，2026-12-19 更新。

## 问题

官方更新源已经在给 electron-updater 提供 `update.json` 和 `releases/<tag>/` 下的安装包，但 Squirrel.Mac 拒绝安装 ad-hoc 签名的包（上游 issue #89），macOS 用户一直只能手动下载 DMG/ZIP。Windows 和 Linux 不受影响。

## 方案

- 通过 electron-release-kit 1.9.0 接入 Sparkle 2.10.1。`afterPack: electron-release-kit/after-pack` 在 macOS 打包后嵌入 Sparkle 和原生桥，并把公钥与更新源地址烙进 `Info.plist`。`release-kit.config.json` 只声明 `{"sparkleOnly": true}`，不改变产物命名和发布目录。Windows 和 Linux 上这个钩子不做任何事。
- 运行时用 `createSparkle({ ui: "custom" })`，在 `app.whenReady()` 之后 `init()`。下载、验签、解压、替换重启都由 Sparkle 完成，界面全部由应用自己画：
  - 发现更新后应用调 `acceptUpdate()` 开始下载；用户点弹窗里的“重启并安装”时再调一次，进入安装。
  - 进度通过 `download-progress` 和 `extraction-progress` 事件交给应用，显示在“版本更新”弹窗里。
  - 改坏一个字节的包会被 EdDSA 签名校验拒绝。Sparkle 不可用时显示发布页链接，不再回退到 electron-updater。
  - 一轮更新没装成时（更新源还没同步到、安装器没能接手、签名不对），弹窗回到可以重试的状态，不会卡在“准备安装”。这几条路径有单测，是对照 Sparkle 2.10.1 的源码推出来的，没有在真机上复现过。
- CI：mac 打包任务把 appcast 作为 Release 附件上传，`sync-r2.yml` 在激活时把 appcast 写到桶根路径，应用里烙的就是这个地址。

## 维护者要做的事

生成密钥，公钥配成 Variable `SPARKLE_PUBLIC_ED_KEY`，私钥配成 Secret `SPARKLE_PRIVATE_KEY`；合并后、第一次打 tag 发版前配好即可（合并不需要密钥），之后每次打 tag 自动生效。逐步操作见维护者指南。

## 发布流程的变化

- Release 附件多三个文件：`appcast-arm64.xml`、`appcast-x64.xml`、`release-notes-v<版本>-mac-<架构>.md`。最后这个是 CI 生成的占位模板，应用的更新弹窗不读它，弹窗里的更新说明来自 `update.json` 的 `releaseNotes`。
- R2 桶根路径多两个文件：`appcast-arm64.xml` 和 `appcast-x64.xml`，随版本更新。
- 2.0.4 之前安装的用户要手动安装一次，之后才能在应用内更新。
- 每次更新后第一次启动，macOS 会弹一次钥匙串授权：应用用 safeStorage 加密的本机数据存在登录钥匙串里，ad-hoc 签名的二进制更新后指纹变了，需要用户重新确认。输入登录密码点「始终允许」即可，拒绝也不影响使用。换成 Developer ID 签名后不会再出现。

## 验证情况

- electron-release-kit 1.9.0：537 个单测通过；CI 在 GitHub macOS（arm64）和 Intel（x64）runner 上演练「打包 → 签名 → 真实升级 1.0.0 → 1.0.1」通过，含篡改包拒绝和私钥泄漏扫描；已发布到 npm。
- 应用自己画的更新界面：在 fork 上做过端到端演练，2.0.6 通过应用内更新升到 CI 构建并签名的 2.0.7，事件链 found → download-progress → extraction-progress → ready-to-install，进度条和“重启并安装”都在弹窗里，全程没有 Sparkle 原生窗口。
- 本分支在 fork 上的 Verify（Ubuntu + Windows）和发布流 build-only（四个平台）通过。
- 早先在 Sparkle 标准窗口下演练过 2.0.3 → 2.0.5 的应用内升级，无界面和有界面各一遍，事件链 found → downloaded → will-install → 重启为新版本。Intel 包在本机交叉打包后核对过架构切片、`appcast-x64.xml` 更新源、签名校验和双架构加载。
