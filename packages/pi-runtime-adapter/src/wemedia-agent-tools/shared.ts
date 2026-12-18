import {
  createShortWorkspaceContentRevision,
  parseBookImageLine,
  WeMediaMutationTargetSchema,
  WEMEDIA_STAGE_MAX_COUNT,
  WRITING_CONTEXT_MAX_CHARACTERS,
  writingContextCharacterCount,
  type AgentWriteApprovalResponse,
  type WeMediaAgentProfile,
  type WeMediaMutationTarget,
  type WeMediaStageSummary,
  type WeMediaWorkspaceMutationPayload,
  type WeMediaWorkspaceRuntimeContext
} from "@deepwrite/contracts";
import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import type { BuildWritingWorkspaceToolsInput } from "../short-agent-tools/shared";
import { namespaceChildToolCallId } from "../subagent-helpers";
import type { WeMediaWritingReader } from "./core-reader";

export type WeMediaToolDetails = { kind: "wemedia-workspace-mutation" } & Pick<
  WeMediaWorkspaceMutationPayload,
  "workspaceId" | "summary" | "target" | "baseProjectRevision"
>;

export interface BuildWeMediaWorkspaceToolsInput extends Pick<
  BuildWritingWorkspaceToolsInput,
  | "promptLocale"
  | "writeApprovalMode"
  | "attachedSkills"
  | "manualRevisionReader"
  | "attachedMaterials"
  | "queryMaterials"
  | "requestUserInput"
  | "includeAskUserQuestion"
  | "onContextCompacted"
> {
  workspace: WeMediaWorkspaceRuntimeContext;
  profile?: WeMediaAgentProfile;
  writingReader?: WeMediaWritingReader | undefined;
  subagentRunId?: string;
  sharedState?: WeMediaWorkspaceToolSharedState;
  allowWritingContextEdit?: boolean | undefined;
}

export interface WeMediaWorkspaceToolSharedState {
  saved: WeMediaWorkspaceRuntimeContext;
  pending: { toolCallId: string; target: WeMediaMutationTarget }[];
  refresh: boolean;
  queue: Promise<void>;
}

export function createWeMediaWorkspaceToolSharedState(
  workspace: WeMediaWorkspaceRuntimeContext
): WeMediaWorkspaceToolSharedState {
  return {
    saved: workspace,
    pending: [],
    refresh: true,
    queue: Promise.resolve()
  };
}

function metrics(content: string) {
  return {
    content,
    revision: createShortWorkspaceContentRevision(content),
    characterCount: content
      .split(/\r?\n/u)
      .reduce(
        (n, line) =>
          n + (parseBookImageLine(line) ? 0 : line.replace(/\s/gu, "").length),
        0
      )
  };
}

function apply(stages: WeMediaStageSummary[], target: WeMediaMutationTarget) {
  if (target.kind === "wemedia-writing-context-mutation") return;
  const id = target.stageId;
  const index = stages.findIndex((stage) => stage.id === id);
  if (target.kind === "wemedia-stage-creation") {
    if (index < 0)
      stages.push({
        id,
        title: target.title,
        description: target.description,
        role: "custom",
        enabled: true,
        builtin: false,
        ...metrics(target.content)
      });
    return;
  }
  const stage = stages[index];
  if (!stage) return;
  if (target.kind === "wemedia-stage-deletion") {
    stages.splice(index, 1);
    return;
  }
  const { title, description, move } = target.meta ?? {};
  const updated = {
    ...stage,
    title: title ?? stage.title,
    description: description ?? stage.description,
    ...metrics(target.text)
  };
  stages[index] = updated;
  if (move) {
    const next = index + (move === "up" ? -1 : 1);
    if (stages[next]) {
      stages.splice(index, 1);
      stages.splice(next, 0, updated);
    }
  }
}

