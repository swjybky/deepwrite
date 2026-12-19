# DeepWrite macOS 自动更新：维护者指南

合并这个 PR 后，macOS 用户能在应用里直接升级。你要做的只有三件事：生成密钥、把密钥配到 GitHub、打 tag 发版。密钥不阻塞合并：合并和 Verify 都不需要它，第一次打 tag 发版之前配好就行；不配的话 macOS 打包和签名会失败，Release 发不出去。全程在官方仓库操作，Windows 和 Linux 不受影响。

截图来自 fork 上的演练，页面和官方仓库一样。

## 这个 PR 改了什么

- macOS 的更新从 electron-updater 换成了 Sparkle。electron-updater 装不了 ad-hoc 签名的包，所以 macOS 用户以前只能手动下载安装。
- 更新界面在应用的“版本更新”弹窗里：检查更新、下载进度、“重启并安装”都在弹窗里完成，不弹别的窗口。
- 修了 main 上 Verify 变红的问题：构建守卫报 Zod 错误，另有几个 Windows 测试不稳定。
- 新增依赖 electron-release-kit 1.9.0。“应用自己画更新界面”需要它，已在 npm 发布。

## 第 1 步：生成密钥

```bash
cd <项目目录>/apps/desktop
pnpm -s exec erk keys generate --out ~/sparkle-keys/deepwrite.key --lang zh-CN
```

![生成密钥](images/sparkle-auto-update/01-keygen.png)

- 命令会打印公钥，私钥写进 `--out` 指定的文件。路径必须在项目目录之外。
- 私钥不要给任何人，也不要提交进仓库，生成后马上离线备份。私钥丢了，所有用户永远收不到更新。
- 公钥会烙进第一个带 Sparkle 的版本，发出去之后不能换。
- 提示文件已存在，说明以前生成过，继续用原来那一对。确实要重新生成，先删掉旧文件或加 `--force`。

## 第 2 步：把密钥配到 GitHub

公钥放 Variable，私钥放 Secret，两个名字必须一字不差：

| 放哪里   | Name                    | Value              |
| -------- | ----------------------- | ------------------ |
| Variable | `SPARKLE_PUBLIC_ED_KEY` | 命令打印的公钥     |
| Secret   | `SPARKLE_PRIVATE_KEY`   | 私钥文件的全部内容 |

打开仓库页面，点右上角的 Settings：

![仓库首页](images/sparkle-auto-update/02-repo-settings-entry.png)

左侧栏里点 Secrets and variables → Actions：

![进入 Actions 密钥页](images/sparkle-auto-update/04-actions-secrets-page.png)

**公钥**：切到 Variables 标签，点 New repository variable：

![Variables 标签页](images/sparkle-auto-update/05-variables-tab.png)

填 Name 和 Value，点 Add variable：

![新建 Variable](images/sparkle-auto-update/06-variable-name.png)

**私钥**：回到 Secrets 标签，点 New repository secret：

![Secrets 标签页](images/sparkle-auto-update/09-secrets-tab.png)

Name 填 `SPARKLE_PRIVATE_KEY`，Secret 填私钥文件的全部内容，点 Add secret：

![新建 Secret](images/sparkle-auto-update/10-secret-name.png)

列表里能看到这一项就成了：

![Secret 配好](images/sparkle-auto-update/12-secret-done.png)

已有的 `DEEPWRITE_RELEASE_ENV` 和 `DEEPWRITE_R2_PUBLISH_CONFIG` 两个 Secret 不用动。

用命令行也行：

```bash
gh variable set SPARKLE_PUBLIC_ED_KEY -R swjybky/deepwrite --body "公钥内容"
gh secret set SPARKLE_PRIVATE_KEY -R swjybky/deepwrite < ~/sparkle-keys/deepwrite.key
```

想确认公钥和私钥是一对：

```bash
cd apps/desktop
SPARKLE_PUBLIC_ED_KEY="<公钥>" SPARKLE_PRIVATE_KEY="$(cat ~/sparkle-keys/deepwrite.key)" pnpm -s exec erk keys check --lang zh-CN
```

## 第 3 步：合并 PR

合并后看一眼 main 上最近一次 Verify，应该是绿色的。

## 第 4 步：发版

每次发版两步。

**1. 打 tag，发布 Release。** tag 必须和两个 `package.json`（根目录一个、`apps/desktop` 一个）里的版本号一致，而且这个版本还没发布过。写这个 PR 时 main 上是 `2.0.4`，还没发布，所以合并后第一次直接打 `v2.0.4` 就行。要发别的版本，先把两处的版本号改掉并提交，再打 tag：

