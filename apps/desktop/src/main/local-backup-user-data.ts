import { createHash } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { join } from "node:path";
import { safeStorage } from "electron";
import { z } from "zod";
import {
  APPEARANCE_CUSTOM_FONT_MAX_COUNT,
  APPEARANCE_CUSTOM_FONT_MAX_TOTAL_BYTES,
  AgentTeamProfileSchema,
  AppearanceCustomFontSchema,
  AppearanceSettingsSchema,
  BookTemplateDiskSchema,
  GeneralSettingsSchema,
  ImageModelSettingsSchema,
  MATERIAL_KINDS,
  ModelConfigInputSchema,
  SKILL_KINDS,
  VoiceSettingsSchema,
  VoiceTtsSettingsSchema,
  canonicalizeResourceEntryBindings,
  flattenMaterialIdsByKind,
  flattenSkillIdsByKind,
  isBuiltinAgentTeamId,
  type AgentTeamProfile,
  type AppearanceCustomFont,
  type BookTemplate,
  type DwPreset,
  type GeneralSettings,
  type LocalBackupBundleId,
  type LocalBackupConflictPolicy,
  type LocalBackupCoreIdMaps,
  type LocalBackupInventoryBundleItem,
  type LocalBackupInventoryTeamItem,
  type LocalBackupManifestBundleItem,
  type LocalBackupManifestTeamItem,
  type LocalBackupManifestTeamState,
  type LocalBackupPreviewBundleItem,
  type LocalBackupPreviewTeamItem,
  type LocalBackupStagedUserDataInput
} from "@deepwrite/contracts";
import { isRecord, toJsonFileText } from "@deepwrite/shared";
import {
  isNodeError,
  readJsonIfExists,
  sha256Hex,
  writeJsonAtomic
} from "@deepwrite/shared/node";
import type { AgentTeamConfigStore } from "./agent-team-config-store";
import type { AppearanceService } from "./appearance-service";
import { withConfigurationLock } from "./configuration-lock";
import {
  normalizeDiskModelSettings,
  toDiskModel,
  type DiskModelConfig
} from "./free-model-settings-state";
import type { GeneralSettingsStore } from "./general-settings-store";
import { ModelConfigPersistence } from "./model-config-persistence";
import type { ModelConfigStore } from "./model-config-store";
import type { ModelUsageStore } from "./model-usage-store";
import { migrateLegacyVoiceTtsSettings } from "./voice/tts-persistence";
import {
  migrateLegacyVoiceSettings,
  type VoiceSecureStorage
} from "./voice/voice-persistence";

export const USER_DATA_BUNDLE_IDS: readonly LocalBackupBundleId[] = [
  "model-configs",
  "workspace-agents",
  "preferences-appearance",
  "usage-records"
] as const;

const WORKSPACE_AGENT_CONFIG_FILES = [
  "workspace-agents.json",
  "workspace-agents-script.json",
  "long-workspace-agents.json",
  "wemedia-workspace-agents.json",
  "academic-workspace-agents.json",
  "mystery-agents.json",
  "library-agents.json"
] as const;

const FONT_FILENAME_RE = /^[a-zA-Z0-9._-]{1,128}$/u;
const EXTRAS_AGENT_FILENAME_RE = /^[a-zA-Z0-9._-]{1,80}\.json$/u;

export interface LocalBackupUserDataDeps {
  configurationPath: string;
  userDataPath: string;
  agentTeamConfigStore: AgentTeamConfigStore;
  modelConfigStore: Pick<ModelConfigStore, "list">;
  generalSettingsStore: GeneralSettingsStore;
  appearanceService: AppearanceService;
  modelUsageStore?: Pick<ModelUsageStore, "flush" | "syncConfiguredModels">;
  onGeneralSettingsChanged?: (settings: GeneralSettings) => void;
  secureStorage?: VoiceSecureStorage;
}

const ExportedServiceSectionSchema = z.object({
  settings: z.unknown(),
  apiKeys: z.record(z.string(), z.string()).optional()
});

const ExportedModelConfigsPayloadSchema = z.object({
  version: z.literal(1),
  includesApiKeys: z.boolean(),
  textModels: z
    .object({
      defaultModelId: z.string(),
      enabledFreeModelIds: z.array(z.string()),
      models: z.array(
        z.object({
          model: z.unknown(),
          apiKey: z.string().optional()
        })
      )
    })
    .optional(),
  voiceStt: ExportedServiceSectionSchema.optional(),
  voiceTts: ExportedServiceSectionSchema.optional(),
  imageModels: ExportedServiceSectionSchema.optional(),
  webSearch: ExportedServiceSectionSchema.optional()
});

const ExportedWorkspaceAgentsPayloadSchema = z.object({
  version: z.literal(1),
  agentFiles: z.record(z.string(), z.unknown()).default({}),
  extrasAgents: z.record(z.string(), z.unknown()).default({}),
  bookTemplates: z.array(z.unknown()).optional(),
  builtinSubagents: z.unknown().optional()
});

const ExportedPreferencesPayloadSchema = z.object({
  version: z.literal(1),
  generalSettings: z.unknown().optional(),
  appearance: z.unknown().optional(),
  fonts: z.array(z.unknown()).optional()
});

const ExportedUsageRecordsPayloadSchema = z.object({
  version: z.literal(1),
  modelUsageLedger: z.unknown().optional(),
  modelUsageRegistry: z.unknown().optional(),
  voiceUsage: z.unknown().optional(),
  imageUsage: z.unknown().optional()
});

export async function cleanupUserDataStagingDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true }).catch(() => undefined);
}

interface ExportedModelConfigsPayload {
  version: 1;
  includesApiKeys: boolean;
  textModels?: {
    defaultModelId: string;
    enabledFreeModelIds: string[];
    models: Array<{
      model: DiskModelConfig;
      apiKey?: string;
    }>;
  };
  voiceStt?: {
    settings: unknown;
    apiKeys?: Record<string, string>;
  };
  voiceTts?: {
    settings: unknown;
    apiKeys?: Record<string, string>;
  };
  imageModels?: {
    settings: unknown;
    apiKeys?: Record<string, string>;
  };
  webSearch?: {
    settings: unknown;
    apiKeys?: Record<string, string>;
  };
}

interface ExportedWorkspaceAgentsPayload {
  version: 1;
  agentFiles: Record<string, unknown>;
  extrasAgents: Record<string, unknown>;
  bookTemplates?: BookTemplate[];
  builtinSubagents?: unknown;
}

interface ExportedPreferencesPayload {
  version: 1;
  generalSettings?: unknown;
  appearance?: unknown;
  fonts?: AppearanceCustomFont[];
}

interface ExportedUsageRecordsPayload {
  version: 1;
  modelUsageLedger?: unknown;
  modelUsageRegistry?: unknown;
  voiceUsage?: unknown;
  imageUsage?: unknown;
}

export function bundleBackupKey(id: LocalBackupBundleId): string {
  return `bundle:${id}`;
}

export function agentTeamBackupKey(id: string): string {
  return `agent-team:${id}`;
}

function resolveSecureStorage(
  deps: LocalBackupUserDataDeps
): VoiceSecureStorage {
  return deps.secureStorage ?? safeStorage;
}

function tryDecryptKey(
  storage: VoiceSecureStorage,
  encrypted: string | undefined
): string | undefined {
  if (!encrypted) return undefined;
  if (!storage.isEncryptionAvailable()) return undefined;
  try {
    const plain = storage.decryptString(Buffer.from(encrypted, "base64"));
    return plain || undefined;
  } catch {
    return undefined;
  }
}

function tryEncryptKey(
  storage: VoiceSecureStorage,
  plain: string | undefined
): { ok: true; encrypted: string } | { ok: false } {
  if (!plain) return { ok: false };
  if (!storage.isEncryptionAvailable()) return { ok: false };
  try {
    return {
      ok: true,
      encrypted: storage.encryptString(plain).toString("base64")
    };
  } catch {
    return { ok: false };
  }
}

async function fileSizeIfExists(path: string): Promise<number> {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : 0;
  } catch (error: unknown) {
    if (isNodeError(error, "ENOENT")) return 0;
    throw error;
  }
}

function computeFileListHash(
  files: ReadonlyArray<{ relativePath: string; bytes: Buffer }>
): { hash: string; sizeBytes: number } {
  const sorted = [...files].sort((left, right) =>
    left.relativePath < right.relativePath
      ? -1
      : left.relativePath > right.relativePath
        ? 1
        : 0
  );
  const digest = createHash("sha256");
  let sizeBytes = 0;
  for (const file of sorted) {
    sizeBytes += file.bytes.byteLength;
    digest.update(file.relativePath);
    digest.update("\0");
    digest.update(String(file.bytes.byteLength));
    digest.update("\0");
    digest.update(sha256Hex(file.bytes));
    digest.update("\n");
  }
  return { hash: digest.digest("hex"), sizeBytes };
}

