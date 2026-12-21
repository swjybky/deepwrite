import { z } from "zod";
import { AgentTeamWorkspaceTypeSchema } from "./agent-team-catalog";
import { EnvelopeBaseSchema } from "./envelope";
import { CreativePlotStagesSchema } from "./catalog/plot-stages";
import { LibraryOrganizationSchema } from "./library-organization";

export const LOCAL_BACKUP_FORMAT_VERSION = 2 as const;
export const LOCAL_BACKUP_MIN_APP_VERSION = "1.9.0" as const;
export const LOCAL_BACKUP_FILE_EXTENSION = ".dwbackup.zip" as const;
export const LOCAL_BACKUP_MAX_ARCHIVE_BYTES = 3 * 1024 * 1024 * 1024;
export const LOCAL_BACKUP_MAX_ENTRY_BYTES = 64 * 1024 * 1024;
export const LOCAL_BACKUP_MAX_ENTRIES = 65_534;

export const LOCAL_BACKUP_BUNDLE_IDS = [
  "model-configs",
  "workspace-agents",
  "preferences-appearance",
  "workspace-analysis-data",
  "conversation-history",
  "usage-records"
] as const;

export const LocalBackupBundleIdSchema = z.enum(LOCAL_BACKUP_BUNDLE_IDS);
export type LocalBackupBundleId = z.infer<typeof LocalBackupBundleIdSchema>;

export const LocalBackupBundleScopeSchema = z.enum(["workspace", "user-data"]);
export type LocalBackupBundleScope = z.infer<
  typeof LocalBackupBundleScopeSchema
>;

const LocalBackupItemKindSchema = z.enum([
  "book",
  "long-book",
  "mystery-book",
  "material-library",
  "material-group",
  "skill-library",
  "skill-group"
]);
export type LocalBackupItemKind = z.infer<typeof LocalBackupItemKindSchema>;

export const LocalBackupWorkSubtypeSchema = z.enum([
  "short",
  "script",
  "long",
  "wemedia",
  "academic",
  "mystery"
]);
export type LocalBackupWorkSubtype = z.infer<
  typeof LocalBackupWorkSubtypeSchema
>;

export const LocalBackupConflictPolicySchema = z.enum(["keep_both", "replace"]);
export type LocalBackupConflictPolicy = z.infer<
  typeof LocalBackupConflictPolicySchema
>;

export const LocalBackupPlatformSchema = z.enum(["darwin", "win32", "linux"]);
export type LocalBackupPlatform = z.infer<typeof LocalBackupPlatformSchema>;

const _LocalBackupErrorCodeSchema = z.enum([
  "local_backup.busy",
  "local_backup.workspace_required",
  "local_backup.insufficient_space",
  "local_backup.plot_stage_limit",
  "local_backup.inconsistent_project",
  "local_backup.invalid_archive",
  "local_backup.checksum_mismatch",
  "local_backup.unsupported_format_version",
  "local_backup.preview_expired",
  "local_backup.target_changed",
  "local_backup.switch_failed",
  "local_backup.canceled",
  "local_backup.test_only",
  "local_backup.operation_failed"
]);
export type LocalBackupErrorCode = z.infer<typeof _LocalBackupErrorCodeSchema>;

const LocalBackupInventoryItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    kind: LocalBackupItemKindSchema,
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    workSubtype: LocalBackupWorkSubtypeSchema.optional(),
    sizeBytes: z.number().int().nonnegative(),
    empty: z.boolean(),
    isUnbound: z.boolean().optional(),
    linkedMaterialIds: z.array(z.string().min(1)),
    linkedSkillIds: z.array(z.string().min(1)),
    memberIds: z.array(z.string().min(1)).optional()
  })
  .strict();
export type LocalBackupInventoryItem = z.infer<
  typeof LocalBackupInventoryItemSchema
>;

const LocalBackupInventoryUnavailableItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    kind: LocalBackupItemKindSchema,
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256)
  })
  .strict();
