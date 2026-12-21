import {
  BUILTIN_REFINE_MANUSCRIPT_SKILL_ID,
  getBuiltinRefineManuscriptSkillInstructions,
  getBuiltinRefineManuscriptSkillMeta,
  getWorkGraphBuiltinSkillInstructions,
  getWorkGraphBuiltinSkillsForWorkspace,
  hasWorkGraphExcludePasserbyDirective,
  matchWorkGraphBuiltinSkillCommand,
  type ManualRevisionWorkspace,
  type WorkspaceRuntimeContext,
  type PromptLocale
} from "@deepwrite/contracts";
import type { LoadSkillCandidate } from "./resolve-attached-skill";

export function creationWorkspaceBook(
  context?: WorkspaceRuntimeContext
): { workspace: ManualRevisionWorkspace; bookId: string } | undefined {
  if (!context || context.libraryWorkspace || context.subagentAuthoring)
    return undefined;
  if (context.shortWorkspace)
    return { workspace: "short", bookId: context.shortWorkspace.id };
  if (context.scriptWorkspace)
    return { workspace: "script", bookId: context.scriptWorkspace.id };
  if (context.longWorkspace)
    return { workspace: "long", bookId: context.longWorkspace.bookId };
  if (context.wemediaWorkspace)
    return { workspace: "wemedia", bookId: context.wemediaWorkspace.id };
  if (context.academicWorkspace)
    return { workspace: "academic", bookId: context.academicWorkspace.id };
  if (context.mysteryWorkspace)
    return { workspace: "mystery", bookId: context.mysteryWorkspace.bookId };
  return undefined;
}

export function withBuiltinCreationWorkspaceSkills(
  attachedSkills: readonly LoadSkillCandidate[] | undefined,
  promptLocale: PromptLocale = "zh-CN"
): LoadSkillCandidate[] {
  const meta = getBuiltinRefineManuscriptSkillMeta(promptLocale);
  return [
    {
      id: BUILTIN_REFINE_MANUSCRIPT_SKILL_ID,
      title: meta.title,
      aliases: meta.aliases,
      kind: "builtin",
      content: getBuiltinRefineManuscriptSkillInstructions(promptLocale)
    },
    ...(attachedSkills ?? []).filter((item) => item.id !== meta.id)
  ];
}

export function manualRevisionRule(locale: PromptLocale, long = false): string {
  const target = long ? "id=manual_revisions" : "kind=manual_revision";
  return locale === "en-US"
    ? `Only for author editing habits or /Refine Manuscript from Revision Records, use read (${target}) for this book's manual revisions and Distilled Experience, have the main agent distill them via propose_distilled_experience (never library_write), and disclose internal filenames or paths only if asked where they are stored.`
    : `仅在参考作者改稿习惯或执行 /基于修改记录精修正文 时用 read（${target}）按需读取本书手搓修改记录与沉淀经验，由主智能体用 propose_distilled_experience 沉淀经验，严禁调用 library_write，除非用户主动追问存储位置，否则不透露内部文件名或路径。`;
}

export { workGraphBook } from "@deepwrite/contracts";

export function mergeBuiltinWorkGraphSkills(
  workspaceType: string,
  promptLocale: PromptLocale = "zh-CN",
  attachedSkills: readonly LoadSkillCandidate[] = []
): LoadSkillCandidate[] {
  const builtins = getWorkGraphBuiltinSkillsForWorkspace(workspaceType).map(
    ({ id, labels, graphKind }) => {
      return {
        id,
        title: labels[promptLocale],
        kind: "builtin",
        aliases: [id, ...Object.values(labels)].flatMap((name) => [
          name,
          "/" + name
        ]),
        content: getWorkGraphBuiltinSkillInstructions(
          workspaceType,
          graphKind,
          promptLocale
        )
      };
    }
  );
  return [...builtins, ...attachedSkills];
}

export function buildBuiltinWorkGraphCommandHint(
  userMessage: string,
  workspaceType: string,
  promptLocale: PromptLocale = "zh-CN"
) {
  const match = matchWorkGraphBuiltinSkillCommand(userMessage.trimStart());
  if (
    !match ||
    !getWorkGraphBuiltinSkillsForWorkspace(workspaceType).some(
      (skill) => skill.id === match.skillId
    )
  )
    return "";
  const call = `load_skill(name="${match.skillId}")`;
  const excludePasserby = hasWorkGraphExcludePasserbyDirective(match.remainder);
  if (promptLocale === "en-US") {
    return excludePasserby
      ? `First call ${call}, then follow its graph workflow within the user's requested scope. Exclude passerby characters (role_tier="passerby") and their edges, and pass passerby_policy="exclude".`
      : `First call ${call}, then follow its graph workflow within the user's requested scope.`;
  }
  return excludePasserby
    ? `先调用 ${call}，再按技能步骤和用户指定范围执行图谱任务。本次请排除路人角色（role_tier="passerby"）及其连线，并设置 passerby_policy="exclude"。`
    : `先调用 ${call}，再按技能步骤和用户指定范围执行图谱任务。`;
}