function collectTeamLinkedPresetIds(team: AgentTeamProfile): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const parent of team.settings.teams) {
    for (const member of parent.subagents) {
      const presetId = member.dwPreset?.preset.id;
      if (!presetId || seen.has(presetId)) continue;
      seen.add(presetId);
      ids.push(presetId);
    }
  }
  return ids;
}

function countTeamMembers(team: AgentTeamProfile): number {
  return team.settings.teams.reduce(
    (sum, parent) => sum + parent.subagents.length,
    0
  );
}

function sanitizeExportedTeam(team: AgentTeamProfile): AgentTeamProfile {
  const {
    isBuiltin: _builtin,
    marketplaceSource: _source,
    ...rest
  } = structuredClone(team);
  return AgentTeamProfileSchema.parse(rest);
}

function remapTeamPresetReferences(
  team: AgentTeamProfile,
  presetIdMap: Readonly<Record<string, string>>
): AgentTeamProfile {
  const cloned = structuredClone(team);
  for (const parent of cloned.settings.teams) {
    for (const member of parent.subagents) {
      const dwPreset = member.dwPreset;
      if (!dwPreset) continue;
      const mappedId = presetIdMap[dwPreset.preset.id];
      if (mappedId && mappedId !== dwPreset.preset.id) {
        const nextPreset: DwPreset = {
          ...dwPreset.preset,
          id: mappedId
        };
        member.dwPreset = {
          ...dwPreset,
          preset: nextPreset
        };
      }
    }
  }
  return cloned;
}

async function readStoredVoiceTts(configRoot: string): Promise<{
  settings: unknown;
  encryptedApiKeys: Record<string, string>;
} | null> {
  const raw = await readJsonIfExists(join(configRoot, "voice-tts.json"));
  if (!isRecord(raw) || raw.version !== 1) return null;
  const parsed = VoiceTtsSettingsSchema.safeParse(
    migrateLegacyVoiceTtsSettings(raw.settings)
  );
  if (!parsed.success) return null;
  const encryptedApiKeys: Record<string, string> = {};
  if (isRecord(raw.encryptedApiKeys)) {
    for (const [key, value] of Object.entries(raw.encryptedApiKeys)) {
      if (typeof value === "string" && value.length > 0) {
        encryptedApiKeys[key] = value;
      }
    }
  }
  return { settings: parsed.data, encryptedApiKeys };
}

async function readStoredVoiceStt(configRoot: string): Promise<{
  settings: unknown;
  encryptedApiKeys: Record<string, string>;
} | null> {
  const raw = await readJsonIfExists(join(configRoot, "voice.json"));
  if (!isRecord(raw) || raw.version !== 1) return null;
  const parsed = VoiceSettingsSchema.safeParse(
    migrateLegacyVoiceSettings(raw.settings)
  );
  if (!parsed.success) return null;
  const encryptedApiKeys: Record<string, string> = {};
  if (isRecord(raw.encryptedApiKeys)) {
    for (const [key, value] of Object.entries(raw.encryptedApiKeys)) {
      if (typeof value === "string" && value.length > 0) {
        encryptedApiKeys[key] = value;
      }
    }
  }
  return { settings: parsed.data, encryptedApiKeys };
}

async function readStoredImageModels(configRoot: string): Promise<{
  settings: unknown;
  encryptedApiKeys: Record<string, string>;
} | null> {
  const raw = await readJsonIfExists(join(configRoot, "image-models.json"));
  if (!isRecord(raw) || raw.version !== 1) return null;
  const parsed = ImageModelSettingsSchema.safeParse(raw.settings);
  if (!parsed.success) return null;
  const encryptedApiKeys: Record<string, string> = {};
  if (isRecord(raw.encryptedApiKeys)) {
    for (const [key, value] of Object.entries(raw.encryptedApiKeys)) {
      if (typeof value === "string" && value.length > 0) {
        encryptedApiKeys[key] = value;
      }
    }
  }
  return { settings: parsed.data, encryptedApiKeys };
}

async function readStoredWebSearch(configRoot: string): Promise<{
  settings: Record<string, unknown>;
  encryptedApiKeys: Record<string, string>;
} | null> {
  const raw = await readJsonIfExists(join(configRoot, "web-search.json"));
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.settings)) {
    return null;
  }
  const encryptedApiKeys: Record<string, string> = {};
  if (isRecord(raw.encryptedApiKeys)) {
    for (const [key, value] of Object.entries(raw.encryptedApiKeys)) {
      if (typeof value === "string" && value.length > 0) {
        encryptedApiKeys[key] = value;
      }
    }
  }
  return { settings: raw.settings, encryptedApiKeys };
}

async function inspectModelConfigsBundle(
  deps: LocalBackupUserDataDeps
): Promise<LocalBackupInventoryBundleItem> {
  const configRoot = join(deps.configurationPath, "config");
  let sizeBytes = 0;
  let itemCount = 0;
  let hasApiKeys = false;

  const modelPersistence = new ModelConfigPersistence(deps.configurationPath);
  try {
    const { settings, secrets } = await modelPersistence.read();
    const customModels = settings.models.filter((model) => !model.managedBy);
    itemCount += customModels.length;
    if (
      customModels.some((model) => Boolean(secrets.encryptedApiKeys[model.id]))
    ) {
      hasApiKeys = true;
    }
    sizeBytes += await fileSizeIfExists(join(configRoot, "models.json"));
  } catch {
    // Ignore unreadable model config during inventory probe.
  }

  for (const reader of [
    { file: "voice.json", read: readStoredVoiceStt },
    { file: "voice-tts.json", read: readStoredVoiceTts },
    { file: "image-models.json", read: readStoredImageModels },
    { file: "web-search.json", read: readStoredWebSearch }
  ]) {
    try {
      const data = await reader.read(configRoot);
      if (data) {
        itemCount += 1;
        if (Object.keys(data.encryptedApiKeys).length > 0) {
          hasApiKeys = true;
        }
        sizeBytes += await fileSizeIfExists(join(configRoot, reader.file));
      }
    } catch {
      // Ignore individual unreadable config file.
    }
  }

  return {
    key: bundleBackupKey("model-configs"),
    id: "model-configs",
    scope: "user-data",
    defaultSelected: true,
    available: itemCount > 0 || sizeBytes > 0,
    sizeBytes,
    itemCount,
    hasApiKeys
  };
}

async function inspectWorkspaceAgentsBundle(
  deps: LocalBackupUserDataDeps
): Promise<LocalBackupInventoryBundleItem> {
  const configRoot = join(deps.configurationPath, "config");
  let sizeBytes = 0;
  let itemCount = 0;

  for (const name of WORKSPACE_AGENT_CONFIG_FILES) {
    const size = await fileSizeIfExists(join(configRoot, name));
    if (size > 0) {
      sizeBytes += size;
      itemCount += 1;
    }
  }

  const extrasDir = join(configRoot, "extras-agents");
  try {
    const entries = await readdir(extrasDir);
    for (const name of entries) {
      if (!EXTRAS_AGENT_FILENAME_RE.test(name)) continue;
      const size = await fileSizeIfExists(join(extrasDir, name));
      if (size > 0) {
        sizeBytes += size;
        itemCount += 1;
      }
    }
  } catch (error: unknown) {
    if (!isNodeError(error, "ENOENT")) throw error;
  }

  const templatePath = join(configRoot, "book-templates.json");
  const templateSize = await fileSizeIfExists(templatePath);
  if (templateSize > 0) {
    sizeBytes += templateSize;
    try {
      const raw = await readJsonIfExists(templatePath);
      const parsed = BookTemplateDiskSchema.safeParse(raw);
      itemCount += parsed.success
        ? Math.max(1, parsed.data.templates.length)
        : 1;
    } catch {
      itemCount += 1;
    }
  }

  return {
    key: bundleBackupKey("workspace-agents"),
    id: "workspace-agents",
    scope: "user-data",
    defaultSelected: true,
    available: itemCount > 0,
    sizeBytes,
    itemCount
  };
}

async function inspectPreferencesAppearanceBundle(
  deps: LocalBackupUserDataDeps
): Promise<LocalBackupInventoryBundleItem> {
  const configRoot = join(deps.configurationPath, "config");
  let sizeBytes = 0;
  let itemCount = 0;

  const generalSize = await fileSizeIfExists(
    join(configRoot, "general-settings.json")
  );
  if (generalSize > 0) {
    sizeBytes += generalSize;
    itemCount += 1;
  }
  const appearanceSize = await fileSizeIfExists(
    join(configRoot, "appearance.json")
  );
  if (appearanceSize > 0) {
    sizeBytes += appearanceSize;
    itemCount += 1;
  }

  const fontCatalog = await deps.appearanceService
    .listFonts()
    .catch(() => ({ fonts: [] as AppearanceCustomFont[] }));
  if (fontCatalog.fonts.length > 0) {
    itemCount += fontCatalog.fonts.length;
    sizeBytes += fontCatalog.fonts.reduce(
      (sum, font) => sum + font.byteSize,
      0
    );
    sizeBytes += await fileSizeIfExists(
      join(deps.configurationPath, "fonts", "catalog.json")
    );
  }

  return {
    key: bundleBackupKey("preferences-appearance"),
    id: "preferences-appearance",
    scope: "user-data",
    defaultSelected: true,
    available: itemCount > 0,
    sizeBytes,
    itemCount
  };
}

