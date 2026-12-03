export { ExternalRunRecoverySchema } from "./external-control/run-tools";
export type { ExternalControlOverview } from "./external-control/commands";
export type {
  ExternalAgentRun,
  ExternalRunRecovery,
  ExternalToolUsage,
  ExternalWindowRequest,
  ExternalWindowResponse,
  ExternalWindowTarget
} from "./external-control/run-tools";
export {
  BUILTIN_AGENT_METADATA,
  DEFAULT_ACADEMIC_AGENT_WELCOME_SHORTCUTS,
  DEFAULT_LONG_AGENT_WELCOME_SHORTCUTS,
  DEFAULT_MYSTERY_AGENT_WELCOME_SHORTCUTS
} from "./builtin-agent-metadata";
export { ErrorPayloadSchema } from "./error-payload";
/**
 * Renderer-focused contracts entry.
 *
 * The root barrel also exports Node command and utility schemas. Importing it
 * in the browser evaluates that whole Zod graph. Keep the complete public type
 * surface here, but expose only runtime values that Renderer code uses.
 */
export type * from "./book-templates";
export { loadBookTemplateDraftSchema } from "./load-book-template-schema";
export type * from "./appearance";
export type * from "./voice";
export {
  createDefaultVoiceSettings,
  VOICE_PROFILE_DEFAULTS,
  VOICE_MAX_DURATION_MS,
  VOICE_MAX_BASE64_LENGTH,
  VoiceSettingsInputSchema
} from "./voice";
export type * from "./app-alert";
export type * from "./agent-team";
export type * from "./agent-team-catalog";
export type * from "./agent-team-book-binding";
export type * from "./agent-team-management";
export type * from "./agent-team-marketplace";
export type * from "./feedback";
export type * from "./catalog";
export type * from "./chat-assistant";
export type * from "./cloud-backup";
export type * from "./envelope";
export type * from "./expert-draft";
export type * from "./general-settings";
export type * from "./more-features-settings";
export type * from "./storage-settings";
export {
  StorageLocationSchema,
  StorageSettingsSnapshotSchema,
  StorageDirectoryKindSchema,
  StorageChangeResultSchema
} from "./storage-settings";
export type * from "./body-text-format";
export type * from "./editor-toolbar";
export type * from "./library-agent";
export type * from "./academic-agent-settings";
export type * from "./academic-agent-team";
export type * from "./academic-manuscript-export";
export type * from "./academic-workspace-runtime";
export {
  ACADEMIC_AGENT_IDS,
  AcademicAgentSettingsInputSchema
} from "./academic-agent-settings";
export {
  ACADEMIC_AGENT_SUBAGENT_MAX_COUNT,
  AcademicAgentTeamSettingsInputSchema
} from "./academic-agent-team";
export {
  ACADEMIC_BATCH_CREATE_MAX_ITEMS,
  ACADEMIC_CHAPTER_TITLE_MAX_LENGTH,
  ACADEMIC_FRAMEWORK_STAGE_DESCRIPTION_MAX_LENGTH,
  ACADEMIC_FRAMEWORK_STAGE_TITLE_MAX_LENGTH,
  ACADEMIC_REFERENCE_CARD_TITLE_MAX_LENGTH,
  ACADEMIC_SECTION_TITLE_MAX_LENGTH,
  ACADEMIC_SECTION_WORD_COUNT_MAX_LENGTH,
  AcademicWorkspaceRuntimeContextSchema,
  PROVISIONAL_ACADEMIC_CARD_ID_PREFIX,
  PROVISIONAL_ACADEMIC_CHAPTER_ID_PREFIX,
  PROVISIONAL_ACADEMIC_SECTION_ID_PREFIX,
  PROVISIONAL_ACADEMIC_STAGE_ID_PREFIX,
  isProvisionalAcademicCardId,
  isProvisionalAcademicChapterId,
  isProvisionalAcademicSectionId,
  isProvisionalAcademicStageId
} from "./academic-workspace-runtime";
export { AcademicMutationTargetSchema } from "./session/academic-proposals";
export type * from "./long-agent-settings";
export type * from "./long-agent-team";
export type * from "./long-book-analysis";
export type * from "./long-book-decomposition";
export {
  DEFAULT_DECOMPOSITION_PROFILE,
  LongBookDecompositionProfileSchema
} from "./long-book-decomposition/profile";
export {
  splitDecompositionChunks,
  decompositionInputBudget,
  limitingDecompositionReadingModel
} from "./long-book-decomposition/chunking";
export { estimateDecomposition } from "./long-book-decomposition/estimate";
export {
  DECOMPOSITION_DEFAULT_CONCURRENCY,
  DECOMPOSITION_MAX_CONCURRENCY,
  DECOMPOSITION_MAX_FALLBACK_MODELS
} from "./long-book-decomposition/limits";
export { DecompositionCommandRecoverySchema } from "./long-book-decomposition/commands";
export {
  decompositionUsageLimit,
  decompositionUsageTotal
} from "./long-book-decomposition/usage";
export {
  decompositionTaskUnitIds,
  isSkippableDecompositionUnitId,
  readyDecompositionUnitIds
} from "./long-book-decomposition/job";
export { decompositionAssetProse } from "./long-book-decomposition/records";
export type * from "./short-book-analysis";
export {
  ShortBookAnalysisPresetSchema,
  ShortBookAnalysisRuntimeContextSchema
} from "./short-book-analysis";
export * from "./short-book-analysis-budget";
export * from "./token-estimate";
export type * from "./style-comparison";
export {
  STYLE_COMPARISON_TEXT_LIMIT,
  STYLE_COMPARISON_METHOD_LIMIT,
  StyleComparisonInputSchema,
  StyleComparisonDimensionSchema,
  StyleComparisonResultSchema,
  StyleComparisonRuntimeContextSchema
} from "./style-comparison";
export {
  latestCommittedContinuityChapter,
  isLongChapterContinuityReadOnly
} from "./long-workspace/latest-continuity";
export {
  applyLongDocumentWriteToIndex,
  applyLongDocumentWriteToSummary
} from "./long-workspace/write-document-patch";
export type * from "./long-material-pack";
export type * from "./library-package";
export {
  assignLibraryPackageGroup,
  libraryPackageKinds,
  nextLibraryPackageTitle,
  resolveLibraryPackageStage
} from "./library-package/resolve";
export {
  DEFAULT_LONG_MATERIAL_PACK_OPTIONS,
  LONG_MATERIAL_DEFAULT_SAMPLE_CHAPTERS,
  LONG_MATERIAL_GUIDE_MIN_CONTEXT_WINDOW,
  LONG_MATERIAL_SAMPLE_CHAPTER_LIMIT,
  LONG_MATERIAL_SECTIONS
} from "./long-material-pack/constants";
export type * from "./extras-agent";
// Use the defining modules: the extras-agent barrel also evaluates its tasks.
export { ExtrasAgentSettingsInputSchema } from "./extras-agent/profiles";
export { assertExtrasAgentBudget } from "./extras-agent/budget";
export { loadDefaultStyleComparisonMethod } from "./load-style-comparison-method";
export type * from "./long-ledger";
export type * from "./long-manuscript-export";
export type * from "./long-workspace";
export type * from "./long-workspace-api";
export type * from "./long-workspace-commands";
export type * from "./long-project-recovery";
export type * from "./long-worldbuilding-markdown";
export type * from "./long-workspace-operations";
export type * from "./marketplace";
export type * from "./marketplace-ipc";
export type * from "./material-marketplace";
export type * from "./material-markdown";
export type * from "./material-query";
export { MATERIAL_STAGE_KINDS } from "./material-stages";
export type * from "./models";
export type * from "./model-usage";
export {
  getModelContentBlockReason,
  isModelQuotaExhausted,
  isUnsupportedDeveloperRoleError
} from "./model-provider-errors";
export type * from "./preload-api";
export type * from "./renderer-state";
export type * from "./session";
export type * from "./skill-markdown";
export type * from "./script-workspace";
export type * from "./script-agent-settings";
export type * from "./short-manuscript-export";
export type * from "./subagent-authoring";
export type * from "./system";
export type * from "./utility";
export type * from "./update";
export type * from "./workspace";
export type * from "./workspace-directory";
export type * from "./writing-context";

