import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AppearanceSettingsSchema,
  createDefaultAppearanceSettings,
  createDefaultGeneralSettings,
  createDefaultVoiceSettings,
  createDefaultVoiceTtsSettings,
  type AppearanceCustomFont,
  type GeneralSettings
} from "@deepwrite/contracts";
import { AgentTeamConfigStore } from "./agent-team-config-store";
import { AppearanceService } from "./appearance-service";
import { BookTemplateStore } from "./book-template-store";
import { GeneralSettingsStore } from "./general-settings-store";
import {
  agentTeamBackupKey,
  applyUserDataFromBackupImport,
  bundleBackupKey,
  collectUserDataBackupInventory,
  previewUserDataForBackupImport,
  stageUserDataForBackupExport,
  type LocalBackupUserDataDeps
} from "./local-backup-user-data";
import { ModelConfigPersistence } from "./model-config-persistence";
import { ModelUsageStore } from "./model-usage-store";
import type { VoiceSecureStorage } from "./voice/voice-persistence";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(
      () => undefined
    );
  }
});

/** Simulates a machine-bound OS keychain where ciphertexts from machine A cannot be decrypted by machine B. */
function createMachineKeychain(machineTag: string): VoiceSecureStorage {
  const prefix = `enc:${machineTag}:`;
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => Buffer.from(`${prefix}${plain}`, "utf8"),
    decryptString: (cipher: Buffer) => {
      const text = cipher.toString("utf8");
      if (!text.startsWith(prefix)) {
        throw new Error(`Cannot decrypt with ${machineTag} keychain`);
      }
      return text.slice(prefix.length);
    }
  };
}

async function createMachineEnv(tag: string): Promise<{
  root: string;
  deps: LocalBackupUserDataDeps;
  bookTemplates: BookTemplateStore;
  lastGeneralSettings: () => GeneralSettings | undefined;
}> {
  const root = await mkdtemp(join(tmpdir(), `dw-user-backup-${tag}-`));
  tempDirs.push(root);
  const configurationPath = join(root, "config-root");
  const userDataPath = join(root, "user-data");
  await mkdir(join(configurationPath, "config"), { recursive: true });
  await mkdir(join(userDataPath, "config"), { recursive: true });

  const agentTeamConfigStore = new AgentTeamConfigStore(configurationPath);
  const generalSettingsStore = new GeneralSettingsStore(configurationPath);
  const appearanceService = new AppearanceService(configurationPath);
  const modelUsageStore = new ModelUsageStore(userDataPath);
  const bookTemplates = new BookTemplateStore(configurationPath);
  let latestGeneral: GeneralSettings | undefined;

  const deps: LocalBackupUserDataDeps = {
    configurationPath,
    userDataPath,
    agentTeamConfigStore,
    modelConfigStore: {
      list: async () => ({
        defaultModelId: "",
        models: [],
        availableFreeModels: [],
        deprecatedFreeModels: []
      })
    },
    generalSettingsStore,
    appearanceService,
    modelUsageStore,
    secureStorage: createMachineKeychain(tag),
    onGeneralSettingsChanged: (settings) => {
      latestGeneral = settings;
    }
  };

  return {
    root,
    deps,
    bookTemplates,
    lastGeneralSettings: () => latestGeneral
  };
}

