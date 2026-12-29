import { registerFeatureMessages } from "../i18n";

export const bindingsT = registerFeatureMessages("components.bookBindings", {
  "zh-CN": {
    currentBindings: "当前绑定",
    groups: "分组",
    individualSkills: "单个技能",
    individualMaterials: "单个素材",
    noMatches: "没有匹配项",
    searchSkills: "搜索分组、技能库或条目",
    searchMaterials: "搜索分组、素材库或条目",
    notBound: "未绑定",
    usesEnabledTeam: "未绑定，默认使用「{name}」",
    noEnabledTeam: "未绑定，尚未设置全局默认团队",
    globalDefault: "全局默认",
    noTeams: "暂无这类作品可用的团队",
    unavailable: "已失效",
    loading: "加载中…",
    expandLibrary: "展开「{title}」",
    collapseLibrary: "收起「{title}」",
    showRemainingEntries: "显示其余 {count} 条",
    partialEntryCount: "{selected}/{total}",
    missingEntryLabel: "{library} / {entryId}"
  },
  "en-US": {
    currentBindings: "Current bindings",
    groups: "Groups",
    individualSkills: "Individual skills",
    individualMaterials: "Individual materials",
    noMatches: "No matches",
    searchSkills: "Search groups, skill libraries, or entries",
    searchMaterials: "Search groups, material libraries, or entries",
    notBound: "None",
    usesEnabledTeam: "No links. Uses “{name}” by default.",
    noEnabledTeam: "No links or global default team.",
    globalDefault: "Global default",
    noTeams: "No teams are available for this kind of book",
    unavailable: "Unavailable",
    loading: "Loading…",
    expandLibrary: "Expand “{title}”",
    collapseLibrary: "Collapse “{title}”",
    showRemainingEntries: "Show {count} more",
    partialEntryCount: "{selected}/{total}",
    missingEntryLabel: "{library} / {entryId}"
  }
});
