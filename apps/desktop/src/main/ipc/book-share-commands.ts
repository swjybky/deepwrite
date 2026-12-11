import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BrowserWindow, Dialog } from "electron";
import {
  AgentTeamProfileSchema,
  BookShareCoreApplyResultSchema,
  BookShareCoreInspectResultSchema,
  BookShareCorePreviewResultSchema,
  BookShareDiscardPreviewResultSchema,
  BookShareExportResultSchema,
  BookShareExportSummarySchema,
  BookShareImportPreviewSchema,
  BookShareImportResultSchema,
  BookShareOpenExportFolderResultSchema,
  CommandEnvelopeSchema,
  LocalBackupPlatformSchema,
  createEnvelope,
  hashDwPreset,
  isBuiltinAgentTeamId,
  type AgentTeamProfile,
  type BookShareCategoryCounts,
  type BookSharePreviewTeamItem,
  type CommandEnvelope,
  type CommandResult,
  type DwPreset,
  type ExternalControlResourceChange,
  type LocalBackupErrorCode,
  type LocalBackupPlatform
} from "@deepwrite/contracts";
import {
  classifyShareAgentTeam,
  type AgentTeamConfigStore
} from "../agent-team-config-store";
import {
  ImportPreviewRegistry,
  type ImportPreviewSource
} from "../import-preview-registry";
import { nativeText } from "../native-i18n";
import type { UtilitySupervisor } from "../supervisor";
import { rejectedResult, safeErrorDetails } from "./errors";

const PREVIEW_TTL_MS = 10 * 60 * 1_000;
const MAX_RECENT_EXPORT_PATHS = 32;

const PUBLIC_TYPES = new Set<string>([
  "bookShare.inspectExport",
  "bookShare.export",
  "bookShare.openExportFolder",
  "bookShare.chooseImportPackage",
  "bookShare.applyImport",
  "bookShare.discardImportPreview",
  "bookShare.setTestDialogPaths"
]);

export interface BookSharePreviewSource extends ImportPreviewSource {
  workspaceDirectory: string;
  primaryBookKey: string;
  localHashes: Record<string, string>;
  conflictBookOrLibs: ReadonlySet<string>;
  conflictTeams: ReadonlySet<string>;
  conflictPresets: ReadonlySet<string>;
}

export interface BookShareCommandContext {
  supervisor: Pick<UtilitySupervisor, "requestCommand">;
  agentTeamConfigStore: AgentTeamConfigStore;
  window: BrowserWindow;
  dialog: Pick<Dialog, "showSaveDialog" | "showOpenDialog">;
  documentsPath: string;
  appVersion: string;
  platform?: string;
  isTestEnvironment: boolean;
  webContentsId: number;
  isMainFrame: boolean;
  isAppBusy: () => boolean;
  flushRenderer: () => Promise<void>;
  workspaceDirectory: () => Promise<string | null>;
  requireSelectedWorkspaceDirectory: () => Promise<string | null>;
  showItemInFolder: (fullPath: string) => void;
  broadcastResourceChanged: (change: ExternalControlResourceChange) => void;
}

class CoreRejection extends Error {
  constructor(readonly result: Extract<CommandResult, { status: "rejected" }>) {
    super(result.error.message);
  }
}

class BookShareRouteError extends Error {
  constructor(
    readonly code: LocalBackupErrorCode,
    message: string
  ) {
    super(message);
    this.name = "BookShareRouteError";
  }
}

function normalizePlatform(raw: string): LocalBackupPlatform {
  const parsed = LocalBackupPlatformSchema.safeParse(raw);
  return parsed.success ? parsed.data : "linux";
}

function safeZipStem(title: string): string {
  const cleaned = title
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-")
    .replace(/\s+/gu, " ")
    .replace(/[. ]+$/gu, "")
    .trim();
  return [...cleaned].slice(0, 64).join("") || "DeepWrite-book";
}

function normalizeExportSavePath(rawPath: string): string {
  const resolved = resolve(rawPath);
  if (resolved.toLowerCase().endsWith(".zip")) {
    return resolved;
  }
  return `${resolved}.zip`;
}

