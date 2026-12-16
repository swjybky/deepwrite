import {
  getWorkGraphBuiltinSkillsForWorkspace,
  type WorkGraphIndexEntry
} from "@deepwrite/contracts/renderer";
import { shallowReactive } from "vue";
import { createScopedTranslator, locale } from "../i18n";
import type { ComposerReferenceOption } from "../types/conversation";

const t = createScopedTranslator("components.conversationComposer");
export const graphCounts = shallowReactive(
  new Map<string, readonly WorkGraphIndexEntry[]>()
);
export function withWorkGraphSkills(
  workspaceType: string,
  bookId: string,
  bound: ComposerReferenceOption[]
): ComposerReferenceOption[] {
  const skills = getWorkGraphBuiltinSkillsForWorkspace(workspaceType);
  if (!skills.length) return bound;
  const entries = graphCounts.get(bookId);
  const lang = locale.value;
  return [
    ...skills.map((skill) => ({
      id: skill.id,
      builtinSkillId: skill.id,
      isBuiltin: true,
      pinned: true,
      groupKey: "builtin-work-graphs",
      groupLabel: t("builtinGraphGroup"),
      label: skill.labels[lang],
      detail: (entries?.some(
        (e) => e.kind === skill.graphKind && e.nodeCount > 0
      )
        ? skill.existingDescriptions
        : skill.descriptions)[lang],
      searchAliases: [...skill.searchAliases, ...Object.values(skill.labels)]
    })),
    ...bound.map((item) => ({
      ...item,
      groupKey: "bound-skills",
      groupLabel: t("boundSkills")
    }))
  ];
}
