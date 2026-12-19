# DeepWrite macOS 自动更新接入教程

这份教程给仓库维护者：按下面几步操作，macOS 用户就能在 DeepWrite 应用里直接升级。所有操作都在官方仓库（swjybky/deepwrite）进行，不影响 Windows 和 Linux 用户。

这个 PR 由贡献者 PZRvm 提供，分支是 `feat/sparkle-in-app-updates`，是已关闭的 #90 的重新提交。你要做的就三件事：

1. 生成一对签名密钥
2. 把密钥配到仓库的 GitHub 设置里
3. 合并 PR，打 tag 发版

教程里的截图来自贡献者的 fork 演练，页面结构和官方仓库完全相同，照着做即可。

## 背景：这个 PR 改了什么

macOS 的应用内更新从 electron-updater 换成了 Sparkle。

之前的 electron-updater 装不了 ad-hoc 签名的包，macOS 用户一直收不到更新，只能手动下载安装。

这次一共四块改动：

- **macOS 更新交给 Sparkle**，通过 electron-release-kit 1.9.0 接入。Windows 和 Linux 不受影响。
- **更新界面由应用自己画**。检查更新、下载进度、解压提示和“重启并安装”都在应用的“版本更新”弹窗里完成，不会再弹出 Sparkle 自己的系统窗口。
- **修复 main 上 Verify 变红的问题**。渲染层启动图里混进了 Zod schema 的运行时代码，构建守卫因此报错；根因是 `agent-conversation/graph-approval.ts` 在启动链上用了 Zod schema。另外修了 Windows 上几个不稳定的测试。合并后 main 的 Verify 应该恢复绿色。
- **依赖升级**：electron-release-kit 1.8.0 → 1.9.0。1.9.0 新增了“应用自绘更新界面”的驱动，已发布到 npm。

![PR 对比页](images/sparkle-auto-update/00-pr-compare.png)

## 第 1 步：生成密钥

在仓库的 apps/desktop 目录下执行（合并 PR 前后都可以，建议尽早做）：

```bash
cd <项目目录>/apps/desktop
pnpm -s exec erk keys generate --out ~/sparkle-keys/deepwrite.key --lang zh-CN
```

`--out` 的路径必须在项目目录之外，命令会拒绝把私钥写进仓库。它会打印公钥，并把私钥写进 `--out` 指定的文件：

![生成密钥](images/sparkle-auto-update/01-keygen.png)

四条规矩：

- 私钥不能给别人、不能提交进仓库。生成完立刻离线备份。
- 私钥丢了，所有装了这个应用的用户永远收不到更新。
- 公钥随第一个带 Sparkle 的版本发出去之后就换不了了，换了老用户就收不到更新。生成密钥这步要认真做。
- 如果提示文件已存在，说明之前生成过，直接用原来的那一对。确实要重新生成，先删掉旧文件或加 `--force`。

## 第 2 步：把密钥配到 GitHub

打开仓库页面 → Settings → Secrets and variables → Actions。

![进入 Settings](images/sparkle-auto-update/02-repo-settings-entry.png)

![Settings 页面](images/sparkle-auto-update/03-settings-sidebar.png)

进来之后是这个页面。公钥配在「Variables」，私钥配在「Secrets」：

![Actions 密钥页](images/sparkle-auto-update/04-actions-secrets-page.png)

### 2.1 建 Variable（放公钥）

停在「Variables」标签页，点「New repository variable」：

![Variables 标签页](images/sparkle-auto-update/05-variables-tab.png)

Name 填 `SPARKLE_PUBLIC_ED_KEY`：

![填 Name](images/sparkle-auto-update/06-variable-name.png)

Value 填刚才命令打印出来的公钥：

![填 Value](images/sparkle-auto-update/07-variable-value.png)

点「Add variable」保存。配好的样子：

![Variable 配好](images/sparkle-auto-update/08-variable-done.png)