export function currentWeMediaWorkspace(
  state: WeMediaWorkspaceToolSharedState
) {
  const stages = [...state.saved.stages];
  let agentsMd = state.saved.agentsMd;
  let agentsMdRevision =
    state.saved.agentsMdRevision ??
    createShortWorkspaceContentRevision(agentsMd);
  for (const { target } of state.pending) {
    if (target.kind === "wemedia-writing-context-mutation") {
      agentsMd = target.text;
      agentsMdRevision = createShortWorkspaceContentRevision(target.text);
    } else {
      apply(stages, target);
    }
  }
  const { activeStageId, ...saved } = state.saved;
  return {
    ...saved,
    stages,
    agentsMd,
    agentsMdRevision,
    ...(stages.some((stage) => stage.id === activeStageId)
      ? { activeStageId }
      : {})
  };
}

export function settleWeMediaMutations(
  state: WeMediaWorkspaceToolSharedState,
  ids: readonly string[],
  response?: AgentWriteApprovalResponse
) {
  const stages = state.saved.stages.map((stage) => ({ ...stage }));
  let agentsMd = state.saved.agentsMd;
  let agentsMdRevision =
    state.saved.agentsMdRevision ??
    createShortWorkspaceContentRevision(agentsMd);
  state.pending = state.pending.filter(({ toolCallId, target }) => {
    if (!ids.includes(toolCallId)) return true;
    const result = response?.items.find((item) =>
      item.toolCallIds?.includes(toolCallId)
    );
    if (result?.status !== "saved") return false;
    if (target.kind === "wemedia-writing-context-mutation") {
      const nextText =
        result.edited &&
        result.editedText !== undefined &&
        !result.editedTextTruncated
          ? result.editedText
          : target.text;
      agentsMd = nextText;
      agentsMdRevision = createShortWorkspaceContentRevision(nextText);
    } else {
      apply(stages, target);
      if (result.edited) {
        const stage = stages.find((item) => item.id === target.stageId);
        if (stage) {
          if (result.editedText === undefined || result.editedTextTruncated)
            delete stage.content;
          else Object.assign(stage, metrics(result.editedText));
        }
      }
    }
    return false;
  });
  state.saved = { ...state.saved, stages, agentsMd, agentsMdRevision };
  state.refresh = true;
}

export interface ToolContext {
  input: BuildWeMediaWorkspaceToolsInput;
  state: WeMediaWorkspaceToolSharedState;
  english: boolean;
  fullyRead: Map<string, { revision: string; content: string }>;
}

export async function refreshWorkspace(
  { input, state }: ToolContext,
  signal?: AbortSignal
) {
  if (!input.writingReader || !state.refresh) return;
  const {
    mode: _mode,
    bookType: _bookType,
    ...index
  } = await input.writingReader.index(signal);
  state.saved = { ...index, activeStageId: input.workspace.activeStageId };
  state.refresh = false;
}

export function agentsMdFile(
  { state, english }: ToolContext,
  range?: { offset: number; limit: number }
) {
  const { agentsMd, agentsMdRevision } = currentWeMediaWorkspace(state);
  const content = range
    ? agentsMd.slice(range.offset, range.offset + range.limit)
    : agentsMd;
  return {
    id: "agents_md" as const,
    title: english
      ? "Work context (AGENTS.md)"
      : "自媒体写作上下文（AGENTS.md）",
    content,
    length: agentsMd.length,
    revision: agentsMdRevision
  };
}

export async function stageFile(
  { input, state, english }: ToolContext,
  id: string,
  signal?: AbortSignal,
  range?: { offset: number; limit: number }
) {
  const stage = currentWeMediaWorkspace(state).stages.find(
    (item) => item.id === id
  );
  if (!stage)
    throw new Error(
      english
        ? `Stage not found or disabled: ${id}`
        : `阶段不存在或未启用：${id}`
    );
  if (stage.content !== undefined) {
    const content = range
      ? stage.content.slice(range.offset, range.offset + range.limit)
      : stage.content;
    return { ...stage, content, length: stage.content.length };
  }
  if (!input.writingReader)
    throw new Error(
      english ? "Core reader unavailable." : "读取阶段全文需要 Core 读取桥。"
    );
  const file = await input.writingReader.file(id, range, signal);
  if (!range && file.length !== file.content.length)
    throw new Error(english ? "Incomplete stage content." : "阶段内容不完整。");
  return {
    ...stage,
    content: file.content,
    length: file.length,
    revision: file.revision
  };
}

