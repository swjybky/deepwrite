import { z } from "zod";
import {
  AgentTeamProfileSchema,
  AgentTeamWorkspaceTypeSchema
} from "./agent-team-catalog";
import { CreativePlotStagesSchema } from "./catalog/plot-stages";
import { DwPresetSchema } from "./dw-preset";
import { EnvelopeBaseSchema } from "./envelope";
import { LibraryOrganizationSchema } from "./library-organization";
import {
  LocalBackupConflictPolicySchema,
  LocalBackupManifestItemSchema,
  LocalBackupPlatformSchema,
  LocalBackupPreviewItemSchema,
  LocalBackupWorkSubtypeSchema
} from "./local-backup";

export const BOOK_SHARE_FORMAT = "deepwrite.book-share" as const;
export const BOOK_SHARE_FORMAT_VERSION = 1 as const;
export const BOOK_SHARE_MIN_APP_VERSION = "1.9.0" as const;

export const BookShareWorkKindSchema = z.enum([
  "book",
  "long-book",
  "mystery-book"
]);
export type BookShareWorkKind = z.infer<typeof BookShareWorkKindSchema>;

export const BookShareScopeSchema = z.enum(["book", "all"]);
export type BookShareScope = z.infer<typeof BookShareScopeSchema>;

export const BookSharePackageTypeSchema = z.enum(["book-only", "book-bundle"]);
export type BookSharePackageType = z.infer<typeof BookSharePackageTypeSchema>;

export const BookShareAuxiliaryStatusSchema = z.enum([
  "new",
  "conflict_same_id",
  "conflict_same_name",
  "identical"
]);
export type BookShareAuxiliaryStatus = z.infer<
  typeof BookShareAuxiliaryStatusSchema
>;

export const BookShareImportOutcomeSchema = z.enum([
  "added",
  "duplicated",
  "replaced",
  "skipped"
]);
export type BookShareImportOutcome = z.infer<
  typeof BookShareImportOutcomeSchema
>;

export const BookShareExportResourceItemSchema = z
  .object({
    key: z.string().min(1).max(600),
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    sizeBytes: z.number().int().nonnegative()
  })
  .strict();
export type BookShareExportResourceItem = z.infer<
  typeof BookShareExportResourceItemSchema
>;

export const BookShareExportTeamSummarySchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    workspaceType: AgentTeamWorkspaceTypeSchema,
    presetCount: z.number().int().nonnegative()
  })
  .strict();
export type BookShareExportTeamSummary = z.infer<
  typeof BookShareExportTeamSummarySchema
>;

export const BookShareExportPresetSummarySchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    version: z.number().int().positive()
  })
  .strict();
export type BookShareExportPresetSummary = z.infer<
  typeof BookShareExportPresetSummarySchema
>;

export const BookShareExportSummarySchema = z
  .object({
    book: z
      .object({
        key: z.string().min(1).max(600),
        kind: BookShareWorkKindSchema,
        id: z.string().min(1).max(512),
        title: z.string().min(1).max(256),
        workSubtype: LocalBackupWorkSubtypeSchema,
        sizeBytes: z.number().int().nonnegative()
      })
      .strict(),
    materials: z.array(BookShareExportResourceItemSchema),
    skills: z.array(BookShareExportResourceItemSchema),
    teams: z.array(BookShareExportTeamSummarySchema),
    builtinTeamIds: z.array(z.string().min(1).max(120)),
    presets: z.array(BookShareExportPresetSummarySchema),
    totalAllBytes: z.number().int().nonnegative()
  })
  .strict();
export type BookShareExportSummary = z.infer<
  typeof BookShareExportSummarySchema
>;

export const BookShareCoreInspectResultSchema = z
  .object({
    book: BookShareExportSummarySchema.shape.book,
    materials: z.array(BookShareExportResourceItemSchema),
    skills: z.array(BookShareExportResourceItemSchema),
    presets: z.array(BookShareExportPresetSummarySchema)
  })
  .strict();
export type BookShareCoreInspectResult = z.infer<
  typeof BookShareCoreInspectResultSchema
>;

export const BookShareManifestTeamEntrySchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    workspaceType: AgentTeamWorkspaceTypeSchema,
    archivePath: z.string().min(1).max(256),
    hash: z.string().regex(/^[0-9a-f]{64}$/u)
  })
  .strict();
export type BookShareManifestTeamEntry = z.infer<
  typeof BookShareManifestTeamEntrySchema
