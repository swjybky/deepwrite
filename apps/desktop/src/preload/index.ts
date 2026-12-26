import { virtualDirectory } from "./virtual-directory-api";
import { manualRevisions } from "./manual-revisions-api";
import { workGraphs } from "./work-graphs-api";
import { bookImages } from "./book-images-api";
import {
  reorderLibrary,
  createUnboundEntry,
  previewLibraryStructure,
  applyLibraryStructure
} from "./library-organization-api";
import { bookTemplates, createBookFromTemplate } from "./book-templates-api";
import { externalControl } from "./external-control-api";
import { desktopEvents } from "./desktop-events-api";
import { voice } from "./voice-api";
import { imageModels } from "./image-models-api";
import { webSearch } from "./web-search-api";
import { bookIdentity } from "./book-identity-api";
import { dwPreset } from "./dw-preset-api";
import { longMaterialPack } from "./long-material-pack-api";
import { libraryPackage } from "./library-package-api";
import { localBackup } from "./local-backup-api";
import { bookShare } from "./book-share-api";
import { antigravity } from "./antigravity-api";
import { officialAgent } from "./official-agent-api";
import { mystery } from "./mystery-api";
import { storageSettings } from "./storage-settings-api";
import { versions } from "./document-versions-api";
import { textContextMenu } from "./text-context-menu-api";
import { analysisApis } from "./analysis-apis";
import { conversationExport } from "./conversation-export-api";
import { cloudBackup } from "./cloud-backup-api";
import { deviceSync } from "./device-sync-api";
import { conversationPersistence } from "./conversation-persistence-api";
import {
  listAgentTeams,
  createAgentTeam,
  renameAgentTeam,
  deleteAgentTeam,
  duplicateAgentTeam,
  setAgentTeamEnabled,
  setAgentTeamBookBinding,
  saveAgentTeams,
  downloadAgentTeam,
  installAgentTeam,
  saveBuiltinSubagents
} from "./agent-teams-api";
import { contextBridge, ipcRenderer } from "electron";
import type {
  WeMediaAgentId,
  AcademicAgentId,
  WeMediaAgentSettings,
  AcademicAgentSettings,
  WeMediaAgentSettingsInput,
  AcademicAgentSettingsInput,
  WeMediaBook,
  AcademicBook,
  AppAlertSnapshot,
  Book,
  CatalogDraftRecovery,
  CatalogDraftSection,
  CatalogIndexSnapshot,
  CatalogLibrary,
  CatalogLibraryEntry,
  CatalogLibraryGroup,
  CatalogOpenProjectResult,
  CatalogProjectDomain,
  CatalogReadDocumentInput,
  CatalogReadDocumentResult,
  CatalogSnapshot,
  CreateWeMediaBookInput,
  CreateAcademicBookInput,
  CreateAcademicReferenceCardInput,
  CreateAcademicReferenceCardResult,
  CreateDraftSectionInput,
  CreateDraftSectionsInput,
  CreateDraftSectionsResult,
  CreateLibraryEntryInput,
  CreateLibraryGroupInput,
  CreateLibraryInput,
  CreateScriptBookInput,
  CreateShortBookInput,
  CreativeBook,
  DeepWriteApi,
  DeleteAcademicReferenceCardInput,
  DeleteAcademicReferenceCardResult,
  DeleteBookResult,
  DeleteCatalogProjectInput,
  DeleteCatalogProjectResult,
  DeleteDraftSectionInput,
  DeleteDraftSectionResult,
  DuplicateCatalogProjectInput,
  DuplicateCatalogProjectResult,
  ExportAcademicManuscriptInput,
  ExportAcademicManuscriptResult,
  ExportLongManuscriptInput,
  ExportLongManuscriptResult,
  ExportShortManuscriptInput,
  ExportShortManuscriptResult,
  ExternalLibrarySelectionResult,
  ExternalLibrarySourceKind,
  GeneralSettings,
  GeneralSettingsSnapshot,
  ImportLibraryEntriesInput,
  ImportLibraryEntriesResult,
  LibraryAgentDomain,
  LibraryAgentSettings,
  LibraryAgentSettingsInput,
  LongAgentId,
  LongAgentSettings,
  LongAgentSettingsInput,
  MoveDraftSectionInput,
  MoveDraftSectionResult,
  MoveLibraryEntryInput,
  MoveLibraryEntryResult,
  MutateWeMediaStagesInput,
  MutateAcademicFrameworkInput,
  MutateAcademicManuscriptInput,
  MutateAcademicManuscriptResult,
  MutateCharacterStructureInput,
  MutatePlotStructureInput,
  ReadWritingContextInput,
  ReadWritingContextResult,
  RemoveLibraryEntryInput,
  RemoveLibraryEntryResult,
  SaveDocumentInput,
  SaveDocumentResult,
  SaveLibraryEntryInput,
  ScriptBook,
  ScriptWorkspaceAgentId,
  ScriptWorkspaceAgentSettings,
  ScriptWorkspaceAgentSettingsInput,
  ShortBook,
  ShortWorkspaceAgentId,
  ShortWorkspaceAgentSettings,
  ShortWorkspaceAgentSettingsInput,
  SystemHealthPayload,
  UnregisterCatalogProjectInput,
  UnregisterCatalogProjectResult,
  UpdateAcademicReferenceCardInput,
  UpdateAcademicReferenceCardResult,
  UpdateBookInput,
  UpdateLibraryGroupInput,
  UpdateLibraryInput,
  UpdateState,
  WorkspaceAgentSettings,
  WorkspaceAgentSettingsInput,
  WorkspaceDirectorySettings,
  WorkspaceType,
  WriteWritingContextInput,
  WriteWritingContextResult
} from "@deepwrite/contracts";
import {
  APP_ALERT_ACKNOWLEDGE_DESKTOP_CHANNEL,
  APP_ALERT_GET_CHANNEL,
  UPDATE_CHECK_CHANNEL,
  UPDATE_DOWNLOAD_CHANNEL,
  UPDATE_GET_STATE_CHANNEL,
  UPDATE_INSTALL_CHANNEL,
  UPDATE_STATE_EVENT_CHANNEL
} from "@deepwrite/contracts/preload";
import { callCommand, callVoidCommand } from "./command";
import { appearance } from "./appearance-api";
import { long } from "./long-api";
import {
  abort,
  models as sessionModels,
  prompt,
  queryModelUsage,
  submitUserInput
} from "./session-models-api";
import { steer } from "./session-steer-api";
import { marketplace } from "./marketplace-api";
import { agentTeamMarketplace } from "./agent-team-marketplace-api";
import { plaza } from "./plaza-api";
import { feedback } from "./feedback-api";
import { rankRadar } from "./rank-radar-api";