async function inspectUsageRecordsBundle(
  deps: LocalBackupUserDataDeps
): Promise<LocalBackupInventoryBundleItem> {
  const usageFiles = [
    join(deps.userDataPath, "usage", "model-usage-ledger-v2.json"),
    join(deps.userDataPath, "usage", "model-registry-v2.json"),
    join(deps.userDataPath, "config", "voice-usage.json"),
    join(deps.userDataPath, "config", "image-usage.json")
  ];
  let sizeBytes = 0;
  let itemCount = 0;
  for (const path of usageFiles) {
    const size = await fileSizeIfExists(path);
    if (size > 0) {
      sizeBytes += size;
      itemCount += 1;
    }
  }
  return {
    key: bundleBackupKey("usage-records"),
    id: "usage-records",
    scope: "user-data",
    defaultSelected: false,
    available: itemCount > 0,
    sizeBytes,
    itemCount
  };
}

export async function collectUserDataBackupInventory(
  deps: LocalBackupUserDataDeps
): Promise<{
  agentTeams: LocalBackupInventoryTeamItem[];
  bundles: LocalBackupInventoryBundleItem[];
}> {
  const agentTeams: LocalBackupInventoryTeamItem[] = [];
  try {
    const catalog = await deps.agentTeamConfigStore.list();
    for (const team of catalog.teams) {
      if (team.isBuiltin || isBuiltinAgentTeamId(team.id)) continue;
      const sanitized = sanitizeExportedTeam(team);
      const bytes = Buffer.from(toJsonFileText(sanitized), "utf8");
      agentTeams.push({
        key: agentTeamBackupKey(team.id),
        id: team.id,
        title: team.name,
        workspaceType: team.workspaceType,
        sizeBytes: bytes.byteLength,
        memberCount: countTeamMembers(sanitized),
        linkedPresetIds: collectTeamLinkedPresetIds(sanitized)
      });
    }
    agentTeams.sort((a, b) => a.title.localeCompare(b.title));
  } catch {
    // Allow backup inventory to load even if agent teams file is unreadable.
  }

  const [models, agents, prefs, usage] = await Promise.all([
    inspectModelConfigsBundle(deps),
    inspectWorkspaceAgentsBundle(deps),
    inspectPreferencesAppearanceBundle(deps),
    inspectUsageRecordsBundle(deps)
  ]);

  const bundles = [models, agents, prefs, usage].filter(
    (bundle) => bundle.available
  );

  return { agentTeams, bundles };
}

