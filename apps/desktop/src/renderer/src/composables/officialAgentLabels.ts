import { registerFeatureMessages } from "../i18n";

export const officialAgentT = registerFeatureMessages("officialAgent", {
  "zh-CN": {
    title: "官方智能体",
    searchKeywords:
      "官方智能体 云端 智能体 网关 密钥 Official Agent Cloud Gateway",
    pickerGroupLabel: "官方智能体",
    cloudAgentBadge: "云端智能体",
    refreshCloudModels: "刷新官方智能体模型列表",
    refreshingCloudModels: "正在刷新官方智能体模型…",
    notConfiguredPicker: "官方智能体未配置",
    modelUnavailablePicker: "模型已下线或已停用",
    noEnabledModelsPicker: "暂无可用云端模型，请在设置中启用或刷新",
    composerBlockedHint:
      "请先在 设置 → 官方智能体 配置密钥并启用至少一个云端模型，或改选其他模型。",
    syncFailed: "同步当前作品到官方智能体云端失败。"
  },
  "en-US": {
    title: "Official Agent",
    searchKeywords: "official agent cloud gateway key acp",
    pickerGroupLabel: "Official Agent",
    cloudAgentBadge: "Cloud agent",
    refreshCloudModels: "Refresh official agent model list",
    refreshingCloudModels: "Refreshing official agent models…",
    notConfiguredPicker: "Official Agent not configured",
    modelUnavailablePicker: "Model unavailable or disabled",
    noEnabledModelsPicker:
      "No enabled cloud models. Enable or refresh in Settings.",
    composerBlockedHint:
      "Configure your key and enable at least one cloud model in Settings → Official Agent, or choose another model.",
    syncFailed: "Failed to sync the current work to Official Agent cloud."
  }
});
