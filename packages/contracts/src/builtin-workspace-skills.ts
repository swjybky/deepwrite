export const BUILTIN_REFINE_MANUSCRIPT_SKILL_ID =
  "builtin:refine-manuscript-from-manual-revisions";
const translations = {
  "zh-CN": {
    title: "基于修改记录精修正文",
    detail: "读取本书手搓修改记录与沉淀经验，按你的真实改稿习惯精修当前正文",
    searchAliases: [
      "手搓",
      "修改记录",
      "精修",
      "润色",
      "manual",
      "revision",
      "refine"
    ],
    builtinBadge: "内置"
  },
  "en-US": {
    title: "Refine Manuscript from Revision Records",
    detail:
      "Read this book's manual revision records & distilled experience to refine the manuscript in your style",
    searchAliases: [
      "refine",
      "revision",
      "manual",
      "polish",
      "手搓",
      "修改记录"
    ],
    builtinBadge: "Built-in"
  }
} as const;

export function getBuiltinRefineManuscriptSkillMeta(locale: string) {
  return {
    id: BUILTIN_REFINE_MANUSCRIPT_SKILL_ID,
    aliases: [
      translations["zh-CN"].title,
      translations["en-US"].title,
      BUILTIN_REFINE_MANUSCRIPT_SKILL_ID
    ],
    ...translations[locale === "en-US" ? "en-US" : "zh-CN"]
  };
}