export type LocalBackupInventoryUnavailableItem = z.infer<
  typeof LocalBackupInventoryUnavailableItemSchema
>;

export const LocalBackupInventoryPresetItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    sizeBytes: z.number().int().nonnegative()
  })
  .strict();
export type LocalBackupInventoryPresetItem = z.infer<
  typeof LocalBackupInventoryPresetItemSchema
>;

export const LocalBackupInventoryTeamItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    workspaceType: AgentTeamWorkspaceTypeSchema,
    sizeBytes: z.number().int().nonnegative(),
    memberCount: z.number().int().nonnegative(),
    linkedPresetIds: z.array(z.string().min(1))
  })
  .strict();
export type LocalBackupInventoryTeamItem = z.infer<
  typeof LocalBackupInventoryTeamItemSchema
>;

export const LocalBackupInventoryBundleItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    id: LocalBackupBundleIdSchema,
    scope: LocalBackupBundleScopeSchema,
    defaultSelected: z.boolean(),
    available: z.boolean(),
    sizeBytes: z.number().int().nonnegative(),
    itemCount: z.number().int().nonnegative(),
    hasApiKeys: z.boolean().optional(),
    replacesLocal: z.boolean().optional()
  })
  .strict();
export type LocalBackupInventoryBundleItem = z.infer<
  typeof LocalBackupInventoryBundleItemSchema
>;

export const LocalBackupInventorySnapshotSchema = z
  .object({
    counts: z
      .object({
        works: z.number().int().nonnegative(),
        materials: z.number().int().nonnegative(),
        skills: z.number().int().nonnegative(),
        presets: z.number().int().nonnegative().optional(),
        teams: z.number().int().nonnegative().optional(),
        bundles: z.number().int().nonnegative().optional()
      })
      .strict(),
    items: z.array(LocalBackupInventoryItemSchema),
    unavailable: z.array(LocalBackupInventoryUnavailableItemSchema).optional(),
    presets: z.array(LocalBackupInventoryPresetItemSchema).optional(),
    agentTeams: z.array(LocalBackupInventoryTeamItemSchema).optional(),
    bundles: z.array(LocalBackupInventoryBundleItemSchema).optional()
  })
  .strict();
export type LocalBackupInventorySnapshot = z.infer<
  typeof LocalBackupInventorySnapshotSchema
>;

export const LocalBackupManifestItemSchema = z
  .object({
    kind: LocalBackupItemKindSchema,
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    workSubtype: LocalBackupWorkSubtypeSchema.optional(),
    isUnbound: z.boolean().optional(),
    sizeBytes: z.number().int().nonnegative(),
    hash: z.string().regex(/^[0-9a-f]{64}$/u)
  })
  .strict();
export type LocalBackupManifestItem = z.infer<
  typeof LocalBackupManifestItemSchema
>;

export const LocalBackupManifestPresetItemSchema = z
  .object({
    id: z.string().min(1).max(512),
    name: z.string().min(1).max(256),
    sizeBytes: z.number().int().nonnegative(),
    hash: z.string().regex(/^[0-9a-f]{64}$/u)
  })
  .strict();
export type LocalBackupManifestPresetItem = z.infer<
  typeof LocalBackupManifestPresetItemSchema
>;

export const LocalBackupManifestTeamItemSchema = z
  .object({
    id: z.string().min(1).max(512),
    name: z.string().min(1).max(256),
    workspaceType: AgentTeamWorkspaceTypeSchema,
    sizeBytes: z.number().int().nonnegative(),
    hash: z.string().regex(/^[0-9a-f]{64}$/u)
  })
  .strict();
export type LocalBackupManifestTeamItem = z.infer<
  typeof LocalBackupManifestTeamItemSchema
>;

