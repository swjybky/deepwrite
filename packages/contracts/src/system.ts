import {
  VirtualDirectoryCommandSchemas,
  VirtualDirectoryStateChangedEventEnvelopeSchema
} from "./virtual-directory";
import {
  WorkGraphCommandEnvelopeSchema,
  WorkGraphUpdatedEventSchema,
  type WorkGraphUpdatedEvent
} from "./work-graphs";
import { BookImagesCommandSchemas } from "./book-images";
import {
  ManualRevisionCommandSchemas,
  ManualRevisionExperienceProposalEventEnvelopeSchema
} from "./manual-revisions";
import { DocumentVersionCommandSchemas } from "./document-versions";
import {
  CatalogPreviewLibraryStructureCommandEnvelopeSchema,
  CatalogApplyLibraryStructureCommandEnvelopeSchema,
  LibraryStructureProposalEventEnvelopeSchema,
  type LibraryStructureProposalEventEnvelope
} from "./library-structure";
import { CatalogCreateUnboundEntryCommandEnvelopeSchema } from "./library-organization";
import { CatalogReorderLibraryCommandEnvelopeSchema } from "./library-organization";
import { WritingReadCommandSchema } from "./writing-workspace-read";
import { CatalogReadLibraryAgentLibraryCommandEnvelopeSchema } from "./library-agent";
import {
  BookIdentityCommandSchemas,
  BookIdentityUpdatedEventEnvelopeSchema,
  type BookIdentityUpdatedEventEnvelope
} from "./book-identity/commands";
import { DwPresetCommandSchemas } from "./dw-preset-commands";
import { DwPresetTestRunCommandSchemas } from "./dw-preset-test-run";
import { ImageModelCommandSchemas } from "./image-models/commands";
import { WebSearchCommandSchemas } from "./web-search/commands";
import { LibraryPackageCommandSchemas } from "./library-package/commands";
import {
  LongMaterialCommandSchemas,
  LongMaterialProgressEventEnvelopeSchema,
  type LongMaterialProgressEventEnvelope
} from "./long-material-pack/commands";
import {
  DecompositionJobSettledEventSchema,
  DecompositionTargetUpdatedEventSchema,
  type DecompositionJobSettledEvent,
  type DecompositionTargetUpdatedEvent
} from "./long-book-decomposition/events";
import { ErrorPayloadSchema, type ErrorPayload } from "./error-payload";
export { ErrorPayloadSchema, type ErrorPayload } from "./error-payload";
import { BookTemplateCommandSchemas } from "./book-templates";
import { VoiceCommandSchemas } from "./voice";
import { VoiceTtsCommandSchemas } from "./voice-tts";
import { StorageSettingsCommandSchemas } from "./storage-settings";
import { LocalBackupCommandSchemas } from "./local-backup";
import { BookShareCommandSchemas } from "./book-share";
import { ConversationExportCommandEnvelopeSchemas } from "./conversation-export";
import { SiteOfficialModelCommandSchemas } from "./site-official-models";
import { DeviceSyncWorkspaceCommandEnvelopeSchema } from "./device-sync-commands";
import { AgentTeamsSaveBuiltinsCommandEnvelopeSchema } from "./builtin-subagents";
import {
  AgentTeamPromptSavedEventEnvelopeSchema,
  TeamManagementCommandSchemas
} from "./agent-team-management";
import { PresetManagementCommandSchemas } from "./dw-preset-management";
import { CatalogQueryLibraryManagementCommandEnvelopeSchema } from "./library-management";
import { z } from "zod";
import {
  AntigravityCommandSchemas,
  AntigravitySetupChangedEventEnvelopeSchema
} from "./antigravity";
import { LocalAgentCommandSchemas } from "./local-agent";
import {
  OfficialAgentCommandSchemas,
  OfficialAgentDirtyFilesEventEnvelopeSchema,
  OfficialAgentStateChangedEventEnvelopeSchema
} from "./official-agent";
import {
  DecompositionCommandSchemas,
  LongBookSourceCommandSchemas
} from "./long-book-decomposition/commands";
import { ShortBookAnalysisCommandSchemas } from "./short-book-analysis-commands";
import {
  ExtrasAgentCommandSchemas,
  ExtrasAgentOutputUpdatedEventEnvelopeSchema,
  type ExtrasAgentOutputUpdatedEventEnvelope
} from "./extras-agent";
import { CatalogQueryMaterialsCommandEnvelopeSchema } from "./material-query";
import { EnvelopeBaseSchema, type Envelope } from "./envelope";
import {
  AgentAbortCommandEnvelopeSchema,
  AgentUserInputResponseCommandEnvelopeSchema,
  AgentErrorEventEnvelopeSchema,
  AgentRunDrainedEventEnvelopeSchema,
  AgentEvaluationSnapshotEventEnvelopeSchema,
  AgentMessageCompletedEventEnvelopeSchema,
  AgentMessageDeltaEventEnvelopeSchema,
  AgentUsageObservedEventEnvelopeSchema,
  AgentQueueStatusEventEnvelopeSchema,
  AgentRetryScheduledEventEnvelopeSchema,
  AgentContextCompactionEventEnvelopeSchema,
  AgentThinkingDeltaEventEnvelopeSchema,
  AgentTurnStartedEventEnvelopeSchema,
  AgentPromptCommandEnvelopeSchema,
  SubagentActivityEventEnvelopeSchema,
  SubagentCompletedEventEnvelopeSchema,
  SubagentDrawUpdatedEventEnvelopeSchema,
  SubagentPlannedEventEnvelopeSchema,
  SubagentStartedEventEnvelopeSchema,
  AgentToolCompletedEventEnvelopeSchema,
  AgentUserInputRequestedEventEnvelopeSchema,
  AgentToolCallStreamEventEnvelopeSchema,
  AgentToolRequestedEventEnvelopeSchema,
  LongChapterWriteProposalEventEnvelopeSchema,
  LongCharacterFileProposalEventEnvelopeSchema,
  LongContinuityFileProposalEventEnvelopeSchema,
  LongLedgerCommitDeleteProposalEventEnvelopeSchema,
  LongLedgerCommitProposalEventEnvelopeSchema,
  LongMutationProposalEventEnvelopeSchema,
  LongWorldbuildingFileProposalEventEnvelopeSchema,
  MysteryMutationProposalEventEnvelopeSchema,
  SubagentAuthoringDraftUpdatedEventEnvelopeSchema,
  WeMediaWorkspaceMutationEventEnvelopeSchema,
  AcademicWorkspaceMutationEventEnvelopeSchema,
  LibraryEditorMutationEventEnvelopeSchema,
  WorkspaceEditorMutationEventEnvelopeSchema,
  WorkspaceStageSelectionEventEnvelopeSchema,
  SessionAbortCommandEnvelopeSchema,
  SessionUserInputResponseCommandEnvelopeSchema,
  SessionPromptCommandEnvelopeSchema,
  type AgentErrorEventEnvelope,
  type AgentRunDrainedEventEnvelope,
  type AgentEvaluationSnapshotEventEnvelope,
  type AgentMessageCompletedEventEnvelope,
  type AgentMessageDeltaEventEnvelope,
  type AgentUsageObservedEventEnvelope,
  type AgentQueueStatusEventEnvelope,
  type AgentRetryScheduledEventEnvelope,
  type AgentContextCompactionEventEnvelope,
  type AgentThinkingDeltaEventEnvelope,
  type AgentTurnStartedEventEnvelope,
  type AgentToolCompletedEventEnvelope,
  type AgentUserInputRequestedEventEnvelope,
  type AgentToolCallStreamEventEnvelope,
  type AgentToolRequestedEventEnvelope,
  type SubagentActivityEventEnvelope,
  type SubagentCompletedEventEnvelope,
  type SubagentDrawUpdatedEventEnvelope,
  type SubagentPlannedEventEnvelope,
  type SubagentStartedEventEnvelope,
  type LongChapterWriteProposalEventEnvelope,
  type LongCharacterFileProposalEventEnvelope,
  type LongContinuityFileProposalEventEnvelope,
  type LongLedgerCommitDeleteProposalEventEnvelope,
  type LongLedgerCommitProposalEventEnvelope,
  type LongMutationProposalEventEnvelope,
  type LongWorldbuildingFileProposalEventEnvelope,
  type MysteryMutationProposalEventEnvelope,
  type SubagentAuthoringDraftUpdatedEventEnvelope,
  type WeMediaWorkspaceMutationEventEnvelope,
  type AcademicWorkspaceMutationEventEnvelope,
  type LibraryEditorMutationEventEnvelope,
  type WorkspaceEditorMutationEventEnvelope,
  type WorkspaceStageSelectionEventEnvelope,
  AgentSteerCommandEnvelopeSchema,
  AgentSteeringDeliveredEventEnvelopeSchema,
  SessionSteerCommandEnvelopeSchema,
  type AgentSteeringDeliveredEventEnvelope
} from "./session";
import {
  AgentTeamsCreateCommandEnvelopeSchema,
  AgentTeamsDeleteCommandEnvelopeSchema,
  AgentTeamsDuplicateCommandEnvelopeSchema,
  AgentTeamsExportPackageCommandEnvelopeSchema,
  AgentTeamsInstallPackageCommandEnvelopeSchema,
  AgentTeamsListCommandEnvelopeSchema,
  AgentTeamsRenameCommandEnvelopeSchema,
  AgentTeamsSetBookBindingCommandEnvelopeSchema,
  AgentTeamsSetEnabledCommandEnvelopeSchema,
  AgentTeamsSaveCommandEnvelopeSchema
} from "./agent-team-catalog";
import {
  LongBookAnalysisChooseSourceCommandEnvelopeSchema,
  LongBookAnalysisListSourcesCommandEnvelopeSchema,
  LongBookAnalysisLoadSourceCommandEnvelopeSchema,
  LongBookAnalysisDeleteSourceCommandEnvelopeSchema
} from "./long-book-analysis";
import {
  AgentModelCapacityCommandEnvelopeSchema,
  AgentModelTestCancelCommandEnvelopeSchema,
  AgentModelTestCommandEnvelopeSchema,
  ModelsCancelTestCommandEnvelopeSchema,
  ModelsListCommandEnvelopeSchema,
  ModelsRefreshFreeCommandEnvelopeSchema,
  ModelsSetFreeModelEnabledCommandEnvelopeSchema,
  ModelsSaveCommandEnvelopeSchema,
  ModelsTestCommandEnvelopeSchema,
  ModelsResolveCapacityCommandEnvelopeSchema,
  ModelsListRemoteCommandEnvelopeSchema
} from "./models";
import { ModelUsageQueryCommandEnvelopeSchema } from "./model-usage";
import {
  WorkspaceAgentsListCommandEnvelopeSchema,
  WorkspaceAgentsResetCommandEnvelopeSchema,
  WorkspaceAgentsSaveCommandEnvelopeSchema
} from "./workspace";
import {
  LibraryAgentsListCommandEnvelopeSchema,
  LibraryAgentsResetCommandEnvelopeSchema,
  LibraryAgentsSaveCommandEnvelopeSchema
} from "./library-agent";
import {
  WeMediaAgentsListCommandEnvelopeSchema,
  WeMediaAgentsResetCommandEnvelopeSchema,
  WeMediaAgentsSaveCommandEnvelopeSchema
} from "./wemedia-agent-settings";
import {
  AcademicAgentsListCommandEnvelopeSchema,
  AcademicAgentsResetCommandEnvelopeSchema,
  AcademicAgentsSaveCommandEnvelopeSchema
} from "./academic-agent-settings";
import {
  LongAgentsListCommandEnvelopeSchema,
  LongAgentsResetCommandEnvelopeSchema,
  LongAgentsSaveCommandEnvelopeSchema
} from "./long-agent-settings";
import {
  CatalogCreateLibraryAtPathCommandEnvelopeSchema,
  CatalogCreateLibraryCommandEnvelopeSchema,
  CatalogUpdateLibraryCommandEnvelopeSchema,
  CatalogCreateLibraryGroupAtPathCommandEnvelopeSchema,
  CatalogCreateLibraryGroupCommandEnvelopeSchema,
  CatalogCreateLibraryEntryCommandEnvelopeSchema,
  CatalogChooseExternalLibraryEntriesCommandEnvelopeSchema,
  CatalogImportLibraryEntriesCommandEnvelopeSchema,
  CatalogCreateDraftSectionCommandEnvelopeSchema,
  CatalogCreateDraftSectionsCommandEnvelopeSchema,
  CatalogCreateScriptBookAtPathCommandEnvelopeSchema,
  CatalogCreateScriptBookCommandEnvelopeSchema,
  CatalogCreateWeMediaBookAtPathCommandEnvelopeSchema,
  CatalogCreateAcademicBookAtPathCommandEnvelopeSchema,
  CatalogCreateWeMediaBookCommandEnvelopeSchema,
  CatalogCreateAcademicBookCommandEnvelopeSchema,
  CatalogCreateShortBookAtPathCommandEnvelopeSchema,
  CatalogCreateShortBookCommandEnvelopeSchema,
  CatalogDeleteBookCommandEnvelopeSchema,
  CatalogDeleteDraftSectionCommandEnvelopeSchema,
  CatalogMoveDraftSectionCommandEnvelopeSchema,
  CatalogDeleteProjectCommandEnvelopeSchema,
  CatalogDuplicateProjectCommandEnvelopeSchema,
  CatalogDuplicateProjectAtPathCommandEnvelopeSchema,
  CatalogOpenProjectAtPathCommandEnvelopeSchema,
  CatalogOpenProjectCommandEnvelopeSchema,
  CatalogRestoreBackupFilesCommandEnvelopeSchema,
  CatalogLoadDraftRecoveryCommandEnvelopeSchema,
  CatalogSaveDraftRecoveryCommandEnvelopeSchema,
  CatalogSaveDocumentCommandEnvelopeSchema,
  CatalogSaveLibraryEntryCommandEnvelopeSchema,
  CatalogRemoveLibraryEntryCommandEnvelopeSchema,
  CatalogMoveLibraryEntryCommandEnvelopeSchema,
  CatalogIndexCommandEnvelopeSchema,
  CatalogReadWeMediaWorkspaceCommandEnvelopeSchema,
  CatalogReadDocumentCommandEnvelopeSchema,
  CatalogSnapshotCommandEnvelopeSchema,
  CatalogUpdateBookCommandEnvelopeSchema,
  CatalogMutateCharacterStructureCommandEnvelopeSchema,
  CatalogMutatePlotStructureCommandEnvelopeSchema,
  CatalogMutateWeMediaStagesCommandEnvelopeSchema,
  CatalogMutateAcademicFrameworkCommandEnvelopeSchema,
  CatalogCreateAcademicReferenceCardCommandEnvelopeSchema,
  CatalogUpdateAcademicReferenceCardCommandEnvelopeSchema,
  CatalogDeleteAcademicReferenceCardCommandEnvelopeSchema,
  CatalogMutateAcademicManuscriptCommandEnvelopeSchema,
  CatalogUpdateLibraryGroupCommandEnvelopeSchema,
  CatalogUnregisterProjectCommandEnvelopeSchema
} from "./catalog";
import {
  WorkspaceDirectoryChooseCommandEnvelopeSchema,
  WorkspaceDirectoryListCommandEnvelopeSchema
} from "./workspace-directory";
import {
  AppearanceFontsInstallCommandEnvelopeSchema,
  AppearanceFontsListCommandEnvelopeSchema,
  AppearanceFontsRemoveCommandEnvelopeSchema,
  AppearanceListCommandEnvelopeSchema,
  AppearanceSaveCommandEnvelopeSchema
} from "./appearance";
import {
  GeneralSettingsListCommandEnvelopeSchema,
  GeneralSettingsOpenNotificationSettingsCommandEnvelopeSchema,
  GeneralSettingsSaveCommandEnvelopeSchema
} from "./general-settings";
import { ExportAcademicManuscriptCommandEnvelopeSchema } from "./academic-manuscript-export";
import { ExportShortManuscriptCommandEnvelopeSchema } from "./short-manuscript-export";
import { ExportLongManuscriptCommandEnvelopeSchema } from "./long-manuscript-export";
import { CatalogInstallMarketplaceSkillContentCommandEnvelopeSchema } from "./marketplace";
import { CatalogInstallMarketplaceMaterialCommandEnvelopeSchema } from "./material-marketplace";
import {
  CatalogReadWritingContextCommandEnvelopeSchema,
  CatalogWriteWritingContextCommandEnvelopeSchema
} from "./writing-context";
import {
  RendererStateCommandEnvelopeSchemas,
  RendererStateCompactionUpdatedEventEnvelopeSchema,
  RendererStateFlushRequestedEventEnvelopeSchema,
  RendererStateFlushCancelledEventEnvelopeSchema
} from "./renderer-state";
import { LongWorkspaceCommandSchemas } from "./long-workspace-commands";
import { CatalogListBackupProjectsCommandEnvelopeSchema } from "./cloud-backup";
import {
  MysteryAgentsListCommandEnvelopeSchema,
  MysteryAgentsResetCommandEnvelopeSchema,
  MysteryAgentsSaveCommandEnvelopeSchema,
  MysteryCommandSchemas
} from "./mystery";
import {
  ExternalControlSettingsCommandSchemas,
  ExternalControlLocateProjectCommandEnvelopeSchema,
  ExternalControlResourceChangedEventEnvelopeSchema
} from "./external-control/commands";
import {
  ExternalControlWindowRequestEventEnvelopeSchema,
  ExternalControlWindowResponseCommandEnvelopeSchema,
  AntigravityVerificationRunCommandSchema
} from "./external-control/run-tools";

