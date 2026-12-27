import {
  AntigravityDirectoriesSchema,
  AntigravityMappingResultSchema,
  AntigravityWorkInputSchema,
  CommandEnvelopeSchema,
  compileDwPresetFixed,
  createEnvelope,
  getExternalManualRevisionSkillRules,
  getWorkGraphBuiltinSkillInstructions,
  getWorkGraphBuiltinSkillsForWorkspace,
  resolveDwPresetSelection,
  resolveSubagentChannelModel,
  scriptScreenplayFormatRequirements,
  type AntigravityLaunch,
  type AntigravitySubagentModelTier,
  type CommandEnvelope,
  type CommandResult,
  type DwPresetWorldInput,
  type LongAgentProfile,
  type LocalAgentProvider,
  type PresetManagementRuntimeContext,
  type PromptLocale,
  type ScriptWorkspaceAgentProfile,
  type ShortWorkspaceAgentProfile,
  type ShortAgentSubagentDefinition,
  type WeMediaAgentProfile
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import { session, type Session } from "electron";
import { resolveAntigravitySystemProxyUrl } from "./antigravity-proxy";
import { getCapturedNodeHttpProxyEnv } from "./network-proxy-preference";

export type AntigravityUtilityRequest = (
  target: "core" | "agent",
  command: CommandEnvelope,
  timeout: number
) => Promise<CommandResult>;

export function antigravityInternalCommand(type: string, payload: object) {
  return CommandEnvelopeSchema.parse(
    createEnvelope(type, payload, { id: createId("antigravity") })
  );
}

const ANTIGRAVITY_SESSION_PARTITIONS = {
  system: "antigravity-system-proxy",
  direct: "antigravity-direct"
} as const;

const antigravitySessions = new Map<
  keyof typeof ANTIGRAVITY_SESSION_PARTITIONS,
  Promise<Session>
>();

function getAntigravitySession(
  mode: keyof typeof ANTIGRAVITY_SESSION_PARTITIONS
): Promise<Session> {
  const cached = antigravitySessions.get(mode);
  if (cached) return cached;
  const pending = (async () => {
    const target = session.fromPartition(ANTIGRAVITY_SESSION_PARTITIONS[mode]);
    await target.setProxy({ mode });
    return target;
  })();
  antigravitySessions.set(mode, pending);
  void pending.catch(() => {
    if (antigravitySessions.get(mode) === pending) {
      antigravitySessions.delete(mode);
    }
  });
  return pending;
}

export async function resolveAntigravityProxy(useSystemProxy = true) {
  if (!useSystemProxy) return undefined;
  const target = await getAntigravitySession("system").catch(() => undefined);
  return resolveAntigravitySystemProxyUrl(
    target ? (url) => target.resolveProxy(url) : async () => "",
    getCapturedNodeHttpProxyEnv()
  );
}

export async function fetchAntigravity(
  url: string,
  init: RequestInit,
  useSystemProxy = true
) {
  const target = await getAntigravitySession(
    useSystemProxy ? "system" : "direct"
  );
  return target.fetch(url, { ...init, credentials: "omit" });
}

export async function prepareLocalAgentDirectories(
  request: AntigravityUtilityRequest
) {
  const prepared = await request(
    "core",
    antigravityInternalCommand("core.antigravity_prepare_runtime", {}),
    10_000
  );
  if (prepared.status !== "accepted")
    throw new Error("Antigravity runtime preparation failed.");
  return AntigravityDirectoriesSchema.parse(prepared.payload);
}

export async function prepareAntigravityLaunch(
  request: AntigravityUtilityRequest,
  executable: string,
  resolveProxy = resolveAntigravityProxy,
  useSystemProxy = true
): Promise<AntigravityLaunch> {
  const directories = await prepareLocalAgentDirectories(request);
  const proxyUrl = useSystemProxy ? await resolveProxy() : undefined;
  return {
    ...directories,
    executable,
    useSystemProxy,
    ...(proxyUrl ? { proxyUrl } : {})
  };
}

const copyRules: Record<PromptLocale, string> = {
  "zh-CN":
    "- 已关联素材已映射到 `materials/`，具体条目与精确路径见自动加载的素材索引规则及只读索引 `materials/INDEX.md`。没有目录浏览工具，禁止对 `materials` 等目录调用 `read_file`；请直接按索引中的具体文件路径用原生读写工具读取或编辑 `materials/` 和 `.agents/skills/` 下的副本。改完后，DeepWrite 会在对话末尾显示回写卡，由用户确认是否写回来源库；卡片会提示对其他作品的共享影响及版本冲突，冲突时不会覆盖来源。",
  "en-US":
    "- Bound materials are mapped under `materials/`; exact file paths are listed in the auto-loaded material index rule and the read-only `materials/INDEX.md`. There is no directory-listing tool—never call `read_file` on `materials` or any directory. Use native read and write tools on exact file paths to read or edit copies under `materials/` and `.agents/skills/`. DeepWrite shows a writeback card at the end of the conversation so the user can confirm whether to save back to the source library. The card flags effects on other works and revision conflicts; conflicting changes do not overwrite the source."
};

function documentRules(
  workType: ExternalAgentMappingWork["workType"],
  locale: PromptLocale
): string {
  const english = locale === "en-US";
  if (workType === "long") {
    return english
      ? [
          "- Use only deepwrite MCP tools for work documents. Use list, read and search to inspect the work. Use create, edit, delete and propose_continuity_commit to submit proposals. Read the full target before editing. Delete only on explicit request after checking the target ID and linked content. Pending changes are visible only in this turn. Rely on the approval outcome before reporting a save.",
          '- To read or update the work\'s own Work instructions / context (AGENTS.md), use the deepwrite MCP tools `read(id="agents_md")` and `edit(id="agents_md")` (main agent only; never pass document, chapter_id, or meta). Never edit the mapped directory\'s local `AGENTS.md` file with native file tools.'
        ].join("\n")
      : [
          "- 作品文档只能用 deepwrite MCP 的 list、read、search 读取，用 create、edit、delete 和 propose_continuity_commit 提交新建、修改、删除和连续性提案。改前先完整读取目标，使用工具返回的标识与版本。仅在作者明确要求删除时，核对目标 id 和关联内容后再提交删除。未审批的改动只在本轮工具中可见，保存以审批结果为准。",
          '- 读取或修改本书的「作品说明 / 写作上下文（AGENTS.md）」必须通过 deepwrite MCP 的 `read(id="agents_md")` 和 `edit(id="agents_md")`（仅主智能体可修改，不传 document、chapter_id 或 meta）；不要用原生文件工具去改映射目录根路径下的宿主 `AGENTS.md` 文件。'
        ].join("\n");
  }

  if (workType === "wemedia") {
    if (english) {
      return [
        "- Use only deepwrite MCP tools for WeMedia article documents. Use list, read, and search to inspect enabled stages (such as topic, outline, body, and custom stages) and work context (kind=agents_md).",
        "- Read the full target before overwriting nonempty content with edit (or its alias write) and overwrite_mode=replace_all. For partial edits use append, insert, replacements, or meta (stages only). Only the main agent may edit kind=agents_md; never edit the mapped directory's local `AGENTS.md` file with native file tools.",
        "- Use create with kind=stage to add a custom stage. Use delete with kind=stage only on explicit request for a custom stage—built-in stages (topic, outline, body) cannot be deleted.",
        "- Never invent statistics, quotes, URLs, or local images/ paths. For missing images write > [配图建议：画面说明｜比例｜图注]. All writes submit proposals; report changes according to the approval outcome."
      ].join("\n");
    }
    return [
      "- 自媒体作品文档只能通过 deepwrite MCP 操作。用 list、read、search 查询已启用阶段（如 topic、outline、body 及自定义阶段）和写作上下文（kind=agents_md）。",
      "- 修改已有阶段或写作上下文使用 edit 或其别名 write；覆盖非空内容前须先完整 read，再传 overwrite_mode=replace_all。局部修改可用 append、insert、replacements 或 meta（仅阶段支持）。仅主智能体可修改 kind=agents_md，不要用原生文件工具去改映射目录根路径下的宿主 `AGENTS.md` 文件。",
      "- 新建自定义阶段用 create（kind=stage）。仅在作者明确要求删除时用 delete（kind=stage）删除自定义阶段，内置阶段（topic、outline、body）不可删除。",
      "- 不得编造统计数据、引语、网址或本地 images/ 路径；缺图时单独一行写 > [配图建议：画面说明｜比例｜图注]。所有写入均提交提案，保存以审批结果为准。"
    ].join("\n");
  }

  const script = workType === "script";
  if (english) {
    const unit = script ? "episode" : "section";
    return [
      `- Use only deepwrite MCP tools for ${script ? "screenplay" : "short-fiction"} documents. Use list, read and search to find stable IDs. Read the full target before editing it with edit or its alias write.`,
      '- To read or update this work\'s instructions / context (AGENTS.md), use the deepwrite MCP tools `read(kind="agents_md", id="agents_md")` and `edit(kind="agents_md", id="agents_md")` (main agent only; meta unsupported). Never edit the mapped directory\'s local `AGENTS.md` file with native file tools.',
      `- Use create with kind=draft_section to add a new ${unit}. Supply meta.title for one or an ordered items array for a batch. Include content and state as needed. The system assigns IDs. Do not rename or overwrite an existing ${unit} to add a new one.`,
      "- Use create with kind=character only in card layout. In text layout edit character_overview. Creating a plot_stage changes shared structure across short fiction and screenplays and requires an explicit request.",
      `- Use delete only on explicit request for an existing character card or a whole ${unit} (body and state). Keep at least one ${unit}. Report changes according to the approval outcome.`
    ].join("\n");
  }
  const unit = script ? "剧集" : "小节";
  return [
    `- ${script ? "剧本" : "短篇"}作品文档只能通过 deepwrite MCP 操作。用 list、read、search 查询目录、标识和内容。修改已有文档前先完整读取目标，使用 edit 或其别名 write。`,
    '- 读取或修改本作的「作品说明 / 作品上下文（AGENTS.md）」必须通过 deepwrite MCP 的 `read(kind="agents_md", id="agents_md")` 和 `edit(kind="agents_md", id="agents_md")`（仅主智能体可修改，不支持 meta）；不要用原生文件工具去改映射目录根路径下的宿主 `AGENTS.md` 文件。',
    `- 新建${script ? "剧集" : "正文小节"}用 create，指定 kind=draft_section。单个用 meta.title，批量按顺序传 items，可同时用 content 写正文、state 写状态。系统自动分配 id，不要用改名或覆盖已有${unit}来代替新建。`,
    "- 人物为条目样式时用 create 的 kind=character 新建人物卡，文本样式用 edit 修改 character_overview。用 create 新建 plot_stage 会更改所有短篇和剧本共用的剧情结构，仅在作者明确要求时操作。",
    `- 仅在作者明确要求删除时使用 delete，可删除已有的人物卡或整个${unit}（含正文和状态），至少保留一个${unit}。所有写入均提交提案，保存以审批结果为准。`
  ].join("\n");
}

/** The texts below name the cloud bundle's paths. Books on this computer use these. */
const localMappingPaths = (text: string) =>
  text
    .replaceAll("materials/", "素材/")
    .replaceAll("`materials`", "`素材`")
    .replaceAll(".agents/", ".agent/");

const localRestrictionRules: Record<PromptLocale, string> = {
  "zh-CN":
    "- 不运行命令，不访问作品目录之外的路径，不修改 DeepWrite 生成的规则、配置和素材索引（作品本身的「作品说明 / 写作上下文」请走上方的 `agents_md` 工具）。",
  "en-US":
    "- Do not run commands, access paths outside the work's folder, or change the rules, settings and material index that DeepWrite generates (use the `agents_md` tools above for the work's own instructions/context)."
};

const localCopyRules: Record<PromptLocale, string> = {
  "zh-CN":
    "- 绑定的技能和素材是映射文件，可以直接改。打开技能的 SKILL.md 或素材全文用 `read_copy`，修改用 `edit_copy` 或 `write_copy`，path 填技能列表或索引里的文件路径。素材索引在 `素材/INDEX.md`。改前先读取。改完由 DeepWrite 按当前审批设置存回来源库。这些工具不能读写正文，正文用 list、read、search、edit 等作品工具。",
  "en-US":
    "- Bound skills and materials are mapped files that you may change. Open a skill's SKILL.md or a full material with `read_copy`, and change it with `edit_copy` or `write_copy`, passing the file path from the skill list or the index. The material index is `素材/INDEX.md`. Read before you change. DeepWrite then saves changes to the source library according to the approval setting. These tools cannot reach the manuscript: use the work tools such as list, read, search and edit for it."
};

const restrictionRules: Record<PromptLocale, string> = {
  "zh-CN":
    "- 不运行命令，不访问映射目录之外的路径，不用原生文件工具修改映射目录内的宿主规则文件 `AGENTS.md`、`materials/INDEX.md`、`.agents/rules`、`.agents/agents` 或 `.deepwrite`（作品本身的「作品说明 / 写作上下文」请走上方 deepwrite MCP 的 `agents_md` 工具）。",
  "en-US":
    "- Do not run commands or access paths outside the mapped directory. Do not use native file tools to modify the mapped host files `AGENTS.md`, `materials/INDEX.md`, `.agents/rules`, `.agents/agents`, or `.deepwrite` (use the deepwrite MCP `agents_md` tools above for the work's own instructions/context)."
};

const replyRules: Record<PromptLocale, string> = {
  "zh-CN":
    "- 这是书籍创作项目，读者是写作者。回复时用作品里的名称称呼对象，如章节、人物、素材条目，尽量不出现文件路径、链接、代码、内部 ID 或工具名。",
  "en-US":
    "- This is a book-writing project for writers. In replies, refer to things by their names in the work, such as chapters, characters, and material entries, and avoid file paths, links, code, internal IDs, and tool names."
};

const teamRules: Record<
  PromptLocale,
  {
    single: string;
    main: string;
    withTools: string;
    withoutTools: string;
    memberTools: string;
    memberNoTools: string;
  }
> = {
  "zh-CN": {
    single: "- 按单智能体模式工作，不定义或调用子智能体。",
    main: "- 团队成员是原生子智能体，只委派下列成员，不定义新的子智能体；调用 invoke_subagent 时不要自行覆盖 Model 参数（留空即可），每个成员已在自身定义中绑定好 Antigravity 模型档位或跟随主智能体。可用 DeepWrite 工具的成员会自行读取作品并提交提案，委派时说明任务和目标即可；不可用的成员不能访问作品文档，委派时把所需正文或设定附在委派说明里，由你通过 DeepWrite 工具提交它们交回的修改。成员：",
    withTools: "可用 DeepWrite 工具",
    withoutTools: "不可用 DeepWrite 工具，只交回结果",
    memberTools:
      "你可以用 DeepWrite 工具读取作品并提交提案：用 call_mcp_tool 调用，ServerName 填 deepwrite_work，ToolName 填规则里列出的工具名（如 read、edit）。也可以按具体文件路径读写映射目录里的素材、技能副本（无目录浏览工具，禁止对目录调用 read_file；素材具体路径见自动加载的素材索引规则或用 read_file 读取 materials/INDEX.md）。不运行命令。完成后把结果和已提交的提案交回主智能体。",
    memberNoTools:
      "你不能访问作品文档；所需正文或设定由主智能体在委派时附上。你只能用 read_file 按具体文件路径读取映射目录里的素材、技能副本（无目录浏览工具，禁止对目录调用 read_file；素材具体路径见自动加载的素材索引规则或用 read_file 读取 materials/INDEX.md），只依据委派内容工作，把结果交回主智能体。"
  },
  "en-US": {
    single: "- Work as a single agent. Do not define or invoke subagents.",
    main: "- Team members are native subagents. Delegate only to the members below and do not define new subagents. Leave the invoke_subagent Model parameter unset so each member uses its configured Antigravity tier or inherits your model. Members with DeepWrite tools read the work and submit proposals themselves, so describe the task and goal when delegating. Members without them cannot access work documents: include the needed manuscript or story notes in the delegation prompt, and submit the changes they return yourself through DeepWrite tools. Members:",
    withTools: "has DeepWrite tools",
    withoutTools: "no DeepWrite tools; returns results only",
    memberTools:
      "You can use the DeepWrite tools to read the work and submit proposals: call them through call_mcp_tool with ServerName deepwrite_work and the tool name from the rules (such as read or edit) as ToolName. You may also read and write material and skill copies in the mapped directory by exact file path (there is no directory-listing tool—never call read_file on a directory; check the auto-loaded material index rule or read materials/INDEX.md for exact paths). Do not run commands. When done, return your results and the proposals you submitted to the main agent.",
    memberNoTools:
      "You cannot access work documents; the main agent will include the needed manuscript or story notes when delegating. You may only read material and skill copies in the mapped directory with read_file by exact file path (there is no directory-listing tool—never call read_file on a directory; check the auto-loaded material index rule or read materials/INDEX.md for exact paths). Work from the delegation and return your results to the main agent."
  }
};

const dwPresetWorldInputLabels: Record<
  PromptLocale,
  Record<DwPresetWorldInput, string>
> = {
  "zh-CN": {
    rules: "规则",
    characters: "人物",
    entries: "条目",
    state: "世界状态",
    previous: "前文"
  },
  "en-US": {
    rules: "Rules",
    characters: "Characters",
    entries: "Entries",
    state: "World state",
    previous: "Previous text"
  }
};

const dwPresetRules: Record<
  PromptLocale,
  {
    roster: (modeName: string, required: string) => string;
    noRequired: string;
    separator: string;
    delegation: string;
  }
> = {
  "zh-CN": {
    roster: (modeName, required) =>
      `DW 预设·零工具（搭配「${modeName}」；必填世界包：${required}）；只看得到委派时交给它的〈世界〉与〈需求〉，返回 <推演> 和 <交付>`,
    noRequired: "无必填",
    separator: "、",
    delegation: [
      "- 委派 DW 预设成员（掌世者）时：",
      "  - 它没有任何工具，看不到作品文档、素材和对话历史，也不支持 `@引用` 自动展开；你必须先用 DeepWrite 工具或读素材拿到本次涉及的最新原文，再把内容直接组织进委派说明里。",
      "  - 每次调用实时组织世界包，不沿用以前交过的世界包。只挑本次推演涉及的规则、人物、条目、世界状态和前文；必填项必须提供；需要原文的地方贴原文，不要转述，不要塞大段拆解分析。按下面结构传入：",
      "    〈世界〉",
      "    ### 规则",
      "    （本次涉及的规则原文，按需保留）",
      "    ### 人物",
      "    （本次涉及的人物设定，按需保留）",
      "    ### 条目",
      "    （本次涉及的设定条目，按需保留）",
      "    ### 世界状态",
      "    （当前时间点与局势，按需保留）",
      "    ### 前文",
      "    （紧接的前文原文，按需保留）",
      "    〈/世界〉",
      "",
      "    〈需求〉",
      "    写清本次要交付什么、篇幅要求，以及必须遵守的硬约束（例如不能提前揭示的信息）。不要写分条的剧情规划、场面安排、人物该怎么表现或结尾怎么收——这些是掌世者推演的内容。",
      "    〈/需求〉",
      "  - 拿到结果后：`<推演>` 供参考，`<交付>` 原样按原有流程通过 DeepWrite 工具提交提案，不要自行压缩、删改或润色；若篇幅或内容不合适，调整 `〈需求〉` 后重新委派，或告知写作者。"
    ].join("\n")
  },
  "en-US": {
    roster: (modeName, required) =>
      `DW preset, no tools (mode "${modeName}"; required world inputs: ${required}); sees only the 〈世界〉 world pack and 〈需求〉 task you pass, and returns <推演> and <交付>`,
    noRequired: "none",
    separator: ", ",
    delegation: [
      '- When delegating to a DW preset member ("world keeper"):',
      "  - It has no tools and cannot see work documents, materials, or conversation history, and `@ref` links are not auto-expanded. Read the relevant up-to-date source text yourself first through DeepWrite tools or material copies, then place it directly in the delegation prompt.",
      "  - Build the world pack fresh for every call and never reuse an earlier one. Include only the rules, characters, entries, world state, and previous text relevant to this run; always include the mode's required sections; paste original text where it matters instead of paraphrasing, and omit long breakdowns. Use this structure:",
      "    〈世界〉",
      "    ### Rules",
      "    (relevant rules, omit if unneeded)",
      "    ### Characters",
      "    (relevant characters, omit if unneeded)",
      "    ### Entries",
      "    (relevant entries, omit if unneeded)",
      "    ### World state",
      "    (current situation, omit if unneeded)",
      "    ### Previous text",
      "    (immediately preceding text, omit if unneeded)",
      "    〈/世界〉",
      "",
      "    〈需求〉",
      "    State clearly what to deliver, the target length, and any hard constraints (such as information that must not be revealed yet). Do not write itemized plot plans, scene arrangements, how characters should behave, or how to end—those belong to the world keeper's deduction.",
      "    〈/需求〉",
      "  - With the reply: treat `<推演>` as deduction notes and submit `<交付>` verbatim through DeepWrite proposals without compressing, cutting, or polishing it yourself. If the length or content is off, adjust `〈需求〉` and delegate again, or tell the writer."
    ].join("\n")
  }
};

export type ExternalAgentMappingWork =
  | { workId: string; workType: "short" | "script" | "wemedia" }
  | { workId: string; workType: "long" };

export interface ExternalAgentMappingMember {
  id: string;
  name: string;
  description: string;
  prompt: string;
  mcp: boolean;
  tools: "full" | "read" | "none";
  modelTier?: AntigravitySubagentModelTier | undefined;
}

export type ExternalAgentMappingPayload =
  | {
      workId: string;
      workType: "short";
      instructions: string;
      rules: string;
      members: ExternalAgentMappingMember[];
    }
  | {
      workId: string;
      workType: "script";
      instructions: string;
      rules: string;
      members: ExternalAgentMappingMember[];
    }
  | {
      workId: string;
      workType: "wemedia";
      instructions: string;
      rules: string;
      members: ExternalAgentMappingMember[];
    }
  | {
      workId: string;
      workType: "long";
      instructions: string;
      rules: string;
      members: ExternalAgentMappingMember[];
    };

export type ExternalAgentMappingChannel =
  "antigravity" | "official-agent" | "local-sdk" | LocalAgentProvider;

/**
 * Shared mapping instructions/rules/team-member builder for local Antigravity,
 * local Codex / Claude Code SDK hosts, and cloud Official Agent workspaces.
 */
export function buildExternalAgentMappingPayload(
  work: ExternalAgentMappingWork,
  mainPrompt: string,
  promptLocale: PromptLocale,
  teamMembers?: readonly ShortAgentSubagentDefinition[],
  channel: ExternalAgentMappingChannel = "antigravity",
  presetManagement?: PresetManagementRuntimeContext
): ExternalAgentMappingPayload {
  const isCodex = channel === "codex";
  const local = channel !== "antigravity" && channel !== "official-agent";
  const english = promptLocale === "en-US";
  const team = { ...teamRules[promptLocale] };
  const documents = documentRules(work.workType, promptLocale);
  if (local) {
    team.main = isCodex
      ? english
        ? "Team delegation explicitly complements the DeepWrite work-document tools: use deepwrite MCP tools for reading works and submitting proposals, and use the native Codex multi-agent tools (multi_agent_v1.spawn_agent, multi_agent_v1.send_input, multi_agent_v1.wait_agent) to delegate only to the listed team members. When the user names or #mentions a member, you must invoke multi_agent_v1.spawn_agent with the exact mapped agent_type and wait for their real result via multi_agent_v1.wait_agent—never impersonate or write on their behalf; if delegation is unavailable or fails, report the failure. Otherwise let Codex decide whether to run members in parallel, wait for results, or continue delegation. Include needed excerpts for members without tools."
        : "团队委派明确与 DeepWrite 作品工具并行生效：读写作品与提交提案用 deepwrite MCP 工具，委派团队成员必须使用 Codex 原生多智能体工具（multi_agent_v1.spawn_agent、multi_agent_v1.send_input、multi_agent_v1.wait_agent），只委派本轮列出的成员。用户点名或用 #成员名 指定成员时，必须按岗位映射表中的准确 agent_type 调用 multi_agent_v1.spawn_agent 委派并通过 multi_agent_v1.wait_agent 等待真实回执，禁止自行代写或冒充该成员；若委派不可用或失败，直接说明失败原因。其余情况由 Codex 自己决定并行、等待结果和继续委派。没有作品工具的成员需要你在任务中附上必要的正文和设定。"
      : english
        ? "Use the native Codex subagent tool to delegate only to the listed team members. Let Codex decide whether to run members in parallel, wait for results, or continue delegation. Include needed excerpts for members without tools."
        : "使用 Codex 原生子智能体工具，只委派本轮列出的成员。由 Codex 自己决定并行、等待结果和继续委派。没有作品工具的成员需要你在任务中附上必要的正文和设定。";
    team.memberTools = `${documents}\n${localCopyRules[promptLocale]}`;
    team.memberNoTools = english
      ? "Read the work with list, read and search, and bound skills and materials with `read_copy` (the material index is `素材/INDEX.md`). Make no changes. Return suggestions to the lead."
      : "用 list、read、search 读取作品，用 `read_copy` 读取绑定的技能和素材（素材索引在 `素材/INDEX.md`），不做改动，把建议交回主智能体。";
  } else if (channel === "antigravity") {
    team.memberTools = localMappingPaths(team.memberTools);
    team.memberNoTools = localMappingPaths(team.memberNoTools);
  }
  if (channel === "pi") {
    team.main = english
      ? "Use subagent with the exact mapped agent name and task, async=false, to delegate only to the listed members. Always delegate #mentions and wait for their actual results. Never impersonate a member. Include the necessary excerpts for members without tools."
      : "用 subagent 工具委派下列成员，agent 填映射名，task 填具体任务，async 设为 false。用户用 # 点名时必须委派给对应成员，等待真实回执，禁止代答。为无工具成员附上必要资料。";
    team.withoutTools = english ? "Read only" : "只读";
    team.memberNoTools = english
      ? "Read the work through deepwrite_member and mapped references through deepwrite_files. Return suggestions without making changes."
      : "只用 deepwrite_member 读取作品、deepwrite_files 读取绑定的副本，不做改动，将建议交回主智能体。";
    team.memberTools =
      documents +
      (english
        ? "\nUse deepwrite_member for the work. Use deepwrite_files only for bound skill and material copies. Return results to the lead."
        : "\n使用 deepwrite_member 操作作品，deepwrite_files 只读写绑定的技能和素材副本。将结果交回主智能体。");
  }
  const presetText = dwPresetRules[promptLocale];
  const worldLabels = dwPresetWorldInputLabels[promptLocale];
  let hasDwPreset = false;
  const members = (teamMembers ?? [])
    .filter(({ enabled }) => enabled)
    .map((member) => {
      const { id, name, description, systemPrompt, agentMode, dwPreset } =
        member;
      const resolvedChannelModel =
        channel === "antigravity"
          ? resolveSubagentChannelModel(member, "antigravity")
          : undefined;
      const modelTier =
        resolvedChannelModel?.kind === "override"
          ? resolvedChannelModel.override.tier
          : undefined;
      if (dwPreset) {
        hasDwPreset = true;
        const selection = resolveDwPresetSelection(dwPreset.preset, {
          memberDefaultMode: dwPreset.defaultMode,
          memberOverrides: dwPreset.variantOverrides
        });
        if (!selection.ok) throw new Error(selection.error.message);
        const compiled = compileDwPresetFixed(
          dwPreset.preset,
          selection.value,
          {
            locale: promptLocale,
            dialogueMode: "system"
          }
        );
        if (!compiled.ok) throw new Error(compiled.error.message);
        const mode = dwPreset.preset.modes.find(
          ({ id: modeId }) => modeId === selection.value.modeId
        );
        const required =
          mode && mode.requiredInputs.length > 0
            ? mode.requiredInputs
                .map((input) => worldLabels[input])
                .join(presetText.separator)
            : presetText.noRequired;
        return {
          id,
          name,
          description,
          prompt: compiled.value.system,
          mcp: false,
          tools: "none" as const,
          ...(modelTier ? { modelTier } : {}),
          rosterSummary: presetText.roster(selection.value.modeName, required)
        };
      }
      const mcp = (agentMode ?? "standard") === "standard";
      return {
        id,
        name,
        description,
        prompt: `${systemPrompt}\n\n${mcp ? team.memberTools : team.memberNoTools}`,
        mcp,
        tools: mcp ? ("full" as const) : ("read" as const),
        ...(modelTier ? { modelTier } : {}),
        rosterSummary: mcp ? team.withTools : team.withoutTools
      };
    });
  const roster = members.length
    ? `\n${team.main}\n${members
        .map(({ name, rosterSummary }) => `  - ${name}: ${rosterSummary}`)
        .join("\n")}${hasDwPreset ? `\n${presetText.delegation}` : ""}`
    : `\n${team.single}`;
  const copies =
    channel === "pi"
      ? english
        ? "Use deepwrite_work for manuscript documents and proposals. Only use read, edit and write on listed material and skill copies. Read the copy before editing. DeepWrite handles library writeback according to the user's approval setting."
        : "正文只能用 deepwrite_work 工具读取和提交提案。用 read、edit 和 write 按索引路径直接读写已绑定的素材与技能副本，修改前先读取。DeepWrite 按当前审批设置处理来源库回写。"
      : local
        ? localCopyRules[promptLocale]
        : channel === "antigravity"
          ? localMappingPaths(copyRules[promptLocale])
          : copyRules[promptLocale];
  const restrictions = local
    ? localRestrictionRules[promptLocale]
    : channel === "antigravity"
      ? localMappingPaths(restrictionRules[promptLocale])
      : restrictionRules[promptLocale];
  const baseRules = `${copies}\n${documents}\n${restrictions}\n${replyRules[promptLocale]}${roster}`;
  const graphSkills = getWorkGraphBuiltinSkillsForWorkspace(work.workType);
  const graphSkillRules = graphSkills.length
    ? [
        english
          ? "## Built-in work graph skills\nYou are the main agent for this turn. Execute graph tasks yourself with graph_list, graph_read, graph_propose_network and graph_propose_map. Do not delegate graph generation to a subagent and do not edit manuscript files as a substitute for graph writes."
          : "## 内置作品图谱技能\n你是本轮主智能体。图谱任务必须由你直接使用 graph_list、graph_read、graph_propose_network 和 graph_propose_map 完成，不要把图谱生成委派给子智能体，也不要用修改正文代替图谱写入。",
        ...graphSkills.map(
          (skill) =>
            `### ${skill.labels[promptLocale]} (${skill.id})\n${getWorkGraphBuiltinSkillInstructions(work.workType, skill.graphKind, promptLocale)}`
        )
      ].join("\n\n")
    : "";
  const presetManagementRules = presetManagement
    ? english
      ? [
          "## DW preset management tools",
          presetManagement.description,
          "Only the main agent may call `list_dw_presets`, `read_dw_preset`, and `propose_dw_preset_change` through deepwrite MCP (never delegate preset edits to subagents). Always call `list_dw_presets` then `read_dw_preset` before `propose_dw_preset_change`. Prefer partial edits (`promptReplacements`, `contentReplacements`, `instructionReplacements` with `originalText` and `newText`) over full rewrites. Changes are saved only after explicit user acceptance on the review card."
        ].join("\n")
      : [
          "## DW 预设管理工具",
          presetManagement.description,
          "仅主智能体可通过 deepwrite MCP 调用 `list_dw_presets`、`read_dw_preset` 和 `propose_dw_preset_change`（不要委派给子智能体）。修改预设前先调用 `list_dw_presets` 和 `read_dw_preset`，再用 `propose_dw_preset_change` 提交局部修改（优先使用 `promptReplacements`、`contentReplacements`、`instructionReplacements`，每项含 `originalText` 和 `newText`）。每次修改都会弹出审阅卡，仅在用户明确接受后才保存。"
        ].join("\n")
    : "";
  const rules = [
    baseRules,
    presetManagementRules,
    graphSkillRules,
    getExternalManualRevisionSkillRules(promptLocale)
  ]
    .filter(Boolean)
    .join("\n\n");
  const title = local
    ? "DeepWrite"
    : promptLocale === "zh-CN"
      ? "Antigravity 文件规则"
      : "Antigravity file rules";
  const instructions = `${mainPrompt}\n\n## ${title}\n${rules}`;
  const mappedMembers: ExternalAgentMappingMember[] = members.map(
    ({ rosterSummary: _rosterSummary, ...mapped }) => mapped
  );
  const base = {
    workId: work.workId,
    instructions,
    rules,
    members: mappedMembers
  };
  if (work.workType === "long") {
    return { ...base, workType: "long" };
  }
  if (work.workType === "script") {
    return { ...base, workType: "script" };
  }
  if (work.workType === "wemedia") {
    return { ...base, workType: "wemedia" };
  }
  return { ...base, workType: "short" };
}

/**
 * Short, script, wemedia, and long works map the same way. Enabled members become
 * native subagents; DW preset members compile to zero-tool pure subagents, other
 * pure-mode members read copies only, and standard members get the DeepWrite
 * MCP tools. Members use their Antigravity channel tier override when set,
 * otherwise inherit the main agent's Antigravity model.
 */
function prepareMapping(
  request: AntigravityUtilityRequest,
  work: ExternalAgentMappingWork,
  mainPrompt: string,
  promptLocale: PromptLocale,
  teamMembers: readonly ShortAgentSubagentDefinition[] | undefined
) {
  return requestAntigravityWork(
    request,
    buildExternalAgentMappingPayload(
      work,
      mainPrompt,
      promptLocale,
      teamMembers
    )
  );
}

export function prepareAntigravityWork(
  request: AntigravityUtilityRequest,
  workId: string,
  profile:
    | ShortWorkspaceAgentProfile
    | ScriptWorkspaceAgentProfile
    | WeMediaAgentProfile,
  promptLocale: PromptLocale,
  teamMembers?: readonly ShortAgentSubagentDefinition[],
  workType: "short" | "script" | "wemedia" = profile.id === "script"
    ? "script"
    : profile.id === "wemedia"
      ? "wemedia"
      : "short"
) {
  const work = AntigravityWorkInputSchema.parse({ workId });
  const mainPrompt =
    workType === "script"
      ? `${profile.systemPrompt}\n\n${scriptScreenplayFormatRequirements(promptLocale).trim()}`
      : profile.systemPrompt;
  return prepareMapping(
    request,
    { ...work, workType },
    mainPrompt,
    promptLocale,
    teamMembers
  );
}

export function prepareAntigravityLongWork(
  request: AntigravityUtilityRequest,
  workId: string,
  profile: LongAgentProfile,
  promptLocale: PromptLocale,
  teamMembers?: readonly ShortAgentSubagentDefinition[]
) {
  return prepareMapping(
    request,
    { workId, workType: "long" },
    profile.systemPrompt,
    promptLocale,
    teamMembers
  );
}

type MappingInput = Extract<
  CommandEnvelope,
  { type: "core.antigravity_prepare_work" }
>["payload"];

export async function requestAntigravityWork(
  request: AntigravityUtilityRequest,
  payload: MappingInput
) {
  const result = await request(
    "core",
    antigravityInternalCommand("core.antigravity_prepare_work", payload),
    60_000
  );
  if (result.status !== "accepted") throw new Error(result.error.message);
  return AntigravityMappingResultSchema.parse(result.payload);
}