export const LocalBackupManifestTeamStateSchema = z
  .object({
    enabledTeamIds: z.record(z.string().min(1), z.string().min(1)).optional(),
    bookBindings: z
      .record(z.string().min(1), z.array(z.string().min(1)))
      .optional()
  })
  .strict();
export type LocalBackupManifestTeamState = z.infer<
  typeof LocalBackupManifestTeamStateSchema
>;

export const LocalBackupManifestBundleItemSchema = z
  .object({
    id: LocalBackupBundleIdSchema,
    scope: LocalBackupBundleScopeSchema,
    sizeBytes: z.number().int().nonnegative(),
    itemCount: z.number().int().nonnegative(),
    hash: z.string().regex(/^[0-9a-f]{64}$/u),
    includesApiKeys: z.boolean().optional(),
    replacesLocal: z.boolean().optional()
  })
  .strict();
export type LocalBackupManifestBundleItem = z.infer<
  typeof LocalBackupManifestBundleItemSchema
>;

export const LocalBackupManifestSchema = z
  .object({
    formatVersion: z.union([z.literal(1), z.literal(2)]),
    minAppVersion: z.string().min(1).max(64),
    appVersion: z.string().min(1).max(64),
    exportedAt: z.string().datetime(),
    platform: LocalBackupPlatformSchema,
    creativePlotStages: CreativePlotStagesSchema,
    libraryOrganization: LibraryOrganizationSchema.optional(),
    items: z.array(LocalBackupManifestItemSchema),
    presets: z.array(LocalBackupManifestPresetItemSchema).optional(),
    agentTeams: z.array(LocalBackupManifestTeamItemSchema).optional(),
    teamState: LocalBackupManifestTeamStateSchema.optional(),
    bundles: z.array(LocalBackupManifestBundleItemSchema).optional(),
    includesApiKeys: z.boolean().optional(),
    sha256ByPath: z.record(
      z.string().min(1),
      z.string().regex(/^[0-9a-f]{64}$/u)
    )
  })
  .strict();
export type LocalBackupManifest = z.infer<typeof LocalBackupManifestSchema>;

const LocalBackupPreviewStatusSchema = z.enum([
  "new",
  "conflict_same_id",
  "identical",
  "builtin_skipped"
]);
export type LocalBackupPreviewStatus = z.infer<
  typeof LocalBackupPreviewStatusSchema
>;

export const LocalBackupPreviewItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    kind: LocalBackupItemKindSchema,
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    workSubtype: LocalBackupWorkSubtypeSchema.optional(),
    isUnbound: z.boolean().optional(),
    sizeBytes: z.number().int().nonnegative(),
    status: LocalBackupPreviewStatusSchema,
    hasTitleCollision: z.boolean().optional()
  })
  .strict();
export type LocalBackupPreviewItem = z.infer<
  typeof LocalBackupPreviewItemSchema
>;

export const LocalBackupPreviewPresetItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    sizeBytes: z.number().int().nonnegative(),
    status: LocalBackupPreviewStatusSchema,
    hasTitleCollision: z.boolean().optional()
  })
  .strict();
export type LocalBackupPreviewPresetItem = z.infer<
  typeof LocalBackupPreviewPresetItemSchema
>;

export const LocalBackupPreviewTeamItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    workspaceType: AgentTeamWorkspaceTypeSchema,
    sizeBytes: z.number().int().nonnegative(),
    status: LocalBackupPreviewStatusSchema,
    hasTitleCollision: z.boolean().optional()
  })
  .strict();
export type LocalBackupPreviewTeamItem = z.infer<
  typeof LocalBackupPreviewTeamItemSchema
>;

export const LocalBackupPreviewBundleItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    id: LocalBackupBundleIdSchema,
    scope: LocalBackupBundleScopeSchema,
    sizeBytes: z.number().int().nonnegative(),
    itemCount: z.number().int().nonnegative(),
    status: LocalBackupPreviewStatusSchema,
    includesApiKeys: z.boolean().optional(),
    replacesLocal: z.boolean().optional(),
    defaultSelected: z.boolean().optional()
  })
  .strict();