function getHealth(): Promise<SystemHealthPayload> {
  return callCommand<SystemHealthPayload>("system.health");
}

function getUpdateState(): Promise<UpdateState> {
  return ipcRenderer.invoke(UPDATE_GET_STATE_CHANNEL) as Promise<UpdateState>;
}

function checkForUpdates(): Promise<UpdateState> {
  return ipcRenderer.invoke(UPDATE_CHECK_CHANNEL) as Promise<UpdateState>;
}

function downloadUpdate(): Promise<UpdateState> {
  return ipcRenderer.invoke(UPDATE_DOWNLOAD_CHANNEL) as Promise<UpdateState>;
}

async function installUpdate(): Promise<void> {
  await ipcRenderer.invoke(UPDATE_INSTALL_CHANNEL);
}

function getAppAlerts(): Promise<AppAlertSnapshot> {
  return ipcRenderer.invoke(APP_ALERT_GET_CHANNEL) as Promise<AppAlertSnapshot>;
}

async function acknowledgeDesktopAlert(revision: string): Promise<void> {
  await ipcRenderer.invoke(APP_ALERT_ACKNOWLEDGE_DESKTOP_CHANNEL, revision);
}

function getCatalogSnapshot(): Promise<CatalogSnapshot> {
  return callCommand<CatalogSnapshot>("catalog.snapshot");
}

function getCatalogIndex(): Promise<CatalogIndexSnapshot> {
  return callCommand<CatalogIndexSnapshot>("catalog.index");
}

function readCatalogDocument(
  input: CatalogReadDocumentInput
): Promise<CatalogReadDocumentResult> {
  return callCommand<CatalogReadDocumentResult>("catalog.readDocument", input);
}