export {
  CHAT_ASSISTANT_ROLEPLAY_PROMPT_SUFFIX,
  CHAT_ASSISTANT_PROJECT_PROMPT_MAX_LENGTH,
  chatAssistantProjectKey
} from "./chat-assistant-base";
export {
  CHAT_PROJECT_DEFAULT_PROFILE_ID,
  ChatRoleplayProfileSchema
} from "./extras-agent/chat";
export {
  parseMaterialMarkdown,
  resolveMaterialMetadata
} from "./material-markdown";
export { updateMaterialMarkdownMetadata } from "./material-markdown-edit";
export {
  isOnDemandMaterial,
  MATERIAL_ON_DEMAND_MARKER
} from "./material-context-policy";
export {
  isDeepWriteSiteOfficialModel,
  isJevModel,
  isTextGenerationModel,
  resolveModelKind
} from "./renderer-primitives";
export {
  APPEARANCE_CUSTOM_FONT_DISPLAY_NAME_MAX_LENGTH,
  APPEARANCE_CUSTOM_FONT_MAX_COUNT,
  APPEARANCE_CUSTOM_FONT_MAX_FILE_BYTES,
  APPEARANCE_CUSTOM_FONT_MAX_FILES_PER_INSTALL,
  APPEARANCE_CUSTOM_FONT_MAX_TOTAL_BYTES,
  APPEARANCE_FONT_SIZE_LIMITS,
  appearanceCustomFontCssFamily,
  appearanceCustomFontSourceUrl,
  createDefaultAppearanceSettings,
  createDefaultAppearanceTheme,
  isAppearanceCustomFontId,
  listAppearanceEditorFontFamilyOptions,
  listAppearanceUiFontFamilyOptions,
  resolveAppearanceEditorFontStack,
  resolveAppearanceUiFontStack
} from "./renderer-primitives";
export {
  AppearanceCustomFontFormatSchema,
  AppearanceCustomFontIdSchema,
  AppearanceCustomFontSchema,
  AppearanceEditorFontFamilySchema,
  AppearanceEditorFontSelectionSchema,
  AppearanceFontCatalogSnapshotSchema,
  AppearanceFontInstallResultSchema,
  AppearanceFontRemoveResultSchema,
  AppearanceSettingsSchema,
  AppearanceUiFontFamilySchema,
  AppearanceUiFontSelectionSchema
} from "./appearance";
export {
  DEFAULT_AGENT_TEAM_SETTINGS,
  DEFAULT_SCRIPT_AGENT_TEAM_SETTINGS,
  SCRIPT_AGENT_SUBAGENT_MAX_COUNT,
  LONG_AGENT_SUBAGENT_MAX_COUNT,
  SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_MAX_COUNT,
  SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_SYSTEM_PROMPT_MAX_LENGTH,
  SUBAGENT_PARALLEL_MAX_CONCURRENCY,
  DEFAULT_SUBAGENT_DRAW_EVALUATOR_PROMPT,
  SUBAGENT_DRAW_DEFAULT_COUNT,
  SUBAGENT_DRAW_EVALUATOR_PROMPT_MAX_LENGTH,
  SUBAGENT_DRAW_MAX_COUNT,
  SUBAGENT_DRAW_MIN_COUNT,
  SUBAGENT_DRAW_VARIANT_MAX_LENGTH,
  activeSubagentDraw,
  resolveDrawEvaluationMethod,
  WorkspaceAgentTeamSettingsInputSchema
} from "./agent-team";
export {
  DRAW_JEV_SCORE_CRITERIA,
  DRAW_JEV_SCORE_INSTRUCTIONS,
  DRAW_JEV_SCORE_QUESTION_ID,
  buildDrawJevScoreInstructions,
  buildDrawJevScoreQuestion,
  normalizeJevModelIdentity,
  parseJevSystemOneScoreAnswer,
  resolveJevApiRoot,
  resolveJevSystemOneUrl
} from "./jev-systemone";
export {
  AGENT_TEAM_PROFILE_NAME_MAX_LENGTH,
  AgentTeamCatalogSnapshotSchema,
  AgentTeamProfileCreateInputSchema,
  AgentTeamProfileRenameInputSchema,
  AgentTeamProfileSaveInputSchema,
  AgentTeamProfileSetEnabledInputSchema,
  AgentTeamProfileTargetInputSchema
} from "./agent-team-catalog";
export {
  activeAgentTeamMembers,
  activeAgentTeams,
  withAgentTeamEnabled
} from "./renderer-primitives";
export {
  activeAgentTeamsParallel,
  agentTeamBoundBookCount
} from "./agent-team-book-binding";
export {
  AGENT_TEAM_MARKETPLACE_OVERVIEW_MAX_LENGTH,
  agentTeamCustomModelCount,
  agentTeamMemberCount
} from "./agent-team-marketplace";
export {
  FEEDBACK_CONTENT_MAX_LENGTH,
  FEEDBACK_IMAGE_MAX_BYTES,
  FEEDBACK_MAX_IMAGES,
  FEEDBACK_TOTAL_IMAGE_MAX_BYTES,
  feedbackImageByteLength,
  feedbackImagesTotalBytes
} from "./feedback";
export { createDefaultCreativePlotStages } from "./renderer-primitives";
export {
  DEFAULT_NEW_BOOK_ENABLED_PLOT_STAGE_IDS,
  createDefaultBookPlotStages,
  isBuiltinCreativePlotStageId
} from "./catalog/plot-stages";
export {
  ACADEMIC_BOOK_SUBTYPES,
  ACADEMIC_CITE_KEY_MAX_LENGTH,
  ACADEMIC_FOUNDATION_DOCUMENT_IDS,
  ACADEMIC_FRAMEWORK_STAGE_MAX_COUNT,
  ACADEMIC_MAX_CHAPTERS,
  ACADEMIC_MAX_REFERENCE_CARDS,
  ACADEMIC_MAX_SECTIONS,
  ACADEMIC_REFERENCE_CARD_TYPES,
  ACADEMIC_SECTION_FILE_KINDS,
  ACADEMIC_TERMINOLOGY_DOCUMENT_ID,
  ACADEMIC_TERMINOLOGY_TITLE,
  ACADEMIC_THESIS_OVERVIEW_DOCUMENT_ID,
  ACADEMIC_THESIS_OVERVIEW_TITLE,
  AcademicBookSubtypeSchema,
  AcademicCiteKeySchema,
  AcademicReferenceCardTypeSchema,
  AcademicSectionFileKindSchema,
  DEFAULT_ACADEMIC_FRAMEWORK_STAGES,
  createAcademicCardDocumentId,
  createAcademicSectionDocumentId,
  createDefaultAcademicFrameworkStages,
  enabledAcademicFrameworkStages,
  getAcademicSubtypePreset,
  isBuiltinAcademicFrameworkStageId,
  parseAcademicCardDocumentId,
  parseAcademicSectionDocumentId
} from "./academic-book";
export {
  ACADEMIC_CITATION_STYLES,
  AcademicCitationStyleSchema,
  academicCitationStyleRequirements
} from "./academic-citation-style";
export {
  CATALOG_LIBRARY_ENTRY_MAX_CHARACTERS,
  CATALOG_LIBRARY_OVERVIEW_MAX_CHARACTERS,
  CATALOG_PROJECT_MAX_CONTENT_ITEMS,
  MATERIAL_KINDS,
  MATERIAL_STAGE_IDS,
  SKILL_KINDS,
  SKILL_STAGE_IDS
} from "./renderer-primitives";
export {
  LIBRARY_CUSTOM_TAG_MAX_LENGTH,
  LibraryCustomTagSchema,
  MATERIAL_PRESET_TAGS,
  MaterialStageIdSchema,
  SCRIPT_BOOK_GENRES,
  SHORT_BOOK_GENRES,
  SKILL_PRESET_TAGS,
  ScriptBookGenreSchema,
  ShortBookGenreSchema,
  SkillStageIdSchema,
  extractLegacyGroupMemberIds,
  flattenMaterialIdsByKind,
  flattenSkillIdsByKind,
  materialIdsToByKind,
  skillIdsToByKind
} from "./catalog/kinds";
export {
  CatalogIndexSnapshotSchema,
  CatalogSnapshotSchema
} from "./catalog/snapshot";
export { CharacterStructureMutationSchema } from "./catalog/character-structure";
export {
  catalogDraftBodyDocumentId,
  catalogDraftCharacterStateDocumentId,
  createCatalogDraftDirectory,
  parseCatalogDraftDocumentId
} from "./catalog/draft-directory";
export { createEnvelope } from "./envelope";
export { chineseSectionNumber } from "./renderer-primitives";
export {
  DraftSectionChangeSchema,
  DraftSectionTitleSchema,
  parseExpertDraftMarkdown,
  serializeExpertDraftMarkdown
} from "./expert-draft";
export {
  createDefaultGeneralSettings,
  maxTextAttachmentCharactersForBudget,
  MORE_FEATURE_IDS,
  createDefaultMoreFeaturesSettings,
  EDITOR_TOOLBAR_BUTTON_IDS,
  EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS,
  EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH,
  EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH,
  createDefaultEditorToolbarVisibility,
  createDefaultEditorToolbarSettings,
  DEFAULT_LIBRARY_AGENT_PROFILES,
  LIBRARY_AGENT_DOMAINS,
  LIBRARY_AGENT_ENTRY_MAX_CHARACTERS,
  LIBRARY_AGENT_MAX_ENTRIES,
  LIBRARY_AGENT_MAX_SKILLS,
  LIBRARY_AGENT_OVERVIEW_MAX_CHARACTERS,
  LIBRARY_AGENT_TOTAL_SNAPSHOT_MAX_CHARACTERS,
  DEFAULT_LONG_AGENT_SETTINGS
} from "./renderer-primitives";
export { MoreFeaturesSettingsSchema } from "./more-features-settings";
export {
  EditorToolbarSettingsSchema,
  EditorToolbarAiPromptSchema
} from "./editor-toolbar";
export {
  DEFAULT_LIBRARY_AGENT_SETTINGS,
  DEFAULT_MATERIAL_LIBRARY_AGENT_SKILLS,
  DEFAULT_SKILL_LIBRARY_AGENT_SKILLS,
  LibraryAgentWorkspaceSnapshotSchema
} from "./library-agent";
export { LongAgentSettingsInputSchema } from "./long-agent-settings";
export {
  DEFAULT_LONG_AGENT_TEAM_SETTINGS,
  LongAgentTeamSettingsInputSchema
} from "./long-agent-team";
export {
  LONG_BOOK_ANALYSIS_DEFAULT_CONTEXT_WINDOW,
  LONG_BOOK_ANALYSIS_MAX_CHAPTER_CHARACTERS,
  LONG_BOOK_ANALYSIS_MAX_NOTE_CHARACTERS,
  LONG_BOOK_ANALYSIS_MAX_PRESETS,
  LONG_BOOK_ANALYSIS_MAX_PROMPT_CHARACTERS,
  LONG_BOOK_ANALYSIS_MAX_SELECTED_CHAPTERS,
  LongBookAnalysisChapterSchema,
  LongBookAnalysisPresetSchema,
  LongBookAnalysisResultSchema,
  LongBookAnalysisSavedSourceCatalogSchema,
  LongBookAnalysisSavedSourceIdSchema,
  LongBookAnalysisSavedSourceSummarySchema,
  LongBookAnalysisSourceSchema
} from "./long-book-analysis";
export {
  LongCommitChapterInputSchema,
  longCommitInputChapterIds,
  longCommitInputCheckpointChapterId
} from "./long-ledger";
export {
  LONG_CHARACTER_CORE_FOCUS_MAX_CHARACTERS,
  LONG_CHARACTER_FOCUS_MAX_CHARACTERS,
  LONG_CHARACTER_OVERVIEW_FOCUS_MAX_CHARACTERS,
  LONG_DOCUMENT_PAGE_MAX_CHARACTERS,
  LONG_FORESHADOWING_DIRECTORY_MAX_ENTRIES,
  LONG_WORLDBUILDING_DIRECTORY_MAX_CATEGORIES,
  LONG_WORLDBUILDING_DIRECTORY_MAX_ITEMS,
  LONG_WORLDBUILDING_DIRECTORY_MAX_ITEMS_PER_CATEGORY,
  LONG_WORLDBUILDING_FOCUS_MAX_CHARACTERS,
  LONG_WORLDBUILDING_OVERVIEW_FOCUS_MAX_CHARACTERS
} from "./long-workspace-limits";
export { LONG_BOOK_GENRES, LongBookGenreSchema } from "./long-book-genres";
export { LongWorkspaceRuntimeContextSchema } from "./long-workspace-runtime/context";
export {
  LongWorkspaceImpactConfirmationSchema,
  LongWorkspaceOperationBatchSchema,
  createLongChapterPrimaryArcOperation,
  longRecordedChapterIds,
  longVolumeChapterOrderMovesRecordedChapters,
  applyLongWorkspaceOperations,
  previewLongWorkspaceOperations
} from "./long-workspace-operations";
export {
  longWorkspaceImpactIsDestructive,
  longWorkspaceOperationsRequireImpactConfirmation
} from "./long-workspace-operations/impact-policy";
export { MARKETPLACE_CONTENT_MAX_CHARACTERS } from "./marketplace";
export {
  DEFAULT_LONG_AGENT_PROFILES,
  DEFAULT_LONG_CHARACTER_TYPES,
  LONG_WORKSPACE_ROOTS,
  createEmptyLongMarkdownFileReference,
  createLongWorkspaceNavigationSnapshot,
  getDefaultLongAgentProfile,
  longCharacterCurrentStateFileId,
  longCharacterFilePath,
  longCharacterHistoryFileId,
  longLedgerCommitChapterIds,
  resolveLongAgentIdForRoot
} from "./renderer-primitives";
export {
  LONG_AGENTS_MD_MAX_CHARACTERS,
  LONG_AGENT_IDS,
  LONG_BOOK_LINE_FILE_ID,
  LONG_CHARACTER_OVERVIEW_FILE_ID,
  LONG_CHARACTER_OVERVIEW_PATH,
  LongWorkspaceIndexSnapshotSchema,
  LongWorldbuildingListCategorySchema,
  LongWorldbuildingTextCategorySchema,
  EMPTY_LONG_LINKED_RESOURCE_STAGE_SCOPES,
  longChapterBodyFileId,
  longChapterCardFileId,
  longChapterCharacterStateFileId,
  longChapterContinuityFilePath,
  longChapterFilePath,
  longChapterForeshadowingChangesFileId,
  longChapterHandoffFileId,
  longCharacterCoreProfileFileId,
  longCharacterRelationshipsFileId,
  longStoryPlotBodyFileId,
  longStoryPlotFilePath,
  longWorldbuildingContentPath,
  longWorldbuildingFileId,
  longWorldbuildingItemContentPath,
  longWorldbuildingItemFileId,
  longWorldbuildingOverviewContentPath,
  longWorldbuildingOverviewFileId,
  parseLongForeshadowingBody,
  serializeLongForeshadowingBody
} from "./long-workspace";
export {
  BUILT_IN_REASONING_LEVELS,
  DEFAULT_CUSTOM_MODEL_CONTEXT_WINDOW,
  DEFAULT_CUSTOM_MODEL_MAX_TOKENS,
  MODEL_CONTEXT_WINDOW_MAX,
  MODEL_CONTEXT_WINDOW_MIN,
  MODEL_MAX_TOKENS_MAX,
  MODEL_MAX_TOKENS_MIN
} from "./models";
export {
  DEFAULT_SCRIPT_AGENT_WELCOME_SHORTCUTS,
  DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES,
  DEFAULT_SCRIPT_WORKSPACE_AGENT_SETTINGS,
  resolveScriptWorkspaceAgentIdForStage,
  ATTACHED_CONTEXT_MAX_CONTENT_LENGTH,
  ATTACHED_CONTEXT_MAX_ITEMS,
  WRITE_APPROVAL_EDITED_TEXT_MAX_LENGTH,
  WRITE_APPROVAL_QUESTION_ID,
  PROMPT_ATTACHMENT_MAX_ITEMS,
  PROMPT_IMAGE_ATTACHMENTS_MAX_BYTES,
  PROMPT_IMAGE_ATTACHMENT_MAX_BYTES,
  PROMPT_TEXT_ATTACHMENTS_MAX_CONTENT_LENGTH,
  PROMPT_TEXT_ATTACHMENT_DEFAULT_CONTENT_LENGTH,
  PROMPT_TEXT_ATTACHMENT_MAX_CONTENT_LENGTH
} from "./renderer-primitives";
export { ScriptWorkspaceAgentSettingsInputSchema } from "./script-agent-settings";
export {
  SCRIPT_WORKSPACE_AGENT_IDS,
  SCRIPT_WORKSPACE_TEXT_STAGE_IDS,
  ScriptWorkspaceSnapshotSchema,
  resolveScriptWorkspaceConversationLaneIdForStage
} from "./script-workspace";
// Use the defining modules: the session barrel also evaluates Agent commands.
export { WorkspaceRuntimeContextSchema } from "./session/runtime";
export { AgentEvaluationSnapshotSchema } from "./session/evaluation";
export { stripModelCallSnapshot } from "./session/model-call-strip";
export {
  CONTEXT_COMPACTION_BUDGET_MAX_TOKENS,
  CONTEXT_COMPACTION_BUDGET_MIN_TOKENS,
  CONTEXT_COMPACTION_INSTRUCTIONS_MAX_LENGTH,
  DEFAULT_CONTEXT_COMPACTION_BUDGET_TOKENS,
  createDefaultContextCompactionSettings
} from "./session/context-compaction-defaults";
export { ConversationCheckpointSchema } from "./session/context-compaction-state";
export {
  LONG_MUTATION_REVIEW_TARGET_KINDS,
  LongChapterBodyChangeSchema,
  LongCharacterFileChangeSchema,
  LongMutationContentChangeSchema,
  LongMutationReviewSchema,
  LongWorldbuildingFileChangeSchema
} from "./session/long-proposals";
export { LongMutationProposalEventEnvelopeSchema } from "./session/envelopes";
export {
  SUBAGENT_DRAW_QUESTION_ID,
  SUBAGENT_DRAW_REJECT_OPTION_ID
} from "./session/user-input";
export { SESSION_STEER_MAX_PER_RUN } from "./session/steering";
export {
  PromptImageAttachmentSchema,
  PromptTextAttachmentSchema
} from "./session/attachments";
export { parseSkillMarkdown } from "./skill-markdown";
export {
  readSkillMarkdownMetadata,
  updateSkillMarkdownMetadata
} from "./skill-markdown-edit";
export {
  SUBAGENT_AUTHORING_MAX_SKILLS,
  SUBAGENT_AUTHORING_OUTPUT_MODE_LABELS,
  SUBAGENT_AUTHORING_SKILL_BODY_MAX_LENGTH,
  SubagentAuthoringDraftSchema
} from "./subagent-authoring";
export {
  DEFAULT_SHORT_AGENT_WELCOME_SHORTCUTS,
  DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES,
  DEFAULT_SHORT_WORKSPACE_AGENT_SETTINGS,
  SHORT_DEFAULT_PLOT_STAGE_IDS,
  createShortWorkspaceContentRevision,
  resolveShortWorkspaceAgentIdForStage
} from "./renderer-primitives";
export {
  SHORT_WORKSPACE_AGENT_IDS,
  SHORT_WORKSPACE_CONVERSATION_LANE_IDS,
  SHORT_WORKSPACE_STAGE_IDS,
  SHORT_WORKSPACE_TEXT_STAGE_IDS,
  ShortWorkspaceAgentSettingsInputSchema,
  ShortWorkspaceSnapshotSchema,
  createExpertDraftDirectoryRevision,
  plotStructureCreationStageId,
  isProvisionalExpertDraftSectionId,
  resolveShortWorkspaceConversationLaneIdForStage,
  resolveShortWorkspacePhaseId
} from "./workspace";
export {
  WRITING_CONTEXT_MAX_CHARACTERS,
  writingContextCharacterCount
} from "./writing-context";