import {
  ExternalRelaySettingsCommandSchema,
  ExternalRelayChangedEventSchema,
  OfficialMcpCommandSchema,
  OfficialMcpTokenCommandSchema
} from "./external-relay-settings";

export const IPC_COMMAND_CHANNEL = "deepwrite:command";
export const IPC_EVENT_CHANNEL = "deepwrite:event";

export const UtilityWorkerNameSchema = z.enum(["core", "agent"]);
export type UtilityWorkerName = z.infer<typeof UtilityWorkerNameSchema>;

export const UtilityHealthPayloadSchema = z.object({
  name: UtilityWorkerNameSchema,
  status: z.enum(["starting", "ok", "degraded", "stopped"]),
  pid: z.number().int().positive().optional(),
  startedAt: z.string().datetime().optional(),
  lastHeartbeatAt: z.string().datetime().optional(),
  details: z.record(z.string(), z.unknown())
});
export type UtilityHealthPayload = z.infer<typeof UtilityHealthPayloadSchema>;

export const SystemHealthPayloadSchema = z.object({
  status: z.enum(["starting", "ok", "degraded"]),
  checkedAt: z.string().datetime(),
  workers: z.array(UtilityHealthPayloadSchema)
});
export type SystemHealthPayload = z.infer<typeof SystemHealthPayloadSchema>;