function localImagePath(line: string) {
  // The image parser intentionally ignores invalid paths. Do not let a new
  // unsupported extension or subdirectory bypass the asset check.
  return (
    parseBookImageLine(line)?.path ??
    /^!\[[^\]]*\]\((images\/.*)\)$/u.exec(line.trim())?.[1]
  );
}

function validateImages(
  before: string,
  after: string,
  paths: string[],
  english: boolean
) {
  const allowed = new Set(paths);
  for (const line of before.split(/\r?\n/u)) {
    const path = localImagePath(line);
    if (path) allowed.add(path);
  }
  for (const line of after.split(/\r?\n/u)) {
    const path = localImagePath(line);
    if (path && !allowed.has(path))
      throw new Error(
        english
          ? `Image not found: ${path}`
          : `作品图片不存在：${path}。请使用配图建议占位。`
      );
  }
}

export function propose(
  { input, state, english }: ToolContext,
  toolCallId: string,
  raw: WeMediaMutationTarget,
  summary?: string
): AgentToolResult<WeMediaToolDetails> {
  const target = WeMediaMutationTargetSchema.parse(raw);
  const { stages, projectRevision, existingImagePaths } =
    currentWeMediaWorkspace(state);
  if (target.kind === "wemedia-writing-context-mutation") {
    if (
      writingContextCharacterCount(target.text) > WRITING_CONTEXT_MAX_CHARACTERS
    ) {
      throw new Error(
        english
          ? `Work context (AGENTS.md) exceeds the ${WRITING_CONTEXT_MAX_CHARACTERS}-character limit.`
          : `自媒体写作上下文（AGENTS.md）超过 ${WRITING_CONTEXT_MAX_CHARACTERS} 字符上限。`
      );
    }
  } else {
    const creating = target.kind === "wemedia-stage-creation";
    const editing = target.kind === "wemedia-stage-mutation";
    if (creating && stages.length >= WEMEDIA_STAGE_MAX_COUNT)
      throw new Error(
        english
          ? "At most 16 stages are allowed."
          : "自媒体文最多支持 16 个阶段。"
      );
    const title = creating
      ? target.title
      : editing
        ? target.meta?.title
        : undefined;
    const normalized = (s: string) => s.trim().normalize("NFKC").toLowerCase();
    if (
      title &&
      stages.some(
        (stage) =>
          stage.id !== target.stageId &&
          normalized(stage.title) === normalized(title)
      )
    )
      throw new Error(english ? "Duplicate stage title." : "阶段名称重复。");
    if (creating || editing)
      validateImages(
        creating ? "" : target.beforeText,
        creating ? target.content : target.text,
        existingImagePaths,
        english
      );
  }
  const verb = {
    "wemedia-stage-creation": english ? "Create" : "新建",
    "wemedia-stage-mutation": english ? "Edit" : "修改",
    "wemedia-stage-deletion": english ? "Delete" : "删除",
    "wemedia-writing-context-mutation": english ? "Edit" : "修改"
  }[target.kind];
  const targetId =
    target.kind === "wemedia-writing-context-mutation"
      ? "agents_md"
      : target.stageId;
  const description =
    summary?.trim().slice(0, 1000) || `${verb} ${target.title}`;
  const note =
    input.writeApprovalMode === "auto-approve"
      ? english
        ? "Submitted for automatic saving."
        : "已提交自动保存。"
      : english
        ? "Pending user review."
        : "等待用户审阅。";
  // The approval gate reports child calls under their run-scoped ids.
  state.pending.push({
    toolCallId: input.subagentRunId
      ? namespaceChildToolCallId(input.subagentRunId, toolCallId)
      : toolCallId,
    target
  });
  return {
    content: [
      { type: "text", text: `${description} (id=${targetId}) ${note}` }
    ],
    details: {
      kind: "wemedia-workspace-mutation",
      workspaceId: input.workspace.id,
      summary: description,
      target,
      ...(projectRevision !== undefined
        ? { baseProjectRevision: projectRevision }
        : {})
    }
  };
}
