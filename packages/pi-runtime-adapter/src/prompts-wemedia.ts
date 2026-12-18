import {
  withBuiltinCreationWorkspaceSkills,
  manualRevisionRule
} from "./builtin-workspace-skills";
import {
  WEMEDIA_AGENT_SYSTEM_PROMPTS,
  type PromptLocale,
  type WeMediaWorkspaceSnapshot
} from "@deepwrite/contracts";
import { promptLocaleOf } from "./prompt-locale";
import { buildSubagentMaterialContext } from "./prompts-material";
import { buildRawUserText } from "./prompts-user-message";
import type { AgentRunInput } from "./runtime-types";
import type { BuildSpawnSubagentToolInput } from "./subagent-types";
import {
  currentWeMediaWorkspace,
  type WeMediaWorkspaceToolSharedState
} from "./wemedia-agent-tools/shared";
import {
  renderProposalSettlements,
  writeApprovalBoundary
} from "./write-approval";

export function renderWeMediaWorkspaceDirectory(
  snapshot: WeMediaWorkspaceSnapshot,
  locale?: PromptLocale
): string {
  const english = locale === "en-US";
  return [
    english
      ? `[Enabled stages of ${snapshot.title} (${snapshot.genre})]`
      : `【《${snapshot.title}》已启用阶段（${snapshot.genre}）】`,
    ...snapshot.stages
      .filter((stage) => stage.enabled)
      .map(
        ({ id, title, role, description, characterCount }) =>
          `- ${title} (id=${id}, role=${role}, characterCount=${characterCount}) ${description}`
      )
  ].join("\n");
}

export function renderWeMediaStageContext(
  snapshot: WeMediaWorkspaceSnapshot,
  locale?: PromptLocale
): string {
  const active = snapshot.stages.find(
    (stage) => stage.enabled && stage.id === snapshot.activeStageId
  );
  if (!active)
    return locale === "en-US" ? "No stage selected." : "当前未聚焦具体阶段。";
  return `${locale === "en-US" ? "Current focus" : "当前焦点"} ${active.title} (activeStageId=${active.id})`;
}

function bookContext(
  workspace: WeMediaWorkspaceSnapshot,
  locale: PromptLocale
): string {
  const text = workspace.agentsMd.trim();
  return text
    ? [
        locale === "en-US"
          ? "[Work context (AGENTS.md)]"
          : "【作品上下文（AGENTS.md）】",
        text
      ].join("\n")
    : "";
}

