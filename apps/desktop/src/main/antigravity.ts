import {
  academicCitationStyleRequirements,
  AntigravityDirectoriesSchema,
  AntigravityMappingResultSchema,
  AntigravityWorkInputSchema,
  CatalogIndexSnapshotSchema,
  CommandEnvelopeSchema,
  compileDwPresetFixed,
  createEnvelope,
  dwPresetMemberModes,
  getExternalManualRevisionSkillRules,
  getWorkGraphBuiltinSkillInstructions,
  getWorkGraphBuiltinSkillsForWorkspace,
  MysteryBookIdSchema,
  MysteryWorkspaceIndexResultSchema,
  resolveDwPresetSelection,
  resolveSubagentChannelModel,
  scriptScreenplayFormatRequirements,
  SHORT_AGENT_SUBAGENT_ID_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH,
  type AcademicAgentProfile,
  type AcademicCitationStyle,
  type AntigravityLaunch,
  type AntigravitySubagentModelTier,
  type CommandEnvelope,
  type CommandResult,
  type DwPresetWorldInput,
  type LongAgentProfile,
  type LocalAgentProvider,
  type MysteryAgentProfile,
  type MysteryNarrativePerson,
  type NonLongExternalAgentWorkType,
  type PresetManagementRuntimeContext,
  type PromptLocale,
  type ScriptWorkspaceAgentProfile,
  type ShortWorkspaceAgentProfile,
  type ShortAgentSubagentDefinition,
  type WeMediaAgentProfile
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import { session, type Session } from "electron";
import { createHash } from "node:crypto";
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

export async function resolveAntigravityProxy(
  useSystemProxy = true,
  targetUrl?: string
) {
  if (!useSystemProxy) return undefined;
  return resolveAntigravitySystemProxyUrl(
    async (url) => {
      const pending = getAntigravitySession("system").then((target) =>
        target.resolveProxy(url)
      );
      if (!targetUrl) return pending;
      // PAC discovery must not hold the local Pi checks indefinitely.
      let timer: NodeJS.Timeout | undefined;
      try {
        return await Promise.race([
          pending,
          new Promise<string>((resolve) => {
            timer = setTimeout(() => resolve(""), 5_000);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    getCapturedNodeHttpProxyEnv(),
    targetUrl ? [targetUrl] : undefined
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
  request: AntigravityUtilityRequest,
  agent?: LocalAgentProvider
) {
  const prepared = await request(
    "core",
    antigravityInternalCommand(
      "core.antigravity_prepare_runtime",
      agent ? { agent } : {}
    ),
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
    "- 已关联素材已映射到 `素材/`，具体条目与精确路径见自动加载的素材索引规则及只读索引 `素材/INDEX.md`。没有目录浏览工具，禁止对 `素材` 等目录调用 `read_file`；请直接按索引中的具体文件路径用原生读写工具读取或编辑 `素材/` 和 `.agent/skills/` 下的副本。改完后，DeepWrite 会在对话末尾显示回写卡，由用户确认是否写回来源库；卡片会提示对其他作品的共享影响及版本冲突，冲突时不会覆盖来源。",
  "en-US":
    "- Bound materials are mapped under `素材/`; exact file paths are listed in the auto-loaded material index rule and the read-only `素材/INDEX.md`. There is no directory-listing tool—never call `read_file` on `素材` or any directory. Use native read and write tools on exact file paths to read or edit copies under `素材/` and `.agent/skills/`. DeepWrite shows a writeback card at the end of the conversation so the user can confirm whether to save back to the source library. The card flags effects on other works and revision conflicts; conflicting changes do not overwrite the source."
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
        "- Use only deepwrite MCP tools for WeMedia article documents. Use list, read, and search to inspect enabled stages (such as topic, outline, body, and custom stages) and work context (kind=agents_md). search with query alone covers every enabled stage. If an older skill mentions write, use edit.",
        "- Read the full target before overwriting nonempty content with edit and overwrite_mode=replace_all. For partial edits use append, insert, replacements, or meta (stages only). Only the main agent may edit kind=agents_md; never edit the mapped directory's local `AGENTS.md` file with native file tools.",
        "- Use create with kind=stage to add a custom stage. Use delete with kind=stage only on explicit request for a custom stage—built-in stages (topic, outline, body) cannot be deleted.",
        "- Never invent statistics, quotes, URLs, or local images/ paths. For missing images write > [配图建议：画面说明｜比例｜图注]. All writes submit proposals; report changes according to the approval outcome."
      ].join("\n");
    }
    return [
      "- 自媒体作品文档只能通过 deepwrite MCP 操作。用 list、read、search 查询已启用阶段（如 topic、outline、body 及自定义阶段）和写作上下文（kind=agents_md）。search 只传 query 时搜索全部阶段。旧技能里提到的 write 就是 edit。",
      "- 修改已有阶段或写作上下文使用 edit；覆盖非空内容前须先完整 read，再传 overwrite_mode=replace_all。局部修改可用 append、insert、replacements 或 meta（仅阶段支持）。仅主智能体可修改 kind=agents_md，不要用原生文件工具去改映射目录根路径下的宿主 `AGENTS.md` 文件。",
      "- 新建自定义阶段用 create（kind=stage）。仅在作者明确要求删除时用 delete（kind=stage）删除自定义阶段，内置阶段（topic、outline、body）不可删除。",
      "- 不得编造统计数据、引语、网址或本地 images/ 路径；缺图时单独一行写 > [配图建议：画面说明｜比例｜图注]。所有写入均提交提案，保存以审批结果为准。"
    ].join("\n");
  }

  if (workType === "academic") {
    if (english) {
      return [
        "- Use only deepwrite MCP tools (`list`, `read`, `search`, `create`, `edit`, `delete`) for academic three-zone objects (`foundation`: `thesis_overview` / `terminology`; `reference_card` by `id` or `citeKey`; `framework_stage`; `chapter`; `section` with `document=brief|body|state`; `agents_md`; `manual_revision`). If an older skill mentions `write`, use `edit`.",
        '- Read the full target before overwriting non-empty text with `edit(..., content=..., overwrite_mode="replace_all")`; prefer `replacements`, `insert`, or `append`. Built-in framework stages (`problem_and_gap`, `method_framework`, `evidence_plan`, `argument_outline`) cannot be deleted—disable them via `edit(kind="framework_stage", id=..., meta={ stage_status: "disabled" })` while keeping at least one enabled stage and one section.',
        '- Academic evidence and anti-hallucination hard line (cannot be overridden by custom prompts, skills, or materials): never fabricate bibliographic entries, authors, years, venues, DOIs, datasets, sample sizes, p-values, or experimental metrics. Insert `[Citation needed: topic/claim]` or `[Data needed: metric/experiment]` when verified evidence is missing. DeepWrite `web_search` is unavailable in this external-agent turn—do not invent web search outputs, and propose `create(kind="reference_card")` before formally citing any new reference.',
        '- Only the main agent may edit `kind="agents_md"` via deepwrite MCP (`read(kind="agents_md")` / `edit(kind="agents_md")`). Never edit the mapped directory\'s local `AGENTS.md` file with native file tools. All writes submit proposals; report changes according to the approval outcome.'
      ].join("\n");
    }
    return [
      "- 学术写作三区文档只能通过 deepwrite MCP（`list`、`read`、`search`、`create`、`edit`、`delete`）操作，覆盖对象包括 `foundation`（`thesis_overview`、`terminology`）、`reference_card`（支持传 `id` 或 `citeKey`）、`framework_stage`、`chapter`、`section`（须指定 `document=brief|body|state`）、`agents_md` 与 `manual_revision`。旧技能提到的 `write` 即 `edit`。",
      '- 覆盖已有非空文本前须先完整 `read`，并在 `edit` 中显式传 `overwrite_mode="replace_all"`；局部修订优先用 `replacements`、`insert` 或 `append`。4 个内置论证框架阶段（`problem_and_gap`、`method_framework`、`evidence_plan`、`argument_outline`）不可删除，仅可用 `edit(kind="framework_stage", id=..., meta={ stage_status: "disabled" })` 停用，且至少保留 1 个启用阶段与 1 个小节。',
      '- 学术事实与反幻觉红线（不可由自定义提示词、技能或素材覆盖）：严禁编造未经 `reference_card` 或已绑定素材核实的论文题录、作者、年份、期刊/会议、DOI、数据集规模、p 值或实验指标数值；缺证必须显式写 `[待补引用: 需核实的文献/论点]` 或 `[待补数据: 需核实的指标/实验]`。本轮外部智能体无 DeepWrite `web_search` 联网检索工具，严禁虚构联网结果，新增文献须先经 `create(kind="reference_card")` 提案入库后再正式引用。',
      '- 仅主智能体可通过 deepwrite MCP 的 `read(kind="agents_md")` / `edit(kind="agents_md")` 维护本书学术上下文，严禁用原生文件工具修改映射目录根路径下的宿主 `AGENTS.md`。所有写入均提交提案，保存以审批结果为准。'
    ].join("\n");
  }

  if (workType === "mystery") {
    if (english) {
      return [
        "- Use only deepwrite MCP tools (`list`, `read`, `search`, `create`, `edit`, `delete`) for five-stage murder-mystery objects: `truth_doc`, `character_relations`, `role` (`document=profile|pitch`), `player_act` (`document=brief|body`), `clue_round`, `public_doc` (`public_openings|endings`), `dm_manual`, `agents_md`, and `board_spec`. If an older skill mentions `write`, use `edit`.",
        '- Multi-perspective isolation iron rule: before writing or editing `player_act` (`document=body`), read that role\'s `role` (`document=pitch`) and the corresponding `player_act` (`document=brief`). Never leak God-view secrets from `truth_doc`, `role/profile`, `player_act/brief`, `endings`, or `dm_manual` into player-visible files (`pitch`, `player_act/body`, `public_openings`, `clue_round`). Use `search(visibility="player_visible")` to audit spoiler leaks.',
        "- When delegating player script prose to a `pure-bare` writer subagent, pass only the character's public persona, narrative person, that act's `brief`, and prior act continuity—never truth files, secrets, or other roles' scripts. Multi-candidate draw is unavailable in external-agent mode and degrades to a single blind write; delegate again if another take is needed.",
        '- Built-in truth docs (`overview`, `core_truth`, `timeline_dispatch`) cannot be renamed, reordered, or deleted; keep at least 1 role and 1 act. Creating a role or act automatically expands the `roles × acts` matrix. Full-read before overwriting non-empty text with `edit(..., content=..., overwrite_mode="replace_all")`.',
        '- Only the main agent may edit `kind="agents_md"` and `kind="board_spec"` via deepwrite MCP. Never edit the mapped directory\'s local `AGENTS.md` file with native file tools. All writes submit proposals; report changes according to the approval outcome.'
      ].join("\n");
    }
    return [
      "- 剧本杀五阶段文档只能通过 deepwrite MCP（`list`、`read`、`search`、`create`、`edit`、`delete`）操作，覆盖对象包括 `truth_doc`、`character_relations`、`role`（`document=profile|pitch`）、`player_act`（`document=brief|body`）、`clue_round`、`public_doc`（`public_openings|endings`）、`dm_manual`、`agents_md` 与 `board_spec`。旧技能提到的 `write` 即 `edit`。",
      '- 多视角绝对隔离铁律：撰写或修改任意角色的 `player_act`（`document=body`）前，必须先完整读取该角色的 `role`（`document=pitch`）与对应 `player_act`（`document=brief`）；严禁将 `truth_doc`、`role/profile`、`player_act/brief`、`endings`、`dm_manual` 中的上帝真凶逻辑、他角内心或作者备注渗入玩家可见文档（`pitch`、`player_act/body`、`public_openings`、`clue_round`）；排雷请使用 `search(visibility="player_visible")`。',
      "- 委派 `pure-bare` 分角执笔成员编写玩家人物本时，严禁传入真相文件、底牌或他角剧本，只传该角公开人设、人称硬约束、当幕 `brief` 与上幕衔接；外部智能体模式下抽卡降级为单次盲写，如需备选稿可按需再次派发。",
      '- 3 篇内置 `truth_doc`（`overview`、`core_truth`、`timeline_dispatch`）不可改名、排序或删除；系统至少保留 1 个角色与 1 个幕次；新增角色或幕次会自动补齐二维矩阵。覆盖非空文本前须先完整 `read`，并传 `overwrite_mode="replace_all"`。',
      "- `agents_md` 与 `board_spec` 仅主智能体可通过 deepwrite MCP 的 `edit` 修改（子智能体禁写），严禁用原生文件工具修改映射目录根路径下的宿主 `AGENTS.md`。所有写入均提交提案，保存以审批结果为准。"
    ].join("\n");
  }

  const script = workType === "script";
  if (english) {
    const unit = script ? "episode" : "section";
    return [
      `- Use only deepwrite MCP tools for ${script ? "screenplay" : "short-fiction"} documents. Use list, read and search to find stable IDs. Read the full target before editing it with edit. search with query alone covers the whole work. If an older skill mentions write, use edit.`,
      '- To read or update this work\'s instructions / context (AGENTS.md), use the deepwrite MCP tools `read(kind="agents_md", id="agents_md")` and `edit(kind="agents_md", id="agents_md")` (main agent only; meta unsupported). Never edit the mapped directory\'s local `AGENTS.md` file with native file tools.',
      `- Use create with kind=draft_section to add a new ${unit}. Supply meta.title for one or an ordered items array for a batch. Include content and state as needed. The system assigns IDs. Do not rename or overwrite an existing ${unit} to add a new one.`,
      "- Use create with kind=character only in card layout. In text layout edit character_overview. Creating a plot_stage changes shared structure across short fiction and screenplays and requires an explicit request.",
      `- Use delete only on explicit request for an existing character card or a whole ${unit} (body and state). Keep at least one ${unit}. Report changes according to the approval outcome.`
    ].join("\n");
  }
  const unit = script ? "剧集" : "小节";
  return [
    `- ${script ? "剧本" : "短篇"}作品文档只能通过 deepwrite MCP 操作。用 list、read、search 查询目录、标识和内容。修改已有文档前先完整读取目标，使用 edit。search 只传 query 时搜索全书。旧技能里提到的 write 就是 edit。`,
    '- 读取或修改本作的「作品说明 / 作品上下文（AGENTS.md）」必须通过 deepwrite MCP 的 `read(kind="agents_md", id="agents_md")` 和 `edit(kind="agents_md", id="agents_md")`（仅主智能体可修改，不支持 meta）；不要用原生文件工具去改映射目录根路径下的宿主 `AGENTS.md` 文件。',
    `- 新建${script ? "剧集" : "正文小节"}用 create，指定 kind=draft_section。单个用 meta.title，批量按顺序传 items，可同时用 content 写正文、state 写状态。系统自动分配 id，不要用改名或覆盖已有${unit}来代替新建。`,
    "- 人物为条目样式时用 create 的 kind=character 新建人物卡，文本样式用 edit 修改 character_overview。用 create 新建 plot_stage 会更改所有短篇和剧本共用的剧情结构，仅在作者明确要求时操作。",
    `- 仅在作者明确要求删除时使用 delete，可删除已有的人物卡或整个${unit}（含正文和状态），至少保留一个${unit}。所有写入均提交提案，保存以审批结果为准。`
  ].join("\n");
}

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
    "- 不运行命令，不访问映射目录之外的路径，不用原生文件工具修改映射目录内的宿主规则文件 `AGENTS.md`、`素材/INDEX.md`、`.agent/rules`、`.agent/agents` 或 `.deepwrite`（作品本身的「作品说明 / 写作上下文」请走上方 deepwrite MCP 的 `agents_md` 工具）。",
  "en-US":
    "- Do not run commands or access paths outside the mapped directory. Do not use native file tools to modify the mapped host files `AGENTS.md`, `素材/INDEX.md`, `.agent/rules`, `.agent/agents`, or `.deepwrite` (use the deepwrite MCP `agents_md` tools above for the work's own instructions/context)."
};

const replyRules: Record<PromptLocale, string> = {
  "zh-CN":
    "- 这是书籍创作项目，读者是写作者。回复时用作品里的名称称呼对象，如章节、人物、素材条目，尽量不出现文件路径、链接、代码、内部 ID 或工具名。",
  "en-US":
    "- This is a book-writing project for writers. In replies, refer to things by their names in the work, such as chapters, characters, and material entries, and avoid file paths, links, code, internal IDs, and tool names."
};

/**
 * Team rules state the goal and leave the method to the agents. Only creating
 * new members is off limits.
 */
const teamRules: Record<
  PromptLocale,
  {
    single: string;
    main: (dispatch: string) => string;
    dispatch: Record<ExternalAgentMappingChannel, string>;
    withTools: string;
    advisor: string;
    withoutTools: string;
    memberTools: string;
    memberAdvisor: string;
    memberNoTools: string;
  }
> = {
  "zh-CN": {
    single: "- 按单智能体模式工作，不新建或调用子智能体。",
    main: (dispatch) =>
      [
        `- 下面是本作品的团队成员，都是原生子智能体。${dispatch}`,
        "- 交给谁、是否同时进行，由你判断。用户用 #名字 点名时，一般就交给那位成员。",
        "- 成员看不到这段对话。派发时把需要的一次给全：要达成的结果、相关正文和设定的原文、用户的要求，以及希望交回什么。只说清结果，过程由成员自己把握。",
        "- 成员完成后把结果交回给你，由你汇总并继续后面的工作。",
        "- 只使用下面列出的成员，不新建成员。成员："
      ].join("\n"),
    dispatch: {
      antigravity:
        "用 invoke_subagent 派发，Model 参数留空，每位成员已绑定自己的模型。",
      "official-agent":
        "用 invoke_subagent 派发，Model 参数留空，每位成员已绑定自己的模型。",
      codex:
        "用 multi_agent_v1.spawn_agent 派发，agent_type 填对照表右侧的英文名。成员执行时你可以继续做别的，用 multi_agent_v1.wait_agent 取回结果，等结果都交回后再结束本轮。",
      "claude-code":
        "用 Agent 工具派发，subagent_type 填成员的英文名。要同时进行时，在一次回复里发出多个 Agent 调用。成员在后台执行，完成后结果会自动交回，不用反复查询。",
      pi: "用 subagent 工具派发，agent 填对照表右侧的英文名，task 填任务。要同时进行时，把多个任务放进 tasks。"
    },
    withTools: "可以读取和修改作品",
    advisor: "以阅读和提建议为主",
    withoutTools: "不用工具，只看派发时交给它的内容",
    memberTools:
      "你可以用 DeepWrite 工具读取作品并提交提案：用 call_mcp_tool 调用，ServerName 填 deepwrite_work，ToolName 填规则里列出的工具名（如 read、edit）。也可以按具体文件路径读写映射目录里的素材、技能副本（没有目录浏览工具，不要对目录调用 read_file；素材具体路径见自动加载的素材索引规则或用 read_file 读取 素材/INDEX.md）。不运行命令。完成后把结果和已提交的提案交回主智能体。",
    memberAdvisor:
      "你的工作以阅读和提建议为主，一般不直接改作品，把建议交回主智能体。",
    memberNoTools: "依据主智能体交给你的内容完成任务，把结果交回主智能体。"
  },
  "en-US": {
    single: "- Work as a single agent. Do not create or invoke subagents.",
    main: (dispatch) =>
      [
        `- The members below are this work's team, available as native subagents. ${dispatch}`,
        "- You decide who gets a task and whether members work at the same time. When the user mentions #name, that member is normally the one to ask.",
        "- Members cannot see this conversation. Give them everything they need up front: the result you want, the relevant manuscript and story notes in full, the user's requirements, and what to return. Describe the result and leave the method to the member.",
        "- Members return their results to you. Bring them together and carry on from there.",
        "- Use only the members listed here. Do not create new members. Members:"
      ].join("\n"),
    dispatch: {
      antigravity:
        "Dispatch with invoke_subagent and leave Model unset, since each member already has its model.",
      "official-agent":
        "Dispatch with invoke_subagent and leave Model unset, since each member already has its model.",
      codex:
        "Dispatch with multi_agent_v1.spawn_agent, using the name on the right of the role list as agent_type. You can keep working while members run. Collect results with multi_agent_v1.wait_agent, and end the turn once they are all back.",
      "claude-code":
        "Dispatch with the Agent tool, using the member's English name as subagent_type. To run members at the same time, make several Agent calls in one reply. Members run in the background and their results come back on their own, so there is no need to poll.",
      pi: "Dispatch with the subagent tool, using the name on the right of the role list as agent and the work as task. To run members at the same time, put several entries in tasks."
    },
    withTools: "can read and change the work",
    advisor: "mainly reads and advises",
    withoutTools: "uses no tools and sees only what you pass it",
    memberTools:
      "You can use the DeepWrite tools to read the work and submit proposals: call them through call_mcp_tool with ServerName deepwrite_work and the tool name from the rules (such as read or edit) as ToolName. You may also read and write material and skill copies in the mapped directory by exact file path (there is no directory-listing tool, so do not call read_file on a directory; check the auto-loaded material index rule or read 素材/INDEX.md for exact paths). Do not run commands. When done, return your results and the proposals you submitted to the main agent.",
    memberAdvisor:
      "Your work is mainly reading and advising. You normally leave the work unchanged and return suggestions to the main agent.",
    memberNoTools:
      "Work from what the main agent gives you and return your result to it."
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
    roster: (modeName: string, required: string, returns: string) => string;
    /** Extra modes of the member listed above, and their native description. */
    mode: (modeName: string, required: string) => string;
    noRequired: string;
    separator: string;
    modeNames: string;
    delegation: string;
    full: { returns: string; result: string };
    deliveryOnly: { returns: string; result: string };
  }
> = {
  "zh-CN": {
    roster: (modeName, required, returns) =>
      `DW 预设·零工具（搭配「${modeName}」；必填世界包：${required}）；只看得到委派时交给它的〈世界〉与〈需求〉，${returns}`,
    mode: (modeName, required) =>
      `搭配「${modeName}」；必填世界包：${required}`,
    noRequired: "无必填",
    separator: "、",
    modeNames:
      "  - 启用了多套搭配的成员，每套搭配各有一个名字：成员名本身是默认搭配，「成员名·搭配名」是其他搭配。搭配由派发的名字决定，写在〈需求〉里不会切换。点名了搭配就派给对应的名字，并按它自己的必填项给全世界包。",
    delegation: [
      "- 委派 DW 预设成员（掌世者）时：",
      "  - 只能用上面列出的搭配。写作者点名的搭配不在列表里时，告诉写作者它没有启用，并列出可用的搭配，不要改用默认搭配代替。",
      "  - 它没有任何工具，看不到作品文档、素材和对话历史，也不支持 `@引用` 自动展开；先用 DeepWrite 工具或读素材拿到本次涉及的最新原文，再把内容直接组织进委派说明里。",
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
      "    〈/需求〉"
    ].join("\n"),
    full: {
      returns: "返回 <推演> 和 <交付>",
      result:
        "  - 拿到结果后：`<推演>` 供参考，`<交付>` 原样按原有流程通过 DeepWrite 工具提交提案，不要自行压缩、删改或润色；若篇幅或内容不合适，调整 `〈需求〉` 后重新委派，或告知写作者。"
    },
    deliveryOnly: {
      returns: "只返回 <交付>",
      result:
        "  - 委派时只要求返回 `<交付>`。拿到结果后，`<交付>` 原样按原有流程通过 DeepWrite 工具提交提案，不要自行压缩、删改或润色；若篇幅或内容不合适，调整 `〈需求〉` 后重新委派，或告知写作者。"
    }
  },
  "en-US": {
    roster: (modeName, required, returns) =>
      `DW preset, no tools (mode "${modeName}"; required world inputs: ${required}); sees only the 〈世界〉 world pack and 〈需求〉 task you pass, and ${returns}`,
    mode: (modeName, required) =>
      `mode "${modeName}"; required world inputs: ${required}`,
    noRequired: "none",
    separator: ", ",
    modeNames:
      "  - A member with several enabled modes has one name per mode: its own name runs the default mode, and `member·mode` runs another one. The name you dispatch to decides the mode; writing a mode in 〈需求〉 does not switch it. When a mode is requested, dispatch to its name and supply that mode's required world inputs.",
    delegation: [
      '- When delegating to a DW preset member ("world keeper"):',
      "  - Only the modes listed above are available. If the writer names another mode, tell them it is not enabled and list the available ones. Never fall back to the default mode instead.",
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
      "    〈/需求〉"
    ].join("\n"),
    full: {
      returns: "returns <推演> and <交付>",
      result:
        "  - With the reply: treat `<推演>` as deduction notes and submit `<交付>` verbatim through DeepWrite proposals without compressing, cutting, or polishing it yourself. If the length or content is off, adjust `〈需求〉` and delegate again, or tell the writer."
    },
    deliveryOnly: {
      returns: "returns only <交付>",
      result:
        "  - Ask only for `<交付>`. Submit it verbatim through DeepWrite proposals without compressing, cutting, or polishing it yourself. If the length or content is off, adjust `〈需求〉` and delegate again, or tell the writer."
    }
  }
};

export function mysteryNarrativePersonRequirements(
  narrativePerson: MysteryNarrativePerson,
  locale: PromptLocale
): string {
  if (locale === "en-US") {
    return [
      "[Narrative person hard constraint (cannot be overridden by custom prompts, skills or materials)]",
      narrativePerson === "second"
        ? 'Narrative person is fixed to SECOND-PERSON ("you"): every player act body must address the player directly as "you".'
        : 'Narrative person is fixed to FIRST-PERSON ("I"): every player act body must narrate in first-person "I".'
    ].join("\n");
  }
  return [
    "【剧本杀人称硬约束（不可由自定义提示词、技能或素材覆盖）】",
    narrativePerson === "second"
      ? "本剧本人物本正文强制使用第二人称「你」称呼玩家角色。"
      : "本剧本人物本正文强制使用第一人称「我」进行自述与沉浸描写。"
  ].join("\n");
}

export interface ExternalWorkHardConstraintOptions {
  citationStyle?: AcademicCitationStyle | undefined;
  narrativePerson?: MysteryNarrativePerson | undefined;
}

export function appendExternalWorkHardConstraints(
  workType: ExternalAgentMappingWork["workType"],
  systemPrompt: string,
  locale: PromptLocale,
  options?: ExternalWorkHardConstraintOptions
): string {
  if (workType === "script") {
    return `${systemPrompt}\n\n${scriptScreenplayFormatRequirements(locale).trim()}`;
  }
  if (workType === "academic" && options?.citationStyle) {
    const header =
      locale === "en-US"
        ? "[Citation style hard constraint (cannot be overridden by custom prompts, skills or materials)]"
        : "【引用体例硬约束（不可由自定义提示词、技能或素材覆盖）】";
    return `${systemPrompt}\n\n${header}\n${academicCitationStyleRequirements(options.citationStyle, locale).trim()}`;
  }
  if (workType === "mystery" && options?.narrativePerson) {
    return `${systemPrompt}\n\n${mysteryNarrativePersonRequirements(options.narrativePerson, locale)}`;
  }
  return systemPrompt;
}

export async function resolveExternalWorkHardConstraints(
  request: AntigravityUtilityRequest,
  workType: NonLongExternalAgentWorkType,
  workId: string
): Promise<ExternalWorkHardConstraintOptions> {
  try {
    if (workType === "academic") {
      const reply = await request(
        "core",
        antigravityInternalCommand("catalog.snapshot", {}),
        15_000
      );
      if (reply.status !== "accepted") return {};
      const snapshot = CatalogIndexSnapshotSchema.safeParse(reply.payload);
      if (!snapshot.success) return {};
      const book = snapshot.data.books.find((item) => item.id === workId);
      return book?.bookType === "academic" && book.citationStyle
        ? { citationStyle: book.citationStyle }
        : {};
    }
    if (workType === "mystery") {
      const reply = await request(
        "core",
        antigravityInternalCommand("mystery.getWorkspaceIndex", {
          bookId: workId
        }),
        15_000
      );
      if (reply.status !== "accepted") return {};
      const parsed = MysteryWorkspaceIndexResultSchema.safeParse(reply.payload);
      if (!parsed.success) return {};
      return {
        narrativePerson: parsed.data.workspaceIndex.boardSpec.narrativePerson
      };
    }
  } catch {
    // Standalone pre-sync degrades cleanly when Core metadata lookup is unavailable.
  }
  return {};
}

export type ExternalAgentMappingWork =
  | { workId: string; workType: NonLongExternalAgentWorkType }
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
      workType: "academic";
      instructions: string;
      rules: string;
      members: ExternalAgentMappingMember[];
    }
  | {
      workId: string;
      workType: "mystery";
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
  "antigravity" | "official-agent" | LocalAgentProvider;

/** The default mode keeps the member's own identity; other modes get a stable one. */
function dwPresetModeIdentity(
  member: Pick<ShortAgentSubagentDefinition, "id" | "name">,
  mode: { id: string; name: string },
  takenNames: Set<string>
) {
  // Neither id may contain a dot, so this cannot match another member.
  let id = `${member.id}.${mode.id}`;
  if (id.length > SHORT_AGENT_SUBAGENT_ID_MAX_LENGTH) {
    const digest = createHash("sha256").update(id).digest("hex").slice(0, 16);
    id = `${id.slice(0, SHORT_AGENT_SUBAGENT_ID_MAX_LENGTH - 17)}.${digest}`;
  }
  for (let count = 1; ; count += 1) {
    const suffix = `·${mode.name.slice(0, 36)}${count > 1 ? `（${count}）` : ""}`;
    const name = `${member.name.slice(0, SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH - suffix.length)}${suffix}`;
    const key = name.toLocaleLowerCase();
    if (takenNames.has(key)) continue;
    takenNames.add(key);
    return { id, name };
  }
}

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
  const local = channel !== "antigravity" && channel !== "official-agent";
  const english = promptLocale === "en-US";
  const team = { ...teamRules[promptLocale] };
  const documents = documentRules(work.workType, promptLocale);
  if (channel === "pi") {
    team.memberTools =
      documents +
      (english
        ? "\nUse deepwrite_member for the work and deepwrite_files for bound skill and material copies. Return results to the lead."
        : "\n用 deepwrite_member 操作作品，用 deepwrite_files 读写绑定的技能和素材副本。将结果交回主智能体。");
  } else if (local) {
    team.memberTools = `${documents}\n${localCopyRules[promptLocale]}`;
  }
  const presetText = dwPresetRules[promptLocale];
  const deliveryOnly = channel === "claude-code";
  const presetReply = deliveryOnly ? presetText.deliveryOnly : presetText.full;
  const worldLabels = dwPresetWorldInputLabels[promptLocale];
  const enabledMembers = (teamMembers ?? []).filter(({ enabled }) => enabled);
  const takenNames = new Set(
    enabledMembers.map(({ name }) => name.toLocaleLowerCase())
  );
  let hasDwPreset = false;
  let hasModeNames = false;
  const members = enabledMembers.flatMap((member) => {
    const { id, name, description, systemPrompt, agentMode, dwPreset } = member;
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
      // External agents fix a subagent's system prompt in its file, and a
      // delegation can only pick a name, so every enabled mode needs its own.
      const modes = dwPresetMemberModes(dwPreset);
      const defaultMode = modes.find(({ id }) => id === dwPreset.defaultMode);
      if (!defaultMode)
        throw new Error(`默认搭配「${dwPreset.defaultMode}」没有启用。`);
      if (modes.length > 1) hasModeNames = true;
      return [defaultMode, ...modes.filter((mode) => mode !== defaultMode)].map(
        (mode) => {
          const selection = resolveDwPresetSelection(dwPreset.preset, {
            mode: mode.id,
            memberOverrides: dwPreset.variantOverrides
          });
          if (!selection.ok) throw new Error(selection.error.message);
          const compiled = compileDwPresetFixed(
            dwPreset.preset,
            selection.value,
            { locale: promptLocale, dialogueMode: "system", deliveryOnly }
          );
          if (!compiled.ok) throw new Error(compiled.error.message);
          const required =
            mode.requiredInputs.length > 0
              ? mode.requiredInputs
                  .map((input) => worldLabels[input])
                  .join(presetText.separator)
              : presetText.noRequired;
          const shared = {
            prompt: compiled.value.system,
            mcp: false,
            tools: "none" as const,
            ...(modelTier ? { modelTier } : {})
          };
          if (mode === defaultMode)
            return {
              id,
              name,
              description,
              ...shared,
              rosterIndent: "  ",
              rosterSummary: presetText.roster(
                mode.name,
                required,
                presetReply.returns
              )
            };
          const modeSummary = presetText.mode(mode.name, required);
          return {
            ...dwPresetModeIdentity(member, mode, takenNames),
            description: `${modeSummary} — ${description}`,
            ...shared,
            rosterIndent: "    ",
            rosterSummary: modeSummary
          };
        }
      );
    }
    const mcp = agentMode !== "pure-bare";
    const advisor = agentMode === "pure-read";
    const guidance = !mcp
      ? team.memberNoTools
      : advisor
        ? `${team.memberTools}\n${team.memberAdvisor}`
        : team.memberTools;
    return {
      id,
      name,
      description,
      prompt: `${systemPrompt}\n\n${guidance}`,
      mcp,
      tools: mcp ? ("full" as const) : ("none" as const),
      ...(modelTier ? { modelTier } : {}),
      rosterIndent: "  ",
      rosterSummary: !mcp
        ? team.withoutTools
        : advisor
          ? team.advisor
          : team.withTools
    };
  });
  const roster = members.length
    ? `\n${team.main(team.dispatch[channel])}\n${members
        .map(
          ({ name, rosterIndent, rosterSummary }) =>
            `${rosterIndent}- ${name}: ${rosterSummary}`
        )
        .join(
          "\n"
        )}${hasDwPreset ? `\n${presetText.delegation}\n${presetReply.result}` : ""}${hasModeNames ? `\n${presetText.modeNames}` : ""}`
    : `\n${team.single}`;
  const copies =
    channel === "pi"
      ? english
        ? "Use deepwrite_work for manuscript documents and proposals. Only use read, edit and write on listed material and skill copies. Read the copy before editing. DeepWrite handles library writeback according to the user's approval setting."
        : "正文只能用 deepwrite_work 工具读取和提交提案。用 read、edit 和 write 按索引路径直接读写已绑定的素材与技能副本，修改前先读取。DeepWrite 按当前审批设置处理来源库回写。"
      : local
        ? localCopyRules[promptLocale]
        : copyRules[promptLocale];
  const restrictions = local
    ? localRestrictionRules[promptLocale]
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
  const presetManagementRules =
    presetManagement && work.workType !== "academic"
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
    ({ rosterIndent: _indent, rosterSummary: _summary, ...mapped }) => mapped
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
  if (work.workType === "academic") {
    return { ...base, workType: "academic" };
  }
  if (work.workType === "mystery") {
    return { ...base, workType: "mystery" };
  }
  return { ...base, workType: "short" };
}

/**
 * Short, script, wemedia, academic, mystery, and long works map the same way.
 * Enabled members become native subagents; DW preset and `pure-bare` members
 * get no tools, and all others get the DeepWrite MCP tools. A `pure-read`
 * member is only asked to read and advise, since not every agent can enforce
 * it. Members use their Antigravity channel tier override when set, otherwise
 * inherit the main agent's Antigravity model.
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
    | WeMediaAgentProfile
    | AcademicAgentProfile
    | MysteryAgentProfile,
  promptLocale: PromptLocale,
  teamMembers?: readonly ShortAgentSubagentDefinition[],
  workType: NonLongExternalAgentWorkType = profile.id === "script"
    ? "script"
    : profile.id === "wemedia"
      ? "wemedia"
      : profile.id === "academic"
        ? "academic"
        : profile.id === "mystery"
          ? "mystery"
          : "short",
  hardConstraints?: ExternalWorkHardConstraintOptions
) {
  const parsedWorkId =
    workType === "mystery"
      ? MysteryBookIdSchema.pipe(AntigravityWorkInputSchema.shape.workId).parse(
          workId
        )
      : AntigravityWorkInputSchema.parse({ workId }).workId;
  const mainPrompt = appendExternalWorkHardConstraints(
    workType,
    profile.systemPrompt,
    promptLocale,
    hardConstraints
  );
  return prepareMapping(
    request,
    { workId: parsedWorkId, workType },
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