export type LocalBackupPreviewBundleItem = z.infer<
  typeof LocalBackupPreviewBundleItemSchema
>;

const LocalBackupImportPreviewSummarySchema = z
  .object({
    fileName: z.string().min(1),
    formatVersion: z.union([z.literal(1), z.literal(2)]).optional(),
    includesApiKeys: z.boolean().optional(),
    sourcePlatform: LocalBackupPlatformSchema,
    exportedAt: z.string().datetime(),
    appVersion: z.string().min(1),
    totalItems: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
    availableDiskBytes: z.number().int().nonnegative(),
    requiredDiskBytes: z.number().int().nonnegative(),
    diskSpaceSufficient: z.boolean(),
    items: z.array(LocalBackupPreviewItemSchema),
    presets: z.array(LocalBackupPreviewPresetItemSchema).optional(),
    agentTeams: z.array(LocalBackupPreviewTeamItemSchema).optional(),
    bundles: z.array(LocalBackupPreviewBundleItemSchema).optional()
  })
  .strict();

export const LocalBackupImportPreviewSchema =
  LocalBackupImportPreviewSummarySchema.extend({
    previewId: z.string().min(1),
    expiresAt: z.string().datetime()
  }).strict();
export type LocalBackupImportPreview = z.infer<
  typeof LocalBackupImportPreviewSchema
>;

export const LocalBackupCorePreviewResultSchema = z
  .object({
    preview: LocalBackupImportPreviewSummarySchema,
    localHashes: z.record(z.string().min(1), z.string()),
    archiveTeams: z.array(LocalBackupManifestTeamItemSchema).optional(),
    archiveUserBundles: z.array(LocalBackupManifestBundleItemSchema).optional()
  })
  .strict();
export type LocalBackupCorePreviewResult = z.infer<
  typeof LocalBackupCorePreviewResultSchema
>;

const LocalBackupExportPackageInputSchema = z
  .object({
    selectedKeys: z.array(z.string().min(1).max(600)).min(1).max(10_000),
    includeApiKeys: z.boolean().optional()
  })
  .strict();
type LocalBackupExportPackageInput = z.infer<
  typeof LocalBackupExportPackageInputSchema
>;

export const LocalBackupExportResultSchema = z
  .object({
    filePath: z.string().min(1),
    itemCount: z.number().int().nonnegative(),
    archiveBytes: z.number().int().nonnegative()
  })
  .strict();
export type LocalBackupExportResult = z.infer<
  typeof LocalBackupExportResultSchema
>;

const LocalBackupOpenExportFolderInputSchema = z
  .object({
    filePath: z.string().min(1)
  })
  .strict();

export const LocalBackupOpenExportFolderResultSchema = z
  .object({
    opened: z.literal(true)
  })
  .strict();

export const LocalBackupCancelExportResultSchema = z
  .object({
    canceled: z.boolean()
  })
  .strict();
type LocalBackupCancelExportResult = z.infer<
  typeof LocalBackupCancelExportResultSchema
>;

export const LocalBackupApplyImportInputSchema = z
  .object({
    previewId: z.string().min(1),
    selectedKeys: z.array(z.string().min(1).max(600)).max(10_000),
    conflictPolicy: LocalBackupConflictPolicySchema,
    confirmReplace: z.boolean().optional()
  })
  .strict();
type LocalBackupApplyImportInput = z.infer<
  typeof LocalBackupApplyImportInputSchema
>;

export const LocalBackupImportResultSchema = z
  .object({
    added: z.number().int().nonnegative(),
    duplicated: z.number().int().nonnegative(),
    replaced: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    danglingBindingsRemoved: z.number().int().nonnegative(),
    warnings: z.array(z.string()),
    importedBundles: z.array(LocalBackupBundleIdSchema).optional(),
    apiKeysImported: z.number().int().nonnegative().optional(),
    apiKeysSkipped: z.number().int().nonnegative().optional()
  })
  .strict();