>;

export const BookShareManifestPresetEntrySchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    version: z.number().int().positive(),
    archivePath: z.string().min(1).max(256),
    hash: z.string().regex(/^[0-9a-f]{64}$/u)
  })
  .strict();
export type BookShareManifestPresetEntry = z.infer<
  typeof BookShareManifestPresetEntrySchema
>;

export const BookShareManifestSchema = z
  .object({
    format: z.literal(BOOK_SHARE_FORMAT),
    formatVersion: z.literal(BOOK_SHARE_FORMAT_VERSION),
    minAppVersion: z.string().min(1).max(64),
    appVersion: z.string().min(1).max(64),
    exportedAt: z.string().datetime(),
    platform: LocalBackupPlatformSchema,
    primaryBookKey: z.string().min(1).max(600),
    creativePlotStages: CreativePlotStagesSchema,
    libraryOrganization: LibraryOrganizationSchema.optional(),
    items: z.array(LocalBackupManifestItemSchema).min(1),
    boundTeamIds: z.array(z.string().min(1).max(120)),
    teams: z.array(BookShareManifestTeamEntrySchema),
    presets: z.array(BookShareManifestPresetEntrySchema),
    sha256ByPath: z.record(
      z.string().min(1),
      z.string().regex(/^[0-9a-f]{64}$/u)
    )
  })
  .strict();
export type BookShareManifest = z.infer<typeof BookShareManifestSchema>;

export const BookShareInspectExportInputSchema = z
  .object({
    kind: BookShareWorkKindSchema,
    bookId: z.string().trim().min(1).max(512)
  })
  .strict();
export type BookShareInspectExportInput = z.infer<
  typeof BookShareInspectExportInputSchema
>;

export const BookShareExportInputSchema = z
  .object({
    kind: BookShareWorkKindSchema,
    bookId: z.string().trim().min(1).max(512),
    scope: BookShareScopeSchema
  })
  .strict();
export type BookShareExportInput = z.infer<typeof BookShareExportInputSchema>;

export const BookShareExportResultSchema = z
  .object({
    filePath: z.string().min(1),
    scope: BookShareScopeSchema,
    bookTitle: z.string().min(1).max(256),
    archiveBytes: z.number().int().nonnegative(),
    materialCount: z.number().int().nonnegative(),
    skillCount: z.number().int().nonnegative(),
    teamCount: z.number().int().nonnegative(),
    presetCount: z.number().int().nonnegative()
  })
  .strict();
export type BookShareExportResult = z.infer<typeof BookShareExportResultSchema>;

export const BookSharePreviewTeamItemSchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    workspaceType: AgentTeamWorkspaceTypeSchema,
    status: BookShareAuxiliaryStatusSchema,
    existingTeamId: z.string().min(1).max(120).optional(),
    existingTeamName: z.string().min(1).max(120).optional(),
    presetIds: z.array(z.string().min(1).max(120))
  })
  .strict();
export type BookSharePreviewTeamItem = z.infer<
  typeof BookSharePreviewTeamItemSchema
>;

export const BookSharePreviewPresetItemSchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(120),
    version: z.number().int().positive(),
    status: BookShareAuxiliaryStatusSchema,
    existingPresetId: z.string().min(1).max(120).optional(),
    existingPresetName: z.string().min(1).max(120).optional()
  })
  .strict();
export type BookSharePreviewPresetItem = z.infer<
  typeof BookSharePreviewPresetItemSchema
>;

const BookShareImportPreviewBaseSchema = z
  .object({
    fileName: z.string().min(1),
    packageType: BookSharePackageTypeSchema,
    sourcePlatform: LocalBackupPlatformSchema.optional(),
    exportedAt: z.string().datetime().optional(),
    appVersion: z.string().min(1).optional(),
    totalBytes: z.number().int().nonnegative(),
    availableDiskBytes: z.number().int().nonnegative(),
    requiredDiskBytes: z.number().int().nonnegative(),
    diskSpaceSufficient: z.boolean(),
    primaryBookKey: z.string().min(1).max(600),
    book: LocalBackupPreviewItemSchema,
    materials: z.array(LocalBackupPreviewItemSchema),
    skills: z.array(LocalBackupPreviewItemSchema),
    presets: z.array(BookSharePreviewPresetItemSchema)
  })
  .strict();