describe("Main 用户目录跨机迁移（团队/模型/密钥/创作空间/外观字体/用量）", () => {
  it("跨机完整迁移所有用户目录配置，并重加密 API 密钥、剥离本机路径、重映射模板与作品绑定", async () => {
    const machineA = await createMachineEnv("machineA");
    const machineB = await createMachineEnv("machineB");
    const keychainA = machineA.deps.secureStorage!;
    const keychainB = machineB.deps.secureStorage!;

    // 1. Seed custom agent team + book binding on machine A
    const createdTeamCatalog = await machineA.deps.agentTeamConfigStore.create({
      workspaceType: "short",
      name: "悬疑专精团队"
    });
    const customTeam = createdTeamCatalog.teams.find(
      (t) => t.name === "悬疑专精团队"
    )!;
    await machineA.deps.agentTeamConfigStore.setEnabled({
      teamId: customTeam.id,
      enabled: true
    });
    await machineA.deps.agentTeamConfigStore.setBookBinding({
      bookId: "book_src_1",
      workspaceType: "short",
      teamIds: [customTeam.id]
    });

    // 2. Seed custom text model + voice STT/TTS + image model + web search with encrypted keys on machine A
    const modelPersistenceA = new ModelConfigPersistence(
      machineA.deps.configurationPath
    );
    await modelPersistenceA.write({
      settings: {
        version: 2,
        defaultModelId: "model_custom_1",
        models: [
          {
            id: "model_custom_1",
            label: "我的主力模型",
            provider: "openai-compatible",
            modelId: "gpt-custom",
            api: "openai-completions",
            baseUrl: "https://api.example.com/v1",
            reasoning: false,
            defaultThinkingLevel: "off",
            thinkingLevelOptions: ["low", "medium", "high"],
            temperatureOptions: [0.3, 0.7, 1],
            contextWindow: 128_000,
            maxTokens: 8192
          }
        ],
        enabledFreeModelIds: [],
        knownFreeModels: [],
        deprecatedFreeModels: []
      },
      secrets: {
        version: 1,
        encryptedApiKeys: {
          model_custom_1: keychainA
            .encryptString("sk-secret-from-A")
            .toString("base64")
        }
      }
    });

    const ttsDefaults = createDefaultVoiceTtsSettings();
    await writeFile(
      join(machineA.deps.configurationPath, "config", "voice-tts.json"),
      JSON.stringify({
        version: 1,
        settings: {
          ...ttsDefaults,
          localCustomDir: "/Users/machineA/private/tts-weights",
          profiles: ttsDefaults.profiles.map((p, idx) =>
            idx === 0 ? { ...p, hasApiKey: true } : p
          )
        },
        encryptedApiKeys: {
          [ttsDefaults.profiles[0]!.id]: keychainA
            .encryptString("tts-secret-A")
            .toString("base64")
        }
      })
    );

    const voiceDefaults = createDefaultVoiceSettings();
    await writeFile(
      join(machineA.deps.configurationPath, "config", "voice.json"),
      JSON.stringify({
        version: 1,
        settings: {
          ...voiceDefaults,
          profiles: voiceDefaults.profiles.map((p, idx) =>
            idx === 0 ? { ...p, hasApiKey: true } : p
          )
        },
        encryptedApiKeys: {
          [voiceDefaults.profiles[0]!.id]: keychainA
            .encryptString("stt-secret-A")
            .toString("base64")
        }
      })
    );

    await writeFile(
      join(machineA.deps.configurationPath, "config", "image-models.json"),
      JSON.stringify({
        version: 1,
        settings: {
          activeProfileId: "img_1",
          profiles: [
            {
              id: "img_1",
              presetId: "openai-compatible",
              name: "绘梦模型",
              baseUrl: "https://img.example.com/v1",
              model: "gpt-image-1",
              defaultAspectRatio: "3:4",
              hasApiKey: true
            }
          ]
        },
        encryptedApiKeys: {
          img_1: keychainA.encryptString("img-secret-A").toString("base64")
        }
      })
    );

    await writeFile(
      join(machineA.deps.configurationPath, "config", "web-search.json"),
      JSON.stringify({
        version: 1,
        settings: {
          enabled: true,
          activeProviderId: "tavily",
          perRunCallLimit: 5,
          profiles: [
            {
              providerId: "tavily",
              baseUrl: "https://api.tavily.com"
            }
          ]
        },
        encryptedApiKeys: {
          tavily: keychainA.encryptString("tavily-secret-A").toString("base64")
        }
      })
    );

    // 3. Seed workspace agents, extras-agents, and book templates on machine A
    await writeFile(
      join(machineA.deps.configurationPath, "config", "workspace-agents.json"),
      JSON.stringify({ version: 5, workspaceType: "short", customFlag: true })
    );
    await mkdir(
      join(machineA.deps.configurationPath, "config", "extras-agents"),
      { recursive: true }
    );
    await writeFile(
      join(
        machineA.deps.configurationPath,
        "config",
        "extras-agents",
        "short-book-analysis.json"
      ),
      JSON.stringify({
        version: 1,
        profiles: [
          {
            id: "custom_preset_1",
            name: "我的悬疑拆书预设",
            systemPrompt: "重点拆解诡计结构"
          }
        ]
      })
    );
    await machineA.bookTemplates.save({
      configuration: {
        name: "悬疑短篇模板",
        workspaceType: "short",
        genre: "悬疑",
        characterFormat: "list",
        defaultPlotStageIds: ["opening", "ending"],
        linkedMaterialIdsByKind: {
          character: [],
          gimmick: [],
          plot: ["mat_src_1"],
          draft: [],
          other: []
        },
        linkedSkillIdsByKind: {
          general: [],
          plot: [],
          style: ["skill_src_1"],
          other: []
        },
        linkedAgentTeamIds: [customTeam.id]
      }
    });

    // 4. Seed general settings, appearance & custom font on machine A
    const customGeneral = {
      ...createDefaultGeneralSettings(),
      taskNotification: false,
      showContextUsage: false
    };
    await machineA.deps.generalSettingsStore.save(customGeneral);

    const fontEntry: AppearanceCustomFont = {
      id: `font_${"0123456789abcdef".repeat(4)}`,
      displayName: "测试宋体",
      format: "ttf",
      byteSize: 12,
      installedAt: new Date().toISOString()
    };
    await mkdir(join(machineA.deps.configurationPath, "fonts", "files"), {
      recursive: true
    });
    await writeFile(
      join(machineA.deps.configurationPath, "fonts", "catalog.json"),
      JSON.stringify({ version: 1, fonts: [fontEntry] })
    );
    await writeFile(
      join(
        machineA.deps.configurationPath,
        "fonts",
        "files",
        `${fontEntry.id}.ttf`
      ),
      Buffer.from("00010000font")
    );
    const customAppearance = AppearanceSettingsSchema.parse({
      ...createDefaultAppearanceSettings(),
      mode: "dark",
      editorFontFamily: fontEntry.id
    });
    await machineA.deps.appearanceService.save(customAppearance);

    // 5. Seed usage records on machine A
    await mkdir(join(machineA.deps.userDataPath, "usage"), { recursive: true });
    await writeFile(
      join(machineA.deps.userDataPath, "usage", "model-usage-ledger-v2.json"),
      JSON.stringify({
        version: 2,
        recentRecords: [{ id: "rec_1", totalTokens: 1234 }],
        rollups: []
      })
    );

    // Inventory on machine A should expose all custom teams and 4 user-data bundles
    const inventoryA = await collectUserDataBackupInventory(machineA.deps);
    expect(inventoryA.agentTeams.map((t) => t.id)).toContain(customTeam.id);
    expect(inventoryA.bundles.map((b) => b.id).sort()).toEqual([
      "model-configs",
      "preferences-appearance",
      "usage-records",
      "workspace-agents"
    ]);
    expect(
      inventoryA.bundles.find((b) => b.id === "model-configs")?.hasApiKeys
    ).toBe(true);

    // Stage export with includeApiKeys: true
    const stageDir = join(machineA.root, "stage-export");
    const selectedKeys = new Set<string>([
      "book:book_src_1",
      agentTeamBackupKey(customTeam.id),
      bundleBackupKey("model-configs"),
      bundleBackupKey("workspace-agents"),
      bundleBackupKey("preferences-appearance"),
      bundleBackupKey("usage-records")
    ]);
    const staged = await stageUserDataForBackupExport({
      deps: machineA.deps,
      stagingDir: stageDir,
      selectedKeys,
      includeApiKeys: true
    });
    expect(staged).toBeDefined();
    expect(staged!.includesApiKeys).toBe(true);
    expect(staged!.agentTeams).toHaveLength(1);
    expect(staged!.teamState?.bookBindings?.book_src_1).toEqual([
      customTeam.id
    ]);

    // Verify TTS localCustomDir was stripped during export
    const stagedModelsRaw = JSON.parse(
      await readFile(
        join(stageDir, "bundles", "model-configs", "payload.json"),
        "utf8"
      )
    ) as { voiceTts: { settings: { localCustomDir: string } } };
    expect(stagedModelsRaw.voiceTts.settings.localCustomDir).toBe("");

    // Preview on clean machine B should classify team & bundles as new
    const previewB = await previewUserDataForBackupImport({
      deps: machineB.deps,
      archiveTeams: staged!.agentTeams,
      archiveUserBundles: staged!.bundles
    });
    expect(previewB.agentTeams[0]?.status).toBe("new");
    expect(
      previewB.bundles.find((b) => b.id === "model-configs")?.includesApiKeys
    ).toBe(true);

    // Apply import onto machine B with remapped book/material/skill IDs
    const applyRes = await applyUserDataFromBackupImport({
      deps: machineB.deps,
      extractedDir: stageDir,
      selectedKeys,
      conflictPolicy: "keep_both",
      idMaps: {
        books: { book_src_1: "book_remapped_B" },
        materials: { mat_src_1: "mat_remapped_B" },
        skills: { skill_src_1: "skill_remapped_B" },
        presets: {}
      },
      ...(staged!.teamState ? { teamState: staged!.teamState } : {}),
      extractedTeams: staged!.agentTeams,
      extractedUserBundles: staged!.bundles
    });
    expect(applyRes.apiKeysImported).toBe(5);
    expect(applyRes.apiKeysSkipped).toBe(0);
    expect(applyRes.importedBundles.sort()).toEqual([
      "model-configs",
      "preferences-appearance",
      "usage-records",
      "workspace-agents"
    ]);

    // Verify machine B text model key was re-encrypted with machine B's keychain!
    const modelPersistenceB = new ModelConfigPersistence(
      machineB.deps.configurationPath
    );
    const modelsOnB = await modelPersistenceB.read();
    expect(modelsOnB.settings.defaultModelId).toBe("model_custom_1");
    expect(
      keychainB.decryptString(
        Buffer.from(
          modelsOnB.secrets.encryptedApiKeys.model_custom_1!,
          "base64"
        )
      )
    ).toBe("sk-secret-from-A");

    // Verify book-team binding was remapped to book_remapped_B
    const catalogOnB = await machineB.deps.agentTeamConfigStore.list();
    expect(catalogOnB.bookBindings?.book_remapped_B).toEqual([customTeam.id]);

    // Verify book template references were remapped
    const templatesOnB = await machineB.bookTemplates.list();
    expect(templatesOnB).toHaveLength(1);
    const tplCfg = templatesOnB[0]!.configuration;
    if (tplCfg.workspaceType === "short") {
      expect(tplCfg.linkedMaterialIdsByKind.plot).toEqual(["mat_remapped_B"]);
      expect(tplCfg.linkedSkillIdsByKind.style).toEqual(["skill_remapped_B"]);
    }

    // Verify custom font & appearance & general settings migrated cleanly
    const fontsOnB = await machineB.deps.appearanceService.listFonts();
    expect(fontsOnB.fonts.map((f) => f.id)).toEqual([fontEntry.id]);
    const appearanceOnB = await machineB.deps.appearanceService.list();
    expect(appearanceOnB.settings.mode).toBe("dark");
    expect(appearanceOnB.settings.editorFontFamily).toBe(fontEntry.id);
    expect(machineB.lastGeneralSettings()?.taskNotification).toBe(false);
  });

  it("取消勾选包含 API 密钥时绝不导出任何密钥，仅迁移模型地址与参数", async () => {
    const machineA = await createMachineEnv("noKeyA");
    const machineB = await createMachineEnv("noKeyB");
    const keychainA = machineA.deps.secureStorage!;

    const modelPersistenceA = new ModelConfigPersistence(
      machineA.deps.configurationPath
    );
    await modelPersistenceA.write({
      settings: {
        version: 2,
        defaultModelId: "model_no_key",
        models: [
          {
            id: "model_no_key",
            label: "无密钥导出模型",
            provider: "openai-compatible",
            modelId: "gpt-nokey",
            api: "openai-completions",
            baseUrl: "https://api.example.com/v1",
            reasoning: false,
            defaultThinkingLevel: "off",
            thinkingLevelOptions: ["low", "medium", "high"],
            temperatureOptions: [0.3, 0.7, 1],
            contextWindow: 64_000,
            maxTokens: 4096
          }
        ],
        enabledFreeModelIds: [],
        knownFreeModels: [],
        deprecatedFreeModels: []
      },
      secrets: {
        version: 1,
        encryptedApiKeys: {
          model_no_key: keychainA
            .encryptString("sk-never-export")
            .toString("base64")
        }
      }
    });

    const stageDir = join(machineA.root, "stage-nokey");
    const selectedKeys = new Set<string>([bundleBackupKey("model-configs")]);
    const staged = await stageUserDataForBackupExport({
      deps: machineA.deps,
      stagingDir: stageDir,
      selectedKeys,
      includeApiKeys: false
    });
    expect(staged!.includesApiKeys).toBe(false);
    const payloadText = await readFile(
      join(stageDir, "bundles", "model-configs", "payload.json"),
      "utf8"
    );
    expect(payloadText).not.toContain("sk-never-export");

    const applyRes = await applyUserDataFromBackupImport({
      deps: machineB.deps,
      extractedDir: stageDir,
      selectedKeys,
      conflictPolicy: "keep_both",
      idMaps: { books: {}, materials: {}, skills: {}, presets: {} },
      extractedTeams: [],
      extractedUserBundles: staged!.bundles
    });
    expect(applyRes.apiKeysImported).toBe(0);
    const modelsOnB = await new ModelConfigPersistence(
      machineB.deps.configurationPath
    ).read();
    expect(modelsOnB.settings.models).toHaveLength(1);
    expect(modelsOnB.secrets.encryptedApiKeys.model_no_key).toBeUndefined();
  });

  it("keeps 2.0.6 four-profile voice settings in backups and on merge import", async () => {
    const machineA = await createMachineEnv("legacyVoiceA");
    const machineB = await createMachineEnv("legacyVoiceB");
    const writeLegacyVoice = async (
      env: Awaited<ReturnType<typeof createMachineEnv>>,
      secret: string
    ) => {
      const defaults = createDefaultVoiceSettings();
      const legacy = defaults.profiles.filter(
        (p) => p.id !== "deepseek-api" && p.id !== "official-site"
      );
      const keyed = legacy[0]!;
      await writeFile(
        join(env.deps.configurationPath, "config", "voice.json"),
        JSON.stringify({
          version: 1,
          settings: {
            ...defaults,
            profiles: legacy.map((p) =>
              p.id === keyed.id ? { ...p, hasApiKey: true } : p
            )
          },
          encryptedApiKeys: {
            [keyed.id]: env.deps
              .secureStorage!.encryptString(secret)
              .toString("base64")
          }
        })
      );
      return keyed.id;
    };
    await writeLegacyVoice(machineA, "stt-from-A");
    const localKeyId = await writeLegacyVoice(machineB, "stt-local-B");

    const stageDir = join(machineA.root, "stage-legacy-voice");
    const selectedKeys = new Set<string>([bundleBackupKey("model-configs")]);
    const staged = await stageUserDataForBackupExport({
      deps: machineA.deps,
      stagingDir: stageDir,
      selectedKeys,
      includeApiKeys: true
    });
    const payload = JSON.parse(
      await readFile(
        join(stageDir, "bundles", "model-configs", "payload.json"),
        "utf8"
      )
    ) as { voiceStt?: { settings: { profiles: unknown[] } } };
    expect(payload.voiceStt?.settings.profiles).toHaveLength(6);

    await applyUserDataFromBackupImport({
      deps: machineB.deps,
      extractedDir: stageDir,
      selectedKeys,
      conflictPolicy: "keep_both",
      idMaps: { books: {}, materials: {}, skills: {}, presets: {} },
      extractedTeams: [],
      extractedUserBundles: staged!.bundles
    });
    const voiceOnB = JSON.parse(
      await readFile(
        join(machineB.deps.configurationPath, "config", "voice.json"),
        "utf8"
      )
    ) as { encryptedApiKeys: Record<string, string> };
    expect(
      machineB.deps.secureStorage!.decryptString(
        Buffer.from(voiceOnB.encryptedApiKeys[localKeyId]!, "base64")
      )
    ).toBe("stt-local-B");
  });
});
