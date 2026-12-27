import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { VoiceTtsSettingsInput } from "@deepwrite/contracts";
import { VoiceTtsPersistence } from "./tts-persistence";
import { testSecureStorage } from "./voice-test-support";

const SECRET = "invalid-tts-test-key";
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  );
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "deepwrite-tts-storage-"));
  roots.push(root);
  return {
    root,
    persistence: new VoiceTtsPersistence(root, testSecureStorage)
  };
}

function settingsInput(): VoiceTtsSettingsInput {
  const profiles = [
    {
      id: "mimo-token-plan",
      baseUrl: "https://voice.example.test/v1",
      model: "mimo-v2.5-tts",
      voice: "mimo_default"
    },
    {
      id: "mimo-api",
      baseUrl: "https://voice.example.test/v1",
      model: "mimo-v2.5-tts",
      voice: "mimo_default"
    },
    {
      id: "aliyun-token-plan",
      baseUrl: "https://voice.example.test",
      model: "qwen3-tts-flash",
      voice: "Cherry"
    },
    {
      id: "aliyun-api",
      baseUrl: "https://dashscope.example.test",
      model: "qwen3-tts-flash",
      voice: "Cherry"
    },
    {
      id: "deepseek-api",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-tts",
      voice: "stella"
    },
    {
      id: "openai-compatible",
      baseUrl: "https://openai.example.test/v1",
      model: "gpt-4o-mini-tts",
      voice: "alloy"
    },
    {
      id: "local-kokoro",
      baseUrl: "",
      model: "kokoro-int8-multi-lang-v1_1",
      voice: "3"
    },
    { id: "official-site", baseUrl: "", model: "deepseek-tts", voice: "stella" }
  ] as const;
  return {
    activeProfileId: "mimo-token-plan",
    editorButtonEnabled: true,
    readSelectionOnly: false,
    speed: 1.25,
    localMirrorBaseUrl: "",
    localCustomDir: "",
    profiles: profiles.map((profile) => ({
      ...profile,
      apiKey:
        profile.id === "local-kokoro" || profile.id === "official-site"
          ? ""
          : SECRET
    }))
  };
}

