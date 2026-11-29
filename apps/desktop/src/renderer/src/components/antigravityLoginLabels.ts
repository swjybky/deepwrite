import { registerFeatureMessages } from "../i18n";

export const antigravityLoginT = registerFeatureMessages("antigravityLogin", {
  "zh-CN": {
    sharedAccount:
      "登录会更新本机 Antigravity 共用的 Google 登录，Antigravity 应用和终端里的 agy 也会使用这个账号。",
    starting: "正在启动 Google 登录…",
    slow: "获取登录链接较慢，请检查网络或代理。",
    open: "打开 Google 登录页",
    copy: "复制链接",
    copied: "已复制登录链接。",
    copyFailed: "无法复制登录链接。",
    pasteCode: "授权码（也可粘贴回调页的完整地址）",
    invalidCode: "请粘贴 Antigravity 页面上的授权码或完整地址。",
    verify: "验证",
    waiting: "等待浏览器完成…",
    verifying: "正在验证 Google 登录…",
    signedIn: "已登录 Google",
    restart: "重新开始",
    subscription_required: "这个 Google 账号没有可用的 Antigravity 订阅。",
    access_denied: "Google 登录未被批准。",
    network: "无法连接 Google，请检查网络或代理。",
    timeout: "登录已过期，请重新开始。",
    failed: "Antigravity 未能完成登录，请重新开始。"
  },
  "en-US": {
    sharedAccount:
      "Signing in updates the Google account shared by Antigravity on this computer. The Antigravity app and agy in your terminal will use this account too.",
    starting: "Starting Google sign-in…",
    slow: "The sign-in link is taking a while. Check your network or proxy.",
    open: "Open Google sign-in",
    copy: "Copy link",
    copied: "Sign-in link copied.",
    copyFailed: "Could not copy the sign-in link.",
    pasteCode: "Authorization code (or the full callback URL)",
    invalidCode:
      "Paste the authorization code or the full URL from the Antigravity page.",
    verify: "Verify",
    waiting: "Waiting for the browser…",
    verifying: "Verifying Google sign-in…",
    signedIn: "Signed in to Google",
    restart: "Start over",
    subscription_required:
      "This Google account does not have an Antigravity subscription.",
    access_denied: "Google sign-in was not approved.",
    network: "Can't reach Google. Check your network or proxy.",
    timeout: "Sign-in expired. Start over.",
    failed: "Antigravity could not finish signing in. Start over."
  }
});