export const SystemHealthCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("system.health"),
  payload: z.object({})
});

export const CommandEnvelopeSchema = z.discriminatedUnion("type", [
  ...DocumentVersionCommandSchemas,
  ...ManualRevisionCommandSchemas,
  ExternalControlLocateProjectCommandEnvelopeSchema,
  ExternalControlWindowResponseCommandEnvelopeSchema,
  AntigravityVerificationRunCommandSchema,
  ...ExternalControlSettingsCommandSchemas,
  ...VirtualDirectoryCommandSchemas,
  ExternalRelaySettingsCommandSchema,
  OfficialMcpCommandSchema,
  OfficialMcpTokenCommandSchema,
  ...StorageSettingsCommandSchemas,
  ...LocalBackupCommandSchemas,
  ...BookShareCommandSchemas,
  ...VoiceCommandSchemas,
  ...VoiceTtsCommandSchemas,
  ...BookIdentityCommandSchemas,
  ...DwPresetCommandSchemas,
  ...DwPresetTestRunCommandSchemas,
  ...BookImagesCommandSchemas,
  ...WorkGraphCommandEnvelopeSchema.options,
  ...LongMaterialCommandSchemas,
  ...LibraryPackageCommandSchemas,
  ...ImageModelCommandSchemas,
  ...WebSearchCommandSchemas,
  ...BookTemplateCommandSchemas,
  DeviceSyncWorkspaceCommandEnvelopeSchema,
  CatalogQueryMaterialsCommandEnvelopeSchema,
  CatalogPreviewLibraryStructureCommandEnvelopeSchema,
  CatalogApplyLibraryStructureCommandEnvelopeSchema,
  CatalogCreateUnboundEntryCommandEnvelopeSchema,
  CatalogReorderLibraryCommandEnvelopeSchema,
  SystemHealthCommandEnvelopeSchema,
  ...RendererStateCommandEnvelopeSchemas,
  ...ConversationExportCommandEnvelopeSchemas,
  CatalogIndexCommandEnvelopeSchema,
  CatalogReadWeMediaWorkspaceCommandEnvelopeSchema,
  CatalogReadDocumentCommandEnvelopeSchema,
  CatalogReadWritingContextCommandEnvelopeSchema,
  CatalogSnapshotCommandEnvelopeSchema,
  CatalogLoadDraftRecoveryCommandEnvelopeSchema,
  CatalogSaveDraftRecoveryCommandEnvelopeSchema,
  CatalogCreateShortBookCommandEnvelopeSchema,
  CatalogCreateScriptBookCommandEnvelopeSchema,
  CatalogCreateWeMediaBookCommandEnvelopeSchema,
  CatalogCreateAcademicBookCommandEnvelopeSchema,
  CatalogCreateLibraryCommandEnvelopeSchema,
  CatalogUpdateLibraryCommandEnvelopeSchema,
  CatalogCreateLibraryGroupCommandEnvelopeSchema,
  CatalogOpenProjectCommandEnvelopeSchema,
  CatalogCreateShortBookAtPathCommandEnvelopeSchema,
  CatalogCreateScriptBookAtPathCommandEnvelopeSchema,
  CatalogCreateWeMediaBookAtPathCommandEnvelopeSchema,
  CatalogCreateAcademicBookAtPathCommandEnvelopeSchema,
  CatalogCreateLibraryAtPathCommandEnvelopeSchema,
  CatalogCreateLibraryGroupAtPathCommandEnvelopeSchema,
  CatalogOpenProjectAtPathCommandEnvelopeSchema,
  CatalogRestoreBackupFilesCommandEnvelopeSchema,
  CatalogListBackupProjectsCommandEnvelopeSchema,
  CatalogUpdateBookCommandEnvelopeSchema,
  CatalogMutateCharacterStructureCommandEnvelopeSchema,
  CatalogMutatePlotStructureCommandEnvelopeSchema,
  CatalogMutateWeMediaStagesCommandEnvelopeSchema,
  CatalogMutateAcademicFrameworkCommandEnvelopeSchema,
  CatalogCreateAcademicReferenceCardCommandEnvelopeSchema,
  CatalogUpdateAcademicReferenceCardCommandEnvelopeSchema,
  CatalogDeleteAcademicReferenceCardCommandEnvelopeSchema,
  CatalogMutateAcademicManuscriptCommandEnvelopeSchema,
  CatalogUpdateLibraryGroupCommandEnvelopeSchema,
  CatalogDeleteBookCommandEnvelopeSchema,
  CatalogCreateDraftSectionCommandEnvelopeSchema,
  CatalogCreateDraftSectionsCommandEnvelopeSchema,
  CatalogDeleteDraftSectionCommandEnvelopeSchema,
  CatalogMoveDraftSectionCommandEnvelopeSchema,
  CatalogSaveDocumentCommandEnvelopeSchema,
  CatalogSaveLibraryEntryCommandEnvelopeSchema,
  CatalogCreateLibraryEntryCommandEnvelopeSchema,
  CatalogChooseExternalLibraryEntriesCommandEnvelopeSchema,
  CatalogImportLibraryEntriesCommandEnvelopeSchema,
  CatalogRemoveLibraryEntryCommandEnvelopeSchema,
  CatalogMoveLibraryEntryCommandEnvelopeSchema,
  CatalogUnregisterProjectCommandEnvelopeSchema,
  CatalogDeleteProjectCommandEnvelopeSchema,
  CatalogDuplicateProjectCommandEnvelopeSchema,
  CatalogDuplicateProjectAtPathCommandEnvelopeSchema,
  CatalogInstallMarketplaceSkillContentCommandEnvelopeSchema,
  CatalogInstallMarketplaceMaterialCommandEnvelopeSchema,
  CatalogWriteWritingContextCommandEnvelopeSchema,
  ...LongWorkspaceCommandSchemas,
  ...MysteryCommandSchemas,
  ...AntigravityCommandSchemas,
  ...LocalAgentCommandSchemas,
  ...OfficialAgentCommandSchemas,
  SessionPromptCommandEnvelopeSchema,
  SessionAbortCommandEnvelopeSchema,
  SessionUserInputResponseCommandEnvelopeSchema,
  SessionSteerCommandEnvelopeSchema,
  ModelsListCommandEnvelopeSchema,
  ModelsRefreshFreeCommandEnvelopeSchema,
  ModelsSetFreeModelEnabledCommandEnvelopeSchema,
  ...SiteOfficialModelCommandSchemas,
  ModelsSaveCommandEnvelopeSchema,
  ModelsTestCommandEnvelopeSchema,
  ModelsCancelTestCommandEnvelopeSchema,
  ModelsResolveCapacityCommandEnvelopeSchema,
  ModelsListRemoteCommandEnvelopeSchema,
  ModelUsageQueryCommandEnvelopeSchema,
  WorkspaceAgentsListCommandEnvelopeSchema,
  WorkspaceAgentsSaveCommandEnvelopeSchema,
  WorkspaceAgentsResetCommandEnvelopeSchema,
  LongAgentsListCommandEnvelopeSchema,
  LongAgentsSaveCommandEnvelopeSchema,
  LongAgentsResetCommandEnvelopeSchema,
  WeMediaAgentsListCommandEnvelopeSchema,
  WeMediaAgentsSaveCommandEnvelopeSchema,
  AcademicAgentsListCommandEnvelopeSchema,
  AcademicAgentsSaveCommandEnvelopeSchema,
  WeMediaAgentsResetCommandEnvelopeSchema,
  AcademicAgentsResetCommandEnvelopeSchema,
  MysteryAgentsListCommandEnvelopeSchema,
  MysteryAgentsSaveCommandEnvelopeSchema,
  MysteryAgentsResetCommandEnvelopeSchema,
  LibraryAgentsListCommandEnvelopeSchema,
  LibraryAgentsSaveCommandEnvelopeSchema,
  LibraryAgentsResetCommandEnvelopeSchema,
  ...ExtrasAgentCommandSchemas,
  ...DecompositionCommandSchemas,
  ...LongBookSourceCommandSchemas,
  ...ShortBookAnalysisCommandSchemas,
  LongBookAnalysisChooseSourceCommandEnvelopeSchema,
  LongBookAnalysisListSourcesCommandEnvelopeSchema,
  LongBookAnalysisLoadSourceCommandEnvelopeSchema,
  LongBookAnalysisDeleteSourceCommandEnvelopeSchema,
  AgentTeamsSaveBuiltinsCommandEnvelopeSchema,
  ...TeamManagementCommandSchemas,
  ...PresetManagementCommandSchemas,
  CatalogQueryLibraryManagementCommandEnvelopeSchema,
  WritingReadCommandSchema,
  CatalogReadLibraryAgentLibraryCommandEnvelopeSchema,
  AgentTeamsListCommandEnvelopeSchema,
  AgentTeamsCreateCommandEnvelopeSchema,
  AgentTeamsRenameCommandEnvelopeSchema,
  AgentTeamsDeleteCommandEnvelopeSchema,
  AgentTeamsDuplicateCommandEnvelopeSchema,
  AgentTeamsSetEnabledCommandEnvelopeSchema,
  AgentTeamsSetBookBindingCommandEnvelopeSchema,
  AgentTeamsSaveCommandEnvelopeSchema,
  AgentTeamsExportPackageCommandEnvelopeSchema,
  AgentTeamsInstallPackageCommandEnvelopeSchema,
  WorkspaceDirectoryListCommandEnvelopeSchema,
  WorkspaceDirectoryChooseCommandEnvelopeSchema,
  AppearanceListCommandEnvelopeSchema,
  AppearanceSaveCommandEnvelopeSchema,
  AppearanceFontsListCommandEnvelopeSchema,
  AppearanceFontsInstallCommandEnvelopeSchema,
  AppearanceFontsRemoveCommandEnvelopeSchema,
  GeneralSettingsListCommandEnvelopeSchema,
  GeneralSettingsSaveCommandEnvelopeSchema,
  GeneralSettingsOpenNotificationSettingsCommandEnvelopeSchema,
  ExportAcademicManuscriptCommandEnvelopeSchema,
  ExportLongManuscriptCommandEnvelopeSchema,
  ExportShortManuscriptCommandEnvelopeSchema,
  AgentPromptCommandEnvelopeSchema,
  AgentAbortCommandEnvelopeSchema,
  AgentUserInputResponseCommandEnvelopeSchema,
  AgentSteerCommandEnvelopeSchema,
  AgentModelTestCommandEnvelopeSchema,
  AgentModelTestCancelCommandEnvelopeSchema,
  AgentModelCapacityCommandEnvelopeSchema
]);
export type CommandEnvelope = z.infer<typeof CommandEnvelopeSchema>;

