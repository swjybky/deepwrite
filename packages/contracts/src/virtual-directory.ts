import { z } from "zod";
import { EnvelopeBaseSchema } from "./envelope";

const bookId = z.string().trim().min(1);
const bookType = z.enum([
  "short",
  "script",
  "long",
  "wemedia",
  "academic",
  "mystery"
]);
const enabled = z.boolean();
const folderName = z
  .string()
  .min(1)
  .refine((name) => !/[\\/]/u.test(name) && name !== "." && name !== "..");
export const MappedBookEntrySchema = z.object({
  bookId,
  bookType,
  folderName,
  enabled: enabled.default(true),
  createdAt: z.string(),
  lastSyncedAt: z.string().nullable().default(null)
});
export type MappedBookEntry = z.infer<typeof MappedBookEntrySchema>;
export const VirtualDirectorySettingsSchema = z.object({
  version: z.literal(2),
  enabled: enabled.default(false),
  rootPath: z.string().nullable().default(null),
  includeGlobalLibrary: enabled.default(true),
  mappedBooks: z.array(MappedBookEntrySchema).default([])
});
export type VirtualDirectorySettings = z.infer<
  typeof VirtualDirectorySettingsSchema
>;
const status = z.enum(["syncing", "paused", "warning", "error"]);
export type VirtualDirectoryBookStatus = z.infer<typeof status>;
export type VirtualDirectoryRootErrorCode =
  | "virtualDirectory.root.not_absolute"
  | "virtualDirectory.root.protected_home"
  | "virtualDirectory.root.protected_system"
  | "virtualDirectory.root.overlaps_workspace"
  | "virtualDirectory.root.overlaps_user_data"
  | "virtualDirectory.root.overlaps_configuration"
  | "virtualDirectory.root.overlaps_installation"
  | "virtualDirectory.root.symlink"
  | "virtualDirectory.root.git_repository"
  | "virtualDirectory.root.not_empty";
const text = z.string();
export const VirtualDirectoryConflictSchema = z.object({
  id: text,
  bookId,
  relPath: text,
  conflictCopyRelPath: text,
  targetIdentity: text.optional(),
  assetKey: text.optional(),
  otherBookTitle: text.optional(),
  localText: text,
  truthText: text,
  truthRevision: text.optional(),
  localUpdatedAt: text.optional(),
  truthUpdatedAt: text.optional(),
  detectedAt: text
});
export type VirtualDirectoryConflict = z.infer<
  typeof VirtualDirectoryConflictSchema
>;
export const VirtualDirectoryCircuitBreakerAlertSchema = z.object({
  trippedAt: text,
  deletedCount: z.number(),
  windowMs: z.number(),
  restoredPaths: z.array(text),
  message: text
});
export type VirtualDirectoryCircuitBreakerAlert = z.infer<
  typeof VirtualDirectoryCircuitBreakerAlertSchema
>;
const mapped = MappedBookEntrySchema.omit({ createdAt: true }).extend({
  title: text,
  fullPath: text,
  status,
  conflict: VirtualDirectoryConflictSchema.nullable(),
  conflicts: z.array(VirtualDirectoryConflictSchema).default([]),
  circuitBreaker: VirtualDirectoryCircuitBreakerAlertSchema.nullable(),
  activeCounts: z.record(text, z.number()).optional(),
  error: text.optional()
});
const available = z.object({
  bookId,
  title: text,
  bookType,
  suggestedFolderName: text,
  alreadyMapped: z.boolean()
});
const activity = z.object({
  id: text,
  time: text,
  bookId,
  bookLabel: text,
  message: text,
  result: text,
  tone: z.enum(["ok", "warn", "error"])
});
export type VirtualDirectoryActivityItem = z.infer<typeof activity>;
export const VirtualDirectoryOverviewSchema = z.object({
  enabled,
  rootPath: text,
  defaultRootPath: text,
  includeGlobalLibrary: enabled,
  trashCount: z.number(),
  mappedBooks: z.array(mapped),
  availableBooks: z.array(available),
  activities: z.array(activity)
});
export type VirtualDirectoryOverview = z.infer<
  typeof VirtualDirectoryOverviewSchema
>;
export interface VirtualDirectoryPreviewFile {
  path: string;
  content: string;
  badge: "readonly" | "editable" | "protected" | "queue";
}
export interface VirtualDirectoryPreviewGroup {
  title: string;
  files: VirtualDirectoryPreviewFile[];
}
export interface VirtualDirectoryBookPreview {
  bookId: string;
  title: string;
  folderPath: string;
  groups: VirtualDirectoryPreviewGroup[];
}
const command = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  EnvelopeBaseSchema.extend({ type: z.literal(type), payload });
const empty = z.object({}).strict();
const book = z.object({ bookId }).strict();
const toggle = z.object({ enabled }).strict();
const resolution = z.enum(["keep-truth", "use-local"]);
export const VirtualDirectoryCommandSchemas = [
  command("virtualDirectory.overview", empty),
  command("virtualDirectory.setEnabled", toggle),
  command(
    "virtualDirectory.setRootPath",
    z.object({ rootPath: text.trim().min(1) })
  ),
  command("virtualDirectory.chooseRootPath", empty),
  command("virtualDirectory.resetRootPath", empty),
  command("virtualDirectory.setIncludeGlobalLibrary", toggle),
  command(
    "virtualDirectory.addBooks",
    z.object({ bookIds: z.array(bookId).min(1) })
  ),
  command("virtualDirectory.setBookEnabled", book.extend({ enabled })),
  command("virtualDirectory.removeBook", book),
  command("virtualDirectory.syncBook", book),
  command("virtualDirectory.openRootFolder", empty),
  command("virtualDirectory.openBookFolder", book),
  command("virtualDirectory.previewBook", book),
  command(
    "virtualDirectory.resolveConflict",
    book.extend({ conflictId: text, resolution })
  ),
  command(
    "virtualDirectory.resolveConflicts",
    book.extend({
      conflictIds: z.array(text).min(1).optional(),
      resolution
    })
  ),
  command("virtualDirectory.resumeBookSync", book)
] as const;
export type VirtualDirectoryCommand = z.infer<
  (typeof VirtualDirectoryCommandSchemas)[number]
>;
export const VirtualDirectoryStateChangedEventEnvelopeSchema = command(
  "virtualDirectory.stateChanged",
  VirtualDirectoryOverviewSchema
);
type Snapshot = Promise<VirtualDirectoryOverview>;
export interface VirtualDirectoryApi {
  overview(): Snapshot;
  setEnabled(enabled: boolean): Snapshot;
  setRootPath(rootPath: string): Snapshot;
  chooseRootPath(): Promise<string | null>;
  resetRootPath(): Snapshot;
  setIncludeGlobalLibrary(enabled: boolean): Snapshot;
  addBooks(bookIds: string[]): Snapshot;
  setBookEnabled(bookId: string, enabled: boolean): Snapshot;
  removeBook(bookId: string): Snapshot;
  syncBook(bookId: string): Snapshot;
  openRootFolder(): Promise<void>;
  openBookFolder(bookId: string): Promise<void>;
  previewBook(bookId: string): Promise<VirtualDirectoryBookPreview>;
  resolveConflict(
    bookId: string,
    conflictId: string,
    resolution: "keep-truth" | "use-local"
  ): Snapshot;
  resolveConflicts(
    bookId: string,
    resolution: "keep-truth" | "use-local",
    conflictIds?: string[]
  ): Snapshot;
  resumeBookSync(bookId: string): Snapshot;
}