export async function stageUserDataForBackupExport(options: {
  deps: LocalBackupUserDataDeps;
  stagingDir: string;
  selectedKeys: ReadonlySet<string>;
  includeApiKeys: boolean;
}): Promise<LocalBackupStagedUserDataInput | undefined> {
  const { deps, stagingDir, selectedKeys, includeApiKeys } = options;
  const selectedTeamIds = new Set(
    [...selectedKeys]
      .filter((key) => key.startsWith("agent-team:"))
      .map((key) => key.slice("agent-team:".length))
  );
  const selectedBundles = new Set<LocalBackupBundleId>();
  for (const id of USER_DATA_BUNDLE_IDS) {
    if (selectedKeys.has(bundleBackupKey(id))) {
      selectedBundles.add(id);
    }
  }
  const hasSelectedBooks = [...selectedKeys].some(
    (key) =>
      key.startsWith("book:") ||
      key.startsWith("long-book:") ||
      key.startsWith("mystery-book:")
  );

  if (
    selectedTeamIds.size === 0 &&
    selectedBundles.size === 0 &&
    !hasSelectedBooks
  ) {
    return undefined;
  }

  await mkdir(stagingDir, { recursive: true, mode: 0o700 });
  const manifestTeams: LocalBackupManifestTeamItem[] = [];
  let teamState: LocalBackupManifestTeamState | undefined;

  try {
    const catalog = await deps.agentTeamConfigStore.list();
    if (selectedTeamIds.size > 0) {
      const teamsDir = join(stagingDir, "teams");
      await mkdir(teamsDir, { recursive: true, mode: 0o700 });
      for (const team of catalog.teams) {
        if (team.isBuiltin || isBuiltinAgentTeamId(team.id)) continue;
        if (!selectedTeamIds.has(team.id)) continue;
        const sanitized = sanitizeExportedTeam(team);
        const bytes = Buffer.from(toJsonFileText(sanitized), "utf8");
        await writeFile(join(teamsDir, `${team.id}.json`), bytes, {
          mode: 0o600
        });
        manifestTeams.push({
          id: team.id,
          name: team.name,
          workspaceType: team.workspaceType,
          sizeBytes: bytes.byteLength,
          hash: sha256Hex(bytes)
        });
      }
      manifestTeams.sort((a, b) => a.id.localeCompare(b.id));
    }

    const enabledTeamIds: Record<string, string> = {};
    for (const [workspaceType, teamId] of Object.entries(
      catalog.enabledTeamIds
    )) {
      if (
        typeof teamId === "string" &&
        (selectedTeamIds.has(teamId) || isBuiltinAgentTeamId(teamId))
      ) {
        enabledTeamIds[workspaceType] = teamId;
      }
    }

    const selectedBookIds = new Set(
      [...selectedKeys]
        .filter(
          (key) =>
            key.startsWith("book:") ||
            key.startsWith("long-book:") ||
            key.startsWith("mystery-book:")
        )
        .map((key) => key.slice(key.indexOf(":") + 1))
    );
    const bookBindings: Record<string, string[]> = {};
    for (const [bookId, teamIds] of Object.entries(
      catalog.bookBindings ?? {}
    )) {
      if (!selectedBookIds.has(bookId)) continue;
      const kept = teamIds.filter(
        (teamId) => selectedTeamIds.has(teamId) || isBuiltinAgentTeamId(teamId)
      );
      if (kept.length > 0) {
        bookBindings[bookId] = kept;
      }
    }

    if (
      Object.keys(enabledTeamIds).length > 0 ||
      Object.keys(bookBindings).length > 0
    ) {
      teamState = {
        ...(Object.keys(enabledTeamIds).length > 0 ? { enabledTeamIds } : {}),
        ...(Object.keys(bookBindings).length > 0 ? { bookBindings } : {})
      };
    }
  } catch {
    if (selectedTeamIds.size > 0) {
      throw new Error("读取智能体团队配置失败，无法导出团队。");
    }
  }

  const storage = resolveSecureStorage(deps);
  const configRoot = join(deps.configurationPath, "config");
  const manifestBundles: LocalBackupManifestBundleItem[] = [];
  let anyBundleIncludesKeys = false;

  if (selectedBundles.has("model-configs")) {
    const payload: ExportedModelConfigsPayload = {
      version: 1,
      includesApiKeys: includeApiKeys
    };
    let itemCount = 0;
    let exportedKeyCount = 0;

    const modelPersistence = new ModelConfigPersistence(deps.configurationPath);
    try {
      const { settings, secrets } = await modelPersistence.read();
      const customModels = settings.models.filter((model) => !model.managedBy);
      const entries = customModels.map((model) => {
        const apiKey = includeApiKeys
          ? tryDecryptKey(storage, secrets.encryptedApiKeys[model.id])
          : undefined;
        if (apiKey) exportedKeyCount += 1;
        return {
          model,
          ...(apiKey ? { apiKey } : {})
        };
      });
      if (
        entries.length > 0 ||
        settings.defaultModelId ||
        settings.enabledFreeModelIds.length > 0
      ) {
        payload.textModels = {
          defaultModelId: settings.defaultModelId,
          enabledFreeModelIds: [...settings.enabledFreeModelIds],
          models: entries
        };
        itemCount += Math.max(entries.length, settings.defaultModelId ? 1 : 0);
      }
    } catch {
      // Ignore missing/unreadable text model config.
    }

    const voiceStt = await readStoredVoiceStt(configRoot).catch(() => null);
    if (voiceStt) {
      const apiKeys: Record<string, string> = {};
      if (includeApiKeys) {
        for (const [id, encrypted] of Object.entries(
          voiceStt.encryptedApiKeys
        )) {
          const plain = tryDecryptKey(storage, encrypted);
          if (plain) {
            apiKeys[id] = plain;
            exportedKeyCount += 1;
          }
        }
      }
      payload.voiceStt = {
        settings: voiceStt.settings,
        ...(Object.keys(apiKeys).length > 0 ? { apiKeys } : {})
      };
      itemCount += 1;
    }

    const voiceTts = await readStoredVoiceTts(configRoot).catch(() => null);
    if (voiceTts) {
      const sanitizedSettings = structuredClone(voiceTts.settings);
      if (isRecord(sanitizedSettings)) {
        sanitizedSettings.localCustomDir = "";
      }
      const apiKeys: Record<string, string> = {};
      if (includeApiKeys) {
        for (const [id, encrypted] of Object.entries(
          voiceTts.encryptedApiKeys
        )) {
          const plain = tryDecryptKey(storage, encrypted);
          if (plain) {
            apiKeys[id] = plain;
            exportedKeyCount += 1;
          }
        }
      }
      payload.voiceTts = {
        settings: sanitizedSettings,
        ...(Object.keys(apiKeys).length > 0 ? { apiKeys } : {})
      };
      itemCount += 1;
    }

    const imageModels = await readStoredImageModels(configRoot).catch(
      () => null
    );
    if (imageModels) {
      const apiKeys: Record<string, string> = {};
      if (includeApiKeys) {
        for (const [id, encrypted] of Object.entries(
          imageModels.encryptedApiKeys
        )) {
          const plain = tryDecryptKey(storage, encrypted);
          if (plain) {
            apiKeys[id] = plain;
            exportedKeyCount += 1;
          }
        }
      }
      payload.imageModels = {
        settings: imageModels.settings,
        ...(Object.keys(apiKeys).length > 0 ? { apiKeys } : {})
      };
      itemCount += 1;
    }

    const webSearch = await readStoredWebSearch(configRoot).catch(() => null);
    if (webSearch) {
      const apiKeys: Record<string, string> = {};
      if (includeApiKeys) {
        for (const [id, encrypted] of Object.entries(
          webSearch.encryptedApiKeys
        )) {
          const plain = tryDecryptKey(storage, encrypted);
          if (plain) {
            apiKeys[id] = plain;
            exportedKeyCount += 1;
          }
        }
      }
      payload.webSearch = {
        settings: webSearch.settings,
        ...(Object.keys(apiKeys).length > 0 ? { apiKeys } : {})
      };
      itemCount += 1;
    }

    if (itemCount > 0) {
      const bundleDir = join(stagingDir, "bundles", "model-configs");
      await mkdir(bundleDir, { recursive: true, mode: 0o700 });
      const bytes = Buffer.from(toJsonFileText(payload), "utf8");
      await writeFile(join(bundleDir, "payload.json"), bytes, { mode: 0o600 });
      const { hash, sizeBytes } = computeFileListHash([
        { relativePath: "payload.json", bytes }
      ]);
      const includesKeys = includeApiKeys && exportedKeyCount > 0;
      if (includesKeys) anyBundleIncludesKeys = true;
      manifestBundles.push({
        id: "model-configs",
        scope: "user-data",
        sizeBytes,
        itemCount,
        hash,
        ...(includesKeys ? { includesApiKeys: true } : {})
      });
    }
  }

  if (selectedBundles.has("workspace-agents")) {
    const agentFiles: Record<string, unknown> = {};
    const extrasAgents: Record<string, unknown> = {};
    let bookTemplates: BookTemplate[] | undefined;
    let builtinSubagents: unknown;
    let itemCount = 0;

    for (const fileName of WORKSPACE_AGENT_CONFIG_FILES) {
      const raw = await readJsonIfExists(join(configRoot, fileName)).catch(
        () => undefined
      );
      if (raw !== undefined) {
        agentFiles[fileName] = raw;
        itemCount += 1;
      }
    }

    const extrasDir = join(configRoot, "extras-agents");
    try {
      const names = (await readdir(extrasDir)).sort();
      for (const name of names) {
        if (!EXTRAS_AGENT_FILENAME_RE.test(name)) continue;
        const raw = await readJsonIfExists(join(extrasDir, name)).catch(
          () => undefined
        );
        if (raw !== undefined) {
          extrasAgents[name] = raw;
          itemCount += 1;
        }
      }
    } catch (error: unknown) {
      if (!isNodeError(error, "ENOENT")) throw error;
    }

    const rawTemplates = await readJsonIfExists(
      join(configRoot, "book-templates.json")
    ).catch(() => undefined);
    const parsedTemplates = BookTemplateDiskSchema.safeParse(rawTemplates);
    if (parsedTemplates.success && parsedTemplates.data.templates.length > 0) {
      bookTemplates = parsedTemplates.data.templates;
      itemCount += parsedTemplates.data.templates.length;
    }

    try {
      const teamCatalog = await deps.agentTeamConfigStore.list();
      if (teamCatalog.builtinSubagents) {
        builtinSubagents = teamCatalog.builtinSubagents;
      }
    } catch {
      // Optional.
    }

    if (itemCount > 0 || builtinSubagents !== undefined) {
      const payload: ExportedWorkspaceAgentsPayload = {
        version: 1,
        agentFiles,
        extrasAgents,
        ...(bookTemplates ? { bookTemplates } : {}),
        ...(builtinSubagents !== undefined ? { builtinSubagents } : {})
      };
      const bundleDir = join(stagingDir, "bundles", "workspace-agents");
      await mkdir(bundleDir, { recursive: true, mode: 0o700 });
      const bytes = Buffer.from(toJsonFileText(payload), "utf8");
      await writeFile(join(bundleDir, "payload.json"), bytes, { mode: 0o600 });
      const { hash, sizeBytes } = computeFileListHash([
        { relativePath: "payload.json", bytes }
      ]);
      manifestBundles.push({
        id: "workspace-agents",
        scope: "user-data",
        sizeBytes,
        itemCount: Math.max(1, itemCount),
        hash
      });
    }
  }

  if (selectedBundles.has("preferences-appearance")) {
    const generalSettings = await readJsonIfExists(
      join(configRoot, "general-settings.json")
    ).catch(() => undefined);
    const appearance = await readJsonIfExists(
      join(configRoot, "appearance.json")
    ).catch(() => undefined);
    const fontCatalog = await deps.appearanceService.listFonts().catch(() => ({
      fonts: [],
      totalBytes: 0,
      maxTotalBytes: 0,
      maxCount: 0
    }));

    const bundleDir = join(stagingDir, "bundles", "preferences-appearance");
    const fontFilesDir = join(bundleDir, "fonts");
    const bundledFonts: AppearanceCustomFont[] = [];
    const filesForHash: Array<{ relativePath: string; bytes: Buffer }> = [];

    if (fontCatalog.fonts.length > 0) {
      await mkdir(fontFilesDir, { recursive: true, mode: 0o700 });
      for (const font of fontCatalog.fonts) {
        const fileName = `${font.id}.${font.format}`;
        if (!FONT_FILENAME_RE.test(fileName)) continue;
        const sourcePath = join(
          deps.configurationPath,
          "fonts",
          "files",
          fileName
        );
        try {
          const info = await lstat(sourcePath);
          if (info.isSymbolicLink() || !info.isFile()) continue;
          const bytes = await readFile(sourcePath);
          await writeFile(join(fontFilesDir, fileName), bytes, { mode: 0o600 });
          filesForHash.push({
            relativePath: `fonts/${fileName}`,
            bytes
          });
          bundledFonts.push(font);
        } catch {
          // Skip missing font asset.
        }
      }
    }

    const itemCount =
      (generalSettings !== undefined ? 1 : 0) +
      (appearance !== undefined ? 1 : 0) +
      bundledFonts.length;
    if (itemCount > 0) {
      await mkdir(bundleDir, { recursive: true, mode: 0o700 });
      const payload: ExportedPreferencesPayload = {
        version: 1,
        ...(generalSettings !== undefined ? { generalSettings } : {}),
        ...(appearance !== undefined ? { appearance } : {}),
        ...(bundledFonts.length > 0 ? { fonts: bundledFonts } : {})
      };
      const payloadBytes = Buffer.from(toJsonFileText(payload), "utf8");
      await writeFile(join(bundleDir, "payload.json"), payloadBytes, {
        mode: 0o600
      });
      filesForHash.push({ relativePath: "payload.json", bytes: payloadBytes });
      const { hash, sizeBytes } = computeFileListHash(filesForHash);
      manifestBundles.push({
        id: "preferences-appearance",
        scope: "user-data",
        sizeBytes,
        itemCount,
        hash
      });
    }
  }

  if (selectedBundles.has("usage-records")) {
    await deps.modelUsageStore?.flush().catch(() => undefined);
    const modelUsageLedger = await readJsonIfExists(
      join(deps.userDataPath, "usage", "model-usage-ledger-v2.json")
    ).catch(() => undefined);
    const modelUsageRegistry = await readJsonIfExists(
      join(deps.userDataPath, "usage", "model-registry-v2.json")
    ).catch(() => undefined);
    const voiceUsage = await readJsonIfExists(
      join(deps.userDataPath, "config", "voice-usage.json")
    ).catch(() => undefined);
    const imageUsage = await readJsonIfExists(
      join(deps.userDataPath, "config", "image-usage.json")
    ).catch(() => undefined);

    const itemCount = [
      modelUsageLedger,
      modelUsageRegistry,
      voiceUsage,
      imageUsage
    ].filter((value) => value !== undefined).length;
    if (itemCount > 0) {
      const payload: ExportedUsageRecordsPayload = {
        version: 1,
        ...(modelUsageLedger !== undefined ? { modelUsageLedger } : {}),
        ...(modelUsageRegistry !== undefined ? { modelUsageRegistry } : {}),
        ...(voiceUsage !== undefined ? { voiceUsage } : {}),
        ...(imageUsage !== undefined ? { imageUsage } : {})
      };
      const bundleDir = join(stagingDir, "bundles", "usage-records");
      await mkdir(bundleDir, { recursive: true, mode: 0o700 });
      const bytes = Buffer.from(toJsonFileText(payload), "utf8");
      await writeFile(join(bundleDir, "payload.json"), bytes, { mode: 0o600 });
      const { hash, sizeBytes } = computeFileListHash([
        { relativePath: "payload.json", bytes }
      ]);
      manifestBundles.push({
        id: "usage-records",
        scope: "user-data",
        sizeBytes,
        itemCount,
        hash
      });
    }
  }

  if (
    manifestTeams.length === 0 &&
    manifestBundles.length === 0 &&
    !teamState
  ) {
    return undefined;
  }

  return {
    stagingDir,
    agentTeams: manifestTeams,
    ...(teamState ? { teamState } : {}),
    bundles: manifestBundles,
    includesApiKeys: anyBundleIncludesKeys
  };
}

