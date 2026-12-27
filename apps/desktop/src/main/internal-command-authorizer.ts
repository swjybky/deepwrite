import { chatAssistantProjectKey } from "@deepwrite/contracts";
import type { BookIdentityRunRegistration } from "../extras/book-identity/run-registration";
import type {
  CommandEnvelope,
  LibraryAgentDomain,
  OfficialAgentCredentialScope,
  MaterialReadScope,
  LibraryManagementScope,
  UtilityInternalCommandRequestMessage
} from "@deepwrite/contracts";
import type {
  UtilityInternalCommandAuthorizationContext,
  UtilityInternalCommandAuthorizationResult
} from "./supervisor";

export const AGENT_CORE_LONG_QUERY_COMMANDS = [
  "long.getWorkspaceIndex",
  "long.readDocument",
  "long.readAgentsMd",
  "long.search"
] as const satisfies readonly CommandEnvelope["type"][];

export const AGENT_CORE_MYSTERY_QUERY_COMMANDS = [
  "mystery.getWorkspaceIndex",
  "mystery.readDocument",
  "mystery.search",
  "mystery.previewOperations"
] as const satisfies readonly CommandEnvelope["type"][];

export const AGENT_CORE_QUERY_COMMANDS = [
  ...AGENT_CORE_LONG_QUERY_COMMANDS,
  ...AGENT_CORE_MYSTERY_QUERY_COMMANDS,
  "manualRevisions.list",
  "manualRevisions.read",
  "manualRevisions.readExperience",
  "core.local_edit_copy",
  "workGraphs.list",
  "workGraphs.read",
  "workGraphs.changedSources",
  "workGraphs.create",
  "workGraphs.applyPatch",
  "catalog.readWritingWorkspace",
  "catalog.queryMaterials",
  "catalog.queryLibraryManagement",
  "catalog.previewLibraryStructure",
  "catalog.readLibraryAgentLibrary",
  "agentTeams.listActive",
  "agentTeams.readActiveMembers",
  "agentTeams.previewActiveChange",
  "agentTeams.applyActiveChange",
  "dwPreset.agentList",
  "dwPreset.agentRead",
  "dwPreset.agentPreviewChange",
  "dwPreset.agentApplyChange",
  "longBookDecomposition.query",
  "longBookDecomposition.submitUnit",
  "longBookDecomposition.planTopic",
  "bookIdentity.submitRound",
  "officialAgent.issueSiteModelSession",
  "officialAgent.refreshSessionToken",
  "agent.official_agent_resolve_proxy"
] as const;

const LONG_QUERY_COMMAND_TYPES = new Set<string>(
  AGENT_CORE_LONG_QUERY_COMMANDS
);
const MYSTERY_QUERY_COMMAND_TYPES = new Set<string>(
  AGENT_CORE_MYSTERY_QUERY_COMMANDS
);

export interface MainInternalCommandActiveRun {
  sessionId: string;
  siteAgent?: {
    workId: string;
    publicModelId: string;
    scope: OfficialAgentCredentialScope;
  };
  localCopies?: { workId: string; paths: readonly string[] };
  /** Resources held by a creation/library run, for external write isolation. */
  externalResourceIds?: string[];
  /** Present only for a long-form run accepted from Main's session.prompt. */
  resourceId?: string;
  /** Present only for a mystery-workspace run accepted from Main's session.prompt. */
  mysteryResourceId?: string;
  /** Main->Agent transport request that created the accepted run. */
  promptRequestId?: string;
  accepted: boolean;
  bookIdentity?: BookIdentityRunRegistration;
  graphAutoApprove?: boolean;
  writingScope?: {
    bookId: string;
    bookType: "short" | "script" | "academic" | "wemedia";
  };
  materialScope?: MaterialReadScope;
  libraryManagementScope?: LibraryManagementScope & {
    domains: readonly LibraryAgentDomain[];
  };
  libraryAgentScope?: { domain: "material" | "skill" };
  teamManagementScope?: LibraryManagementScope;
  presetManagementScope?: LibraryManagementScope;
  decompositionJobId?: string;
  decompositionOutputVersion?: number;
  decompositionAttemptId?: string;
  decompositionUnitIds?: string[];
  decompositionPhase?: string;
}

function denied(
  code: string,
  message: string
): UtilityInternalCommandAuthorizationResult {
  return { authorized: false, code, message };
}

