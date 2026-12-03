import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createDefaultGeneralSettings } from "@deepwrite/contracts";

vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(`enc:${text}`, "utf8"),
    decryptString: (buffer: Buffer) =>
      buffer.toString("utf8").replace(/^enc:/, "")
  }
}));

import { GeneralSettingsStore } from "./general-settings-store";
import { ModelConfigStore } from "./model-config-store";
import { ModelConfigPersistence } from "./model-config-persistence";

describe("GeneralSettingsStore and ModelConfigStore write-through cache", () => {
  it("returns fresh values after save and invalidates on external disk edits in GeneralSettingsStore", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dw-general-cache-"));
    try {
      const store = new GeneralSettingsStore(dir);
      const initial = await store.list();
      expect(initial.persisted).toBe(false);

      const next = {
        ...createDefaultGeneralSettings(),
        autoSave: false
      };
      await store.save(next);
      expect((await store.list()).settings.autoSave).toBe(false);

      // Mutate file externally to verify stat-fingerprint invalidation.
      const external = {
        version: 2,
        ...createDefaultGeneralSettings(),
        autoSave: true,
        showContextUsage: false
      };
      await writeFile(store.settingsPath, JSON.stringify(external, null, 2));
      const refreshed = await store.list();
      expect(refreshed.persisted).toBe(true);
      expect(refreshed.settings.autoSave).toBe(true);
      expect(refreshed.settings.showContextUsage).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("avoids redundant disk reads and writes on repeated ModelConfigStore list/resolve calls while staying write-consistent", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dw-model-cache-"));
    try {
      const freeCatalog = {
        enabled: false,
        revision: "v1",
        message: "",
        manifestAvailable: false,
        canDeprecateMissingModels: false,
        defaultModelId: "",
        models: [],
        apiKeys: {}
      };
      const store = new ModelConfigStore(dir, {
        freeModelCatalog: {
          initialize: async () => undefined,
          getCatalog: async () => freeCatalog
        }
      });
      await store.initialize();
      const writeSpy = vi.spyOn(ModelConfigPersistence.prototype, "write");
      const readSpy = vi.spyOn(
        ModelConfigPersistence.prototype,
        "readWithStatus"
      );

      const first = await store.list();
      const second = await store.list();
      await store.resolve();
      expect(second).toEqual(first);
      expect(writeSpy).not.toHaveBeenCalled();
      expect(readSpy).not.toHaveBeenCalled();

      const beforeStat = await stat(join(dir, "config", "models.json"));
      await store.save({
        defaultModelId: "custom_1",
        models: [
          {
            id: "custom_1",
            label: "Custom Model",
            provider: "deepseek",
            api: "openai-completions",
            baseUrl: "https://api.deepseek.com/v1",
            modelId: "deepseek-chat",
            reasoning: true,
            defaultThinkingLevel: "medium" as const,
            thinkingLevelOptions: ["medium" as const],
            temperatureOptions: [0.3, 0.7, 1] as [number, number, number],
            apiKey: "test-key-123"
          }
        ]
      });
      expect(writeSpy).toHaveBeenCalledTimes(1);
      const afterSave = await store.list();
      expect(afterSave.defaultModelId).toBe("custom_1");
      expect((await store.resolve("custom_1"))?.modelId).toBe("deepseek-chat");
      expect(writeSpy).toHaveBeenCalledTimes(1);
      expect(
        (await stat(join(dir, "config", "models.json"))).size
      ).toBeGreaterThan(beforeStat.size);
      writeSpy.mockRestore();
      readSpy.mockRestore();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
