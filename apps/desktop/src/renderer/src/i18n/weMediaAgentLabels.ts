import { registerFeatureMessages } from "./index";

export const weMediaAgentT = registerFeatureMessages("weMediaAgent", {
  "zh-CN": {
    tabLabel: "自媒体写作",
    loadingSettings: "正在加载自媒体智能体设置…",
    loadFailedTitle: "自媒体智能体设置尚未加载完成",
    reload: "重新加载",
    unavailable: "暂无可用的自媒体智能体配置。",
    eyebrow: "自媒体工作台",
    systemPromptTitle: "角色系统提示词",
    systemPromptDesc:
      "设置选题、行文、配图与审稿偏好。系统会自动提供已启用阶段、作品上下文和写入审批规则。",
    charCount: "{count} 字",
    systemPromptAria: "自媒体主创智能体系统提示词",
    systemPromptPlaceholder: "输入自媒体主创智能体的系统提示词…",
    shortcutsTitle: "欢迎页快捷提问",
    shortcutsDesc: "新建空白对话时展示的 3 条快捷入口提示语。",
    shortcutLabel: "快捷提问 {index}",
    modelTitle: "默认模型配置",
    modelDesc:
      "默认跟随当前会话所选模型；也可为自媒体主创单独指定默认模型、思考档位与采样温度。",
    modelInherit: "跟随会话模型（默认）",
    modelCustom: "独立指定模型",
    modelSelectLabel: "选择模型",
    thinkingSelectLabel: "思考档位",
    temperatureSelectLabel: "温度",
    boundaryTitle: "固定运行边界（系统强约束）",
    boundaryZones: "仅访问已启用阶段与作品关联的素材库、技能库。",
    boundaryHardLines: "保留已有图片引用，不编造资料出处或图片路径。",
    restoreDefaults: "恢复默认",
    saving: "保存中…",
    saveSettings: "保存自媒体智能体设置",
    incompleteWarning:
      "请完整填写系统提示词、3 条快捷提问及有效模型配置后再保存。",
    savedSuccess: "已保存自媒体主创智能体设置，将在下一轮对话生效。",
    saveFailed: "保存自媒体智能体设置失败。",
    restoredSuccess: "自媒体主创智能体已恢复默认配置。",
    restoreFailed: "恢复默认配置失败。"
  },
  "en-US": {
    tabLabel: "Article",
    loadingSettings: "Loading article agent settings…",
    loadFailedTitle: "Article agent settings have not loaded",
    reload: "Reload",
    unavailable: "No article agent settings available.",
    eyebrow: "Article Workspace",
    systemPromptTitle: "Role System Prompt",
    systemPromptDesc:
      "Set preferences for topics, writing, illustration and review. The system supplies enabled stages, article context and approval rules.",
    charCount: "{count} chars",
    systemPromptAria: "Article lead agent system prompt",
    systemPromptPlaceholder: "Enter system prompt for the article lead agent…",
    shortcutsTitle: "Welcome Shortcuts",
    shortcutsDesc:
      "Three quick-start prompts shown on empty article conversations.",
    shortcutLabel: "Shortcut {index}",
    modelTitle: "Default Model Configuration",
    modelDesc:
      "Follows the active conversation model by default, or uses a dedicated default model, reasoning level, and temperature.",
    modelInherit: "Follow session model (default)",
    modelCustom: "Dedicated model configuration",
    modelSelectLabel: "Model",
    thinkingSelectLabel: "Reasoning level",
    temperatureSelectLabel: "Temperature",
    boundaryTitle: "Runtime Guardrails (Non-Editable)",
    boundaryZones: "Access is limited to enabled stages and linked libraries.",
    boundaryHardLines:
      "Preserve image references and never invent sources or image paths.",
    restoreDefaults: "Restore Defaults",
    saving: "Saving…",
    saveSettings: "Save Article Agent Settings",
    incompleteWarning:
      "Complete the system prompt, all 3 welcome shortcuts, and valid model settings before saving.",
    savedSuccess: "Saved article agent settings for subsequent turns.",
    saveFailed: "Failed to save article agent settings.",
    restoredSuccess: "Restored default article agent settings.",
    restoreFailed: "Failed to restore default article agent settings."
  }
});
