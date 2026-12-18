# DeepWrite macOS 自动更新接入教程

这份教程给仓库维护者：按下面三步操作，macOS 用户就能在 DeepWrite 应用里直接升级。所有操作都在官方仓库（swjybky/deepwrite）进行，不影响 Windows 和 Linux 用户。

这个 PR 由贡献者 PZRvm 提供和维护，分支是 `feat/sparkle-auto-update`。你要做的就三件事：

1. 生成一对签名密钥
2. 把密钥配到仓库的 GitHub 设置里
3. 合并 PR，打 tag 发版

教程里的截图来自贡献者的 fork 演练，页面结构和官方仓库完全相同，照着做即可。

## 背景：这个 PR 改了什么

macOS 的应用内更新从 electron-updater 换成了 Sparkle。

之前的 electron-updater 装不了 ad-hoc 签名的包，macOS 用户一直收不到更新，只能手动下载安装。

Windows 和 Linux 不受影响。完整改动如下：

![PR 对比页](images/sparkle-auto-update/00-pr-compare.png)

## 第 1 步：生成密钥

在仓库的 apps/desktop 目录下执行（合并 PR 前后都可以，建议尽早做）：

```bash
cd <项目目录>/apps/desktop
pnpm -s exec erk keys generate --out ~/sparkle-keys/deepwrite.key --lang zh-CN
```

命令会打印公钥，并把私钥写进 `--out` 指定的文件：

![生成密钥](images/sparkle-auto-update/01-keygen.png)

三条规矩：

- 私钥不能给别人、不能提交进仓库。生成完立刻离线备份。
- 私钥丢了，所有装了这个应用的用户永远收不到更新。
- 如果提示文件已存在，说明之前生成过。想重新生成先删掉旧文件或换个名字。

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

不想点网页的话，这两步也可以用命令做：

```bash
gh variable set SPARKLE_PUBLIC_ED_KEY -R swjybky/deepwrite --body "公钥内容"
gh secret set SPARKLE_PRIVATE_KEY -R swjybky/deepwrite < ~/sparkle-keys/deepwrite.key
```

## 第 3 步：合并 PR

到 Pull requests 页找到这个 PR（feat/sparkle-auto-update），确认改动后点「Merge pull request」。

## 第 4 步：发版

和现在的流程完全一样：改版本号（`package.json` 和 `apps/desktop/package.json`）→ 提交 → 打 tag → 推 tag：

```bash
git tag v2.0.5
git push origin v2.0.5
```

（tag 里的版本号换成你实际要发的版本。）

CI 会自动给更新包签名，生成 appcast-arm64.xml 和 appcast-x64.xml 随 Release 上传，发完自动写到 update.deepwrite.download 根目录。

你现有的 `DEEPWRITE_RELEASE_ENV` 和 `DEEPWRITE_R2_PUBLISH_CONFIG` 两个 Secret 不用动，流程和之前发版一致。

### 验证

Release 页面能看到 `appcast-arm64.xml` 和 `appcast-x64.xml` 就说明成功了。也可以直接访问 update.deepwrite.download/appcast-arm64.xml，能打开就是通了。

## 第 5 步：让用户收到更新

等 Actions 全部跑完之后，改仓库根目录的 `update.json`：

- `version` 和 `title` 改成新版本号
- `releasePage` 改成本次 Release 的地址

提交并推到 main，Sync 工作流会自动把 Release 附件发到 R2 存储桶，并把两个 appcast 写到桶的根目录——应用里烙的更新源地址就是这里。

## 发版后用户会看到什么

应用里检查更新，提示有新版本：

![检查更新](images/sparkle-auto-update/20-update-check.png)

点下载后弹出 Sparkle 的更新窗口：

![Sparkle 更新窗口](images/sparkle-auto-update/21-update-window.png)

下载校验完成，点「安装并重启应用」：

![可以安装了](images/sparkle-auto-update/22-update-ready.png)

更新后第一次启动，系统会问一次钥匙串密码，输入登录密码点「始终允许」：

![钥匙串授权](images/sparkle-auto-update/23-update-keychain.png)

重启后就是新版本了：

![更新完成](images/sparkle-auto-update/24-update-done.png)

## 注意事项

- 公钥随第一个带 Sparkle 的版本发出去之后就换不了了，换了老用户就收不到更新。生成密钥这步要认真做，私钥务必备份。
- 已经装了旧版的用户，第一次要手动安装新版本，之后才能应用内更新。建议在发布说明里写一句。
- 更新后第一次启动的钥匙串授权，点「始终允许」就好。这是免费签名的固有限制，每次更新后都会弹一次；将来上 Developer ID 签名就没了。
- Intel 和 Apple 芯片各读各的更新文件（appcast-x64.xml / appcast-arm64.xml），两个 macOS 打包任务都会自动生成，不用单独处理。

## 出问题了看这里

| 现象 | 原因 |
|---|---|
| macOS 打包失败，提示 SPARKLE_PUBLIC_ED_KEY | 第 2 步的 Variable 没配或名字打错了 |
| macOS 打包失败，提示 SPARKLE_PRIVATE_KEY | 第 2 步的 Secret 没配或名字不对 |
| Release 页面没有 appcast 文件 | 打包任务里生成 appcast 的步骤失败了，看 Actions 日志 |
| appcast 地址 404 | update.json 还没推送，或 Sync 工作流没跑成功 |