function readWritingContext(
  input: ReadWritingContextInput
): Promise<ReadWritingContextResult> {
  return callCommand<ReadWritingContextResult>(
    "catalog.readWritingContext",
    input,
    { resourceId: input.bookId }
  );
}

function writeWritingContext(
  input: WriteWritingContextInput
): Promise<WriteWritingContextResult> {
  return callCommand<WriteWritingContextResult>(
    "catalog.writeWritingContext",
    input,
    { resourceId: input.bookId }
  );
}

function loadDraftRecovery(): Promise<CatalogDraftRecovery> {
  return callCommand<CatalogDraftRecovery>("catalog.loadDraftRecovery");
}

function saveDraftRecovery(
  drafts: CatalogDraftRecovery,
  options?: { incremental?: boolean; removedIds?: readonly string[] }
): Promise<void> {
  return callVoidCommand("catalog.saveDraftRecovery", {
    drafts,
    ...(options?.incremental ? { incremental: true } : {}),
    ...(options?.removedIds?.length
      ? { removedIds: [...options.removedIds] }
      : {})
  });
}

function createShortBook(
  input: CreateShortBookInput
): Promise<ShortBook | null> {
  return callCommand<ShortBook | null>("catalog.createShortBook", input);
}

function createScriptBook(
  input: CreateScriptBookInput
): Promise<ScriptBook | null> {
  return callCommand<ScriptBook | null>("catalog.createScriptBook", input);
}

function createWeMediaBook(
  input: CreateWeMediaBookInput
): Promise<WeMediaBook | null> {
  return callCommand<WeMediaBook | null>("catalog.createWeMediaBook", input);
}
function createAcademicBook(
  input: CreateAcademicBookInput
): Promise<AcademicBook | null> {
  return callCommand<AcademicBook | null>("catalog.createAcademicBook", input);
}

function createLibrary(
  input: CreateLibraryInput
): Promise<CatalogLibrary | null> {
  return callCommand<CatalogLibrary | null>("catalog.createLibrary", input);
}

function createLibraryGroup(
  input: CreateLibraryGroupInput
): Promise<CatalogLibraryGroup | null> {
  return callCommand<CatalogLibraryGroup | null>(
    "catalog.createLibraryGroup",
    input
  );
}

function openProject(
  domain: CatalogProjectDomain
): Promise<CatalogOpenProjectResult | null> {
  return callCommand<CatalogOpenProjectResult | null>("catalog.openProject", {
    domain
  });
}

function updateBook(input: UpdateBookInput): Promise<Book> {
  return callCommand<Book>("catalog.updateBook", input, {
    resourceId: input.bookId
  });
}

function mutatePlotStructure(
  input: MutatePlotStructureInput
): Promise<CreativeBook> {
  return callCommand<CreativeBook>("catalog.mutatePlotStructure", input, {
    resourceId: input.bookId
  });
}

function mutateCharacterStructure(
  input: MutateCharacterStructureInput
): Promise<CreativeBook> {
  return callCommand<CreativeBook>("catalog.mutateCharacterStructure", input, {
    resourceId: input.bookId
  });
}

function mutateWeMediaStages(
  input: MutateWeMediaStagesInput
): Promise<WeMediaBook> {
  return callCommand<WeMediaBook>("catalog.mutateWeMediaStages", input, {
    resourceId: input.bookId
  });
}
function mutateAcademicFramework(
  input: MutateAcademicFrameworkInput
): Promise<AcademicBook> {
  return callCommand<AcademicBook>("catalog.mutateAcademicFramework", input, {
    resourceId: input.bookId
  });
}

function createAcademicReferenceCard(
  input: CreateAcademicReferenceCardInput
): Promise<CreateAcademicReferenceCardResult> {
  return callCommand<CreateAcademicReferenceCardResult>(
    "catalog.createAcademicReferenceCard",
    input,
    { resourceId: input.bookId }
  );
}

function updateAcademicReferenceCard(
  input: UpdateAcademicReferenceCardInput
): Promise<UpdateAcademicReferenceCardResult> {
  return callCommand<UpdateAcademicReferenceCardResult>(
    "catalog.updateAcademicReferenceCard",
    input,
    { resourceId: input.bookId }
  );
}