export async function previewUserDataForBackupImport(options: {
  deps: LocalBackupUserDataDeps;
  archiveTeams: readonly LocalBackupManifestTeamItem[];
  archiveUserBundles: readonly LocalBackupManifestBundleItem[];
}): Promise<{
  agentTeams: LocalBackupPreviewTeamItem[];
  bundles: LocalBackupPreviewBundleItem[];
}> {
  const { deps, archiveTeams, archiveUserBundles } = options;
  const previewTeams: LocalBackupPreviewTeamItem[] = [];

  const localCatalog = await deps.agentTeamConfigStore
    .list()
    .catch(() => ({ teams: [] as AgentTeamProfile[], enabledTeamIds: {} }));
  const customLocalTeams = localCatalog.teams.filter(
    (team) => !team.isBuiltin && !isBuiltinAgentTeamId(team.id)
  );
  const localTeamNames = new Set(
    customLocalTeams.map((team) => team.name.toLocaleLowerCase())
  );

  for (const item of archiveTeams) {
    const key = agentTeamBackupKey(item.id);
    if (isBuiltinAgentTeamId(item.id)) {
      previewTeams.push({
        key,
        id: item.id,
        title: item.name,
        workspaceType: item.workspaceType,
        sizeBytes: item.sizeBytes,
        status: "builtin_skipped"
      });
      continue;
    }
    const existingById = customLocalTeams.find(
      (team) => team.id.toLowerCase() === item.id.toLowerCase()
    );
    if (existingById) {
      const localBytes = Buffer.from(
        toJsonFileText(sanitizeExportedTeam(existingById)),
        "utf8"
      );
      const localHash = sha256Hex(localBytes);
      previewTeams.push({
        key,
        id: item.id,
        title: item.name,
        workspaceType: item.workspaceType,
        sizeBytes: item.sizeBytes,
        status: localHash === item.hash ? "identical" : "conflict_same_id"
      });
    } else {
      previewTeams.push({
        key,
        id: item.id,
        title: item.name,
        workspaceType: item.workspaceType,
        sizeBytes: item.sizeBytes,
        status: "new",
        ...(localTeamNames.has(item.name.toLocaleLowerCase())
          ? { hasTitleCollision: true }
          : {})
      });
    }
  }

  const localInventory = await collectUserDataBackupInventory(deps);
  const localBundleMap = new Map(
    localInventory.bundles.map((bundle) => [bundle.id, bundle])
  );
  const previewBundles: LocalBackupPreviewBundleItem[] = archiveUserBundles.map(
    (bundle) => {
      const local = localBundleMap.get(bundle.id);
      const isDefaultSelected =
        bundle.id === "model-configs" ||
        bundle.id === "workspace-agents" ||
        bundle.id === "preferences-appearance";
      return {
        key: bundleBackupKey(bundle.id),
        id: bundle.id,
        scope: bundle.scope,
        sizeBytes: bundle.sizeBytes,
        itemCount: bundle.itemCount,
        status: local && local.available ? "conflict_same_id" : "new",
        ...(bundle.includesApiKeys ? { includesApiKeys: true } : {}),
        ...(bundle.replacesLocal ? { replacesLocal: true } : {}),
        defaultSelected: isDefaultSelected
      };
    }
  );

  return { agentTeams: previewTeams, bundles: previewBundles };
}

function remapBookTemplateReferences(
  template: BookTemplate,
  maps: {
    materials: Readonly<Record<string, string>>;
    skills: Readonly<Record<string, string>>;
    teams: Readonly<Record<string, string>>;
  }
): BookTemplate {
  const cloned = structuredClone(template);
  const cfg = cloned.configuration;
  const mapList = (
    ids: readonly string[],
    table: Readonly<Record<string, string>>
  ): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      const mapped = table[id] ?? id;
      if (!seen.has(mapped)) {
        seen.add(mapped);
        out.push(mapped);
      }
    }
    return out;
  };
  if (cfg.linkedAgentTeamIds) {
    const mappedTeams = mapList(cfg.linkedAgentTeamIds, maps.teams);
    if (mappedTeams.length > 0) {
      cfg.linkedAgentTeamIds = mappedTeams;
    } else {
      delete cfg.linkedAgentTeamIds;
    }
  }
  if (cfg.workspaceType === "academic") {
    cfg.linkedMaterialIds = mapList(cfg.linkedMaterialIds, maps.materials);
    cfg.linkedSkillIds = mapList(cfg.linkedSkillIds, maps.skills);
  } else {
    for (const kind of MATERIAL_KINDS) {
      cfg.linkedMaterialIdsByKind[kind] = mapList(
        cfg.linkedMaterialIdsByKind[kind],
        maps.materials
      );
    }
    for (const kind of SKILL_KINDS) {
      cfg.linkedSkillIdsByKind[kind] = mapList(
        cfg.linkedSkillIdsByKind[kind],
        maps.skills
      );
    }
  }
  const remapEntryMap = (
    raw: Record<string, string[]> | undefined,
    wholeIds: readonly string[],
    table: Record<string, string>
  ): Record<string, string[]> | undefined => {
    if (!raw) return undefined;
    const merged: Record<string, string[]> = {};
    for (const [libId, entryIds] of Object.entries(raw)) {
      const mapped = table[libId] ?? libId;
      merged[mapped] = [...(merged[mapped] ?? []), ...entryIds];
    }
    return canonicalizeResourceEntryBindings(wholeIds, merged);
  };
  const wholeMat =
    cfg.workspaceType === "academic"
      ? cfg.linkedMaterialIds
      : flattenMaterialIdsByKind(cfg.linkedMaterialIdsByKind);
  const wholeSkill =
    cfg.workspaceType === "academic"
      ? cfg.linkedSkillIds
      : flattenSkillIdsByKind(cfg.linkedSkillIdsByKind);
  const nextMatEntries = remapEntryMap(
    cfg.linkedMaterialEntries,
    wholeMat,
    maps.materials
  );
  if (nextMatEntries) cfg.linkedMaterialEntries = nextMatEntries;
  else delete cfg.linkedMaterialEntries;
  const nextSkillEntries = remapEntryMap(
    cfg.linkedSkillEntries,
    wholeSkill,
    maps.skills
  );
  if (nextSkillEntries) cfg.linkedSkillEntries = nextSkillEntries;
  else delete cfg.linkedSkillEntries;
  return cloned;
}