async function fileFingerprint(filePath: string): Promise<string> {
  const info = await stat(filePath);
  return `${info.size}:${Math.trunc(info.mtimeMs)}`;
}

function extractTeamPresetSnapshots(team: AgentTeamProfile): DwPreset[] {
  const presets: DwPreset[] = [];
  const seen = new Set<string>();
  for (const parent of team.settings.teams) {
    for (const member of parent.subagents) {
      const preset = member.dwPreset?.preset;
      if (!preset || seen.has(preset.id)) continue;
      seen.add(preset.id);
      presets.push(preset);
    }
  }
  return presets;
}

function collectTeamPresetIds(team: AgentTeamProfile): string[] {
  return extractTeamPresetSnapshots(team).map((preset) => preset.id);
}

function remapTeamPresets(
  team: AgentTeamProfile,
  presetIdRemap: Readonly<Record<string, string>>
): AgentTeamProfile {
  const cloned = structuredClone(team);
  let changed = false;
  for (const parent of cloned.settings.teams) {
    for (const member of parent.subagents) {
      const dwPreset = member.dwPreset;
      if (!dwPreset) continue;
      const mappedId = presetIdRemap[dwPreset.preset.id];
      if (mappedId && mappedId !== dwPreset.preset.id) {
        const nextPreset: DwPreset = {
          ...dwPreset.preset,
          id: mappedId
        };
        member.dwPreset = {
          ...dwPreset,
          preset: nextPreset,
          hash: hashDwPreset(nextPreset)
        };
        changed = true;
      }
    }
  }
  return changed ? AgentTeamProfileSchema.parse(cloned) : cloned;
}

async function collectBoundTeamsForBook(
  store: AgentTeamConfigStore,
  bookId: string
): Promise<{
  boundTeamIds: string[];
  builtinTeamIds: string[];
  teams: AgentTeamProfile[];
  embeddedPresets: DwPreset[];
}> {
  const catalog = await store.list();
  const explicitIds = catalog.bookBindings?.[bookId] ?? [];
  const boundTeamIds: string[] = [];
  const builtinTeamIds: string[] = [];
  const teams: AgentTeamProfile[] = [];
  const presetById = new Map<string, DwPreset>();

  for (const teamId of explicitIds) {
    const found = catalog.teams.find((candidate) => candidate.id === teamId);
    if (!found) continue;
    boundTeamIds.push(found.id);
    if (found.isBuiltin || isBuiltinAgentTeamId(found.id)) {
      builtinTeamIds.push(found.id);
      continue;
    }
    const {
      marketplaceSource: _source,
      isBuiltin: _builtin,
      ...cleaned
    } = structuredClone(found);
    const parsed = AgentTeamProfileSchema.parse(cleaned);
    teams.push(parsed);
    for (const preset of extractTeamPresetSnapshots(parsed)) {
      if (!presetById.has(preset.id)) {
        presetById.set(preset.id, preset);
      }
    }
  }

  return {
    boundTeamIds,
    builtinTeamIds,
    teams,
    embeddedPresets: [...presetById.values()]
  };
}

export interface BookShareController {
  isBusy(): boolean;
  clearForWebContents(webContentsId: number): void;
  handleCommand(
    ctx: BookShareCommandContext,
    command: CommandEnvelope
  ): Promise<CommandResult | undefined>;
}