function deleteAcademicReferenceCard(
  input: DeleteAcademicReferenceCardInput
): Promise<DeleteAcademicReferenceCardResult> {
  return callCommand<DeleteAcademicReferenceCardResult>(
    "catalog.deleteAcademicReferenceCard",
    input,
    { resourceId: input.bookId }
  );
}

function mutateAcademicManuscript(
  input: MutateAcademicManuscriptInput
): Promise<MutateAcademicManuscriptResult> {
  return callCommand<MutateAcademicManuscriptResult>(
    "catalog.mutateAcademicManuscript",
    input,
    { resourceId: input.bookId }
  );
}

function updateLibraryGroup(
  input: UpdateLibraryGroupInput
): Promise<CatalogLibraryGroup> {
  return callCommand<CatalogLibraryGroup>("catalog.updateLibraryGroup", input, {
    resourceId: input.groupId
  });
}

function deleteBook(bookId: string): Promise<DeleteBookResult> {
  return callCommand<DeleteBookResult>(
    "catalog.deleteBook",
    { bookId },
    { resourceId: bookId }
  );
}

function saveDocument(input: SaveDocumentInput): Promise<SaveDocumentResult> {
  return callCommand<SaveDocumentResult>("catalog.saveDocument", input, {
    resourceId: input.bookId
  });
}

function createDraftSection(
  input: CreateDraftSectionInput
): Promise<CatalogDraftSection> {
  return callCommand<CatalogDraftSection>("catalog.createDraftSection", input, {
    resourceId: input.bookId
  });
}

function createDraftSections(
  input: CreateDraftSectionsInput
): Promise<CreateDraftSectionsResult> {
  return callCommand<CreateDraftSectionsResult>(
    "catalog.createDraftSections",
    input,
    { resourceId: input.bookId }
  );
}

function deleteDraftSection(
  input: DeleteDraftSectionInput
): Promise<DeleteDraftSectionResult> {
  return callCommand<DeleteDraftSectionResult>(
    "catalog.deleteDraftSection",
    input,
    { resourceId: input.bookId }
  );
}

function moveDraftSection(
  input: MoveDraftSectionInput
): Promise<MoveDraftSectionResult> {
  return callCommand<MoveDraftSectionResult>(
    "catalog.moveDraftSection",
    input,
    { resourceId: input.bookId }
  );
}

function saveLibraryEntry(
  input: SaveLibraryEntryInput
): Promise<CatalogLibraryEntry> {
  return callCommand<CatalogLibraryEntry>("catalog.saveLibraryEntry", input, {
    resourceId: input.libraryId
  });
}

function createLibraryEntry(
  input: CreateLibraryEntryInput
): Promise<CatalogLibraryEntry> {
  return callCommand<CatalogLibraryEntry>("catalog.createLibraryEntry", input, {
    resourceId: input.libraryId
  });
}

function chooseExternalLibraryEntries(
  sourceKind: ExternalLibrarySourceKind
): Promise<ExternalLibrarySelectionResult | null> {
  return callCommand<ExternalLibrarySelectionResult | null>(
    "catalog.chooseExternalLibraryEntries",
    { sourceKind }
  );
}

function importLibraryEntries(
  input: ImportLibraryEntriesInput
): Promise<ImportLibraryEntriesResult> {
  return callCommand<ImportLibraryEntriesResult>(
    "catalog.importLibraryEntries",
    input,
    { resourceId: input.libraryId }
  );
}

function updateLibrary(input: UpdateLibraryInput): Promise<CatalogLibrary> {
  return callCommand<CatalogLibrary>("catalog.updateLibrary", input, {
    resourceId: input.libraryId
  });
}

function removeLibraryEntry(
  input: RemoveLibraryEntryInput
): Promise<RemoveLibraryEntryResult> {
  return callCommand<RemoveLibraryEntryResult>(
    "catalog.removeLibraryEntry",
    input,
    { resourceId: input.libraryId }
  );
}

function moveLibraryEntry(
  input: MoveLibraryEntryInput
): Promise<MoveLibraryEntryResult> {
  return callCommand<MoveLibraryEntryResult>(
    "catalog.moveLibraryEntry",
    input,
    { resourceId: input.targetLibraryId }
  );
}