export const CommandResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("accepted"),
    requestId: z.string().min(1),
    payload: z.unknown()
  }),
  z.object({
    status: z.literal("rejected"),
    requestId: z.string().min(1),
    error: ErrorPayloadSchema
  })
]);
export type CommandResult<TPayload = unknown> =
  | { status: "accepted"; requestId: string; payload: TPayload }
  | { status: "rejected"; requestId: string; error: ErrorPayload };

export const SystemReadyEventEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("system.ready"),
  payload: SystemHealthPayloadSchema
});

export const SystemWorkerRestartedEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("system.worker_restarted"),
    payload: z.object({
      worker: UtilityWorkerNameSchema,
      reason: z.string().min(1),
      restartedAt: z.string().datetime()
    })
  });

export const SystemWorkerRestartingEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("system.worker_restarting"),
    payload: z.object({
      worker: UtilityWorkerNameSchema,
      reason: z.string().min(1),
      detectedAt: z.string().datetime()
    })
  });

/**
 * The system refused the confirmation shown when task notifications are
 * switched on, so the Renderer can say why nothing appeared and, where the
 * platform has a settings page for it, offer to open that page.
 */
export const SystemNotificationBlockedEventEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("system.notification_blocked"),
    payload: z.object({ canOpenSettings: z.boolean() })
  });

