import type { GeneralSettings } from "@deepwrite/contracts";
import {
  EXTERNAL_CONTROL_PROTOCOL_VERSION,
  GetAppStatusResultSchema,
  findExternalControlTool,
  type ExternalControlClient,
  type ExternalControlResourceChange,
  type ExternalControlToolDefinition,
  type ExternalAgentRunInput,
  type ExternalAnswerAgentQuestionInput,
  type ExternalOpenInAppInput,
  type ExternalRestartAppInput,
  type ExternalRestartAppResult,
  type ExternalRunAgentInput,
  type ExternalWindowRequest,
  type ExternalGetCatalogStructureInput,
  type ExternalManageCatalogStructureInput,
  type ExternalGetLongStructureInput,
  type ExternalPreviewLongStructureInput,
  type ExternalManageLongStructureInput,
  type ExternalRestoreLongStructureInput,
  type ExternalCreateCatalogItemInput,
  type ExternalCreateLongItemInput,
  type ExternalGetWorkContextInput,
  type ExternalUpdateWorkContextInput,
  type ExternalGetWorkBindingsInput,
  type ExternalUpdateWorkBindingsInput,
  type ExternalGetManualRevisionsInput,
  type ExternalWriteManualExperienceInput,
  type ExternalImportManualRevisionsInput,
  type ExternalDeleteManualRevisionsInput,
  type ExternalRunManualRevisionOptimizeInput,
  type ExternalGetLibraryInput,
  type ExternalGetWorkInput,
  type ExternalListAgentTeamsInput,
  type ExternalListLibrariesInput,
  type ExternalListWorksInput,
  type ExternalListPresetsInput,
  type ExternalManageAgentTeamInput,
  type ExternalManagePresetInput,
  type ExternalManageTeamPresetMemberInput,
  type ExternalPresetTestInput,
  type ExternalSavePresetInput,
  type ExternalManageDocumentInput,
  type ExternalManageEntryInput,
  type ExternalManageLibraryInput,
  type ExternalManageWorkInput,
  type ExternalReadDocumentInput,
  type ExternalReadEntryInput,
  type ExternalRestoreTrashItemInput,
  type ExternalSaveAgentTeamInput,
  type ExternalSearchTextInput,
  type ExternalWriteDocumentInput,
  type ExternalWriteEntryInput
} from "@deepwrite/contracts/external-control";
import type { CommandEnvelope, CommandResult } from "@deepwrite/contracts";
import type { CoreRequest } from "./core-client";
import { ExternalControlError } from "./errors";
import { queueExternalOperation } from "./operation-queue";
import { getLibrary, listLibraries, readEntry } from "./library-read-tools";
import { manageEntry, manageLibrary, writeEntry } from "./library-write-tools";
import type { MutationContext } from "./mutation-client";
import {
  answerAgentQuestion,
  getAgentRun,
  openInApp,
  restartApp,
  runAgent,
  stopAgentRun
} from "./run-tools";
import {
  listPresets,
  managePreset,
  presetTest,
  savePreset
} from "./preset-tools";
import { searchText } from "./search-text";
import {
  getCatalogStructure,
  manageCatalogStructure
} from "./catalog-structure-tools";
import {
  getLongStructure,
  previewLongStructure,
  manageLongStructure,
  restoreLongStructure
} from "./long-structure-tools";
import { longStructurePreviewsFor } from "./long-structure-previews";
import { createCatalogItem, createLongItem } from "./create-item-tools";
import {
  getWorkContext,
  updateWorkContext,
  getWorkBindings,
  updateWorkBindings
} from "./book-settings-tools";
import {
  deleteManualRevisions,
  getManualRevisions,
  importManualRevisions,
  runManualRevisionOptimize,
  writeManualExperience
} from "./manual-revision-tools";
import { manageDocument } from "./section-write-tools";
import { listAgentTeams } from "./team-read-tools";
import { manageTeamPresetMember } from "./team-preset-member-tools";
import { manageAgentTeam, saveAgentTeam } from "./team-write-tools";
import { listTrash, restoreTrashItem } from "./trash-tools";
import type { TrashStore } from "./trash-store";
import { getWork, listWorks, readDocument } from "./work-read-tools";
import { manageWork, writeDocument } from "./work-write-tools";

export interface ExternalControlAppState extends Pick<
  MutationContext,
  "agentTeams" | "syncBookPreset"
> {
  appVersion: string;
  platform: NodeJS.Platform;
  rendererReady(): boolean;
  ensureWindow?(): Promise<boolean>;
  requestRestart?(options: {
    force: boolean;
  }): Promise<ExternalRestartAppResult> | ExternalRestartAppResult;
  activeRunCount(): number;
  activeResourceIds?(): ReadonlySet<string>;
  generalSettings(): GeneralSettings;
  core: CoreRequest;
  /** The window's own command route; see MutationContext. */
  command(command: CommandEnvelope): Promise<CommandResult>;
  broadcastChange(change: ExternalControlResourceChange): void;
  windowRequest(request: ExternalWindowRequest): Promise<unknown>;
  dataDirectory(): string;
}