function unregisterProject(
  input: UnregisterCatalogProjectInput
): Promise<UnregisterCatalogProjectResult> {
  return callCommand<UnregisterCatalogProjectResult>(
    "catalog.unregisterProject",
    input,
    { resourceId: input.projectId }
  );
}

function deleteProject(
  input: DeleteCatalogProjectInput
): Promise<DeleteCatalogProjectResult> {
  return callCommand<DeleteCatalogProjectResult>(
    "catalog.deleteProject",
    input,
    { resourceId: input.projectId }
  );
}

function duplicateProject(
  input: DuplicateCatalogProjectInput
): Promise<DuplicateCatalogProjectResult | null> {
  return callCommand<DuplicateCatalogProjectResult | null>(
    "catalog.duplicateProject",
    input,
    { resourceId: input.projectId }
  );
}

function listWorkspaceAgents(
  workspaceType: "short"
): Promise<ShortWorkspaceAgentSettings>;
function listWorkspaceAgents(
  workspaceType: "script"
): Promise<ScriptWorkspaceAgentSettings>;
function listWorkspaceAgents(
  workspaceType: WorkspaceType
): Promise<WorkspaceAgentSettings>;
function listWorkspaceAgents(
  workspaceType: WorkspaceType
): Promise<WorkspaceAgentSettings> {
  return callCommand<WorkspaceAgentSettings>("workspaceAgents.list", {
    workspaceType
  });
}

function listLongAgents(): Promise<LongAgentSettings> {
  return callCommand<LongAgentSettings>("longAgents.list");
}

function saveLongAgents(
  settings: LongAgentSettingsInput
): Promise<LongAgentSettings> {
  return callCommand<LongAgentSettings>("longAgents.save", settings);
}

function resetLongAgents(rawAgentId?: LongAgentId): Promise<LongAgentSettings> {
  return callCommand<LongAgentSettings>(
    "longAgents.reset",
    rawAgentId ? { agentId: rawAgentId } : {}
  );
}

function listWeMediaAgents(): Promise<WeMediaAgentSettings> {
  return callCommand<WeMediaAgentSettings>("wemediaAgents.list");
}
function listAcademicAgents(): Promise<AcademicAgentSettings> {
  return callCommand<AcademicAgentSettings>("academicAgents.list");
}

function saveWeMediaAgents(
  settings: WeMediaAgentSettingsInput
): Promise<WeMediaAgentSettings> {
  return callCommand<WeMediaAgentSettings>("wemediaAgents.save", settings);
}
function saveAcademicAgents(
  settings: AcademicAgentSettingsInput
): Promise<AcademicAgentSettings> {
  return callCommand<AcademicAgentSettings>("academicAgents.save", settings);
}

function resetWeMediaAgents(
  rawAgentId?: WeMediaAgentId
): Promise<WeMediaAgentSettings> {
  return callCommand<WeMediaAgentSettings>(
    "wemediaAgents.reset",
    rawAgentId ? { agentId: rawAgentId } : {}
  );
}
function resetAcademicAgents(
  rawAgentId?: AcademicAgentId
): Promise<AcademicAgentSettings> {
  return callCommand<AcademicAgentSettings>(
    "academicAgents.reset",
    rawAgentId ? { agentId: rawAgentId } : {}
  );
}

function saveWorkspaceAgents(
  settings: ShortWorkspaceAgentSettingsInput
): Promise<ShortWorkspaceAgentSettings>;
function saveWorkspaceAgents(
  settings: ScriptWorkspaceAgentSettingsInput
): Promise<ScriptWorkspaceAgentSettings>;
function saveWorkspaceAgents(
  settings: WorkspaceAgentSettingsInput
): Promise<WorkspaceAgentSettings>;
function saveWorkspaceAgents(
  settings: WorkspaceAgentSettingsInput
): Promise<WorkspaceAgentSettings> {
  return callCommand<WorkspaceAgentSettings>("workspaceAgents.save", settings);
}