export type LocalBackupImportResult = z.infer<
  typeof LocalBackupImportResultSchema
>;

export const LocalBackupCoreIdMapsSchema = z
  .object({
    books: z.record(z.string().min(1), z.string().min(1)),
    materials: z.record(z.string().min(1), z.string().min(1)),
    skills: z.record(z.string().min(1), z.string().min(1)),
    presets: z.record(z.string().min(1), z.string().min(1))
  })
  .strict();
export type LocalBackupCoreIdMaps = z.infer<typeof LocalBackupCoreIdMapsSchema>;

export const LocalBackupCoreApplyImportResultSchema =
  LocalBackupImportResultSchema.extend({
    idMaps: LocalBackupCoreIdMapsSchema.optional(),
    teamState: LocalBackupManifestTeamStateSchema.optional(),
    extractedTeams: z.array(LocalBackupManifestTeamItemSchema).optional(),
    extractedUserBundles: z
      .array(LocalBackupManifestBundleItemSchema)
      .optional()
  }).strict();
export type LocalBackupCoreApplyImportResult = z.infer<
  typeof LocalBackupCoreApplyImportResultSchema
>;

const LocalBackupDiscardPreviewInputSchema = z
  .object({
    previewId: z.string().min(1)
  })
  .strict();

export const LocalBackupDiscardPreviewResultSchema = z
  .object({
    discarded: z.boolean()
  })
  .strict();

const LocalBackupSetTestDialogPathsInputSchema = z
  .object({
    savePath: z.string().min(1).nullable().optional(),
    openPath: z.string().min(1).nullable().optional()
  })
  .strict();
type LocalBackupSetTestDialogPathsInput = z.infer<
  typeof LocalBackupSetTestDialogPathsInputSchema
>;

export const LocalBackupStagedUserDataInputSchema = z
  .object({
    stagingDir: z.string().min(1),
    agentTeams: z.array(LocalBackupManifestTeamItemSchema),
    teamState: LocalBackupManifestTeamStateSchema.optional(),
    bundles: z.array(LocalBackupManifestBundleItemSchema),
    includesApiKeys: z.boolean()
  })
  .strict();
export type LocalBackupStagedUserDataInput = z.infer<
  typeof LocalBackupStagedUserDataInputSchema
>;

export const LocalBackupCoreInventoryInputSchema = z
  .object({
    workspaceDirectory: z.string().min(1).optional()
  })
  .strict();

export const LocalBackupCoreExportAtPathInputSchema = z
  .object({
    exportId: z.string().min(1),
    targetPath: z.string().min(1),
    selectedKeys: z.array(z.string().min(1).max(600)).min(1).max(10_000),
    appVersion: z.string().min(1),
    platform: LocalBackupPlatformSchema,
    workspaceDirectory: z.string().min(1).optional(),
    includeApiKeys: z.boolean().optional(),
    stagedUserData: LocalBackupStagedUserDataInputSchema.optional()
  })
  .strict();

export const LocalBackupCoreCancelExportInputSchema = z
  .object({
    exportId: z.string().min(1)
  })
  .strict();

export const LocalBackupCorePreviewImportAtPathInputSchema = z
  .object({
    archivePath: z.string().min(1),
    workspaceDirectory: z.string().min(1)
  })
  .strict();

export const LocalBackupCoreApplyImportAtPathInputSchema = z
  .object({
    archivePath: z.string().min(1),
    workspaceDirectory: z.string().min(1),
    selectedKeys: z.array(z.string().min(1).max(600)).max(10_000),
    conflictPolicy: LocalBackupConflictPolicySchema,
    expectedLocalHashes: z.record(z.string().min(1), z.string()),
    extractUserDataToDir: z.string().min(1).optional()
  })
  .strict();