export interface ExternalControlCallScope {
  trash: TrashStore;
  client: ExternalControlClient;
  virtualDirectory?: boolean;
  directoryBookId?: string;
  remotePreviewOwner?: string;
  guard?: () => void;
  signal?: AbortSignal;
  beforeRestart?: () => Promise<void>;
  beforeDispatch?: () => Promise<void>;
}

function getAppStatus(state: ExternalControlAppState) {
  const settings = state.generalSettings();
  return GetAppStatusResultSchema.parse({
    appVersion: state.appVersion,
    protocolVersion: EXTERNAL_CONTROL_PROTOCOL_VERSION,
    platform: state.platform,
    rendererReady: state.rendererReady(),
    activeRunCount: state.activeRunCount(),
    permissionMode: settings.permissionMode
  });
}

function parseInput<T>(
  tool: ExternalControlToolDefinition,
  rawArguments: Record<string, unknown>
): T {
  const parsed = tool.inputSchema.safeParse(rawArguments);
  if (parsed.success) return parsed.data as T;
  const issue = parsed.error.issues[0];
  const field = issue?.path.join(".");
  throw new ExternalControlError(
    "external.invalid_input",
    `${tool.name} 的参数不正确${field ? `（${field}）` : ""}：${issue?.message ?? "格式无效"}`
  );
}