function resetWorkspaceAgents(
  workspaceType: "short",
  rawAgentId?: ShortWorkspaceAgentId
): Promise<ShortWorkspaceAgentSettings>;
function resetWorkspaceAgents(
  workspaceType: "script",
  rawAgentId?: ScriptWorkspaceAgentId
): Promise<ScriptWorkspaceAgentSettings>;
function resetWorkspaceAgents(
  workspaceType: WorkspaceType,
  rawAgentId?: ShortWorkspaceAgentId | ScriptWorkspaceAgentId
): Promise<WorkspaceAgentSettings>;
function resetWorkspaceAgents(
  workspaceType: WorkspaceType,
  rawAgentId?: ShortWorkspaceAgentId | ScriptWorkspaceAgentId
): Promise<WorkspaceAgentSettings> {
  return callCommand<WorkspaceAgentSettings>("workspaceAgents.reset", {
    workspaceType,
    ...(rawAgentId ? { agentId: rawAgentId } : {})
  });
}

function listLibraryAgents(): Promise<LibraryAgentSettings> {
  return callCommand<LibraryAgentSettings>("libraryAgents.list");
}

function saveLibraryAgents(
  settings: LibraryAgentSettingsInput
): Promise<LibraryAgentSettings> {
  return callCommand<LibraryAgentSettings>("libraryAgents.save", settings);
}

function resetLibraryAgents(
  rawDomain?: LibraryAgentDomain
): Promise<LibraryAgentSettings> {
  return callCommand<LibraryAgentSettings>(
    "libraryAgents.reset",
    rawDomain ? { domain: rawDomain } : {}
  );
}

function listWorkspaceDirectory(): Promise<WorkspaceDirectorySettings> {
  return callCommand<WorkspaceDirectorySettings>("workspaceDirectory.list");
}

function chooseWorkspaceDirectory(): Promise<WorkspaceDirectorySettings | null> {
  return callCommand<WorkspaceDirectorySettings | null>(
    "workspaceDirectory.choose"
  );
}

function listGeneralSettings(): Promise<GeneralSettingsSnapshot> {
  return callCommand<GeneralSettingsSnapshot>("generalSettings.list");
}

function saveGeneralSettings(
  settings: GeneralSettings
): Promise<GeneralSettingsSnapshot> {
  return callCommand<GeneralSettingsSnapshot>("generalSettings.save", settings);
}

function openNotificationSettings(): Promise<void> {
  return callVoidCommand("generalSettings.openNotificationSettings");
}

function exportAcademicManuscript(
  input: ExportAcademicManuscriptInput
): Promise<ExportAcademicManuscriptResult> {
  return callCommand<ExportAcademicManuscriptResult>(
    "manuscript.exportAcademic",
    input
  );
}

function exportShortManuscript(
  input: ExportShortManuscriptInput
): Promise<ExportShortManuscriptResult> {
  return callCommand<ExportShortManuscriptResult>(
    "manuscript.exportShort",
    input
  );
}

function exportLongManuscript(
  input: ExportLongManuscriptInput
): Promise<ExportLongManuscriptResult> {
  return callCommand<ExportLongManuscriptResult>(
    "manuscript.exportLong",
    input
  );
}