export const BookShareImportPreviewSchema =
  BookShareImportPreviewBaseSchema.extend({
    previewId: z.string().min(1),
    expiresAt: z.string().datetime(),
    teams: z.array(BookSharePreviewTeamItemSchema)
  }).strict();
export type BookShareImportPreview = z.infer<
  typeof BookShareImportPreviewSchema
>;

export const BookShareCorePreviewResultSchema = z
  .object({
    preview: BookShareImportPreviewBaseSchema,
    localHashes: z.record(z.string().min(1), z.string()),
    boundTeamIds: z.array(z.string().min(1).max(120)),
    archiveTeams: z.array(AgentTeamProfileSchema)
  })
  .strict();
export type BookShareCorePreviewResult = z.infer<
  typeof BookShareCorePreviewResultSchema
>;

export const BookShareApplyImportInputSchema = z
  .object({
    previewId: z.string().min(1),
    selectedMaterialKeys: z.array(z.string().min(1).max(600)).max(2_000),
    selectedSkillKeys: z.array(z.string().min(1).max(600)).max(2_000),
    selectedTeamIds: z.array(z.string().min(1).max(120)).max(200),
    selectedPresetIds: z.array(z.string().min(1).max(120)).max(500),
    conflictPolicy: LocalBackupConflictPolicySchema,
    confirmReplace: z.boolean().optional()
  })
  .strict();
export type BookShareApplyImportInput = z.infer<
  typeof BookShareApplyImportInputSchema
>;

const BookShareCategoryCountsSchema = z
  .object({
    added: z.number().int().nonnegative(),
    duplicated: z.number().int().nonnegative(),
    replaced: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative()
  })
  .strict();
export type BookShareCategoryCounts = z.infer<
  typeof BookShareCategoryCountsSchema
>;

const BookShareImportedBookSchema = z
  .object({
    kind: BookShareWorkKindSchema,
    id: z.string().min(1).max(512),
    title: z.string().min(1).max(256),
    workSubtype: LocalBackupWorkSubtypeSchema,
    outcome: BookShareImportOutcomeSchema
  })
  .strict();

export const BookShareImportResultSchema = z
  .object({
    importedBook: BookShareImportedBookSchema,
    materials: BookShareCategoryCountsSchema,
    skills: BookShareCategoryCountsSchema,
    teams: BookShareCategoryCountsSchema,
    presets: BookShareCategoryCountsSchema,
    boundTeamCount: z.number().int().nonnegative(),
    danglingBindingsRemoved: z.number().int().nonnegative(),
    warnings: z.array(z.string())
  })
  .strict();
export type BookShareImportResult = z.infer<typeof BookShareImportResultSchema>;

export const BookShareCoreApplyResultSchema = z
  .object({
    importedBook: BookShareImportedBookSchema,
    materials: BookShareCategoryCountsSchema,
    skills: BookShareCategoryCountsSchema,
    presets: BookShareCategoryCountsSchema,
    presetIdRemap: z.record(z.string().min(1), z.string().min(1)),
    archiveTeams: z.array(AgentTeamProfileSchema),
    boundTeamIds: z.array(z.string().min(1).max(120)),
    danglingBindingsRemoved: z.number().int().nonnegative(),
    warnings: z.array(z.string())
  })
  .strict();
export type BookShareCoreApplyResult = z.infer<
  typeof BookShareCoreApplyResultSchema
>;

const BookShareOpenExportFolderInputSchema = z
  .object({
    filePath: z.string().min(1)
  })
  .strict();

export const BookShareOpenExportFolderResultSchema = z
  .object({
    opened: z.literal(true)
  })
  .strict();

const BookShareDiscardPreviewInputSchema = z
  .object({
    previewId: z.string().min(1)
  })
  .strict();

export const BookShareDiscardPreviewResultSchema = z
  .object({
    discarded: z.boolean()
  })
  .strict();

const BookShareSetTestDialogPathsInputSchema = z
  .object({
    savePath: z.string().min(1).nullable().optional(),
    openPath: z.string().min(1).nullable().optional()
  })
  .strict();
type BookShareSetTestDialogPathsInput = z.infer<
  typeof BookShareSetTestDialogPathsInputSchema
>;

export const BookShareCoreInspectInputSchema = z
  .object({
    kind: BookShareWorkKindSchema,
    bookId: z.string().trim().min(1).max(512),
    workspaceDirectory: z.string().min(1).nullable().optional(),
    embeddedPresets: z.array(DwPresetSchema).optional()
  })
  .strict();