function authorizeScopedManagementCommand(
  message: UtilityInternalCommandRequestMessage,
  command: Extract<
    CommandEnvelope,
    {
      type:
        | "agentTeams.listActive"
        | "agentTeams.readActiveMembers"
        | "agentTeams.previewActiveChange"
        | "agentTeams.applyActiveChange"
        | "dwPreset.agentList"
        | "dwPreset.agentRead"
        | "dwPreset.agentPreviewChange"
        | "dwPreset.agentApplyChange";
    }
  >,
  activeRuns: ReadonlyMap<string, MainInternalCommandActiveRun>,
  scopeKey: "teamManagementScope" | "presetManagementScope",
  errorCode: string,
  errorMessage: string
): UtilityInternalCommandAuthorizationResult {
  const run = command.context.runId
    ? activeRuns.get(command.context.runId)
    : undefined;
  const scope = run?.[scopeKey];
  if (
    !run?.accepted ||
    !scope ||
    !run.promptRequestId ||
    message.parentRequestId !== run.promptRequestId ||
    command.context.sessionId !== run.sessionId ||
    command.context.resourceId !== scope.bookId ||
    command.payload.scope.bookId !== scope.bookId ||
    command.payload.scope.bookType !== scope.bookType
  ) {
    return denied(errorCode, errorMessage);
  }
  return true;
}

/**
 * Authorizes only query commands bound to a Main-accepted long-form run.
 * All compared identities originate from the validated session.prompt and
 * its acceptance chain; command context supplied by Agent is only evidence
 * to compare, never the source of authority.
 */