export type LocalBackupCoreApplyImportAtPathInput = z.infer<
  typeof LocalBackupCoreApplyImportAtPathInputSchema
>;

const LocalBackupGetInventoryCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("localBackup.getInventory"),
  payload: z.object({}).strict()
});

const LocalBackupExportPackageCommandEnvelopeSchema = EnvelopeBaseSchema.extend(
  {
    type: z.literal("localBackup.exportPackage"),
    payload: LocalBackupExportPackageInputSchema
  }
);

const LocalBackupCancelExportCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("localBackup.cancelExport"),
  payload: z.object({}).strict()
});

const LocalBackupOpenExportFolderCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("localBackup.openExportFolder"),
    payload: LocalBackupOpenExportFolderInputSchema
  });

const LocalBackupChooseImportPackageCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("localBackup.chooseImportPackage"),
    payload: z.object({}).strict()
  });

const LocalBackupApplyImportCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("localBackup.applyImport"),
  payload: LocalBackupApplyImportInputSchema
});

const LocalBackupDiscardImportPreviewCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("localBackup.discardImportPreview"),
    payload: LocalBackupDiscardPreviewInputSchema
  });

const LocalBackupSetTestDialogPathsCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("localBackup.setTestDialogPaths"),
    payload: LocalBackupSetTestDialogPathsInputSchema
  });

const LocalBackupCoreInventoryCommandEnvelopeSchema = EnvelopeBaseSchema.extend(
  {
    type: z.literal("localBackup.coreInventory"),
    payload: LocalBackupCoreInventoryInputSchema
  }
);

const LocalBackupCoreExportAtPathCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("localBackup.coreExportAtPath"),
    payload: LocalBackupCoreExportAtPathInputSchema
  });

const LocalBackupCoreCancelExportCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("localBackup.coreCancelExport"),
    payload: LocalBackupCoreCancelExportInputSchema
  });

const LocalBackupCorePreviewImportAtPathCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("localBackup.corePreviewImportAtPath"),
    payload: LocalBackupCorePreviewImportAtPathInputSchema
  });

const LocalBackupCoreApplyImportAtPathCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("localBackup.coreApplyImportAtPath"),
    payload: LocalBackupCoreApplyImportAtPathInputSchema
  });

export const LocalBackupCommandSchemas = [
  LocalBackupGetInventoryCommandEnvelopeSchema,
  LocalBackupExportPackageCommandEnvelopeSchema,
  LocalBackupCancelExportCommandEnvelopeSchema,
  LocalBackupOpenExportFolderCommandEnvelopeSchema,
  LocalBackupChooseImportPackageCommandEnvelopeSchema,
  LocalBackupApplyImportCommandEnvelopeSchema,
  LocalBackupDiscardImportPreviewCommandEnvelopeSchema,
  LocalBackupSetTestDialogPathsCommandEnvelopeSchema,
  LocalBackupCoreInventoryCommandEnvelopeSchema,
  LocalBackupCoreExportAtPathCommandEnvelopeSchema,
  LocalBackupCoreCancelExportCommandEnvelopeSchema,
  LocalBackupCorePreviewImportAtPathCommandEnvelopeSchema,
  LocalBackupCoreApplyImportAtPathCommandEnvelopeSchema
] as const;

export interface LocalBackupApi {
  getInventory(): Promise<LocalBackupInventorySnapshot>;
  exportPackage(
    input: LocalBackupExportPackageInput
  ): Promise<LocalBackupExportResult | null>;
  cancelExport(): Promise<LocalBackupCancelExportResult>;
  openExportFolder(filePath: string): Promise<void>;
  chooseImportPackage(): Promise<LocalBackupImportPreview | null>;
  applyImport(
    input: LocalBackupApplyImportInput
  ): Promise<LocalBackupImportResult>;
  discardImportPreview(previewId: string): Promise<void>;
  setTestDialogPaths?(input: LocalBackupSetTestDialogPathsInput): Promise<void>;
}