/** The allowlist: a tool without a case here cannot reach the app. */
export async function callExternalControlTool(
  state: ExternalControlAppState,
  name: string,
  rawArguments: Record<string, unknown>,
  scope: ExternalControlCallScope
): Promise<unknown> {
  const owner = state;
  const { guard, beforeRestart } = scope;
  if (guard) {
    guard();
    state = {
      ...owner,
      core: (...args) => {
        guard();
        return owner.core(...args);
      },
      command: (command) => {
        guard();
        return owner.command(command);
      },
      windowRequest: (request) => {
        guard();
        return owner.windowRequest(request);
      },
      ...(owner.ensureWindow && {
        ensureWindow: () => {
          guard();
          return owner.ensureWindow!();
        }
      }),
      ...(owner.requestRestart && {
        requestRestart: async (options: { force: boolean }) => {
          guard();
          await beforeRestart?.();
          guard();
          return owner.requestRestart!(options);
        }
      })
    };
  }
  const mutation: MutationContext = { ...state, ...scope };
  const tool = findExternalControlTool(name);
  if (!tool) {
    throw new ExternalControlError(
      "external.invalid_input",
      `未知工具 ${name}。请重新读取工具列表。`
    );
  }
  const input = <T>() => parseInput<T>(tool, rawArguments);
  const longPreviews = () =>
    longStructurePreviewsFor(owner).forClient(
      scope.remotePreviewOwner === undefined
        ? `local:${scope.client.name}`
        : `remote:${scope.remotePreviewOwner}`,
      state.dataDirectory()
    );
  // Resolve the book inside the operation queue. The caller cannot supply
  // the directory identity in the JSON arguments.
  async function directoryTeams(teamId?: string) {
    if (!scope.virtualDirectory) return;
    if (!scope.directoryBookId)
      throw new ExternalControlError(
        "external.invalid_input",
        "缺少映射书籍。"
      );
    const { effectiveTeamIds } = await getWorkBindings(mutation, {
      workId: scope.directoryBookId
    });
    if (teamId && !effectiveTeamIds.includes(teamId))
      throw new ExternalControlError(
        "external.invalid_input",
        "只能操作本书当前生效的团队。"
      );
    return effectiveTeamIds;
  }
  const dispatch = async (): Promise<unknown> => {
    guard?.();
    if (scope.beforeDispatch) {
      await scope.beforeDispatch();
      guard?.();
    }
    switch (tool.name) {
      case "get_app_status":
        input<Record<string, never>>();
        return getAppStatus(state);
      case "list_works":
        return listWorks(state.core, input<ExternalListWorksInput>());
      case "get_work":
        return getWork(state.core, input<ExternalGetWorkInput>());
      case "get_catalog_structure":
        return getCatalogStructure(
          mutation,
          input<ExternalGetCatalogStructureInput>()
        );
      case "manage_catalog_structure":
        return manageCatalogStructure(
          mutation,
          input<ExternalManageCatalogStructureInput>()
        );
      case "create_catalog_item":
        return createCatalogItem(
          mutation,
          input<ExternalCreateCatalogItemInput>()
        );
      case "get_long_structure":
        return getLongStructure(
          mutation,
          input<ExternalGetLongStructureInput>()
        );
      case "preview_long_structure":
        return previewLongStructure(
          mutation,
          input<ExternalPreviewLongStructureInput>(),
          longPreviews()
        );
      case "manage_long_structure":
        return manageLongStructure(
          mutation,
          input<ExternalManageLongStructureInput>(),
          longPreviews()
        );
      case "restore_long_structure":
        return restoreLongStructure(
          mutation,
          input<ExternalRestoreLongStructureInput>()
        );
      case "create_long_item":
        return createLongItem(mutation, input<ExternalCreateLongItemInput>());
      case "get_work_context":
        return getWorkContext(mutation, input<ExternalGetWorkContextInput>());
      case "update_work_context":
        return updateWorkContext(
          mutation,
          input<ExternalUpdateWorkContextInput>()
        );
      case "get_work_bindings":
        return getWorkBindings(mutation, input<ExternalGetWorkBindingsInput>());
      case "update_work_bindings":
        return updateWorkBindings(
          mutation,
          input<ExternalUpdateWorkBindingsInput>()
        );
      case "read_document":
        return readDocument(state.core, input<ExternalReadDocumentInput>());
      case "search_text":
        return searchText(state.core, input<ExternalSearchTextInput>());
      case "list_libraries":
        return listLibraries(state.core, input<ExternalListLibrariesInput>());
      case "get_library":
        return getLibrary(state.core, input<ExternalGetLibraryInput>());
      case "read_entry":
        return readEntry(state.core, input<ExternalReadEntryInput>());
      case "list_agent_teams": {
        const request = input<ExternalListAgentTeamsInput>();
        const ids = await directoryTeams(request.teamId);
        const snapshot = await state.agentTeams();
        return listAgentTeams(
          ids
            ? {
                ...snapshot,
                teams: snapshot.teams.filter((team) => ids.includes(team.id))
              }
            : snapshot,
          request
        );
      }
      case "write_document":
        return writeDocument(mutation, input<ExternalWriteDocumentInput>());
      case "manage_document":
        return manageDocument(mutation, input<ExternalManageDocumentInput>());
      case "manage_work":
        return manageWork(mutation, input<ExternalManageWorkInput>());
      case "write_entry":
        return writeEntry(mutation, input<ExternalWriteEntryInput>());
      case "manage_entry":
        return manageEntry(mutation, input<ExternalManageEntryInput>());
      case "manage_library":
        return manageLibrary(mutation, input<ExternalManageLibraryInput>());
      case "save_agent_team": {
        const request = input<ExternalSaveAgentTeamInput>();
        await directoryTeams(request.teamId);
        return saveAgentTeam(mutation, request);
      }
      case "manage_agent_team":
        return manageAgentTeam(mutation, input<ExternalManageAgentTeamInput>());
      case "manage_team_preset_member": {
        const request = input<ExternalManageTeamPresetMemberInput>();
        await directoryTeams(request.teamId);
        return manageTeamPresetMember(mutation, request);
      }
      case "list_presets":
        return listPresets(mutation, input<ExternalListPresetsInput>());
      case "save_preset":
        return savePreset(mutation, input<ExternalSavePresetInput>());
      case "manage_preset":
        return managePreset(mutation, input<ExternalManagePresetInput>());
      case "preset_test":
        return presetTest(mutation, input<ExternalPresetTestInput>());
      case "open_in_app":
        return openInApp(mutation, input<ExternalOpenInAppInput>());
      case "run_agent": {
        const runInput = input<ExternalRunAgentInput>();
        return runAgent(mutation, runInput, runInput.externalAgent);
      }
      case "get_agent_run":
        return getAgentRun(mutation, input<ExternalAgentRunInput>());
      case "answer_agent_question":
        return answerAgentQuestion(
          mutation,
          input<ExternalAnswerAgentQuestionInput>()
        );
      case "stop_agent_run":
        return stopAgentRun(mutation, input<ExternalAgentRunInput>());
      case "restart_app":
        return restartApp(state, input<ExternalRestartAppInput>());
      case "get_manual_revisions":
        return getManualRevisions(
          state.core,
          input<ExternalGetManualRevisionsInput>()
        );
      case "write_manual_experience":
        return writeManualExperience(
          mutation,
          input<ExternalWriteManualExperienceInput>()
        );
      case "import_manual_revisions":
        return importManualRevisions(
          mutation,
          input<ExternalImportManualRevisionsInput>()
        );
      case "delete_manual_revisions":
        return deleteManualRevisions(
          mutation,
          input<ExternalDeleteManualRevisionsInput>()
        );
      case "run_manual_revision_optimize":
        return runManualRevisionOptimize(
          mutation,
          input<ExternalRunManualRevisionOptimizeInput>()
        );
      case "list_trash":
        input<Record<string, never>>();
        return listTrash(mutation);
      case "restore_trash_item":
        return restoreTrashItem(
          mutation,
          input<ExternalRestoreTrashItemInput>()
        );
      default:
        throw new ExternalControlError(
          "external.invalid_input",
          `工具 ${name} 尚未开放。`
        );
    }
  };
  const concurrent =
    tool.annotations.readOnlyHint ||
    ["answer_agent_question", "stop_agent_run"].includes(tool.name) ||
    (tool.name === "preset_test" && rawArguments.action !== "start") ||
    (tool.name === "restart_app" && rawArguments.force === true);
  return concurrent
    ? dispatch()
    : queueExternalOperation(owner, dispatch, scope.signal);
}