export const BookShareCoreExportAtPathInputSchema = z
  .object({
    targetPath: z.string().min(1),
    kind: BookShareWorkKindSchema,
    bookId: z.string().trim().min(1).max(512),
    scope: BookShareScopeSchema,
    appVersion: z.string().min(1),
    platform: LocalBackupPlatformSchema,
    workspaceDirectory: z.string().min(1).nullable().optional(),
    boundTeamIds: z.array(z.string().min(1).max(120)).optional(),
    teams: z.array(AgentTeamProfileSchema).optional(),
    embeddedPresets: z.array(DwPresetSchema).optional()
  })
  .strict();

export const BookShareCorePreviewImportAtPathInputSchema = z
  .object({
    archivePath: z.string().min(1),
    workspaceDirectory: z.string().min(1)
  })
  .strict();

export const BookShareCoreApplyImportAtPathInputSchema = z
  .object({
    archivePath: z.string().min(1),
    workspaceDirectory: z.string().min(1),
    selectedMaterialKeys: z.array(z.string().min(1).max(600)).max(2_000),
    selectedSkillKeys: z.array(z.string().min(1).max(600)).max(2_000),
    selectedPresetIds: z.array(z.string().min(1).max(120)).max(500),
    conflictPolicy: LocalBackupConflictPolicySchema,
    expectedLocalHashes: z.record(z.string().min(1), z.string())
  })
  .strict();

const BookShareInspectExportCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("bookShare.inspectExport"),
  payload: BookShareInspectExportInputSchema
});

const BookShareExportCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("bookShare.export"),
  payload: BookShareExportInputSchema
});

const BookShareOpenExportFolderCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("bookShare.openExportFolder"),
    payload: BookShareOpenExportFolderInputSchema
  });

const BookShareChooseImportPackageCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("bookShare.chooseImportPackage"),
    payload: z.object({}).strict()
  });

const BookShareApplyImportCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("bookShare.applyImport"),
  payload: BookShareApplyImportInputSchema
});

const BookShareDiscardImportPreviewCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("bookShare.discardImportPreview"),
    payload: BookShareDiscardPreviewInputSchema
  });

const BookShareSetTestDialogPathsCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("bookShare.setTestDialogPaths"),
    payload: BookShareSetTestDialogPathsInputSchema
  });

const BookShareCoreInspectCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("bookShare.coreInspectExport"),
  payload: BookShareCoreInspectInputSchema
});

const BookShareCoreExportAtPathCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("bookShare.coreExportAtPath"),
    payload: BookShareCoreExportAtPathInputSchema
  });

const BookShareCorePreviewImportAtPathCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("bookShare.corePreviewImportAtPath"),
    payload: BookShareCorePreviewImportAtPathInputSchema
  });

const BookShareCoreApplyImportAtPathCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("bookShare.coreApplyImportAtPath"),
    payload: BookShareCoreApplyImportAtPathInputSchema
  });

export const BookShareCommandSchemas = [
  BookShareInspectExportCommandEnvelopeSchema,
  BookShareExportCommandEnvelopeSchema,
  BookShareOpenExportFolderCommandEnvelopeSchema,
  BookShareChooseImportPackageCommandEnvelopeSchema,
  BookShareApplyImportCommandEnvelopeSchema,
  BookShareDiscardImportPreviewCommandEnvelopeSchema,
  BookShareSetTestDialogPathsCommandEnvelopeSchema,
  BookShareCoreInspectCommandEnvelopeSchema,
  BookShareCoreExportAtPathCommandEnvelopeSchema,
  BookShareCorePreviewImportAtPathCommandEnvelopeSchema,
  BookShareCoreApplyImportAtPathCommandEnvelopeSchema
] as const;

export interface BookShareApi {
  inspectExport(
    input: BookShareInspectExportInput
  ): Promise<BookShareExportSummary>;
  export(input: BookShareExportInput): Promise<BookShareExportResult | null>;
  openExportFolder(filePath: string): Promise<void>;
  chooseImportPackage(): Promise<BookShareImportPreview | null>;
  applyImport(input: BookShareApplyImportInput): Promise<BookShareImportResult>;
  discardImportPreview(previewId: string): Promise<void>;
  setTestDialogPaths?(input: BookShareSetTestDialogPathsInput): Promise<void>;
}