### 2.2 建 Secret（放私钥）

切回「Secrets」标签页，点「New repository secret」：

![Secrets 标签页](images/sparkle-auto-update/09-secrets-tab.png)

Name 填 `SPARKLE_PRIVATE_KEY`：

![填 Name](images/sparkle-auto-update/10-secret-name.png)

Secret 填私钥文件的全部内容（教程截图里已打码）：

![填 Secret](images/sparkle-auto-update/11-secret-masked.png)

点「Add secret」保存。保存之后只能看到名字，内容谁也看不到：

![Secret 配好](images/sparkle-auto-update/12-secret-done.png)

### 检查

Variables 里有一行 `SPARKLE_PUBLIC_ED_KEY`，Secrets 里有一行 `SPARKLE_PRIVATE_KEY`。两个名字必须一字不差，工作流里引用的就是它们。

已有的 `DEEPWRITE_RELEASE_ENV` 和 `DEEPWRITE_R2_PUBLISH_CONFIG` 两个 Secret 不用动。

想先确认公钥和私钥确实是一对，可以在本机验证：把两个值分别放进环境变量，再执行

```bash
cd apps/desktop
SPARKLE_PUBLIC_ED_KEY="<公钥>" SPARKLE_PRIVATE_KEY="$(cat ~/sparkle-keys/deepwrite.key)" pnpm -s exec erk keys check --lang zh-CN
```

输出“格式正确且相互匹配”就说明配对无误。

不想点网页的话，这两步也可以用命令做：

```bash
gh variable set SPARKLE_PUBLIC_ED_KEY -R swjybky/deepwrite --body "公钥内容"
gh secret set SPARKLE_PRIVATE_KEY -R swjybky/deepwrite < ~/sparkle-keys/deepwrite.key
```

## 第 3 步：合并 PR

到 Pull requests 页找到这个 PR（分支 `feat/sparkle-in-app-updates`），确认改动后点「Merge pull request」。

合并后看一眼 main 上最近一次 Verify 的结果，应该是绿色的。

## 第 4 步：合并后先演练（建议做，不发布任何东西）

### 只验证打包和签名

大约 5 分钟，不创建 Release，也不动 R2。

1. 仓库的 Actions 页 → 左侧选「Build and publish tagged release」→ 右上角「Run workflow」。
2. `tag` 填 `vX.Y.Z`，必须和两个 `package.json` 里的版本号一致（比如都是 2.0.4，就填 `v2.0.4`）。
3. `publish` 保持 false。
4. `source_ref` 填分支名（合并后就填 `main`）。
5. 跑完后看 macOS 的两个作业（mac-arm64、mac-x64）：打包、安装包启动冒烟、「Sign Sparkle update feeds」三处都是绿的，就说明密钥和签名链路是通的。

### 完整走一遍应用内升级

官方仓库的更新源只有一个，演练没法和正式用户隔开。想先不影响任何人地走通一遍，建议在 fork 里做。

fork 的 CI 产物默认仍然访问官方更新地址，所以要在 fork 里临时改三处，指向 fork 自己的更新源：

- `.github/workflows/release.yml` 里 Sparkle 的更新源地址（`SPARKLE_FEED_URL`）
- 同一个文件里的下载基址（`SPARKLE_DOWNLOAD_URL` 和签名步骤的 `--base`）
- `packages/contracts/src/update.ts` 里的 `UPDATE_MANIFEST_URL`

这几处只留在 fork 里，不要提回上游。

贡献者这次就是这样演练的：旧版本 2.0.6 通过应用内更新升到 2.0.7，新版由 CI 构建并签名发布，下载进度和“重启并安装”都出现在弹窗里。

## 第 5 步：发版

和现在的流程完全一样：改版本号（`package.json` 和 `apps/desktop/package.json`）→ 提交 → 打 tag → 推 tag：

```bash
git tag v2.0.5
git push origin v2.0.5
```

