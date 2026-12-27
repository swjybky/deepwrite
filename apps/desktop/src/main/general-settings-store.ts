import { withConfigurationLock } from "./configuration-lock";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  GeneralSettingsSchema,
  GeneralSettingsSnapshotSchema,
  createDefaultGeneralSettings,
  type GeneralSettings,
  type GeneralSettingsSnapshot
} from "@deepwrite/contracts";
import { writeJsonAtomic, isNodeError } from "@deepwrite/shared/node";

interface DiskGeneralSettings extends Omit<
  GeneralSettings,
  | "permissionMode"
  | "taskNotification"
  | "externalControlEnabled"
  | "defaultTextViewMode"
  | "bodyTextFormats"
  | "editorToolbar"
  | "showContextUsage"
  | "textAttachmentMaxCharacters"
  | "contextCompaction"
  | "useNetworkProxy"
  | "experimentalAntigravity"
  | "experimentalAntigravitySystemProxy"
  | "experimentalDwPreset"
  | "defaultExternalAgent"
  | "moreFeatures"
  | "sidebarVisibility"
  | "versionHistoryEnabled"
> {
  version: 1 | 2;
  permissionMode: GeneralSettings["permissionMode"] | "full-access";
  taskNotification?: boolean;
  externalControlEnabled?: boolean;
  bodyTextFormats?: GeneralSettings["bodyTextFormats"];
  editorToolbar?: GeneralSettings["editorToolbar"];
  defaultTextViewMode?: GeneralSettings["defaultTextViewMode"];
  showContextUsage?: boolean;
  textAttachmentMaxCharacters?: number;
  contextCompaction?: GeneralSettings["contextCompaction"];
  useNetworkProxy?: boolean;
  experimentalAntigravity?: boolean;
  experimentalAntigravitySystemProxy?: boolean;
  experimentalDwPreset?: boolean;
  defaultExternalAgent?: GeneralSettings["defaultExternalAgent"];
  moreFeatures?: GeneralSettings["moreFeatures"];
  sidebarVisibility?: GeneralSettings["sidebarVisibility"];
  versionHistoryEnabled?: boolean;
}

export class GeneralSettingsStore {
  readonly settingsPath: string;
  private writeChain: Promise<void> = Promise.resolve();
  private pendingWrites = 0;
  private cached:
    { fingerprint: string; snapshot: GeneralSettingsSnapshot } | undefined;

  constructor(userDataPath: string) {
    this.settingsPath = join(userDataPath, "config", "general-settings.json");
  }

  private async statFingerprint(): Promise<string> {
    try {
      const info = await stat(this.settingsPath, { bigint: true });
      return `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    } catch (error: unknown) {
      if (isNodeError(error, "ENOENT")) return "ENOENT";
      throw error;
    }
  }

  async list(): Promise<GeneralSettingsSnapshot> {
    if (this.pendingWrites > 0) {
      await this.writeChain;
    }
    const fingerprint = await this.statFingerprint();
    if (this.cached && this.cached.fingerprint === fingerprint) {
      return structuredClone(this.cached.snapshot);
    }
    const operation = this.writeChain.then(() =>
      withConfigurationLock(this.settingsPath, async () => {
        const snapshot = await this.readSettings();
        this.cached = {
          fingerprint: await this.statFingerprint(),
          snapshot
        };
        return snapshot;
      })
    );
    this.writeChain = operation.then(
      () => undefined,
      () => undefined
    );
    return structuredClone(await operation);
  }

  private async readSettings(): Promise<GeneralSettingsSnapshot> {
    try {
      const raw = JSON.parse(
        await readFile(this.settingsPath, "utf8")
      ) as unknown;
      if (
        !raw ||
        typeof raw !== "object" ||
        Array.isArray(raw) ||
        !("version" in raw) ||
        (raw.version !== 1 && raw.version !== 2)
      ) {
        return GeneralSettingsSnapshotSchema.parse({
          persisted: false,
          settings: createDefaultGeneralSettings()
        });
      }
      const candidate = raw as DiskGeneralSettings;
      const permissionMode =
        candidate.permissionMode === "full-access"
          ? "auto-approve"
          : candidate.permissionMode;
      const parsed = GeneralSettingsSchema.safeParse({
        permissionMode,
        autoSave: candidate.autoSave,
        language: candidate.language,
        showInMenuBar: candidate.showInMenuBar,
        taskNotification: candidate.taskNotification,
        externalControlEnabled: candidate.externalControlEnabled,
        showContextUsage: candidate.showContextUsage,
        textAttachmentMaxCharacters: candidate.textAttachmentMaxCharacters,
        contextCompaction: candidate.contextCompaction,
        useNetworkProxy: candidate.useNetworkProxy,
        experimentalAntigravity: candidate.experimentalAntigravity,
        experimentalAntigravitySystemProxy:
          candidate.experimentalAntigravitySystemProxy,
        experimentalDwPreset: candidate.experimentalDwPreset,
        defaultExternalAgent: candidate.defaultExternalAgent,
        workspacePaneLayout: candidate.workspacePaneLayout,
        defaultTextViewMode: candidate.defaultTextViewMode,
        bodyTextFormats: candidate.bodyTextFormats,
        editorToolbar: candidate.editorToolbar,
        moreFeatures: candidate.moreFeatures,
        sidebarVisibility: candidate.sidebarVisibility,
        versionHistoryEnabled: candidate.versionHistoryEnabled
      });
      if (!parsed.success) {
        return GeneralSettingsSnapshotSchema.parse({
          persisted: false,
          settings: createDefaultGeneralSettings()
        });
      }
      const settings = parsed.data;
      if (candidate.version === 1) {
        // Apply the new approval defaults once; later user choices stay intact.
        settings.permissionMode = "auto-approve";
        await writeJsonAtomic(this.settingsPath, { version: 2, ...settings });
      }
      return GeneralSettingsSnapshotSchema.parse({
        persisted: true,
        settings
      });
    } catch (error: unknown) {
      if (isNodeError(error, "ENOENT") || error instanceof SyntaxError) {
        return GeneralSettingsSnapshotSchema.parse({
          persisted: false,
          settings: createDefaultGeneralSettings()
        });
      }
      throw error;
    }
  }

  async save(rawInput: GeneralSettings): Promise<GeneralSettingsSnapshot> {
    const settings = GeneralSettingsSchema.parse(rawInput);
    let saved: GeneralSettingsSnapshot | undefined;
    this.pendingWrites += 1;
    const operation = this.writeChain.then(() =>
      withConfigurationLock(this.settingsPath, async () => {
        const disk: DiskGeneralSettings = {
          version: 2,
          ...settings
        };
        await writeJsonAtomic(this.settingsPath, disk);
        saved = GeneralSettingsSnapshotSchema.parse({
          persisted: true,
          settings
        });
        this.cached = {
          fingerprint: await this.statFingerprint(),
          snapshot: saved
        };
      })
    );
    this.writeChain = operation.then(
      () => undefined,
      () => undefined
    );
    try {
      await operation;
    } finally {
      this.pendingWrites -= 1;
    }
    return structuredClone(saved!);
  }
}