export function authorizeMainInternalCommand(
  context: UtilityInternalCommandAuthorizationContext,
  activeRuns: ReadonlyMap<string, MainInternalCommandActiveRun>
): UtilityInternalCommandAuthorizationResult {
  const { source, target, message } = context;
  if (source !== "agent" || message.worker !== "agent" || target !== "core") {
    return denied(
      "main.invalid_bridge_route",
      "Only Agent-to-Core internal commands are authorized."
    );
  }
  if (message.command.type === "officialAgent.issueSiteModelSession") {
    const { command } = message;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    const { scope, workId, publicModelId, dwSessionId } = command.payload;
    if (
      !run?.accepted ||
      !run.siteAgent ||
      !run.promptRequestId ||
      run.promptRequestId !== message.parentRequestId ||
      run.sessionId !== dwSessionId ||
      run.siteAgent.publicModelId !== publicModelId ||
      run.siteAgent.workId !== workId ||
      run.siteAgent.scope.credentialGeneration !== scope.credentialGeneration ||
      run.siteAgent.scope.tenantId !== scope.tenantId
    ) {
      return denied(
        "main.site_agent_not_authorized",
        "Site ticket is not bound to this run."
      );
    }
    return { authorized: true };
  }
  if (
    message.command.type === "officialAgent.refreshSessionToken" ||
    message.command.type === "agent.official_agent_resolve_proxy"
  ) {
    return { authorized: true };
  }
  if (
    message.command.type === "manualRevisions.list" ||
    message.command.type === "manualRevisions.read" ||
    message.command.type === "manualRevisions.readExperience"
  ) {
    const { command } = message;
    const { workspace, bookId } = command.payload;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    const matchesBook =
      workspace === "long"
        ? run?.resourceId === bookId
        : workspace === "mystery"
          ? run?.mysteryResourceId === bookId
          : run?.writingScope?.bookType === workspace &&
            run.writingScope.bookId === bookId;
    if (
      message.target !== "core" ||
      !run?.accepted ||
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.context.resourceId !== bookId ||
      !matchesBook
    )
      return denied(
        "main.manual_revision_not_authorized",
        "Revision reads require the accepted book, session and originating prompt."
      );
    return true;
  }
  if (message.command.type === "core.local_edit_copy") {
    const { command } = message;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    const workId = command.payload.workId;
    if (
      message.target !== "core" ||
      !run?.accepted ||
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.context.resourceId !== workId ||
      run.localCopies?.workId !== workId ||
      !run.localCopies.paths.includes(command.payload.path)
    )
      return denied("main.local_copy_not_authorized", "Unbound mapped copy.");
    return true;
  }
  if (
    message.command.type === "workGraphs.list" ||
    message.command.type === "workGraphs.read" ||
    message.command.type === "workGraphs.changedSources" ||
    message.command.type === "workGraphs.create" ||
    message.command.type === "workGraphs.applyPatch"
  ) {
    const { command } = message;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    const { book } = command.payload;
    const bound =
      book.projectType === "long"
        ? run?.resourceId === book.projectId
        : run?.writingScope?.bookType === book.projectType &&
          run.writingScope.bookId === book.projectId;
    const write =
      command.type === "workGraphs.create" ||
      command.type === "workGraphs.applyPatch";
    if (
      message.target !== "core" ||
      !run?.accepted ||
      !bound ||
      !run.promptRequestId ||
      run.promptRequestId !== message.parentRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.context.resourceId !== book.projectId ||
      (write && !run.graphAutoApprove)
    )
      return denied(
        "main.work_graph_not_authorized",
        "Graph access requires the accepted work, session and approval mode."
      );
    return true;
  }
  if (message.command.type === "catalog.readWritingWorkspace") {
    const command = message.command;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    const scope = run?.writingScope;
    if (
      message.target !== "core" ||
      !run?.accepted ||
      !scope ||
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.context.resourceId !== scope.bookId ||
      command.payload.bookId !== scope.bookId ||
      command.payload.bookType !== scope.bookType
    )
      return denied(
        "main.writing_read_not_authorized",
        "Writing reads require the accepted work, session and originating prompt."
      );
    return true;
  }
  if (
    message.command.type === "agentTeams.listActive" ||
    message.command.type === "agentTeams.readActiveMembers" ||
    message.command.type === "agentTeams.previewActiveChange" ||
    message.command.type === "agentTeams.applyActiveChange"
  ) {
    return authorizeScopedManagementCommand(
      message,
      message.command,
      activeRuns,
      "teamManagementScope",
      "main.team_management_not_authorized",
      "团队管理必须属于 Main 接受的当前作品与运行。"
    );
  }
  if (
    message.command.type === "dwPreset.agentList" ||
    message.command.type === "dwPreset.agentRead" ||
    message.command.type === "dwPreset.agentPreviewChange" ||
    message.command.type === "dwPreset.agentApplyChange"
  ) {
    return authorizeScopedManagementCommand(
      message,
      message.command,
      activeRuns,
      "presetManagementScope",
      "main.preset_management_not_authorized",
      "预设管理必须属于 Main 接受的当前作品与运行。"
    );
  }
  if (message.command.type === "bookIdentity.submitRound") {
    const command = message.command;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    const identity = run?.bookIdentity;
    if (
      !run?.accepted ||
      !identity ||
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.context.resourceId !== chatAssistantProjectKey(identity.book) ||
      chatAssistantProjectKey(command.payload.book) !==
        chatAssistantProjectKey(identity.book) ||
      command.payload.roundId !== identity.roundId ||
      command.payload.field !== identity.field ||
      command.payload.candidates.length !== identity.candidateCount ||
      identity.submitted ||
      identity.submitting
    )
      return denied(
        "main.book_identity_not_authorized",
        "设计提交必须属于 Main 接受的作品、字段与轮次，且只能提交一次。"
      );
    return true;
  }
  if (
    message.command.type === "longBookDecomposition.query" ||
    message.command.type === "longBookDecomposition.submitUnit" ||
    message.command.type === "longBookDecomposition.planTopic"
  ) {
    const command = message.command;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    if (
      !run?.accepted ||
      !run.decompositionJobId ||
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.context.resourceId !== run.decompositionJobId ||
      command.payload.jobId !== run.decompositionJobId
    ) {
      return denied(
        "main.decomposition_not_authorized",
        "拆解查询和提交必须属于 Main 接受的当前任务工作包。"
      );
    }
    if (
      command.type === "longBookDecomposition.submitUnit" &&
      (command.payload.outputVersion !== run.decompositionOutputVersion ||
        command.payload.attemptId !== run.decompositionAttemptId ||
        !(
          run.decompositionUnitIds?.includes(command.payload.unitId) ||
          (["integrate", "review"].includes(run.decompositionPhase ?? "") &&
            new RegExp(`^topic:${run.decompositionAttemptId}:[1-5]$`, "u").test(
              command.payload.unitId
            ))
        ))
    ) {
      return denied(
        "main.decomposition_submission_out_of_scope",
        "拆解提交不能跨任务、输出版本、工作包或尝试。"
      );
    }
    if (
      command.type === "longBookDecomposition.planTopic" &&
      (command.payload.outputVersion !== run.decompositionOutputVersion ||
        command.payload.attemptId !== run.decompositionAttemptId ||
        !["integrate", "review"].includes(run.decompositionPhase ?? ""))
    )
      return denied(
        "main.decomposition_topic_out_of_scope",
        "专题登记不能跨工作包或阶段。"
      );
    return true;
  }
  if (
    message.command.type === "catalog.readLibraryAgentLibrary" ||
    message.command.type === "catalog.previewLibraryStructure"
  ) {
    const command = message.command;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    if (
      !run?.accepted ||
      !run.libraryAgentScope ||
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.payload.domain !== run.libraryAgentScope.domain
    ) {
      return denied(
        "main.library_agent_not_authorized",
        "Library queries require the accepted domain, session and prompt."
      );
    }
    return true;
  }
  if (message.command.type === "catalog.queryLibraryManagement") {
    const command = message.command;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    const scope = run?.libraryManagementScope;
    if (
      !run?.accepted ||
      !scope ||
      !command.payload.domain ||
      !scope.domains.includes(command.payload.domain) ||
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.context.resourceId !== scope.bookId ||
      command.payload.scope.bookId !== scope.bookId ||
      command.payload.scope.bookType !== scope.bookType
    ) {
      return denied(
        "main.library_management_not_authorized",
        "Library management queries require an enabled domain and the accepted work and prompt."
      );
    }
    return true;
  }
  if (
    message.target === "core" &&
    message.command.type === "catalog.queryMaterials"
  ) {
    const command = message.command;
    const run = command.context.runId
      ? activeRuns.get(command.context.runId)
      : undefined;
    const scope = run?.materialScope;
    const requested = command.payload.scope;
    if (
      !run?.accepted ||
      !scope ||
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId ||
      command.context.sessionId !== run.sessionId ||
      command.context.resourceId !== scope.bookId
    ) {
      return denied(
        "main.material_run_not_authorized",
        "Material queries require the active accepted run and its prompt context."
      );
    }
    if (
      requested.bookId !== scope.bookId ||
      requested.bookType !== scope.bookType ||
      requested.stageId !== scope.stageId ||
      requested.kinds.some((kind) => !scope.kinds.includes(kind))
    ) {
      return denied(
        "main.material_scope_mismatch",
        "Material queries cannot expand the accepted book, stage or kinds."
      );
    }
    return true;
  }
  if (
    message.target === "core" &&
    MYSTERY_QUERY_COMMAND_TYPES.has(message.command.type)
  ) {
    const command = message.command;
    if (
      command.type !== "mystery.getWorkspaceIndex" &&
      command.type !== "mystery.readDocument" &&
      command.type !== "mystery.search" &&
      command.type !== "mystery.previewOperations"
    ) {
      return denied(
        "main.command_not_mystery_query",
        "Only murder-mystery read and preview commands are authorized."
      );
    }
    const runId = command.context.runId;
    const sessionId = command.context.sessionId;
    const resourceId = command.context.resourceId;
    if (!runId || !sessionId || !resourceId) {
      return denied(
        "main.missing_command_context",
        "Mystery internal commands require sessionId, runId and resourceId."
      );
    }
    const run = activeRuns.get(runId);
    if (!run || !run.accepted) {
      return denied(
        "main.run_not_accepted",
        "The mystery agent run is not active and accepted."
      );
    }
    if (!run.mysteryResourceId) {
      return denied(
        "main.run_not_mystery",
        "The active run is not bound to a mystery workspace."
      );
    }
    if (run.sessionId !== sessionId) {
      return denied(
        "main.session_mismatch",
        "The internal command session does not match its active run."
      );
    }
    if (run.mysteryResourceId !== resourceId) {
      return denied(
        "main.resource_mismatch",
        "The internal command resource does not match its active run."
      );
    }
    if (command.payload.bookId !== resourceId) {
      return denied(
        "main.book_mismatch",
        "The internal command book does not match its bound resource."
      );
    }
    if (
      !run.promptRequestId ||
      message.parentRequestId !== run.promptRequestId
    ) {
      return denied(
        "main.parent_request_mismatch",
        "The internal command is not attached to the prompt that created its run."
      );
    }
    return true;
  }
  if (
    message.target !== "core" ||
    !LONG_QUERY_COMMAND_TYPES.has(message.command.type)
  ) {
    return denied(
      "main.command_not_long_query",
      "Only long-form query commands are authorized."
    );
  }

  const command = message.command;
  if (
    command.type !== "long.getWorkspaceIndex" &&
    command.type !== "long.readDocument" &&
    command.type !== "long.readAgentsMd" &&
    command.type !== "long.search"
  ) {
    return denied(
      "main.command_not_long_query",
      "Only long-form query commands are authorized."
    );
  }

  const runId = command.context.runId;
  const sessionId = command.context.sessionId;
  const resourceId = command.context.resourceId;
  if (!runId || !sessionId || !resourceId) {
    return denied(
      "main.missing_command_context",
      "Long-form internal commands require sessionId, runId and resourceId."
    );
  }

  const run = activeRuns.get(runId);
  if (!run || !run.accepted) {
    return denied(
      "main.run_not_accepted",
      "The long-form agent run is not active and accepted."
    );
  }
  if (!run.resourceId) {
    return denied(
      "main.run_not_long_form",
      "The active run is not bound to a long-form resource."
    );
  }
  if (run.sessionId !== sessionId) {
    return denied(
      "main.session_mismatch",
      "The internal command session does not match its active run."
    );
  }
  if (run.resourceId !== resourceId) {
    return denied(
      "main.resource_mismatch",
      "The internal command resource does not match its active run."
    );
  }
  if (command.payload.bookId !== resourceId) {
    return denied(
      "main.book_mismatch",
      "The internal command book does not match its bound resource."
    );
  }
  if (!run.promptRequestId || message.parentRequestId !== run.promptRequestId) {
    return denied(
      "main.parent_request_mismatch",
      "The internal command is not attached to the prompt that created its run."
    );
  }
  return true;
}