```bash
git tag v2.0.4
git push origin v2.0.4
```

CI 会给更新包签名并发布 Release，附件里多出 `appcast-arm64.xml` 和 `appcast-x64.xml`。Release 页面能看到这两个文件就说明成功了。这时用户还收不到提示。

**2. 改 `update.json`，推到 main。** 等上一步的 Actions 跑完再改：

- `version`：新版本号；`title`：弹窗标题，现有写法是 `DeepWrite <版本号>`
- `publishedAt`、`releaseNotes`：发布时间和更新说明，弹窗里显示的就是这里的内容，格式照现有 `update.json` 写
- `releasePage`：本次 Release 的地址

推送后 Sync 工作流会把附件传到 R2，并把两个 appcast 放到桶的根目录，应用就是从这里发现新版本的。

两步之间可以隔几天，比如先观察几天再推 `update.json`，这之前用户不会收到提示。

## 想先演练（可选）

**只验证打包和签名。** 大约 7 分钟，不发布任何东西。Actions → Build and publish tagged release → Run workflow：`publish` 保持 false，`tag` 填和两个 `package.json` 一致的版本号，`source_ref` 填分支名。跑完看 macOS 的两个作业，打包、启动冒烟、Sign Sparkle update feeds 都是绿的就行。

**完整走一遍升级。** 官方仓库的更新源只有一个，演练没法和用户隔开，建议在 fork 里做。fork 打出来的应用仍然访问官方更新地址，要在 fork 里临时改三处，指向 fork 自己的更新源：

- `.github/workflows/release.yml` 里的 `SPARKLE_FEED_URL`
- 同一文件里的 `SPARKLE_DOWNLOAD_URL`，以及签名步骤的 `--base`
- `packages/contracts/src/update.ts` 里的 `UPDATE_MANIFEST_URL`

这三处只留在 fork，不要提回上游。贡献者这次就是这样演练的：2.0.6 通过应用内更新升到 CI 签名发布的 2.0.7。

## 用户会看到什么

打开头像菜单里的“版本更新”，应用自动检查，提示有新版本：

![检查更新](images/sparkle-auto-update/20-update-check.png)

点“后台下载更新”，进度条在弹窗里走：

![下载进度](images/sparkle-auto-update/21-update-downloading.png)

下载、校验、解压完成后，按钮变成“重启并安装”：

![可以安装了](images/sparkle-auto-update/22-update-ready.png)

点它，应用退出并完成安装。更新后第一次启动，系统会问一次钥匙串密码（截图来自演练版，名字会略有不同），输入登录密码点“始终允许”：

![钥匙串授权](images/sparkle-auto-update/23-update-keychain.png)

## 注意事项

- 已经装了旧版的用户，第一次要手动安装带 Sparkle 的版本，之后才能在应用内更新。建议在发布说明里写一句。
- 每次更新后第一次启动都会弹一次钥匙串授权。这是 ad-hoc 签名的限制，以后换成 Developer ID 签名就没有了。
- Intel 和 Apple 芯片各读各的更新文件（`appcast-x64.xml` / `appcast-arm64.xml`），CI 会自动生成，不用单独处理。
- 应用不会在后台自动检查或下载更新，只在用户打开“版本更新”时检查。
- 下载完不急着点“重启并安装”也没关系，更新包已经留在本机，下次再点“后台下载更新”时不用重新下载。

## 出问题了看这里

| 现象                                                         | 原因                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| Validate tag and source version 作业失败，报“Release 标签必须与两个 package.json 的版本一致” | tag 和两个 `package.json` 的版本号没对齐，改成一致后重新打 tag   |
| macOS 打包失败，提示缺少有效的 SPARKLE_PUBLIC_ED_KEY         | Variable 没配或名字打错了                                        |
| macOS 打包成功，但 Sign Sparkle update feeds 这一步失败      | Secret `SPARKLE_PRIVATE_KEY` 没配、名字不对，或和公钥不是一对    |
| Release 页面没有 appcast 文件                                | 生成 appcast 的步骤失败了，看 Actions 日志                       |
| appcast 地址 404                                             | `update.json` 还没推，或 Sync 工作流没跑成功                     |
| 应用提示“当前已是最新版本”，但已经发了新版                   | `update.json` 还没推；或者用户装的还是不带 Sparkle 的旧版        |
| 点“后台下载更新”后提示正在处理上一次更新检查，请稍后再试     | 上一次更新会话还没结束，等几秒再点                               |
| 在 fork 里演练，应用一直说已是最新                           | 演练产物仍然访问官方更新地址，按“想先演练”改成 fork 自己的更新源 |
