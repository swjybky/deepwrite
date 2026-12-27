import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { withConfigurationLock } from "../configuration-lock";
import {
  createDefaultVoiceTtsSettings,
  VoiceTtsSettingsInputSchema,
  VoiceTtsSettingsSchema,
  type VoiceTtsProfileId,
  type VoiceTtsSettings,
  type VoiceTtsSettingsInput
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";

export interface TtsSecureStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

interface StoredSettings {
  version: 1;
  settings: VoiceTtsSettings;
  encryptedApiKeys: Record<string, string>;
}

const MIGRATABLE_PROFILE_IDS: ReadonlySet<VoiceTtsProfileId> = new Set([
  "deepseek-api",
  "official-site"
]);

export function migrateLegacyVoiceTtsSettings(rawSettings: unknown): unknown {
  if (!isRecord(rawSettings) || !Array.isArray(rawSettings.profiles)) {
    return rawSettings;
  }
  const defaults = createDefaultVoiceTtsSettings().profiles;
  const byId = new Map<string, unknown>();
  for (const entry of rawSettings.profiles) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      byId.has(entry.id)
    ) {
      return rawSettings;
    }
    byId.set(entry.id, entry);
  }
  const missing = defaults.filter((profile) => !byId.has(profile.id));
  if (
    missing.length === 0 ||
    missing.some((profile) => !MIGRATABLE_PROFILE_IDS.has(profile.id)) ||
    byId.size + missing.length !== defaults.length
  ) {
    return rawSettings;
  }
  return {
    ...rawSettings,
    profiles: defaults.map(
      (profile) => byId.get(profile.id) ?? { ...profile, hasApiKey: false }
    )
  };
}

function isLoopbackHttpBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

function profileNeedsApiKey(profile: VoiceTtsSettings["profiles"][number]) {
  if (profile.id === "local-kokoro") return false;
  return !(
    profile.id === "openai-compatible" && isLoopbackHttpBaseUrl(profile.baseUrl)
  );
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("朗读配置无法读取，请检查本地文件。");
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } catch {
    throw new Error("朗读配置保存失败，请检查本地存储空间。");
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

export class VoiceTtsPersistence {
  private readonly settingsPath: string;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    userDataPath: string,
    private readonly storage: TtsSecureStorage
  ) {
    this.settingsPath = join(userDataPath, "config", "voice-tts.json");
  }

  private async readSettings(): Promise<StoredSettings> {
    const raw = await readJson(this.settingsPath);
    if (raw === undefined) {
      return {
        version: 1,
        settings: createDefaultVoiceTtsSettings(),
        encryptedApiKeys: {}
      };
    }
    if (
      !isRecord(raw) ||
      raw.version !== 1 ||
      !isRecord(raw.encryptedApiKeys) ||
      Object.values(raw.encryptedApiKeys).some(
        (value) => typeof value !== "string" || value.length === 0
      )
    ) {
      throw new Error("朗读配置文件损坏，无法读取。");
    }
    const parsed = VoiceTtsSettingsSchema.safeParse(
      migrateLegacyVoiceTtsSettings(raw.settings)
    );
    if (!parsed.success) throw new Error("朗读配置文件损坏，无法读取。");
    delete raw.encryptedApiKeys["official-site"];
    return {
      version: 1,
      settings: parsed.data,
      encryptedApiKeys: raw.encryptedApiKeys as Record<string, string>
    };
  }

  private publicSettings(
    settings: VoiceTtsSettings,
    encryptedApiKeys: Record<string, string>
  ): VoiceTtsSettings {
    return {
      ...settings,
      profiles: settings.profiles.map((profile) => ({
        ...profile,
        hasApiKey: Boolean(encryptedApiKeys[profile.id])
      }))
    };
  }

  async getSettings(): Promise<VoiceTtsSettings> {
    await this.writeChain;
    const { settings, encryptedApiKeys } = await this.readSettings();
    return this.publicSettings(settings, encryptedApiKeys);
  }

  async saveSettings(input: VoiceTtsSettingsInput): Promise<VoiceTtsSettings> {
    const parsed = VoiceTtsSettingsInputSchema.safeParse(input);
    if (!parsed.success) throw new Error("朗读配置无效，请检查填写内容。");
    return this.serialize(async () => {
      const stored = await this.readSettings();
      const encryptedApiKeys = { ...stored.encryptedApiKeys };
      for (const profile of parsed.data.profiles) {
        if (profile.clearApiKey) {
          delete encryptedApiKeys[profile.id];
        } else if (profile.apiKey?.trim()) {
          if (!this.storage.isEncryptionAvailable()) {
            throw new Error("系统安全存储不可用，无法安全保存朗读 API Key。");
          }
          try {
            encryptedApiKeys[profile.id] = this.storage
              .encryptString(profile.apiKey.trim())
              .toString("base64");
          } catch {
            throw new Error("朗读 API Key 加密失败，配置未保存。");
          }
        }
      }
      const settings = VoiceTtsSettingsSchema.parse({
        ...parsed.data,
        profiles: parsed.data.profiles.map((profile) => ({
          id: profile.id,
          baseUrl: profile.baseUrl,
          model: profile.model,
          voice: profile.voice,
          hasApiKey: Boolean(encryptedApiKeys[profile.id])
        }))
      });
      await writeJson(this.settingsPath, {
        version: 1,
        settings,
        encryptedApiKeys
      });
      return settings;
    });
  }

  async updateLocalCustomDir(dir: string): Promise<VoiceTtsSettings> {
    const localCustomDir = dir.trim().slice(0, 1024);
    return this.serialize(async () => {
      const stored = await this.readSettings();
      const settings = VoiceTtsSettingsSchema.parse({
        ...stored.settings,
        localCustomDir
      });
      await writeJson(this.settingsPath, {
        version: 1,
        settings,
        encryptedApiKeys: stored.encryptedApiKeys
      });
      return this.publicSettings(settings, stored.encryptedApiKeys);
    });
  }

  async resolve(profileId: Exclude<VoiceTtsProfileId, "official-site">) {
    await this.writeChain;
    const { settings, encryptedApiKeys } = await this.readSettings();
    const profile = settings.profiles.find((entry) => entry.id === profileId);
    if (!profile) throw new Error("朗读提供商不存在，请检查朗读配置。");
    if (profile.id === "local-kokoro") return { ...profile, apiKey: "" };
    const encrypted = encryptedApiKeys[profileId];
    const requiresKey = profileNeedsApiKey(profile);
    if (!encrypted) {
      if (requiresKey) throw new Error("请先在朗读配置中填写并保存 API Key。");
      return { ...profile, apiKey: "" };
    }
    if (!this.storage.isEncryptionAvailable()) {
      throw new Error("系统安全存储不可用，无法读取朗读 API Key。");
    }
    let apiKey: string;
    try {
      apiKey = this.storage.decryptString(Buffer.from(encrypted, "base64"));
    } catch {
      throw new Error("朗读 API Key 无法解密，请重新填写并保存。");
    }
    if (!apiKey && requiresKey)
      throw new Error("请先在朗读配置中填写并保存 API Key。");
    return { ...profile, apiKey };
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writeChain.then(() =>
      withConfigurationLock(this.settingsPath, operation)
    );
    this.writeChain = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
}