export type * from "./builtin-subagents";
export type * from "./library-management";
export type * from "./library-management-scope";
export {
  BuiltinSubagentSettingsSchema,
  defaultBuiltinSubagentSettings
} from "./builtin-subagents";

export { LibraryManagementScopeSchema } from "./library-management-scope";

export type * from "./device-sync";
export { syncRequestSchema } from "./device-sync/api";
export { syncIssueSchema } from "./device-sync/schemas";
export {
  syncConfigSchema,
  syncJoinCodeSchema
} from "./device-sync/connection-schemas";
export { syncVersionPreview, resolveSyncVersion } from "./device-sync/preview";
export { conversationSyncRemoteSchema } from "./device-sync/conversation-remote";
export { conversationHistoryKeyFor } from "./renderer-primitives";
export { bookConversationLogicalKey } from "./renderer-state-key";

export type * from "./conversation-history";
export {
  CONVERSATION_HISTORY_PAGE_BYTES,
  CONVERSATION_HISTORY_BATCH_BYTES,
  CONVERSATION_HISTORY_TEXT_CHUNK_SIZE
} from "./conversation-history-limits";
export { conversationHistoryJsonBytes } from "./conversation-history-json-size";

export type * from "./conversation-export";

export * from "./revision-analysis";

export * from "./revision-analysis-defaults";
export * from "./revision-analysis-budget";