export async function applyUserDataFromBackupImport(options: {
  deps: LocalBackupUserDataDeps;
  extractedDir: string;
  selectedKeys: ReadonlySet<string>;
  conflictPolicy: LocalBackupConflictPolicy;
  idMaps: LocalBackupCoreIdMaps;
  teamState?: LocalBackupManifestTeamState;
  extractedTeams: readonly LocalBackupManifestTeamItem[];
  extractedUserBundles: readonly LocalBackupManifestBundleItem[];
}): Promise<{
  added: number;
  duplicated: number;
  replaced: number;
  skipped: number;
  warnings: string[];
  importedBundles: LocalBackupBundleId[];
  apiKeysImported: number;
  apiKeysSkipped: number;
  changedDomains: Array<"agent_team" | "settings">;
}> {
  const {
    deps,
    extractedDir,
    selectedKeys,
    conflictPolicy,
    idMaps,
    teamState,
    extractedTeams,
    extractedUserBundles
  } = options;
  const storage = resolveSecureStorage(deps);
  const configRoot = join(deps.configurationPath, "config");

  let added = 0;
  let duplicated = 0;
  let replaced = 0;
  let skipped = 0;
  let apiKeysImported = 0;
  let apiKeysSkipped = 0;
  const warnings: string[] = [];
  const importedBundles: LocalBackupBundleId[] = [];
  const changedDomains = new Set<"agent_team" | "settings">();
  const teamIdMap: Record<string, string> = {};

  // 1. Import selected custom agent teams.
  for (const meta of extractedTeams) {
    if (!selectedKeys.has(agentTeamBackupKey(meta.id))) continue;
    const raw = await readJsonIfExists(
      join(extractedDir, "teams", `${meta.id}.json`)
    );
    if (!raw) continue;
    const parsed = AgentTeamProfileSchema.safeParse(raw);
    if (!parsed.success) {
      warnings.push(`智能体团队「${meta.name}」格式不受支持，已跳过。`);
      skipped += 1;
      continue;
    }
    const prepared = remapTeamPresetReferences(parsed.data, idMaps.presets);
    const result = await deps.agentTeamConfigStore.importShareProfile(
      prepared,
      conflictPolicy
    );
    teamIdMap[meta.id] = result.team.id;
    if (result.outcome === "added") added += 1;
    else if (result.outcome === "duplicated") duplicated += 1;
    else if (result.outcome === "replaced") replaced += 1;
    else skipped += 1;
    if (result.outcome !== "skipped") {
      changedDomains.add("agent_team");
    }
  }

  // 2. Restore enabled teams & book-team bindings when applicable.
  if (teamState) {
    const catalog = await deps.agentTeamConfigStore.list();
    const teamsById = new Map(catalog.teams.map((team) => [team.id, team]));

    if (teamState.enabledTeamIds && conflictPolicy === "replace") {
      for (const sourceTeamId of Object.values(teamState.enabledTeamIds)) {
        const mappedId = teamIdMap[sourceTeamId] ?? sourceTeamId;
        if (!teamsById.has(mappedId)) continue;
        try {
          await deps.agentTeamConfigStore.setEnabled({
            teamId: mappedId,
            enabled: true
          });
          changedDomains.add("agent_team");
        } catch {
          // Ignore invalid enable transition.
        }
      }
    }

    if (teamState.bookBindings) {
      for (const [sourceBookId, sourceTeamIds] of Object.entries(
        teamState.bookBindings
      )) {
        const targetBookId = idMaps.books[sourceBookId];
        if (!targetBookId) continue;
        const resolvedTeamIds: string[] = [];
        let workspaceType: AgentTeamProfile["workspaceType"] | undefined;
        for (const sourceTeamId of sourceTeamIds) {
          const candidateId = teamIdMap[sourceTeamId] ?? sourceTeamId;
          const team = teamsById.get(candidateId);
          if (!team) continue;
          workspaceType ??= team.workspaceType;
          if (
            team.workspaceType === workspaceType &&
            !resolvedTeamIds.includes(candidateId)
          ) {
            resolvedTeamIds.push(candidateId);
          }
        }
        if (workspaceType && resolvedTeamIds.length > 0) {
          try {
            await deps.agentTeamConfigStore.setBookBinding({
              bookId: targetBookId,
              workspaceType,
              teamIds: resolvedTeamIds
            });
            changedDomains.add("agent_team");
          } catch {
            // Keep import resilient if book binding validation rejects.
          }
        }
      }
    }
  }

  const bundleIdsToApply = new Set<LocalBackupBundleId>(
    extractedUserBundles
      .map((bundle) => bundle.id)
      .filter((id) => selectedKeys.has(bundleBackupKey(id)))
  );

  // 3. Apply model-configs bundle.
  if (bundleIdsToApply.has("model-configs")) {
    const raw = await readJsonIfExists(
      join(extractedDir, "bundles", "model-configs", "payload.json")
    );
    const parsedPayload = ExportedModelConfigsPayloadSchema.safeParse(raw);
    if (parsedPayload.success) {
      const payload = parsedPayload.data;
      let anyModelBundleChanged = false;
      let encryptionUnavailableWarned = false;

      const warnKeySkip = () => {
        apiKeysSkipped += 1;
        if (!encryptionUnavailableWarned && !storage.isEncryptionAvailable()) {
          encryptionUnavailableWarned = true;
          warnings.push(
            "目标电脑系统安全存储当前不可用，已跳过 API 密钥写入，请在模型设置中手动填写。"
          );
        }
      };

      // 3a. Custom text models
      if (payload.textModels) {
        const modelsPath = join(configRoot, "models.json");
        await withConfigurationLock(modelsPath, async () => {
          const persistence = new ModelConfigPersistence(
            deps.configurationPath
          );
          const current = await persistence.read();
          const nextModels = [...current.settings.models];
          const nextEncryptedKeys = { ...current.secrets.encryptedApiKeys };

          for (const entry of payload.textModels!.models) {
            const parsedModel = ModelConfigInputSchema.safeParse(entry.model);
            if (!parsedModel.success || parsedModel.data.managedBy) continue;
            const diskModel = toDiskModel(parsedModel.data);
            const existingIndex = nextModels.findIndex(
              (candidate) => candidate.id === diskModel.id
            );
            if (existingIndex >= 0) {
              if (nextModels[existingIndex]?.managedBy) continue;
              if (conflictPolicy === "replace") {
                nextModels[existingIndex] = diskModel;
                if (entry.apiKey) {
                  const enc = tryEncryptKey(storage, entry.apiKey);
                  if (enc.ok) {
                    nextEncryptedKeys[diskModel.id] = enc.encrypted;
                    apiKeysImported += 1;
                  } else {
                    warnKeySkip();
                  }
                }
                anyModelBundleChanged = true;
              } else if (entry.apiKey && !nextEncryptedKeys[diskModel.id]) {
                const enc = tryEncryptKey(storage, entry.apiKey);
                if (enc.ok) {
                  nextEncryptedKeys[diskModel.id] = enc.encrypted;
                  apiKeysImported += 1;
                  anyModelBundleChanged = true;
                } else {
                  warnKeySkip();
                }
              }
            } else {
              nextModels.push(diskModel);
              if (entry.apiKey) {
                const enc = tryEncryptKey(storage, entry.apiKey);
                if (enc.ok) {
                  nextEncryptedKeys[diskModel.id] = enc.encrypted;
                  apiKeysImported += 1;
                } else {
                  warnKeySkip();
                }
              }
              anyModelBundleChanged = true;
            }
          }

          const mergedFreeIds =
            conflictPolicy === "replace"
              ? [...payload.textModels!.enabledFreeModelIds]
              : [
                  ...new Set([
                    ...current.settings.enabledFreeModelIds,
                    ...payload.textModels!.enabledFreeModelIds
                  ])
                ];

          const candidateDefault = payload.textModels!.defaultModelId;
          const candidateExists =
            Boolean(candidateDefault) &&
            (nextModels.some((m) => m.id === candidateDefault) ||
              mergedFreeIds.includes(candidateDefault));
          const nextDefaultModelId =
            conflictPolicy === "replace" && candidateExists
              ? candidateDefault
              : current.settings.defaultModelId ||
                (candidateExists ? candidateDefault : "");

          if (
            nextDefaultModelId !== current.settings.defaultModelId ||
            JSON.stringify(mergedFreeIds) !==
              JSON.stringify(current.settings.enabledFreeModelIds)
          ) {
            anyModelBundleChanged = true;
          }

          if (anyModelBundleChanged) {
            await persistence.write({
              settings: normalizeDiskModelSettings({
                ...current.settings,
                defaultModelId: nextDefaultModelId,
                models: nextModels,
                enabledFreeModelIds: mergedFreeIds
              }),
              secrets: { version: 1, encryptedApiKeys: nextEncryptedKeys }
            });
          }
        });

        try {
          const latest = await deps.modelConfigStore.list();
          await deps.modelUsageStore?.syncConfiguredModels(latest.models);
        } catch {
          // Best-effort sync with usage registry.
        }
      }

      // 3b. Voice STT
      if (payload.voiceStt) {
        const parsed = VoiceSettingsSchema.safeParse(
          migrateLegacyVoiceSettings(payload.voiceStt.settings)
        );
        if (parsed.success) {
          const voicePath = join(configRoot, "voice.json");
          await withConfigurationLock(voicePath, async () => {
            const current = await readStoredVoiceStt(configRoot);
            if (!current || conflictPolicy === "replace") {
              const nextKeys: Record<string, string> = current
                ? { ...current.encryptedApiKeys }
                : {};
              for (const [id, plain] of Object.entries(
                payload.voiceStt!.apiKeys ?? {}
              )) {
                const enc = tryEncryptKey(storage, plain);
                if (enc.ok) {
                  nextKeys[id] = enc.encrypted;
                  apiKeysImported += 1;
                } else {
                  warnKeySkip();
                }
              }
              const nextSettings = VoiceSettingsSchema.parse({
                ...parsed.data,
                profiles: parsed.data.profiles.map((profile) => ({
                  ...profile,
                  hasApiKey: Boolean(nextKeys[profile.id])
                }))
              });
              await writeJsonAtomic(voicePath, {
                version: 1,
                settings: nextSettings,
                encryptedApiKeys: nextKeys
              });
              anyModelBundleChanged = true;
            }
          });
        }
      }

      // 3c. Voice TTS (preserve local machine customDirectory)
      if (payload.voiceTts) {
        const parsed = VoiceTtsSettingsSchema.safeParse(
          migrateLegacyVoiceTtsSettings(payload.voiceTts.settings)
        );
        if (parsed.success) {
          const ttsPath = join(configRoot, "voice-tts.json");
          await withConfigurationLock(ttsPath, async () => {
            const current = await readStoredVoiceTts(configRoot);
            if (!current || conflictPolicy === "replace") {
              const nextKeys: Record<string, string> = current
                ? { ...current.encryptedApiKeys }
                : {};
              for (const [id, plain] of Object.entries(
                payload.voiceTts!.apiKeys ?? {}
              )) {
                const enc = tryEncryptKey(storage, plain);
                if (enc.ok) {
                  nextKeys[id] = enc.encrypted;
                  apiKeysImported += 1;
                } else {
                  warnKeySkip();
                }
              }
              const currentLocalDir =
                current &&
                isRecord(current.settings) &&
                typeof current.settings.localCustomDir === "string"
                  ? current.settings.localCustomDir
                  : "";
              const nextSettings = VoiceTtsSettingsSchema.parse({
                ...parsed.data,
                localCustomDir: currentLocalDir,
                profiles: parsed.data.profiles.map((profile) => ({
                  ...profile,
                  hasApiKey: Boolean(nextKeys[profile.id])
                }))
              });
              await writeJsonAtomic(ttsPath, {
                version: 1,
                settings: nextSettings,
                encryptedApiKeys: nextKeys
              });
              anyModelBundleChanged = true;
            }
          });
        }
      }

      // 3d. Image models
      if (payload.imageModels) {
        const parsed = ImageModelSettingsSchema.safeParse(
          payload.imageModels.settings
        );
        if (parsed.success) {
          const imagePath = join(configRoot, "image-models.json");
          await withConfigurationLock(imagePath, async () => {
            const current = await readStoredImageModels(configRoot);
            const currentSettings = current
              ? ImageModelSettingsSchema.parse(current.settings)
              : { activeProfileId: null, profiles: [] };
            const nextKeys: Record<string, string> = current
              ? { ...current.encryptedApiKeys }
              : {};
            const nextProfiles = [...currentSettings.profiles];
            let changed = false;

            for (const incoming of parsed.data.profiles) {
              const idx = nextProfiles.findIndex((p) => p.id === incoming.id);
              const plain = payload.imageModels!.apiKeys?.[incoming.id];
              if (idx >= 0) {
                if (conflictPolicy === "replace") {
                  if (plain) {
                    const enc = tryEncryptKey(storage, plain);
                    if (enc.ok) {
                      nextKeys[incoming.id] = enc.encrypted;
                      apiKeysImported += 1;
                    } else {
                      warnKeySkip();
                    }
                  }
                  nextProfiles[idx] = {
                    ...incoming,
                    hasApiKey: Boolean(nextKeys[incoming.id])
                  };
                  changed = true;
                }
              } else {
                if (plain) {
                  const enc = tryEncryptKey(storage, plain);
                  if (enc.ok) {
                    nextKeys[incoming.id] = enc.encrypted;
                    apiKeysImported += 1;
                  } else {
                    warnKeySkip();
                  }
                }
                nextProfiles.push({
                  ...incoming,
                  hasApiKey: Boolean(nextKeys[incoming.id])
                });
                changed = true;
              }
            }

            if (changed || (!current && parsed.data.profiles.length > 0)) {
              const activeProfileId =
                conflictPolicy === "replace"
                  ? parsed.data.activeProfileId
                  : (currentSettings.activeProfileId ??
                    parsed.data.activeProfileId);
              await writeJsonAtomic(imagePath, {
                version: 1,
                settings: ImageModelSettingsSchema.parse({
                  activeProfileId,
                  profiles: nextProfiles
                }),
                encryptedApiKeys: nextKeys
              });
              anyModelBundleChanged = true;
            }
          });
        }
      }

      // 3e. Web search
      if (payload.webSearch) {
        const searchPath = join(configRoot, "web-search.json");
        await withConfigurationLock(searchPath, async () => {
          const current = await readStoredWebSearch(configRoot);
          if (!current || conflictPolicy === "replace") {
            const nextKeys: Record<string, string> = current
              ? { ...current.encryptedApiKeys }
              : {};
            for (const [id, plain] of Object.entries(
              payload.webSearch!.apiKeys ?? {}
            )) {
              const enc = tryEncryptKey(storage, plain);
              if (enc.ok) {
                nextKeys[id] = enc.encrypted;
                apiKeysImported += 1;
              } else {
                warnKeySkip();
              }
            }
            await writeJsonAtomic(searchPath, {
              version: 1,
              settings: payload.webSearch!.settings,
              encryptedApiKeys: nextKeys
            });
            anyModelBundleChanged = true;
          }
        });
      }

      if (anyModelBundleChanged) {
        importedBundles.push("model-configs");
        changedDomains.add("settings");
        if (conflictPolicy === "replace") replaced += 1;
        else added += 1;
      } else {
        skipped += 1;
      }
    }
  }

  // 4. Apply workspace-agents bundle.
  if (bundleIdsToApply.has("workspace-agents")) {
    const raw = await readJsonIfExists(
      join(extractedDir, "bundles", "workspace-agents", "payload.json")
    );
    const parsedPayload = ExportedWorkspaceAgentsPayloadSchema.safeParse(raw);
    if (parsedPayload.success) {
      const payload = parsedPayload.data;
      let anyChanged = false;

      for (const fileName of WORKSPACE_AGENT_CONFIG_FILES) {
        const incoming = payload.agentFiles?.[fileName];
        if (incoming === undefined) continue;
        const targetPath = join(configRoot, fileName);
        await withConfigurationLock(targetPath, async () => {
          const existing = await readJsonIfExists(targetPath);
          if (existing === undefined || conflictPolicy === "replace") {
            await writeJsonAtomic(targetPath, incoming);
            anyChanged = true;
          }
        });
      }

      const extrasDir = join(configRoot, "extras-agents");
      for (const [fileName, incoming] of Object.entries(
        payload.extrasAgents ?? {}
      )) {
        if (!EXTRAS_AGENT_FILENAME_RE.test(fileName)) continue;
        const targetPath = join(extrasDir, fileName);
        await withConfigurationLock(targetPath, async () => {
          const existing = await readJsonIfExists(targetPath);
          if (existing === undefined || conflictPolicy === "replace") {
            await writeJsonAtomic(targetPath, incoming);
            anyChanged = true;
          } else if (
            isRecord(existing) &&
            Array.isArray(existing.profiles) &&
            isRecord(incoming) &&
            Array.isArray(incoming.profiles)
          ) {
            const existingIds = new Set(
              existing.profiles
                .filter(
                  (item): item is { id: string } =>
                    isRecord(item) && typeof item.id === "string"
                )
                .map((item) => item.id)
            );
            const merged = [...existing.profiles];
            let addedProfile = false;
            for (const profile of incoming.profiles) {
              if (
                isRecord(profile) &&
                typeof profile.id === "string" &&
                !existingIds.has(profile.id)
              ) {
                merged.push(profile);
                existingIds.add(profile.id);
                addedProfile = true;
              }
            }
            if (addedProfile) {
              await writeJsonAtomic(targetPath, {
                ...existing,
                profiles: merged,
                updatedAt: new Date().toISOString()
              });
              anyChanged = true;
            }
          }
        });
      }

      if (
        Array.isArray(payload.bookTemplates) &&
        payload.bookTemplates.length
      ) {
        const templatesPath = join(configRoot, "book-templates.json");
        await withConfigurationLock(templatesPath, async () => {
          const rawExisting = await readJsonIfExists(templatesPath);
          const parsedExisting = BookTemplateDiskSchema.safeParse(rawExisting);
          const currentTemplates = parsedExisting.success
            ? [...parsedExisting.data.templates]
            : [];
          let templatesChanged = false;
          for (const rawTpl of payload.bookTemplates!) {
            const parsedTpl = BookTemplateDiskSchema.safeParse({
              version: 1,
              templates: [rawTpl]
            });
            if (!parsedTpl.success) continue;
            const remapped = remapBookTemplateReferences(
              parsedTpl.data.templates[0]!,
              {
                materials: idMaps.materials,
                skills: idMaps.skills,
                teams: teamIdMap
              }
            );
            const idx = currentTemplates.findIndex(
              (candidate) => candidate.id === remapped.id
            );
            if (idx >= 0) {
              if (conflictPolicy === "replace") {
                currentTemplates[idx] = remapped;
                templatesChanged = true;
              }
            } else {
              currentTemplates.push(remapped);
              templatesChanged = true;
            }
          }
          if (templatesChanged) {
            await writeJsonAtomic(templatesPath, {
              version: 1,
              templates: currentTemplates
            });
            anyChanged = true;
          }
        });
      }

      if (
        payload.builtinSubagents !== undefined &&
        conflictPolicy === "replace"
      ) {
        try {
          await deps.agentTeamConfigStore.saveBuiltins(
            payload.builtinSubagents as never
          );
          anyChanged = true;
        } catch {
          // Skip incompatible builtin subagent settings.
        }
      }

      if (anyChanged) {
        importedBundles.push("workspace-agents");
        changedDomains.add("settings");
        if (conflictPolicy === "replace") replaced += 1;
        else added += 1;
      } else {
        skipped += 1;
      }
    }
  }

  // 5. Apply preferences-appearance bundle (fonts first, then appearance & general settings).
  if (bundleIdsToApply.has("preferences-appearance")) {
    const bundleDir = join(extractedDir, "bundles", "preferences-appearance");
    const raw = await readJsonIfExists(join(bundleDir, "payload.json"));
    const parsedPayload = ExportedPreferencesPayloadSchema.safeParse(raw);
    if (parsedPayload.success) {
      const payload = parsedPayload.data;
      let anyChanged = false;

      // 5a. Install custom fonts first so appearance references stay valid.
      if (Array.isArray(payload.fonts) && payload.fonts.length > 0) {
        const fontsRoot = join(deps.configurationPath, "fonts");
        const catalogPath = join(fontsRoot, "catalog.json");
        const filesDir = join(fontsRoot, "files");
        await withConfigurationLock(catalogPath, async () => {
          await mkdir(filesDir, { recursive: true, mode: 0o700 });
          const rawCatalog = await readJsonIfExists(catalogPath);
          const existingFonts: AppearanceCustomFont[] = [];
          if (isRecord(rawCatalog) && Array.isArray(rawCatalog.fonts)) {
            for (const entry of rawCatalog.fonts) {
              const parsed = AppearanceCustomFontSchema.safeParse(entry);
              if (parsed.success) existingFonts.push(parsed.data);
            }
          }
          const byId = new Map(existingFonts.map((font) => [font.id, font]));
          let totalBytes = existingFonts.reduce(
            (sum, font) => sum + font.byteSize,
            0
          );
          let fontsChanged = false;

          for (const rawFont of payload.fonts!) {
            const parsedFont = AppearanceCustomFontSchema.safeParse(rawFont);
            if (!parsedFont.success) continue;
            const font = parsedFont.data;
            if (byId.has(font.id)) continue;
            const fileName = `${font.id}.${font.format}`;
            if (!FONT_FILENAME_RE.test(fileName)) continue;
            const srcPath = join(bundleDir, "fonts", fileName);
            const srcSize = await fileSizeIfExists(srcPath);
            if (srcSize <= 0) continue;
            if (
              existingFonts.length >= APPEARANCE_CUSTOM_FONT_MAX_COUNT ||
              totalBytes + srcSize > APPEARANCE_CUSTOM_FONT_MAX_TOTAL_BYTES
            ) {
              warnings.push(
                `自定义字体「${font.displayName}」超出字体容量上限，已跳过。`
              );
              continue;
            }
            await copyFile(srcPath, join(filesDir, fileName));
            existingFonts.push(font);
            byId.set(font.id, font);
            totalBytes += srcSize;
            fontsChanged = true;
          }
          if (fontsChanged) {
            await writeJsonAtomic(catalogPath, {
              version: 1,
              fonts: existingFonts
            });
            anyChanged = true;
          }
        });
      }

      // 5b. Appearance settings
      if (payload.appearance !== undefined) {
        const current = await deps.appearanceService.list();
        if (!current.persisted || conflictPolicy === "replace") {
          const parsed = AppearanceSettingsSchema.safeParse(payload.appearance);
          if (parsed.success) {
            try {
              await deps.appearanceService.save(parsed.data);
              anyChanged = true;
            } catch {
              warnings.push("部分外观自定义字体未就绪，已跳过外观覆盖。");
            }
          }
        }
      }

      // 5c. General settings (including body text, context, more features)
      if (payload.generalSettings !== undefined) {
        const current = await deps.generalSettingsStore.list();
        if (!current.persisted || conflictPolicy === "replace") {
          const candidate = isRecord(payload.generalSettings)
            ? { ...payload.generalSettings }
            : {};
          delete candidate.version;
          if (candidate.permissionMode === "full-access") {
            candidate.permissionMode = "auto-approve";
          }
          const parsed = GeneralSettingsSchema.safeParse({
            ...current.settings,
            ...candidate
          });
          if (parsed.success) {
            const saved = await deps.generalSettingsStore.save(parsed.data);
            deps.onGeneralSettingsChanged?.(saved.settings);
            anyChanged = true;
          }
        }
      }

      if (anyChanged) {
        importedBundles.push("preferences-appearance");
        changedDomains.add("settings");
        if (conflictPolicy === "replace") replaced += 1;
        else added += 1;
      } else {
        skipped += 1;
      }
    }
  }

  // 6. Apply usage-records bundle.
  if (bundleIdsToApply.has("usage-records")) {
    const raw = await readJsonIfExists(
      join(extractedDir, "bundles", "usage-records", "payload.json")
    );
    const parsedPayload = ExportedUsageRecordsPayloadSchema.safeParse(raw);
    if (parsedPayload.success) {
      const payload = parsedPayload.data;
      await deps.modelUsageStore?.flush().catch(() => undefined);
      let anyChanged = false;

      if (payload.modelUsageRegistry !== undefined) {
        const registryPath = join(
          deps.userDataPath,
          "usage",
          "model-registry-v2.json"
        );
        const existing = await readJsonIfExists(registryPath);
        if (existing === undefined || conflictPolicy === "replace") {
          await writeJsonAtomic(registryPath, payload.modelUsageRegistry);
          anyChanged = true;
        } else if (
          isRecord(existing) &&
          isRecord(existing.models) &&
          isRecord(payload.modelUsageRegistry) &&
          isRecord(payload.modelUsageRegistry.models)
        ) {
          await writeJsonAtomic(registryPath, {
            ...existing,
            models: {
              ...payload.modelUsageRegistry.models,
              ...existing.models
            }
          });
          anyChanged = true;
        }
      }

      if (payload.modelUsageLedger !== undefined) {
        const ledgerPath = join(
          deps.userDataPath,
          "usage",
          "model-usage-ledger-v2.json"
        );
        const existing = await readJsonIfExists(ledgerPath);
        if (existing === undefined || conflictPolicy === "replace") {
          await writeJsonAtomic(ledgerPath, payload.modelUsageLedger);
          anyChanged = true;
        } else if (
          isRecord(existing) &&
          Array.isArray(existing.recentRecords) &&
          isRecord(payload.modelUsageLedger) &&
          Array.isArray(payload.modelUsageLedger.recentRecords)
        ) {
          const seenIds = new Set(
            existing.recentRecords
              .filter(
                (r): r is { id: string } =>
                  isRecord(r) && typeof r.id === "string"
              )
              .map((r) => r.id)
          );
          const mergedRecords = [...existing.recentRecords];
          for (const rec of payload.modelUsageLedger.recentRecords) {
            if (
              isRecord(rec) &&
              typeof rec.id === "string" &&
              !seenIds.has(rec.id)
            ) {
              mergedRecords.push(rec);
              seenIds.add(rec.id);
            }
          }
          const existingRollups = Array.isArray(existing.rollups)
            ? existing.rollups
            : [];
          const incomingRollups = Array.isArray(
            payload.modelUsageLedger.rollups
          )
            ? payload.modelUsageLedger.rollups
            : [];
          const rollupKeys = new Set(
            existingRollups.map((row) => JSON.stringify(row))
          );
          const mergedRollups = [...existingRollups];
          for (const row of incomingRollups) {
            const key = JSON.stringify(row);
            if (!rollupKeys.has(key)) {
              mergedRollups.push(row);
              rollupKeys.add(key);
            }
          }
          await writeJsonAtomic(ledgerPath, {
            ...existing,
            recentRecords: mergedRecords,
            rollups: mergedRollups
          });
          anyChanged = true;
        }
      }

      for (const [field, fileName] of [
        ["voiceUsage", "voice-usage.json"],
        ["imageUsage", "image-usage.json"]
      ] as const) {
        const incoming = payload[field];
        if (incoming === undefined) continue;
        const targetPath = join(deps.userDataPath, "config", fileName);
        const existing = await readJsonIfExists(targetPath);
        if (existing === undefined || conflictPolicy === "replace") {
          await writeJsonAtomic(targetPath, incoming);
          anyChanged = true;
        }
      }

      if (anyChanged) {
        importedBundles.push("usage-records");
        changedDomains.add("settings");
        if (conflictPolicy === "replace") replaced += 1;
        else added += 1;
      } else {
        skipped += 1;
      }
    }
  }

  return {
    added,
    duplicated,
    replaced,
    skipped,
    warnings,
    importedBundles,
    apiKeysImported,
    apiKeysSkipped,
    changedDomains: [...changedDomains]
  };
}