export function weMediaRuntimeSystemRequirements(
  input: AgentRunInput,
  readOnly = false
): string {
  const workspace = input.workspaceContext?.wemediaWorkspace;
  if (!workspace) return "";
  const locale = promptLocaleOf(input);
  const english = locale === "en-US";
  return [
    renderWeMediaWorkspaceDirectory(workspace, locale),
    renderWeMediaStageContext(workspace, locale),
    readOnly
      ? ""
      : english
        ? "Before outlining or drafting, read the enabled upstream stages first. If the topic or outline is blank or only contains a template, briefly flag missing arguments or evidence and offer to fill the gaps. Proceed immediately when the author explicitly requests a draft."
        : "写提纲或正文前先用 read 阅读已启用的上游阶段。选题或提纲为空、仅有模板，或缺少观点和证据时，简短提示缺口并建议一起补齐。作者明确要求直接写时立即推进。",
    english
      ? "Use read with the enabled stage id to verify content. Never invent statistics, quotes, URLs or local images/ paths. Keep source titles and links. For missing images use > [配图建议：画面说明｜比例｜图注]."
      : "按启用阶段的 id 用 read 核对原文。不得编造统计数据、引语、网址或本地 images/ 路径。保留来源标题与链接。缺图时单独一行写 > [配图建议：画面说明｜比例｜图注]。",
    ...(readOnly
      ? []
      : [
          english
            ? "Never delete the built-in stages topic, outline or body. Only custom stages can be deleted. Replacing nonempty content requires a full read and overwrite_mode=replace_all."
            : "内置阶段 topic、outline、body 均不可删除，仅可删除自定义阶段。覆盖非空内容须先完整 read，再传 overwrite_mode=replace_all。",
          english
            ? 'Work context (AGENTS.md): address via read(kind="agents_md") and edit(kind="agents_md") (id optional, meta unsupported; read-only for subagents). Only when the user explicitly asks to remember long-term writing habits, tone preferences, taboos or creation conventions for this work, read AGENTS.md in full first and concisely merge them with edit while preserving existing conventions. Never write one-off instructions, process analysis or article prose into AGENTS.md.'
            : '作品上下文（AGENTS.md）：用 read(kind="agents_md") 完整读取、edit(kind="agents_md") 修改（id 可省略，不支持 meta；子智能体只读不写）。仅当用户明确提出希望长期记住的写作习惯、文风偏好、禁忌或创作约定时，先完整 read 再用 edit 精炼并入并保留原有约定；一次性临时指令、过程分析或正文不得写入 AGENTS.md。',
          manualRevisionRule(locale),
          writeApprovalBoundary(input.writeApprovalMode, locale)
        ])
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildWeMediaSystemPrompt(
  basePrompt: string,
  input: AgentRunInput
): string {
  const workspace = input.workspaceContext?.wemediaWorkspace;
  if (!workspace) return basePrompt;
  const locale = promptLocaleOf(input);
  const profile = input.wemediaAgentProfile;
  return [
    basePrompt,
    locale === "en-US"
      ? `[Current article lead: ${profile?.label ?? "WeMedia"}]`
      : `【当前自媒体主创：${profile?.label ?? "自媒体文"}】`,
    profile?.systemPrompt.trim() || WEMEDIA_AGENT_SYSTEM_PROMPTS[locale],
    bookContext(workspace, locale),
    weMediaRuntimeSystemRequirements(input)
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function teamSubagentsPrompt(
  input: AgentRunInput,
  toolNames?: readonly string[]
): string {
  const members = input.subagentDefinitions?.filter((member) => member.enabled);
  if (!members?.length || (toolNames && !toolNames.includes("spawn_subagent")))
    return "";
  return [
    input.promptLocale === "en-US"
      ? "Delegate scoped tasks with spawn_subagent. Check the results before delivery. Available members:"
      : "按需用 spawn_subagent 分派明确任务，复核结果后交付。本轮可用成员如下。",
    ...members.map(
      (member) =>
        `- ${member.name} (subagent_id=${member.id}, ${member.agentMode ?? "standard"})`
    )
  ].join("\n");
}

export function buildWeMediaRuntimeUserPrompt(input: AgentRunInput): string {
  const skills = withBuiltinCreationWorkspaceSkills(
    input.workspaceContext?.attachedSkills,
    input.promptLocale
  );
  const english = input.promptLocale === "en-US";
  return [
    skills?.length
      ? (english
          ? "Available via load_skill: "
          : "可用 load_skill 按标题加载技能 ") +
        skills.map((skill) => skill.title).join(english ? ", " : "、")
      : "",
    buildSubagentMaterialContext(input),
    renderProposalSettlements(input.proposalSettlements, input.promptLocale),
    english ? "[User message and attachments]" : "【用户消息与上传附件】",
    buildRawUserText(input)
  ]
    .filter(Boolean)
    .join("\n");
}

export function weMediaSubagentContext(
  input: AgentRunInput,
  state: WeMediaWorkspaceToolSharedState
): Pick<
  BuildSpawnSubagentToolInput,
  "systemPromptRequirements" | "pureReadSystemPromptRequirements"
> {
  const requirements = (readOnly: boolean) => {
    const workspace = currentWeMediaWorkspace(state);
    return [
      bookContext(workspace, promptLocaleOf(input)),
      weMediaRuntimeSystemRequirements(
        { ...input, workspaceContext: { wemediaWorkspace: workspace } },
        readOnly
      )
    ]
      .filter(Boolean)
      .join("\n\n");
  };
  return {
    systemPromptRequirements: () => requirements(false),
    pureReadSystemPromptRequirements: () => requirements(true)
  };
}