export type * from "./text-context-menu";

export * from "./marketplace-email";

export {
  MarketplaceLoginInputSchema,
  MarketplaceRegisterInputSchema
} from "./marketplace";

export { compareVersions } from "./update-version";

export type { WindowFrameAction, WindowFrameState } from "./window-frame";

export {
  SESSION_CONVERSATION_HISTORY_MAX_MESSAGES,
  SESSION_CONVERSATION_HISTORY_MAX_MESSAGE_LENGTH,
  SESSION_CONVERSATION_HISTORY_MAX_CONTENT_LENGTH
} from "./session/history-limits";
export { SESSION_PROMPT_MAX_MESSAGE_LENGTH } from "./session/prompt-limits";
export {
  conversationPromptTokenLimit,
  conversationPromptBudgetError,
  estimateConversationPromptTokens
} from "./session/prompt-budget";
export {
  PROPOSAL_SETTLEMENT_MAX_ITEMS,
  PROPOSAL_SETTLEMENT_TEXT_MAX_LENGTH,
  PROPOSAL_SETTLEMENT_TITLE_MAX_LENGTH
} from "./renderer-primitives";
export { ProposalSettlementSchema } from "./session/proposal-settlements";

export * from "./book-identity";
export * from "./image-models";
export * from "./web-search";
export * from "./dw-preset";
export type * from "./dw-preset-commands";
export type * from "./dw-preset-test-run";
export * from "./dw-preset-compile";
export * from "./dw-preset-member";
export * from "./dw-preset-member-factory";
export * from "./https-base-url";
export { ChatAssistantProjectRefSchema } from "./chat-assistant-base";
export { ExtrasAgentTaskSchema } from "./extras-agent/tasks";