（tag 里的版本号换成你实际要发的版本。）

CI 会自动给更新包签名，生成 appcast-arm64.xml 和 appcast-x64.xml 随 Release 上传。这一步只发布 Release，用户暂时收不到更新提示。

### 验证

Release 页面能看到 `appcast-arm64.xml` 和 `appcast-x64.xml` 就说明成功了。

## 第 6 步：让用户收到更新

等 Actions 全部跑完之后，改仓库根目录的 `update.json`：

- `version` 和 `title` 改成新版本号
- `publishedAt` 和 `releaseNotes` 改成本次的发布时间和更新说明（应用弹窗里显示的就是这里的内容）
- `releasePage` 改成本次 Release 的地址

提交并推到 main，Sync 工作流会自动把 Release 附件发到 R2 存储桶，并把两个 appcast 写到桶的根目录——应用里烙的更新源地址就是这里。

也可以等发布稳定几天之后再推 `update.json`，在这之前用户不会收到提示。

之后的每一次发版都是这两步：先打 tag 发布，再改 `update.json` 推 main。

## 发版后用户会看到什么

打开头像菜单里的“版本更新”，应用自动检查，提示有新版本：

![检查更新](images/sparkle-auto-update/20-update-check.png)

点“后台下载更新”，进度条就在这个弹窗里走，不会弹出别的窗口：

![下载进度](images/sparkle-auto-update/21-update-downloading.png)

下载、校验和解压都完成后，按钮变成“重启并安装”：

![可以安装了](images/sparkle-auto-update/22-update-ready.png)

点它，应用退出并完成安装。更新后第一次启动，系统会问一次钥匙串密码，输入登录密码点“始终允许”：

![钥匙串授权](images/sparkle-auto-update/23-update-keychain.png)

重启后就是新版本了：

![更新完成](images/sparkle-auto-update/24-update-done.png)

## 注意事项

- 公钥随第一个带 Sparkle 的版本发出去之后就换不了了，换了老用户就收不到更新。生成密钥这步要认真做，私钥务必备份。
- 已经装了旧版的用户，第一次要手动安装带 Sparkle 的版本，之后才能应用内更新。建议在发布说明里写一句。
- 更新后第一次启动的钥匙串授权，点“始终允许”就好。这是免费签名的固有限制，每次更新后都会弹一次；将来上 Developer ID 签名就没了。
- Intel 和 Apple 芯片各读各的更新文件（appcast-x64.xml / appcast-arm64.xml），两个 macOS 打包任务都会自动生成，不用单独处理。
- 应用不会在后台自动检查或下载更新，只在用户打开“版本更新”时检查。
- 下载完先不点“重启并安装”也没关系：更新包已经留在本机，下次检查不用重新下载，直接出现“重启并安装”。

## 出问题了看这里

| 现象                                                                             | 原因                                                                         |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| macOS 打包失败，提示 SPARKLE_PUBLIC_ED_KEY                                        | 第 2 步的 Variable 没配或名字打错了                                           |
| macOS 打包成功，但「Sign Sparkle update feeds」这一步失败，Release 发不出去      | 第 2 步的 Secret `SPARKLE_PRIVATE_KEY` 没配或名字不对                         |
| Release 页面没有 appcast 文件                                                    | 打包任务里生成 appcast 的步骤失败了，看 Actions 日志                         |
| appcast 地址 404                                                                 | `update.json` 还没推送，或 Sync 工作流没跑成功                               |
| 应用提示“当前已是最新版本”，但已经发了新版                                       | `update.json` 还没推；或者用户装的还是不带 Sparkle 的旧版，它不走 appcast     |
| 点“后台下载更新”后提示正在处理上一次更新检查                                     | 上一次更新会话还没结束，等几秒再点                                            |
| 在 fork 里演练，应用一直说已是最新                                               | fork 的产物仍然访问官方更新地址，按第 4 步改成 fork 自己的更新源              |
