import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (value: Buffer) => value.toString("utf8")
  }
}));

const { ModelConfigStore } = await import("./model-config-store");
const {
  DEEPWRITE_SITE_OFFICIAL_MODEL_ID,
  clearDeepWriteSiteOfficialModelInput,
  saveDeepWriteSiteOfficialModelInput
} = await import("./deepwrite-site-official-model-config");

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true }))
  );
});

describe("DeepWrite site official model storage", () => {
  it("encrypts the user key and retains the disabled catalog after removing it", async () => {
    const root = await mkdtemp(join(tmpdir(), "deepwrite-site-model-store-"));
    temporaryRoots.push(root);
    const freeModelCatalog = {
      initialize: async () => undefined,
      getCatalog: async () => ({
        revision: "",
        enabled: false,
        message: "",
        manifestAvailable: false,
        canDeprecateMissingModels: false,
        defaultModelId: "",
        models: [],
        apiKeys: {}
      })
    };
    const store = new ModelConfigStore(root, {
      freeModelCatalog
    });
    const initial = await store.list();
    expect(initial.models).toEqual([]);

    const plaintextKey = "dw_sk_test_only_invalid";
    const saved = await store.save(
      saveDeepWriteSiteOfficialModelInput(
        initial,
        plaintextKey,
        {
          models: [
            { id: "deepseek-v4-flash" },
            { id: "gemini-3.7-flash" },
            {
              id: "site-writer",
              api: "openai-completions",
              executionMode: "official_agent"
            }
          ],
          googleModels: [{ id: "gemini-3.7-flash" }]
        },
        "https://gateway.example.test"
      )
    );
    expect(saved.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: DEEPWRITE_SITE_OFFICIAL_MODEL_ID,
          hasApiKey: true
        }),
        expect.objectContaining({
          id: "deepwrite-site-official-gemini-3.7-flash",
          hasApiKey: true
        })
      ])
    );
    expect(saved.models).toHaveLength(3);
    const site = saved.models[2]!;
    await expect(store.resolve(site.id, "session")).resolves.toMatchObject({
      executionMode: "official_agent",
      apiKey: "",
      modelId: "site-writer"
    });
    await expect(store.resolve(site.id)).rejects.toThrow("作品工作区");
    await expect(store.resolveDraft(site)).rejects.toThrow("作品工作区");
    expect(saved.models[0]).not.toHaveProperty("apiKey");
    expect(saved.models[1]).not.toHaveProperty("apiKey");
    await expect(
      store.resolve(DEEPWRITE_SITE_OFFICIAL_MODEL_ID)
    ).resolves.toMatchObject({
      apiKey: plaintextKey,
      baseUrl: "https://gateway.example.test/v1"
    });
    await expect(
      store.resolve("deepwrite-site-official-gemini-3.7-flash")
    ).resolves.toMatchObject({
      api: "google-generative-ai",
      apiKey: plaintextKey,
      baseUrl: "https://gateway.example.test/v1beta"
    });

    const settingsFile = await readFile(
      join(root, "config", "models.json"),
      "utf8"
    );
    expect(settingsFile).not.toContain(plaintextKey);
    expect(JSON.parse(settingsFile)).toMatchObject({
      version: 3,
      encryptedApiKeys: expect.any(Object)
    });

    const cleared = await store.save(
      clearDeepWriteSiteOfficialModelInput(saved)
    );
    expect(cleared.models).toHaveLength(3);
    await expect(store.resolve(site.id, "session")).rejects.toThrow();
    expect(
      cleared.models.every(
        (model) => !model.hasApiKey && model.enabled === false
      )
    ).toBe(true);
    expect(cleared.defaultModelId).toBe("");
    const reopened = new ModelConfigStore(root, { freeModelCatalog });
    expect((await reopened.list()).models).toEqual(cleared.models);
    await expect(
      reopened.resolveDraftApiKey({ id: DEEPWRITE_SITE_OFFICIAL_MODEL_ID })
    ).resolves.toBe("");
  });
});