export { reconcileLibraryOrder } from "./renderer-primitives";
export * from "./library-organization";

export * from "./library-structure";

export type * from "./document-versions";
export type * from "./writing-context";

export { isBookImagePath, parseBookImageLine } from "./renderer-primitives";
export * from "./book-images";

export type * from "./mystery";
export type * from "./local-backup";
export type * from "./antigravity";
export type * from "./official-agent";
export const DEFAULT_OFFICIAL_AGENT_GATEWAY_URL = "http://127.0.0.1:8787";
export type { ExternalAgentSelection } from "./session/external-agent";
export {
  LOCAL_BACKUP_FILE_EXTENSION,
  LOCAL_BACKUP_FORMAT_VERSION
} from "./local-backup";
export { getDefaultMysteryAgentProfile } from "./mystery/agent-defaults";
export {
  MYSTERY_AGENT_IDS,
  MysteryAgentSettingsInputSchema
} from "./mystery/agent-settings";
export { MysteryAgentTeamSettingsSchema } from "./mystery/agent-team";
export { mysteryDocumentTargetKey } from "./renderer-primitives";
export {
  MYSTERY_AGENTS_MD_MAX_CHARACTERS,
  MYSTERY_BOOK_GENRES,
  MYSTERY_BUILTIN_TRUTH_DOC_IDS,
  MYSTERY_BUILTIN_TRUTH_DOC_TITLES,
  MYSTERY_MAX_ACTS,
  MYSTERY_MAX_CLUE_ROUNDS,
  MYSTERY_MAX_ROLES,
  MYSTERY_MAX_TRUTH_DOCS,
  MYSTERY_NARRATIVE_PERSONS,
  MYSTERY_STAGES,
  MysteryBoardSpecSchema,
  MysteryBookGenreSchema,
  MysteryBookIdSchema,
  MysteryNarrativePersonSchema,
  buildEmptyMysteryWorkspaceIndex,
  createDefaultMysteryTruthDocuments,
  isMysteryPlayerVisibleTarget,
  mysteryCharCount,
  mysteryDocumentRelativePath,
  mysteryStageForTarget,
  mysteryTextRevision
} from "./mystery/manifest";
export {
  MYSTERY_EXPORT_FORMATS,
  MYSTERY_PLAYER_SCRIPT_LAYOUTS,
  MysteryExportBundleInputSchema,
  MysteryOperationBatchSchema,
  mysteryDocumentTitle,
  mysteryDocumentExistsInManifest,
  previewMysteryWorkspaceOperations
} from "./mystery/operations";
export {
  MysteryFileChangeSchema,
  MysteryMutationProposalPayloadSchema
} from "./mystery/proposals";
export {
  MysteryWorkspaceFocusSchema,
  MysteryWorkspaceRuntimeContextSchema
} from "./mystery/runtime-context";