export const SystemEventEnvelopeSchema = z.discriminatedUnion("type", [
  ManualRevisionExperienceProposalEventEnvelopeSchema,
  AntigravitySetupChangedEventEnvelopeSchema,
  OfficialAgentStateChangedEventEnvelopeSchema,
  OfficialAgentDirtyFilesEventEnvelopeSchema,
  AgentTeamPromptSavedEventEnvelopeSchema,
  ExternalRelayChangedEventSchema,
  ExternalControlResourceChangedEventEnvelopeSchema,
  VirtualDirectoryStateChangedEventEnvelopeSchema,
  ExternalControlWindowRequestEventEnvelopeSchema,
  WorkGraphUpdatedEventSchema,
  BookIdentityUpdatedEventEnvelopeSchema,
  LongMaterialProgressEventEnvelopeSchema,
  RendererStateCompactionUpdatedEventEnvelopeSchema,
  RendererStateFlushRequestedEventEnvelopeSchema,
  RendererStateFlushCancelledEventEnvelopeSchema,
  SystemReadyEventEnvelopeSchema,
  SystemWorkerRestartingEventEnvelopeSchema,
  SystemNotificationBlockedEventEnvelopeSchema,
  SystemWorkerRestartedEventEnvelopeSchema,
  AgentEvaluationSnapshotEventEnvelopeSchema,
  AgentTurnStartedEventEnvelopeSchema,
  AgentRetryScheduledEventEnvelopeSchema,
  AgentQueueStatusEventEnvelopeSchema,
  AgentContextCompactionEventEnvelopeSchema,
  AgentMessageDeltaEventEnvelopeSchema,
  AgentThinkingDeltaEventEnvelopeSchema,
  AgentMessageCompletedEventEnvelopeSchema,
  AgentUsageObservedEventEnvelopeSchema,
  AgentToolCallStreamEventEnvelopeSchema,
  AgentToolRequestedEventEnvelopeSchema,
  AgentToolCompletedEventEnvelopeSchema,
  AgentUserInputRequestedEventEnvelopeSchema,
  AgentSteeringDeliveredEventEnvelopeSchema,
  SubagentPlannedEventEnvelopeSchema,
  SubagentStartedEventEnvelopeSchema,
  SubagentActivityEventEnvelopeSchema,
  SubagentCompletedEventEnvelopeSchema,
  SubagentDrawUpdatedEventEnvelopeSchema,
  ExtrasAgentOutputUpdatedEventEnvelopeSchema,
  DecompositionTargetUpdatedEventSchema,
  DecompositionJobSettledEventSchema,
  SubagentAuthoringDraftUpdatedEventEnvelopeSchema,
  LongMutationProposalEventEnvelopeSchema,
  LongWorldbuildingFileProposalEventEnvelopeSchema,
  LongCharacterFileProposalEventEnvelopeSchema,
  LongContinuityFileProposalEventEnvelopeSchema,
  LongChapterWriteProposalEventEnvelopeSchema,
  LongLedgerCommitProposalEventEnvelopeSchema,
  LongLedgerCommitDeleteProposalEventEnvelopeSchema,
  MysteryMutationProposalEventEnvelopeSchema,
  LibraryStructureProposalEventEnvelopeSchema,
  WeMediaWorkspaceMutationEventEnvelopeSchema,
  AcademicWorkspaceMutationEventEnvelopeSchema,
  LibraryEditorMutationEventEnvelopeSchema,
  WorkspaceEditorMutationEventEnvelopeSchema,
  WorkspaceStageSelectionEventEnvelopeSchema,
  AgentErrorEventEnvelopeSchema,
  AgentRunDrainedEventEnvelopeSchema
]);

