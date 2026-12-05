import { registerFeatureMessages } from "../i18n";

export const officialAgentT = registerFeatureMessages("officialAgent", {
  "zh-CN": {
    title: "官方智能体",
    searchKeywords:
      "官方小站 官方智能体 云端 智能体 节点 美元 转额 密钥 Official Site Agent Cloud",
    pickerGroupLabel: "官方智能体",
    cloudAgentBadge: "云端智能体",
    hostBadge: "{name}",
    switchHostAction: "切换节点",
    refreshCloudModels: "刷新官方智能体状态与模型列表",
    refreshingCloudModels: "正在刷新官方智能体状态…",
    notConfiguredPicker: "请先配置官方小站密钥",
    hostUnavailablePicker: "当前节点离线或维护中，请在设置中切换",
    modelUnavailablePicker: "模型已下线或已停用",
    noEnabledModelsPicker: "暂无可用云端模型，请在官方小站中启用或切换节点",
    composerBlockedHint:
      "请先在 设置 → 官方小站 → 智能体 配置小站密钥、选择在线节点并启用至少一个云端模型，或改选其他模型。",
    syncFailed: "同步当前作品到官方智能体云端失败。",
    queueBannerTitle: "正在「{host}」排队等待中",
    queueBannerTitleFallback: "正在云端节点排队等待中",
    queueBannerPosition: "当前第 {position} 位（共 {total} 个任务等待）",
    queueBannerElapsed: "已等待 {elapsed}",
    queueBannerEta: "预计等待约 {seconds} 秒",
    cancelQueue: "取消排队",
    cancellingQueue: "正在取消…",
    pendingRemoteStop: "已请求停止，等待云端确认",
    queueCancelledNotice: "已取消排队，本次未消耗智能体额度。",
    goToOfficialSiteAgent: "前往官方小站 → 智能体",
    openProjectsCleanup: "前往清理云端项目",
    openQuotaTransfer: "前往转入智能体额度"
  },
  "en-US": {
    title: "Official Agent",
    searchKeywords:
      "official site official agent cloud host node usd transfer key",
    pickerGroupLabel: "Official Agent",
    cloudAgentBadge: "Cloud agent",
    hostBadge: "{name}",
    switchHostAction: "Switch node",
    refreshCloudModels: "Refresh official agent status and models",
    refreshingCloudModels: "Refreshing official agent status…",
    notConfiguredPicker: "Configure your Official Site key first",
    hostUnavailablePicker:
      "Selected node is offline or under maintenance. Switch in Settings.",
    modelUnavailablePicker: "Model unavailable or disabled",
    noEnabledModelsPicker:
      "No enabled cloud models. Enable or switch nodes in Official Site settings.",
    composerBlockedHint:
      "Configure your Official Site key, pick an online node, and enable at least one cloud model in Settings → Official site → Agent, or choose another model.",
    syncFailed: "Failed to sync the current work to Official Agent cloud.",
    queueBannerTitle: "Queued on “{host}”",
    queueBannerTitleFallback: "Queued on cloud agent node",
    queueBannerPosition: "Position {position} of {total} waiting",
    queueBannerElapsed: "Waiting {elapsed}",
    queueBannerEta: "Est. ~{seconds}s",
    cancelQueue: "Cancel queue",
    cancellingQueue: "Cancelling…",
    pendingRemoteStop: "Stop requested. Waiting for cloud confirmation",
    queueCancelledNotice: "Removed from queue. No agent balance was charged.",
    goToOfficialSiteAgent: "Open Official site → Agent",
    openProjectsCleanup: "Manage cloud projects",
    openQuotaTransfer: "Transfer agent balance"
  }
});