const api: DeepWriteApi = {
  externalControl,
  virtualDirectory,
  imageModels,
  webSearch,
  dwPreset,
  bookIdentity,
  bookImages,
  workGraphs,
  longMaterialPack,
  libraryPackage,
  storageSettings,
  versions,
  manualRevisions,
  voice,
  textContextMenu,
  system: {
    health: getHealth
  },
  conversationPersistence,
  conversationExport,
  updates: {
    getState: getUpdateState,
    check: checkForUpdates,
    download: downloadUpdate,
    install: installUpdate,
    subscribe(listener: (state: UpdateState) => void): () => void {
      const handler = (
        _event: Electron.IpcRendererEvent,
        rawState: unknown
      ): void => {
        if (!rawState || typeof rawState !== "object") {
          console.warn("DeepWrite discarded an invalid update state event.");
          return;
        }
        listener(rawState as UpdateState);
      };
      ipcRenderer.on(UPDATE_STATE_EVENT_CHANNEL, handler);
      return () =>
        ipcRenderer.removeListener(UPDATE_STATE_EVENT_CHANNEL, handler);
    }
  },
  appAlerts: {
    get: getAppAlerts,
    acknowledgeDesktop: acknowledgeDesktopAlert
  },
  marketplace,
  agentTeamMarketplace,
  plaza,
  feedback,
  rankRadar,

  deviceSync,
  cloudBackup,
  bookTemplates,
  catalog: {
    previewLibraryStructure,
    applyLibraryStructure,
    createUnboundEntry,
    reorderLibrary,
    createBookFromTemplate,
    index: getCatalogIndex,
    readDocument: readCatalogDocument,
    readWeMediaWorkspace: (input) =>
      callCommand("catalog.readWeMediaWorkspace", input, {
        resourceId: input.bookId
      }),
    readWritingContext,
    writeWritingContext,
    snapshot: getCatalogSnapshot,
    loadDraftRecovery,
    saveDraftRecovery,
    createShortBook,
    createScriptBook,
    createWeMediaBook,
    createWeMediaBookAtPath: (input) =>
      callCommand<WeMediaBook | null>("catalog.createWeMediaBookAtPath", input),
    createAcademicBook,
    createLibrary,
    updateLibrary,
    createLibraryGroup,
    openProject,
    updateBook,
    mutateCharacterStructure,
    mutatePlotStructure,
    mutateWeMediaStages,
    mutateAcademicFramework,
    createAcademicReferenceCard,
    updateAcademicReferenceCard,
    deleteAcademicReferenceCard,
    mutateAcademicManuscript,
    updateLibraryGroup,
    deleteBook,
    saveDocument,
    createDraftSection,
    createDraftSections,
    deleteDraftSection,
    moveDraftSection,
    saveLibraryEntry,
    createLibraryEntry,
    chooseExternalLibraryEntries,
    importLibraryEntries,
    removeLibraryEntry,
    moveLibraryEntry,
    unregisterProject,
    deleteProject,
    duplicateProject
  },
  long,
  session: {
    prompt,
    abort,
    submitUserInput,
    steer
  },
  models: sessionModels,
  modelUsage: {
    query: queryModelUsage
  },
  workspaceAgents: {
    list: listWorkspaceAgents,
    save: saveWorkspaceAgents,
    reset: resetWorkspaceAgents
  },
  longAgents: {
    list: listLongAgents,
    save: saveLongAgents,
    reset: resetLongAgents
  },
  wemediaAgents: {
    list: listWeMediaAgents,
    save: saveWeMediaAgents,
    reset: resetWeMediaAgents
  },
  academicAgents: {
    list: listAcademicAgents,
    save: saveAcademicAgents,
    reset: resetAcademicAgents
  },
  agentTeams: {
    saveBuiltins: saveBuiltinSubagents,
    list: listAgentTeams,
    create: createAgentTeam,
    rename: renameAgentTeam,
    delete: deleteAgentTeam,
    duplicate: duplicateAgentTeam,
    setEnabled: setAgentTeamEnabled,
    setBookBinding: setAgentTeamBookBinding,
    save: saveAgentTeams,
    download: downloadAgentTeam,
    install: installAgentTeam
  },
  libraryAgents: {
    list: listLibraryAgents,
    save: saveLibraryAgents,
    reset: resetLibraryAgents
  },
  ...analysisApis,
  workspaceDirectory: {
    list: listWorkspaceDirectory,
    choose: chooseWorkspaceDirectory
  },
  appearance,
  generalSettings: {
    list: listGeneralSettings,
    save: saveGeneralSettings,
    openNotificationSettings
  },
  manuscript: {
    exportAcademic: exportAcademicManuscript,
    exportLong: exportLongManuscript,
    exportShort: exportShortManuscript
  },
  localBackup,
  bookShare,
  antigravity,
  localAgent: {
    setup: (provider, action) =>
      callCommand(
        "localAgent.setup",
        { provider, action },
        undefined,
        "cmd_local_agent"
      ),
    account: (provider, action, id) =>
      callCommand(
        "localAgent.account",
        { provider, action, ...(id ? { id } : {}) },
        undefined,
        "cmd_local_agent_account"
      )
  },
  officialAgent,
  mystery,
  ...desktopEvents
};

contextBridge.exposeInMainWorld("deepwrite", api);
