import type { AntigravitySetupState } from "@deepwrite/contracts";
import { locale, registerFeatureMessages } from "../i18n";
import { getErrorPayload } from "../i18n/errors";

export const antigravityT = registerFeatureMessages("antigravity", {
  "zh-CN": {
    invalidToken: "账号验证失败，请检查 RT 是否有效，或通过 Google 登录添加。",
    updateCli: "请先将 Antigravity CLI 升级到 1.5.16 或更高版本。",
    nativeAgent: "原生智能体",
    disabled: "Antigravity 已关闭",
    enableHelp: "到 设置 → 外部提供商 → Antigravity 打开，或改选其他模型。",
    saveFailed: "Antigravity 开关未保存，已恢复原设置。",
    modelMissing: "模型已下线",
    reselect: "所选 Antigravity 模型或思考等级不可用，请刷新模型列表后重选。",
    prepareFailed: "无法准备工作目录。",
    busy: "请等待当前 Antigravity 操作完成后重试。",
    operationFailed: "Antigravity 操作失败，请重试。",
    missing: "未找到可用的 Antigravity CLI",
    fetching: "正在读取模型列表…",
    refresh: "刷新",
    refreshing: "刷新中…",
    refreshModels: "刷新 Antigravity 模型列表",
    empty: "还没有模型列表。点「刷新」获取。",
    signedInEmpty: "已登录。点「刷新」获取模型列表。",
    goLogin: "去登录",
    sign_in_required: "未登录 Google，无法获取模型",
    timeout: "连接超时",
    network: "网络或代理问题",
    acp_error: "Antigravity 返回错误",
    no_models: "没有可用模型",
    spawn_failed: "无法启动 Antigravity",
    version_changed: "Antigravity 已更新，模型列表可能已变化。",
    relogin: "已重新登录。刷新以获取当前账号的模型。",
    model_missing: "所选模型不可用，请刷新后重选。",
    unsupportedWorkspace:
      "当前上下文不支持 Antigravity，已阻止回退到基础默认模型。请切换模型或回到短篇/剧本/自媒体/学术/剧本杀/长篇作品后重试。",
    officialAgentUnsupportedWorkspace:
      "当前上下文不支持官方智能体，已阻止回退到基础默认模型。请切换模型或回到短篇/剧本/自媒体/学术/剧本杀/长篇作品后重试。",
    refreshFailed: "刷新失败：{reason}。",
    keptList: "刷新失败：{reason}，继续使用 {time} 的列表。"
  },
  "en-US": {
    invalidToken:
      "Could not verify this account. Check the refresh token or sign in with Google.",
    updateCli: "Update Antigravity CLI to version 1.5.16 or later.",
    nativeAgent: "Native agent",
    disabled: "Antigravity is off",
    enableHelp:
      "Turn it on in Settings → External providers → Antigravity, or choose another model.",
    saveFailed:
      "Could not save the Antigravity switch. Restored the previous setting.",
    modelMissing: "Model no longer available",
    reselect:
      "The selected Antigravity model or thinking level is unavailable. Refresh the list and choose again.",
    prepareFailed: "Could not prepare the work directory.",
    busy: "Wait for the current Antigravity operation to finish, then try again.",
    operationFailed: "The Antigravity operation failed. Try again.",
    missing: "No usable Antigravity CLI found",
    fetching: "Reading the model list…",
    refresh: "Refresh",
    refreshing: "Refreshing…",
    refreshModels: "Refresh Antigravity model list",
    empty: "No model list yet. Select Refresh to get it.",
    signedInEmpty: "Signed in. Select Refresh to get the model list.",
    goLogin: "Go to sign-in",
    sign_in_required: "Sign in to Google to get models",
    timeout: "Connection timed out",
    network: "Network or proxy issue",
    acp_error: "Antigravity returned an error",
    no_models: "No models available",
    spawn_failed: "Could not start Antigravity",
    version_changed: "Antigravity changed. The model list may be outdated.",
    relogin: "Signed in again. Refresh to get models for this account.",
    model_missing:
      "The selected model is unavailable. Refresh and choose again.",
    unsupportedWorkspace:
      "This context does not support Antigravity. Blocked silent fallback to the base default model—switch models or return to a short, script, WeMedia, academic, mystery, or novel work.",
    officialAgentUnsupportedWorkspace:
      "This context does not support Official Agent. Blocked silent fallback to the base default model—switch models or return to a short, script, WeMedia, academic, mystery, or novel work.",
    refreshFailed: "Refresh failed: {reason}.",
    keptList: "Refresh failed: {reason}. Still using the list from {time}."
  }
});

export function antigravityErrorText(cause: unknown): string {
  switch (getErrorPayload(cause)?.code) {
    case "antigravity.invalid_token":
      return antigravityT("invalidToken");
    case "antigravity.isolation_unsupported":
      return antigravityT("updateCli");
    case "antigravity.account_network":
      return antigravityT("network");
    case "antigravity.disabled":
      return antigravityT("enableHelp");
    case "antigravity.model_unavailable":
      return antigravityT("reselect");
    case "antigravity.busy":
    case "antigravity.login_busy":
      return antigravityT("busy");
    case "antigravity.executable_unavailable":
      return antigravityT("missing");
    default:
      return antigravityT("operationFailed");
  }
}

export function antigravityTime(value: string): string {
  return new Date(value).toLocaleString(locale.value, {
    dateStyle: "short",
    timeStyle: "short"
  });
}

export function antigravityRefreshFailure(reason: string, fetchedAt?: string) {
  return fetchedAt
    ? antigravityT("keptList", { reason, time: antigravityTime(fetchedAt) })
    : antigravityT("refreshFailed", { reason });
}

export function antigravityCatalogEmptyKey(setup?: AntigravitySetupState) {
  if (!setup || setup.executable.state === "checking" || setup.catalog.fetching)
    return "fetching";
  const { catalog, account, executable } = setup;
  const failure = catalog.lastRefreshError;
  if (
    catalog.autoAttempted &&
    account.state === "signed_in" &&
    !catalog.fetchedAt &&
    account.lastLoginAt &&
    (!failure || account.lastLoginAt >= failure.at)
  )
    return "signedInEmpty";
  if (failure) return failure.reason;
  if (account.state === "signed_out") return "sign_in_required";
  if (executable.state !== "ready") return "missing";
  return "empty";
}