describe("VoiceTtsPersistence", () => {
  it("starts with default read-aloud settings and no saved keys", async () => {
    const { persistence } = await setup();
    const settings = await persistence.getSettings();
    expect(settings.profiles).toHaveLength(8);
    expect(settings.profiles.every((profile) => !profile.hasApiKey)).toBe(true);
    expect(settings.activeProfileId).toBe("mimo-token-plan");
    expect(
      settings.profiles.find((profile) => profile.id === "deepseek-api")
    ).toEqual({
      id: "deepseek-api",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-tts",
      voice: "stella",
      hasApiKey: false
    });
  });

  it("encrypts keys atomically and never exposes them through settings", async () => {
    const { root, persistence } = await setup();
    const saved = await persistence.saveSettings(settingsInput());
    expect(saved.editorButtonEnabled).toBe(true);
    expect(saved.readSelectionOnly).toBe(false);
    expect(saved.speed).toBe(1.25);
    expect(
      saved.profiles
        .filter(
          (profile) =>
            profile.id !== "local-kokoro" && profile.id !== "official-site"
        )
        .every((profile) => profile.hasApiKey)
    ).toBe(true);
    expect(
      saved.profiles.find((profile) => profile.id === "local-kokoro")!.hasApiKey
    ).toBe(false);

    const contents = await readFile(
      join(root, "config", "voice-tts.json"),
      "utf8"
    );
    expect(contents).not.toContain(SECRET);
    expect(contents).not.toContain('"apiKey"');

    const reloaded = new VoiceTtsPersistence(root, testSecureStorage);
    expect(await reloaded.getSettings()).toEqual(saved);
    expect((await reloaded.resolve("mimo-api")).apiKey).toBe(SECRET);
    expect((await reloaded.resolve("deepseek-api")).apiKey).toBe(SECRET);
  });

  it("migrates legacy six-profile voice-tts.json without losing existing profiles or keys", async () => {
    const { root, persistence } = await setup();
    const encryptedKey = testSecureStorage
      .encryptString(SECRET)
      .toString("base64");
    await mkdir(join(root, "config"), { recursive: true });
    await writeFile(
      join(root, "config", "voice-tts.json"),
      JSON.stringify({
        version: 1,
        settings: {
          activeProfileId: "aliyun-api",
          editorButtonEnabled: true,
          readSelectionOnly: false,
          speed: 1.5,
          localMirrorBaseUrl: "",
          localCustomDir: "/tmp/custom-kokoro",
          profiles: [
            {
              id: "mimo-token-plan",
              baseUrl: "https://token-plan-cn.xiaomimimo.com/v1",
              model: "mimo-v2.5-tts",
              voice: "mimo_default",
              hasApiKey: false
            },
            {
              id: "mimo-api",
              baseUrl: "https://api.xiaomimimo.com/v1",
              model: "mimo-v2.5-tts",
              voice: "mimo_default",
              hasApiKey: false
            },
            {
              id: "aliyun-token-plan",
              baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com",
              model: "qwen3-tts-flash",
              voice: "Cherry",
              hasApiKey: false
            },
            {
              id: "aliyun-api",
              baseUrl: "https://dashscope.aliyuncs.com",
              model: "qwen3-tts-flash",
              voice: "Serena",
              hasApiKey: true
            },
            {
              id: "openai-compatible",
              baseUrl: "http://127.0.0.1:8880/v1",
              model: "gpt-4o-mini-tts",
              voice: "alloy",
              hasApiKey: false
            },
            {
              id: "local-kokoro",
              baseUrl: "",
              model: "kokoro-int8-multi-lang-v1_1",
              voice: "3",
              hasApiKey: false
            }
          ]
        },
        encryptedApiKeys: {
          "aliyun-api": encryptedKey
        }
      }),
      "utf8"
    );

    const migrated = await persistence.getSettings();
    expect(migrated.activeProfileId).toBe("aliyun-api");
    expect(migrated.speed).toBe(1.5);
    expect(migrated.profiles.map((profile) => profile.id)).toEqual([
      "mimo-token-plan",
      "mimo-api",
      "aliyun-token-plan",
      "aliyun-api",
      "deepseek-api",
      "openai-compatible",
      "local-kokoro",
      "official-site"
    ]);
    expect(
      migrated.profiles.find((profile) => profile.id === "deepseek-api")
    ).toEqual({
      id: "deepseek-api",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-tts",
      voice: "stella",
      hasApiKey: false
    });
    expect((await persistence.resolve("aliyun-api")).apiKey).toBe(SECRET);
    await expect(persistence.resolve("deepseek-api")).rejects.toThrow(
      /填写并保存 API Key/u
    );
  });

  it("still rejects legacy six-profile files with invalid URLs or duplicates", async () => {
    const { root, persistence } = await setup();
    await mkdir(join(root, "config"), { recursive: true });
    const legacyProfiles = settingsInput()
      .profiles.filter(
        (profile) =>
          profile.id !== "deepseek-api" && profile.id !== "official-site"
      )
      .map(({ apiKey: _apiKey, ...profile }) => ({
        ...profile,
        hasApiKey: false
      }));
    for (const profiles of [
      [...legacyProfiles.slice(0, 5), { ...legacyProfiles[0]! }],
      [
        { ...legacyProfiles[0]!, baseUrl: "http://insecure.example.test" },
        ...legacyProfiles.slice(1)
      ]
    ]) {
      await writeFile(
        join(root, "config", "voice-tts.json"),
        JSON.stringify({
          version: 1,
          settings: {
            activeProfileId: "mimo-token-plan",
            editorButtonEnabled: false,
            readSelectionOnly: true,
            speed: 1,
            localMirrorBaseUrl: "",
            localCustomDir: "",
            profiles
          },
          encryptedApiKeys: {}
        }),
        "utf8"
      );
      await expect(persistence.getSettings()).rejects.toThrow(/配置文件损坏/u);
    }
  });

  it("resolves local and loopback profiles without an API key", async () => {
    const { persistence } = await setup();
    const input = settingsInput();
    input.profiles = input.profiles.map((profile) => {
      if (profile.id === "local-kokoro") return profile;
      if (profile.id === "openai-compatible")
        return {
          ...profile,
          baseUrl: "http://127.0.0.1:8880/v1",
          apiKey: ""
        };
      return { ...profile, apiKey: "" };
    });
    await persistence.saveSettings(input);
    await expect(persistence.resolve("local-kokoro")).resolves.toMatchObject({
      apiKey: ""
    });
    await expect(
      persistence.resolve("openai-compatible")
    ).resolves.toMatchObject({ apiKey: "" });
    await expect(persistence.resolve("aliyun-api")).rejects.toThrow(
      /填写并保存 API Key/u
    );
    await expect(persistence.resolve("deepseek-api")).rejects.toThrow(
      /填写并保存 API Key/u
    );
  });

  it("clears saved keys and preserves them when only the directory changes", async () => {
    const { persistence } = await setup();
    await persistence.saveSettings(settingsInput());
    const updated = await persistence.updateLocalCustomDir("/tmp/tts-audio");
    expect(updated.localCustomDir).toBe("/tmp/tts-audio");
    expect(
      updated.profiles.find((profile) => profile.id === "mimo-api")!.hasApiKey
    ).toBe(true);

    const cleared = settingsInput();
    cleared.profiles = cleared.profiles.map((profile) => ({
      ...profile,
      apiKey: "",
      ...(profile.id === "mimo-api" ? { clearApiKey: true } : {})
    }));
    await persistence.saveSettings(cleared);
    expect((await persistence.getSettings()).profiles[1]!.hasApiKey).toBe(
      false
    );
    await expect(persistence.resolve("mimo-api")).rejects.toThrow(
      /填写并保存 API Key/u
    );
  });

  it("rejects corrupted configuration files", async () => {
    const { root, persistence } = await setup();
    await mkdir(join(root, "config"), { recursive: true });
    await writeFile(join(root, "config", "voice-tts.json"), "{}", "utf8");
    await expect(persistence.getSettings()).rejects.toThrow(/配置文件损坏/u);
  });
});