export type SystemReadyEventEnvelope = Envelope<
  SystemHealthPayload,
  "system.ready"
>;
export type SystemWorkerRestartedEventEnvelope = Envelope<
  { worker: UtilityWorkerName; reason: string; restartedAt: string },
  "system.worker_restarted"
>;
export type SystemWorkerRestartingEventEnvelope = Envelope<
  { worker: UtilityWorkerName; reason: string; detectedAt: string },
  "system.worker_restarting"
>;
export type SystemNotificationBlockedEventEnvelope = Envelope<
  { canOpenSettings: boolean },
  "system.notification_blocked"
>;
export type SystemEventEnvelope =
  | z.infer<typeof ManualRevisionExperienceProposalEventEnvelopeSchema>
  | z.infer<typeof AntigravitySetupChangedEventEnvelopeSchema>
  | z.infer<typeof OfficialAgentStateChangedEventEnvelopeSchema>
  | z.infer<typeof OfficialAgentDirtyFilesEventEnvelopeSchema>
  | z.infer<typeof AgentTeamPromptSavedEventEnvelopeSchema>
  | z.infer<typeof ExternalRelayChangedEventSchema>
  | z.infer<typeof ExternalControlResourceChangedEventEnvelopeSchema>
  | z.infer<typeof VirtualDirectoryStateChangedEventEnvelopeSchema>
  | z.infer<typeof ExternalControlWindowRequestEventEnvelopeSchema>
  | WorkGraphUpdatedEvent
  | BookIdentityUpdatedEventEnvelope
  | LongMaterialProgressEventEnvelope
  | DecompositionTargetUpdatedEvent
  | DecompositionJobSettledEvent
  | ExtrasAgentOutputUpdatedEventEnvelope
  | z.infer<typeof RendererStateCompactionUpdatedEventEnvelopeSchema>
  | z.infer<typeof RendererStateFlushRequestedEventEnvelopeSchema>
  | z.infer<typeof RendererStateFlushCancelledEventEnvelopeSchema>
  | SystemReadyEventEnvelope
  | SystemWorkerRestartingEventEnvelope
  | SystemNotificationBlockedEventEnvelope
  | SystemWorkerRestartedEventEnvelope
  | AgentEvaluationSnapshotEventEnvelope
  | AgentTurnStartedEventEnvelope
  | AgentRetryScheduledEventEnvelope
  | AgentQueueStatusEventEnvelope
  | AgentContextCompactionEventEnvelope
  | AgentMessageDeltaEventEnvelope
  | AgentThinkingDeltaEventEnvelope
  | AgentMessageCompletedEventEnvelope
  | AgentUsageObservedEventEnvelope
  | AgentToolCallStreamEventEnvelope
  | AgentToolRequestedEventEnvelope
  | AgentToolCompletedEventEnvelope
  | AgentUserInputRequestedEventEnvelope
  | AgentSteeringDeliveredEventEnvelope
  | SubagentPlannedEventEnvelope
  | SubagentStartedEventEnvelope
  | SubagentActivityEventEnvelope
  | SubagentCompletedEventEnvelope
  | SubagentDrawUpdatedEventEnvelope
  | SubagentAuthoringDraftUpdatedEventEnvelope
  | LongMutationProposalEventEnvelope
  | LongWorldbuildingFileProposalEventEnvelope
  | LongCharacterFileProposalEventEnvelope
  | LongContinuityFileProposalEventEnvelope
  | LongChapterWriteProposalEventEnvelope
  | LongLedgerCommitProposalEventEnvelope
  | LongLedgerCommitDeleteProposalEventEnvelope
  | MysteryMutationProposalEventEnvelope
  | LibraryStructureProposalEventEnvelope
  | WeMediaWorkspaceMutationEventEnvelope
  | AcademicWorkspaceMutationEventEnvelope
  | LibraryEditorMutationEventEnvelope
  | WorkspaceEditorMutationEventEnvelope
  | WorkspaceStageSelectionEventEnvelope
  | AgentErrorEventEnvelope
  | AgentRunDrainedEventEnvelope;