export function createBookShareController(options?: {
  now?: () => number;
}): BookShareController {
  const now = options?.now ?? Date.now;
  const previews = new ImportPreviewRegistry<BookSharePreviewSource>({
    idPrefix: "book-share-preview",
    expiredMessage: "迁移分享导入预览已过期，请重新选择压缩包。",
    ttlMs: PREVIEW_TTL_MS,
    now
  });
  const exportedPaths = new Set<string>();
  const testDialogPaths = {
    savePath: null as string | null,
    openPath: null as string | null
  };
  let busyOperationCount = 0;

  const rememberExportPath = (filePath: string): void => {
    const resolved = resolve(filePath);
    exportedPaths.delete(resolved);
    exportedPaths.add(resolved);
    while (exportedPaths.size > MAX_RECENT_EXPORT_PATHS) {
      const oldest = exportedPaths.values().next().value;
      if (oldest === undefined) break;
      exportedPaths.delete(oldest);
    }
  };

  async function runExclusiveBusy<T>(
    ctx: BookShareCommandContext,
    task: () => Promise<T>
  ): Promise<T> {
    if (busyOperationCount > 0 || ctx.isAppBusy()) {
      throw new BookShareRouteError(
        "local_backup.busy",
        "当前有对话运行或存储操作正在进行，请稍候再试。"
      );
    }
    busyOperationCount += 1;
    try {
      return await task();
    } finally {
      busyOperationCount -= 1;
    }
  }

  async function forwardCore(
    ctx: BookShareCommandContext,
    command: CommandEnvelope,
    type: CommandEnvelope["type"],
    payload: unknown
  ): Promise<unknown> {
    const result = await ctx.supervisor.requestCommand(
      "core",
      CommandEnvelopeSchema.parse(
        createEnvelope(type, payload, {
          id: `${command.id}-core`,
          context: command.context
        })
      ),
      0
    );
    if (result.status === "rejected") {
      throw new CoreRejection(result);
    }
    return result.payload;
  }

  async function runCommand(
    ctx: BookShareCommandContext,
    command: CommandEnvelope
  ): Promise<unknown> {
    switch (command.type) {
      case "bookShare.inspectExport": {
        const workspaceDirectory = await ctx.workspaceDirectory();
        const bound = await collectBoundTeamsForBook(
          ctx.agentTeamConfigStore,
          command.payload.bookId
        );
        const core = BookShareCoreInspectResultSchema.parse(
          await forwardCore(ctx, command, "bookShare.coreInspectExport", {
            kind: command.payload.kind,
            bookId: command.payload.bookId,
            ...(workspaceDirectory ? { workspaceDirectory } : {}),
            ...(bound.embeddedPresets.length > 0
              ? { embeddedPresets: bound.embeddedPresets }
              : {})
          })
        );
        const totalAllBytes =
          core.book.sizeBytes +
          core.materials.reduce((sum, item) => sum + item.sizeBytes, 0) +
          core.skills.reduce((sum, item) => sum + item.sizeBytes, 0);
        return BookShareExportSummarySchema.parse({
          book: core.book,
          materials: core.materials,
          skills: core.skills,
          teams: bound.teams.map((team) => ({
            id: team.id,
            name: team.name,
            workspaceType: team.workspaceType,
            presetCount: collectTeamPresetIds(team).length
          })),
          builtinTeamIds: bound.builtinTeamIds,
          presets: core.presets,
          totalAllBytes
        });
      }

      case "bookShare.export":
        return await runExclusiveBusy(ctx, async () => {
          await ctx.flushRenderer();
          const workspaceDirectory = await ctx.workspaceDirectory();
          const bound =
            command.payload.scope === "all"
              ? await collectBoundTeamsForBook(
                  ctx.agentTeamConfigStore,
                  command.payload.bookId
                )
              : {
                  boundTeamIds: [],
                  builtinTeamIds: [],
                  teams: [],
                  embeddedPresets: []
                };
          const inspect = BookShareCoreInspectResultSchema.parse(
            await forwardCore(ctx, command, "bookShare.coreInspectExport", {
              kind: command.payload.kind,
              bookId: command.payload.bookId,
              ...(workspaceDirectory ? { workspaceDirectory } : {}),
              ...(bound.embeddedPresets.length > 0
                ? { embeddedPresets: bound.embeddedPresets }
                : {})
            })
          );

          let targetPath: string;
          if (ctx.isTestEnvironment && testDialogPaths.savePath) {
            targetPath = normalizeExportSavePath(testDialogPaths.savePath);
            testDialogPaths.savePath = null;
          } else {
            const stem = safeZipStem(inspect.book.title);
            const suffix =
              command.payload.scope === "all"
                ? `-${nativeText("bookShareBundleSuffix")}.zip`
                : ".zip";
            const save = await ctx.dialog.showSaveDialog(ctx.window, {
              title:
                command.payload.scope === "all"
                  ? nativeText("exportBookShareAll")
                  : nativeText("exportBookShareOnly"),
              defaultPath: join(ctx.documentsPath, `${stem}${suffix}`),
              buttonLabel: nativeText("export"),
              filters: [
                { name: nativeText("bookShareArchive"), extensions: ["zip"] }
              ]
            });
            if (save.canceled || !save.filePath) {
              return null;
            }
            targetPath = normalizeExportSavePath(save.filePath);
          }

          const exported = BookShareExportResultSchema.parse(
            await forwardCore(ctx, command, "bookShare.coreExportAtPath", {
              targetPath,
              kind: command.payload.kind,
              bookId: command.payload.bookId,
              scope: command.payload.scope,
              appVersion: ctx.appVersion,
              platform: normalizePlatform(ctx.platform ?? process.platform),
              ...(workspaceDirectory ? { workspaceDirectory } : {}),
              ...(command.payload.scope === "all"
                ? {
                    boundTeamIds: bound.boundTeamIds,
                    teams: bound.teams,
                    embeddedPresets: bound.embeddedPresets
                  }
                : {})
            })
          );
          rememberExportPath(exported.filePath);
          return exported;
        });

      case "bookShare.openExportFolder": {
        const resolved = resolve(command.payload.filePath);
        if (!exportedPaths.has(resolved)) {
          throw new BookShareRouteError(
            "local_backup.operation_failed",
            "仅支持打开本次会话已导出的分享包所在目录。"
          );
        }
        ctx.showItemInFolder(resolved);
        return BookShareOpenExportFolderResultSchema.parse({ opened: true });
      }

      case "bookShare.discardImportPreview": {
        let discarded = false;
        try {
          previews.resolve(command.payload.previewId, ctx.webContentsId);
          discarded = previews.consume(command.payload.previewId);
        } catch {
          // Expired or owned by another window.
        }
        return BookShareDiscardPreviewResultSchema.parse({ discarded });
      }

      case "bookShare.setTestDialogPaths": {
        if (!ctx.isTestEnvironment) {
          throw new BookShareRouteError(
            "local_backup.test_only",
            "仅测试环境支持预设文件对话框路径。"
          );
        }
        if (command.payload.savePath !== undefined) {
          testDialogPaths.savePath = command.payload.savePath;
        }
        if (command.payload.openPath !== undefined) {
          testDialogPaths.openPath = command.payload.openPath;
        }
        return undefined;
      }

      case "bookShare.chooseImportPackage":
        return await runExclusiveBusy(ctx, async () => {
          const workspaceDirectory =
            await ctx.requireSelectedWorkspaceDirectory();
          if (!workspaceDirectory) {
            throw new BookShareRouteError(
              "local_backup.workspace_required",
              "请先选择 DeepWrite 工作目录后再导入作品分享包。"
            );
          }
          let archivePath: string;
          if (ctx.isTestEnvironment && testDialogPaths.openPath) {
            archivePath = resolve(testDialogPaths.openPath);
            testDialogPaths.openPath = null;
          } else {
            const selection = await ctx.dialog.showOpenDialog(ctx.window, {
              title: nativeText("chooseBookShareArchive"),
              defaultPath: ctx.documentsPath,
              properties: ["openFile"],
              filters: [
                { name: nativeText("bookShareArchive"), extensions: ["zip"] }
              ]
            });
            const picked = selection.filePaths[0];
            if (selection.canceled || !picked) {
              return null;
            }
            archivePath = resolve(picked);
          }

          const fingerprint = await fileFingerprint(archivePath);
          const core = BookShareCorePreviewResultSchema.parse(
            await forwardCore(
              ctx,
              command,
              "bookShare.corePreviewImportAtPath",
              {
                archivePath,
                workspaceDirectory
              }
            )
          );

          const teamCatalog = await ctx.agentTeamConfigStore.list();
          const previewTeams: BookSharePreviewTeamItem[] =
            core.archiveTeams.map((team) => {
              const classified = classifyShareAgentTeam(team, teamCatalog);
              return {
                id: team.id,
                name: team.name,
                workspaceType: team.workspaceType,
                status: classified.status,
                ...(classified.existingTeamId
                  ? { existingTeamId: classified.existingTeamId }
                  : {}),
                ...(classified.existingTeamName
                  ? { existingTeamName: classified.existingTeamName }
                  : {}),
                presetIds: collectTeamPresetIds(team)
              };
            });

          const conflictBookOrLibs = new Set<string>();
          for (const item of [
            core.preview.book,
            ...core.preview.materials,
            ...core.preview.skills
          ]) {
            if (item.status === "conflict_same_id") {
              conflictBookOrLibs.add(item.key);
            }
          }
          const conflictTeams = new Set<string>(
            previewTeams
              .filter(
                (team) =>
                  team.status === "conflict_same_id" ||
                  team.status === "conflict_same_name"
              )
              .map((team) => team.id)
          );
          const conflictPresets = new Set<string>(
            core.preview.presets
              .filter(
                (preset) =>
                  preset.status === "conflict_same_id" ||
                  preset.status === "conflict_same_name"
              )
              .map((preset) => preset.id)
          );

          const { previewId, expiresAt } = previews.register({
            sourcePath: archivePath,
            sourceFingerprint: fingerprint,
            webContentsId: ctx.webContentsId,
            workspaceDirectory,
            primaryBookKey: core.preview.primaryBookKey,
            localHashes: core.localHashes,
            conflictBookOrLibs,
            conflictTeams,
            conflictPresets
          });

          return BookShareImportPreviewSchema.parse({
            ...core.preview,
            previewId,
            expiresAt: new Date(expiresAt).toISOString(),
            teams: previewTeams
          });
        });

      case "bookShare.applyImport":
        return await runExclusiveBusy(ctx, async () => {
          await ctx.flushRenderer();
          const entry = previews.resolve(
            command.payload.previewId,
            ctx.webContentsId
          );
          let currentFingerprint: string;
          try {
            currentFingerprint = await fileFingerprint(entry.sourcePath);
          } catch {
            previews.consume(command.payload.previewId);
            throw new BookShareRouteError(
              "local_backup.target_changed",
              "导入文件已被移动或删除，请重新选择分享包。"
            );
          }
          if (currentFingerprint !== entry.sourceFingerprint) {
            previews.consume(command.payload.previewId);
            throw new BookShareRouteError(
              "local_backup.target_changed",
              "导入文件在预览后发生变化，请重新选择分享包。"
            );
          }

          const hasSelectedConflict =
            entry.conflictBookOrLibs.has(entry.primaryBookKey) ||
            command.payload.selectedMaterialKeys.some((key) =>
              entry.conflictBookOrLibs.has(key)
            ) ||
            command.payload.selectedSkillKeys.some((key) =>
              entry.conflictBookOrLibs.has(key)
            ) ||
            command.payload.selectedTeamIds.some((id) =>
              entry.conflictTeams.has(id)
            ) ||
            command.payload.selectedPresetIds.some((id) =>
              entry.conflictPresets.has(id)
            );
          if (
            command.payload.conflictPolicy === "replace" &&
            hasSelectedConflict &&
            command.payload.confirmReplace !== true
          ) {
            throw new BookShareRouteError(
              "local_backup.operation_failed",
              "覆盖本地已有内容前请先二次确认。"
            );
          }

          const coreResult = BookShareCoreApplyResultSchema.parse(
            await forwardCore(ctx, command, "bookShare.coreApplyImportAtPath", {
              archivePath: entry.sourcePath,
              workspaceDirectory: entry.workspaceDirectory,
              selectedMaterialKeys: command.payload.selectedMaterialKeys,
              selectedSkillKeys: command.payload.selectedSkillKeys,
              selectedPresetIds: command.payload.selectedPresetIds,
              conflictPolicy: command.payload.conflictPolicy,
              expectedLocalHashes: entry.localHashes
            })
          );

          previews.consume(command.payload.previewId);

          const teamCounts: BookShareCategoryCounts = {
            added: 0,
            duplicated: 0,
            replaced: 0,
            skipped: 0
          };
          const selectedTeamSet = new Set(command.payload.selectedTeamIds);
          const teamIdRemap = new Map<string, string>();
          for (const archiveTeam of coreResult.archiveTeams) {
            if (!selectedTeamSet.has(archiveTeam.id)) continue;
            const preparedTeam = remapTeamPresets(
              archiveTeam,
              coreResult.presetIdRemap
            );
            const importedTeam =
              await ctx.agentTeamConfigStore.importShareProfile(
                preparedTeam,
                command.payload.conflictPolicy
              );
            teamIdRemap.set(archiveTeam.id, importedTeam.team.id);
            teamCounts[importedTeam.outcome] += 1;
          }

          // Bind imported + preserved builtin teams to the imported book.
          let boundTeamCount = 0;
          if (coreResult.boundTeamIds.length > 0) {
            const latestCatalog = await ctx.agentTeamConfigStore.list();
            const existingIds = new Set(
              latestCatalog.teams.map((team) => team.id)
            );
            const finalBoundIds: string[] = [];
            for (const sourceTeamId of coreResult.boundTeamIds) {
              const mapped = teamIdRemap.get(sourceTeamId);
              const candidateId = mapped ?? sourceTeamId;
              if (
                existingIds.has(candidateId) &&
                !finalBoundIds.includes(candidateId)
              ) {
                finalBoundIds.push(candidateId);
              }
            }
            if (finalBoundIds.length > 0) {
              await ctx.agentTeamConfigStore.setBookBinding({
                bookId: coreResult.importedBook.id,
                workspaceType: coreResult.importedBook.workSubtype,
                teamIds: finalBoundIds
              });
              boundTeamCount = finalBoundIds.length;
            }
          }

          ctx.broadcastResourceChanged({
            domain: "work",
            resourceId: coreResult.importedBook.id
          });
          ctx.broadcastResourceChanged({
            domain: "library",
            resourceId: "book-share"
          });
          if (
            teamCounts.added > 0 ||
            teamCounts.duplicated > 0 ||
            teamCounts.replaced > 0 ||
            boundTeamCount > 0
          ) {
            ctx.broadcastResourceChanged({
              domain: "agent_team",
              resourceId: "book-share"
            });
          }
          if (
            coreResult.presets.added > 0 ||
            coreResult.presets.duplicated > 0 ||
            coreResult.presets.replaced > 0
          ) {
            ctx.broadcastResourceChanged({
              domain: "preset",
              resourceId: "book-share"
            });
          }

          return BookShareImportResultSchema.parse({
            importedBook: coreResult.importedBook,
            materials: coreResult.materials,
            skills: coreResult.skills,
            teams: teamCounts,
            presets: coreResult.presets,
            boundTeamCount,
            danglingBindingsRemoved: coreResult.danglingBindingsRemoved,
            warnings: coreResult.warnings
          });
        });

      default:
        return undefined;
    }
  }

  return {
    isBusy: () => busyOperationCount > 0,
    clearForWebContents: (webContentsId: number) =>
      previews.clearForWebContents(webContentsId),
    async handleCommand(
      ctx: BookShareCommandContext,
      command: CommandEnvelope
    ): Promise<CommandResult | undefined> {
      if (!PUBLIC_TYPES.has(command.type)) return undefined;
      if (!ctx.isMainFrame) {
        return rejectedResult(
          command.id,
          "local_backup.operation_failed",
          "仅允许从应用主界面执行作品迁移分享操作。"
        );
      }
      try {
        const payload = await runCommand(ctx, command);
        return {
          status: "accepted",
          requestId: command.id,
          payload
        };
      } catch (error: unknown) {
        if (error instanceof CoreRejection) {
          return error.result;
        }
        if (error instanceof BookShareRouteError) {
          return rejectedResult(command.id, error.code, error.message);
        }
        if (
          error instanceof Error &&
          (error.message.includes("预览已过期") ||
            error.message.includes("请重新选择"))
        ) {
          return rejectedResult(
            command.id,
            "local_backup.preview_expired",
            error.message
          );
        }
        return rejectedResult(
          command.id,
          "local_backup.operation_failed",
          error instanceof Error ? error.message : "作品迁移分享操作失败。",
          safeErrorDetails(error)
        );
      }
    }
  };
}
