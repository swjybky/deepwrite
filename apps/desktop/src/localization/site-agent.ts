import type { AppLocale } from "./locale";

export const siteAgentMessages = {
  "zh-CN": {
    work_required: "请在作品工作区使用此模型。",
    site_insufficient_balance: "官方小站人民币余额不足，请充值或叠加新密钥。",
    all_projects_busy: "当前运行中的作品数已达上限，请等待任一任务结束后再试。",
    model_not_found: "此密钥无法使用该模型，请刷新模型目录。",
    model_not_agent_host: "模型通道已变更，请刷新模型目录。",
    model_pricing_unavailable: "该模型暂无生效价格，请稍后再试。",
    no_available_agent_host: "该模型暂无可用节点，请稍后重试。",
    session_token_failed: "官方小站模型会话票据无效，请重试。"
  },
  "en-US": {
    work_required: "Open a writing project to use this model.",
    site_insufficient_balance:
      "Insufficient Official Site CNY balance. Top up or merge another key.",
    all_projects_busy:
      "All project slots are busy. Wait for a task to finish and try again.",
    model_not_found: "This key cannot use the model. Refresh the model list.",
    model_not_agent_host: "The model route changed. Refresh the model list.",
    model_pricing_unavailable:
      "Pricing is currently unavailable for this model. Try again later.",
    no_available_agent_host:
      "No node is available for this model. Try again later.",
    session_token_failed:
      "The Official Site session ticket is invalid. Try again."
  }
};

export function siteAgentMessage(
  code: string,
  locale: AppLocale
): string | undefined {
  const local = siteAgentMessages[locale];
  if (Object.hasOwn(local, code)) return local[code as keyof typeof local];
  return undefined;
}
