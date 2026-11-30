import {
  AntigravityDirectoriesSchema,
  AntigravityMappingResultSchema,
  AntigravityWorkInputSchema,
  CommandEnvelopeSchema,
  createEnvelope,
  type AntigravityLaunch,
  type CommandEnvelope,
  type CommandResult,
  type LongAgentProfile,
  type PromptLocale,
  type ShortWorkspaceAgentProfile,
  type ShortAgentSubagentDefinition
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import { session } from "electron";
import { antigravityProxyUrl } from "./antigravity-proxy";
import { waitForNetworkProxyPreference } from "./network-proxy-preference";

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

export async function resolveAntigravityProxy() {
  await waitForNetworkProxyPreference().catch(() => undefined);
  const proxies = await Promise.all(
    [
      "https://daily-cloudcode-pa.googleapis.com",
      "https://generativelanguage.googleapis.com"
    ].map((url) =>
      session.defaultSession
        .resolveProxy(url)
        .then(antigravityProxyUrl, () => undefined)
    )
  );
  return proxies.find(Boolean);
}

export async function fetchAntigravity(url: string, init: RequestInit) {
  await waitForNetworkProxyPreference().catch(() => undefined);
  return session.defaultSession.fetch(url, { ...init, credentials: "omit" });
}

export async function prepareAntigravityLaunch(
  request: AntigravityUtilityRequest,
  executable: string,
  resolveProxy = resolveAntigravityProxy
): Promise<AntigravityLaunch> {
  const prepared = await request(
    "core",
    antigravityInternalCommand("core.antigravity_prepare_runtime", {}),
    10_000
  );
  if (prepared.status !== "accepted")
    throw new Error("Antigravity runtime preparation failed.");
  const directories = AntigravityDirectoriesSchema.parse(prepared.payload);
  const proxyUrl = await resolveProxy();
  return { ...directories, executable, ...(proxyUrl ? { proxyUrl } : {}) };
}

const mappingRules: Record<PromptLocale, string> = {
  "zh-CN": `- 可以用原生读写工具直接编辑 \`materials/\` 和 \`.agents/skills/\` 下的副本。改完后，DeepWrite 会在对话末尾显示回写卡，由用户确认是否写回来源库；卡片会提示对其他作品的共享影响及版本冲突，冲突时不会覆盖来源。
- 正文、剧情、人物等作品文档只能用 deepwrite MCP 的 read、edit、write 工具操作。改前先读目标，使用返回的标识和版本；提交提案不等于保存，以审批结果为准。
- 不运行命令，不访问映射目录之外的路径，不修改 \`AGENTS.md\`、\`.agents/rules\`、\`.agents/agents\` 或 \`.deepwrite\`。`,
  "en-US": `- Use native read and write tools to edit copies directly under \`materials/\` and \`.agents/skills/\`. DeepWrite shows a writeback card at the end of the conversation so the user can confirm whether to save back to the source library. The card flags effects on other works and revision conflicts; conflicting changes do not overwrite the source.
- Use only the deepwrite MCP read, edit, and write tools for work documents such as manuscript, plot, and characters. Read the target before editing and use the returned identifiers and revisions. A proposal is not a save; rely on the approval outcome.
- Do not run commands or access paths outside the mapped directory. Do not modify \`AGENTS.md\`, \`.agents/rules\`, \`.agents/agents\`, or \`.deepwrite\`.`
};

const longMappingRules: Record<PromptLocale, string> = {
  "zh-CN": `- 只能用 deepwrite MCP 的 list、read、search 读取作品；用 create、edit 和 propose_continuity_commit 提交新建、修改和连续性提案。改前先完整读取目标，使用工具返回的标识与版本。
- 工具返回的是提案，不是保存结果。未审批的改动只在本轮工具中可见；以后续审批结果为准。
- 关联素材和技能只能通过 query_linked_material_entries 和 load_skill 只读使用。这里没有素材或技能副本。
- 按单智能体模式工作。不运行命令，不直接写文件，不访问映射目录以外的路径。`,
  "en-US": `- Use only the deepwrite MCP list, read, and search tools to read the work. Use create, edit, and propose_continuity_commit to propose changes. Read the full target before editing and use the identifiers and versions from the tools.
- A tool result is a proposal, not a save. Pending changes are visible to the tools only in this turn; rely on the subsequent approval outcome.
- Read linked materials and skills through query_linked_material_entries and load_skill. There are no local copies of either.
- Work as a single agent. Do not run commands, write files directly, or access paths outside the mapped directory.`
};

const teamMappingRules: Record<PromptLocale, { main: string; member: string }> =
  {
    "zh-CN": {
      main: "子智能体不能使用 DeepWrite 工具；委派时把所需的作品文档内容附在委派说明里，作品文档的修改由你通过 DeepWrite 工具提交。",
      member:
        "你不能直接访问作品文档；所需正文或设定由主智能体在委派时附上。你只能读写映射目录里的素材、技能副本，并把结果交回主智能体。"
    },
    "en-US": {
      main: "Subagents cannot use DeepWrite tools; include the needed work document content in the delegation prompt and submit changes to work documents yourself through DeepWrite tools.",
      member:
        "You cannot access work documents directly; the main agent will include the needed manuscript or story notes when delegating. Read and write only material and skill copies in the mapped directory, and return your results to the main agent."
    }
  };

export async function prepareAntigravityWork(
  request: AntigravityUtilityRequest,
  workId: string,
  profile: ShortWorkspaceAgentProfile,
  promptLocale: PromptLocale,
  teamMembers?: readonly ShortAgentSubagentDefinition[]
) {
  const work = AntigravityWorkInputSchema.parse({ workId });
  const teamRules = teamMappingRules[promptLocale];
  const rules = teamMembers
    ? `${mappingRules[promptLocale]}\n- ${teamRules.main}`
    : mappingRules[promptLocale];
  return requestAntigravityWork(request, profile.systemPrompt, promptLocale, {
    ...work,
    workType: "short",
    rules,
    members: (teamMembers ?? [])
      .filter(({ enabled }) => enabled)
      .map(({ id, name, description, systemPrompt }) => ({
        id,
        name,
        description,
        prompt: `${systemPrompt}\n\n${teamRules.member}`
      }))
  });
}

export function prepareAntigravityLongWork(
  request: AntigravityUtilityRequest,
  workId: string,
  profile: LongAgentProfile,
  promptLocale: PromptLocale
) {
  return requestAntigravityWork(request, profile.systemPrompt, promptLocale, {
    workId,
    workType: "long",
    rules: longMappingRules[promptLocale]
  });
}

type MappingInput = Extract<
  CommandEnvelope,
  { type: "core.antigravity_prepare_work" }
>["payload"];

async function requestAntigravityWork(
  request: AntigravityUtilityRequest,
  systemPrompt: string,
  promptLocale: PromptLocale,
  work:
    | Omit<Extract<MappingInput, { workType: "short" }>, "instructions">
    | Omit<Extract<MappingInput, { workType: "long" }>, "instructions">
) {
  const title =
    promptLocale === "zh-CN"
      ? "Antigravity 文件规则"
      : "Antigravity file rules";
  const result = await request(
    "core",
    antigravityInternalCommand("core.antigravity_prepare_work", {
      ...work,
      instructions: `${systemPrompt}\n\n## ${title}\n${work.rules}`
    }),
    60_000
  );
  if (result.status !== "accepted") throw new Error(result.error.message);
  return AntigravityMappingResultSchema.parse(result.payload);
}
