import { describe, expect, it } from "vitest";
import {
  AppLanguageSchema,
  GeneralSettingsSchema,
  TextViewModeSchema,
  createDefaultGeneralSettings,
  maxTextAttachmentCharactersForBudget
} from "./general-settings";

describe("general settings contracts", () => {
  it("moves the former top-level rows into pinned features, keeping their visibility", () => {
    const defaults = createDefaultGeneralSettings();
    const { sidebarVisibility: _, moreFeatures: __, ...base } = defaults;
    expect(GeneralSettingsSchema.parse(base)).toEqual(defaults);

    const parsed = GeneralSettingsSchema.parse({
      ...base,
      sidebarVisibility: {
        dwPresets: true,
        agentTeams: false,
        moreFeatures: false
      },
      moreFeatures: [
        { id: "device-sync", visible: false },
        { id: "chat-assistant", visible: true },
        { id: "dw-preset-workbench", visible: false }
      ]
    });
    expect(parsed.sidebarVisibility).toEqual({ moreFeatures: false });
    expect(parsed.moreFeatures.slice(0, 4)).toEqual([
      { id: "dw-preset-workbench", visible: true, pinned: true },
      { id: "agent-teams", visible: false, pinned: true },
      { id: "device-sync", visible: false, pinned: false },
      { id: "chat-assistant", visible: true, pinned: false }
    ]);
    expect(GeneralSettingsSchema.parse(parsed)).toEqual(parsed);

    const legacyCloudBackup = GeneralSettingsSchema.parse({
      ...defaults,
      cloudBackupEnabled: true,
      moreFeatures: [
        { id: "cloud-backup", visible: true, pinned: true },
        ...defaults.moreFeatures
      ]
    });
    expect(legacyCloudBackup.moreFeatures).toEqual(defaults.moreFeatures);

    for (const invalid of [{ unknown: false }, { agentTeams: "false" }]) {
      expect(
        GeneralSettingsSchema.safeParse({ ...base, sidebarVisibility: invalid })
          .success
      ).toBe(false);
    }
  });

  it("accepts both supported languages and rejects unknown values", () => {
    expect(AppLanguageSchema.parse("en-US")).toBe("en-US");
    expect(AppLanguageSchema.parse("zh-CN")).toBe("zh-CN");
    expect(AppLanguageSchema.parse("auto")).toBe("auto");
    expect(AppLanguageSchema.safeParse("fr-FR").success).toBe(false);
  });
  it("keeps edit as the default text view mode", () => {
    expect(createDefaultGeneralSettings().defaultTextViewMode).toBe("edit");
    expect(createDefaultGeneralSettings().useNetworkProxy).toBe(false);
    expect(
      createDefaultGeneralSettings().experimentalAntigravitySystemProxy
    ).toBe(true);
    expect(
      GeneralSettingsSchema.parse({
        permissionMode: "request-approval",
        autoSave: false,
        language: "zh-CN",
        showInMenuBar: false
      })
    ).toMatchObject({
      showContextUsage: true,
      useNetworkProxy: false,
      experimentalAntigravitySystemProxy: true,
      workspacePaneLayout: "agent-editor",
      defaultTextViewMode: "edit"
    });
    expect(
      GeneralSettingsSchema.parse({
        ...createDefaultGeneralSettings(),
        experimentalAntigravitySystemProxy: false
      }).experimentalAntigravitySystemProxy
    ).toBe(false);
  });

  it("keeps DW presets on and preserves the Antigravity opt-out", () => {
    const defaults = createDefaultGeneralSettings();
    expect(defaults).toMatchObject({
      experimentalAntigravity: true,
      experimentalDwPreset: true
    });

    const {
      experimentalAntigravity: _,
      experimentalDwPreset: __,
      ...legacy
    } = defaults;
    expect(GeneralSettingsSchema.parse(legacy)).toMatchObject({
      experimentalAntigravity: true,
      experimentalDwPreset: true
    });
    expect(
      GeneralSettingsSchema.parse({
        ...legacy,
        experimentalAntigravity: false,
        experimentalDwPreset: false
      })
    ).toMatchObject({
      experimentalAntigravity: false,
      experimentalDwPreset: true
    });
  });

  it("leaves task notifications off until the user turns them on", () => {
    expect(createDefaultGeneralSettings().taskNotification).toBe(false);
    expect(createDefaultGeneralSettings().externalControlEnabled).toBe(false);
    const parsed = GeneralSettingsSchema.parse({
      permissionMode: "auto-approve",
      autoSave: true,
      language: "auto",
      showInMenuBar: true
    });
    expect(parsed.taskNotification).toBe(false);
    expect(parsed.externalControlEnabled).toBe(false);
    expect(
      GeneralSettingsSchema.parse({ ...parsed, taskNotification: true })
        .taskNotification
    ).toBe(true);
  });

  it("enables both automatic approval preferences by default", () => {
    expect(createDefaultGeneralSettings()).toMatchObject({
      permissionMode: "auto-approve"
    });
  });

  it("defaults the attachment cutoff and rejects values above the message limit", () => {
    const defaults = createDefaultGeneralSettings();
    expect(defaults.textAttachmentMaxCharacters).toBe(100_000);
    expect(maxTextAttachmentCharactersForBudget(64_000)).toBe(57_600);
    expect(maxTextAttachmentCharactersForBudget(160_000)).toBe(144_000);
    expect(maxTextAttachmentCharactersForBudget(400_000)).toBe(200_000);
    expect(
      GeneralSettingsSchema.parse({
        ...defaults,
        contextCompaction: {
          ...defaults.contextCompaction,
          budgetTokens: 256_000
        },
        textAttachmentMaxCharacters: 150_000
      }).textAttachmentMaxCharacters
    ).toBe(150_000);
    expect(
      GeneralSettingsSchema.parse({
        ...defaults,
        contextCompaction: {
          ...defaults.contextCompaction,
          budgetTokens: 64_000
        }
      }).textAttachmentMaxCharacters
    ).toBe(57_600);
    expect(
      GeneralSettingsSchema.parse({
        ...defaults,
        textAttachmentMaxCharacters: 200_000
      }).textAttachmentMaxCharacters
    ).toBe(144_000);
    expect(
      GeneralSettingsSchema.safeParse({
        ...defaults,
        textAttachmentMaxCharacters: 200_001
      }).success
    ).toBe(false);
  });

  it("accepts only edit and preview text view modes", () => {
    expect(TextViewModeSchema.parse("preview")).toBe("preview");
    expect(TextViewModeSchema.safeParse("reader").success).toBe(false);
  });

  it("defaults editorToolbar.visibility.float to true for legacy configs and preserves explicit false", () => {
    const defaults = createDefaultGeneralSettings();
    expect(defaults.editorToolbar.visibility.float).toBe(true);

    const legacyVisibility: Record<string, boolean> = {
      ...defaults.editorToolbar.visibility
    };
    delete legacyVisibility.float;

    const parsedLegacy = GeneralSettingsSchema.parse({
      ...defaults,
      editorToolbar: {
        ...defaults.editorToolbar,
        visibility: legacyVisibility
      }
    });
    expect(parsedLegacy.editorToolbar.visibility.float).toBe(true);

    const parsedHidden = GeneralSettingsSchema.parse({
      ...defaults,
      editorToolbar: {
        ...defaults.editorToolbar,
        visibility: {
          ...defaults.editorToolbar.visibility,
          float: false
        }
      }
    });
    expect(parsedHidden.editorToolbar.visibility.float).toBe(false);
  });

  it("reconciles default text view mode with editor toolbar edit/preview visibility", () => {
    const defaults = createDefaultGeneralSettings();
    expect(
      GeneralSettingsSchema.parse({
        ...defaults,
        defaultTextViewMode: "edit",
        editorToolbar: {
          ...defaults.editorToolbar,
          visibility: {
            ...defaults.editorToolbar.visibility,
            edit: false,
            preview: true
          }
        }
      })
    ).toMatchObject({
      defaultTextViewMode: "preview",
      editorToolbar: {
        visibility: expect.objectContaining({ edit: false, preview: true })
      }
    });

    expect(
      GeneralSettingsSchema.parse({
        ...defaults,
        defaultTextViewMode: "preview",
        editorToolbar: {
          ...defaults.editorToolbar,
          visibility: {
            ...defaults.editorToolbar.visibility,
            edit: true,
            preview: false
          }
        }
      })
    ).toMatchObject({
      defaultTextViewMode: "edit",
      editorToolbar: {
        visibility: expect.objectContaining({ edit: true, preview: false })
      }
    });

    expect(
      GeneralSettingsSchema.parse({
        ...defaults,
        defaultTextViewMode: "preview",
        editorToolbar: {
          ...defaults.editorToolbar,
          visibility: {
            ...defaults.editorToolbar.visibility,
            edit: false,
            preview: false
          }
        }
      })
    ).toMatchObject({
      defaultTextViewMode: "edit",
      editorToolbar: {
        visibility: expect.objectContaining({ edit: true, preview: false })
      }
    });
  });
});
