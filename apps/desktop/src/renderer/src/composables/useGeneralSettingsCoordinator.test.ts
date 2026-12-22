import {
  createDefaultGeneralSettings,
  type GeneralSettings
} from "@deepwrite/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  deferred,
  harness,
  storage
} from "./generalSettingsCoordinator.test-support";

describe("general settings coordinator", () => {
  it("caps the attachment cutoff when the working budget is lowered", async () => {
    const { coordinator, settings, api } = harness();
    coordinator.updateTextAttachmentMaxCharacters(200_000);
    expect(settings.value.textAttachmentMaxCharacters).toBe(144_000);
    coordinator.updateContextCompaction({
      ...settings.value.contextCompaction,
      budgetTokens: 64_000
    });
    expect(settings.value.textAttachmentMaxCharacters).toBe(57_600);
    await coordinator.drain();
    expect(api!.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ textAttachmentMaxCharacters: 57_600 })
    );
  });

  it("saves the task notification choice with the other preferences", async () => {
    const test = harness();
    test.coordinator.updateTaskNotification(true);
    expect(test.settings.value.taskNotification).toBe(true);
    await test.coordinator.drain();
    expect(test.api!.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ taskNotification: true })
    );
  });

  it("groups plain switches under the event names the settings page emits", () => {
    const { generalSwitchEvents } = harness().coordinator;
    expect(Object.keys(generalSwitchEvents).sort()).toEqual([
      "updateDefaultExternalAgent",
      "updateExperimentalAntigravity",
      "updateExperimentalAntigravitySystemProxy",
      "updateExperimentalDwPreset",
      "updateExternalControlEnabled",
      "updateShowInMenuBar",
      "updateTaskNotification",
      "updateVersionHistoryEnabled"
    ]);
  });

  it("saves the DW preset switch with the other preferences", async () => {
    const test = harness();
    test.coordinator.generalSwitchEvents.updateExperimentalDwPreset(false);
    expect(test.settings.value.experimentalDwPreset).toBe(false);
    await test.coordinator.drain();
    expect(test.api!.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ experimentalDwPreset: false })
    );
  });

  it("saves the external control choice with the other preferences", async () => {
    const test = harness();
    test.coordinator.generalSwitchEvents.updateExternalControlEnabled(true);
    expect(test.settings.value.externalControlEnabled).toBe(true);
    await test.coordinator.drain();
    expect(test.api!.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ externalControlEnabled: true })
    );
  });

  it("updates the experimental switch immediately and restores the saved value on failure", async () => {
    const { coordinator, settings, api, warning } = harness();
    const save = vi.mocked(api!.save);
    await coordinator.load();
    save.mockRejectedValueOnce({
      code: "settings.disk_error",
      message: "disk unavailable"
    });

    coordinator.generalSwitchEvents.updateExperimentalAntigravity(false);
    expect(settings.value.experimentalAntigravity).toBe(false);
    await coordinator.drain();

    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ experimentalAntigravity: false })
    );
    expect(settings.value.experimentalAntigravity).toBe(true);
    expect(warning).toHaveBeenCalledWith(
      "Antigravity 开关未保存，已恢复原设置。"
    );
  });

  it("saves the Antigravity system proxy toggle and restores the saved value on failure", async () => {
    const { coordinator, settings, api, warning } = harness();
    const save = vi.mocked(api!.save);
    save.mockImplementation(async (snapshot) => ({
      persisted: true,
      settings: snapshot
    }));
    await coordinator.load();
    expect(settings.value.experimentalAntigravitySystemProxy).toBe(true);

    coordinator.generalSwitchEvents.updateExperimentalAntigravitySystemProxy(
      false
    );
    expect(settings.value.experimentalAntigravitySystemProxy).toBe(false);
    await coordinator.drain();
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ experimentalAntigravitySystemProxy: false })
    );

    save.mockRejectedValueOnce({
      code: "settings.disk_error",
      message: "disk unavailable"
    });
    coordinator.generalSwitchEvents.updateExperimentalAntigravitySystemProxy(
      true
    );
    expect(settings.value.experimentalAntigravitySystemProxy).toBe(true);
    await coordinator.drain();
    expect(settings.value.experimentalAntigravitySystemProxy).toBe(false);
    expect(warning).toHaveBeenCalledWith(
      "Antigravity 开关未保存，已恢复原设置。"
    );
  });

  it("keeps the newer switch choice when an older save fails", async () => {
    const { coordinator, settings, api } = harness();
    const save = vi.mocked(api!.save);
    save.mockRejectedValueOnce(new Error("disk unavailable"));
    save.mockImplementation(async (settings) => ({
      persisted: true,
      settings
    }));
    await coordinator.load();

    coordinator.generalSwitchEvents.updateExperimentalAntigravity(false);
    coordinator.generalSwitchEvents.updateExperimentalAntigravity(true);
    coordinator.generalSwitchEvents.updateExperimentalAntigravity(false);
    await coordinator.drain();

    expect(settings.value.experimentalAntigravity).toBe(false);
    expect(
      save.mock.calls.map(([snapshot]) => snapshot.experimentalAntigravity)
    ).toEqual([false, true, false]);
  });

  it("blocks strict close after an unsuccessful save and retries the same preferences", async () => {
    const test = harness();
    const save = vi.mocked(test.api!.save);
    save.mockRejectedValue(new Error("disk unavailable"));
    test.coordinator.updateShowInMenuBar(true);
    await expect(test.coordinator.drain({ strict: true })).rejects.toThrow(
      "尚未保存"
    );
    save.mockResolvedValue({ persisted: true, settings: test.settings.value });
    await expect(
      test.coordinator.drain({ strict: true })
    ).resolves.toBeUndefined();
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ showInMenuBar: true })
    );
  });

  it("waits for settings queued behind an earlier in-flight save", async () => {
    const test = harness();
    const pending = deferred<{
      persisted: boolean;
      settings: GeneralSettings;
    }>();
    const save = vi.mocked(test.api!.save);
    save.mockImplementationOnce(() => pending.promise);
    test.coordinator.updateShowInMenuBar(true);
    let complete = false;
    const closing = test.coordinator.drain({ strict: true }).then(() => {
      complete = true;
    });
    test.coordinator.updateUseNetworkProxy(true);
    await Promise.resolve();
    expect(complete).toBe(false);
    pending.resolve({ persisted: true, settings: test.settings.value });
    await closing;
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ useNetworkProxy: true })
    );
  });

  it("keeps the selected language active when persistence fails and serializes subsequent changes", async () => {
    const api = {
      list: vi.fn(async () => ({
        persisted: true,
        settings: createDefaultGeneralSettings()
      })),
      save: vi
        .fn()
        .mockRejectedValueOnce(new Error("disk unavailable"))
        .mockResolvedValue({
          persisted: true,
          settings: createDefaultGeneralSettings()
        })
    };
    const { coordinator, settings, root, warning } = harness({ api });
    await coordinator.load();
    coordinator.updateLanguage("en-US");
    expect(root.lang).toBe("en-US");
    expect(settings.value.language).toBe("en-US");
    await coordinator.drain();
    expect(warning).toHaveBeenCalledWith(
      "General settings are active for this session, but could not be saved locally: disk unavailable"
    );
    coordinator.updateLanguage("zh-CN");
    await coordinator.drain();
    expect(root.lang).toBe("zh-CN");
    expect(api.save.mock.calls.map(([settings]) => settings.language)).toEqual([
      "en-US",
      "zh-CN"
    ]);
  });
  it("merges edited body kinds over persisted choices during initial loading", async () => {
    const pending = deferred<{
      persisted: boolean;
      settings: GeneralSettings;
    }>();
    const api = {
      list: vi.fn(() => pending.promise),
      save: vi.fn(async (settings: GeneralSettings) => ({
        persisted: true,
        settings
      }))
    };
    const { coordinator, settings } = harness({ api });
    const loading = coordinator.load();
    coordinator.updateBodyTextFormat({
      kind: "short",
      format: "indent-compact"
    });
    pending.resolve({
      persisted: true,
      settings: {
        ...createDefaultGeneralSettings(),
        defaultTextViewMode: "preview",
        bodyTextFormats: {
          short: "flush-compact",
          script: "indent-spaced",
          long: "indent-compact"
        }
      }
    });
    await loading;
    await coordinator.drain();
    expect(settings.value.bodyTextFormats).toEqual({
      short: "indent-compact",
      script: "indent-spaced",
      long: "indent-compact"
    });
    expect(settings.value.defaultTextViewMode).toBe("preview");
    expect(api.save).toHaveBeenCalledWith(settings.value);
    coordinator.updateBodyTextFormat({ kind: "long", format: "flush-compact" });
    await coordinator.drain();
    expect(api.save.mock.calls[0]![0].bodyTextFormats.long).toBe(
      "indent-compact"
    );
    expect(settings.value.bodyTextFormats.long).toBe("flush-compact");
  });

  it("applies local defaults when the desktop API is unavailable", async () => {
    const { coordinator, applyApprovalMode, root } = harness({ api: null });
    await coordinator.load();

    expect(root).toMatchObject({
      lang: "zh-CN",
      dataset: { appLanguage: "auto" }
    });
    expect(applyApprovalMode).toHaveBeenCalledWith("auto-approve");
  });

  it("migrates an enabled legacy auto-save preference exactly once", async () => {
    const api = {
      list: vi.fn(async () => ({
        persisted: false,
        settings: { ...createDefaultGeneralSettings(), autoSave: false }
      })),
      save: vi.fn(async () => ({
        persisted: true,
        settings: createDefaultGeneralSettings()
      }))
    };
    const { coordinator, settings } = harness({ api, legacyAutoSave: true });

    await coordinator.load();
    await coordinator.drain();

    expect(settings.value.autoSave).toBe(true);
    expect(api.save).toHaveBeenCalledOnce();
    expect(api.save).toHaveBeenCalledWith(
      expect.objectContaining({ autoSave: true })
    );
  });

  it("serializes immutable setting snapshots", async () => {
    const snapshots: GeneralSettings[] = [];
    const api = {
      list: vi.fn(),
      save: vi.fn(async (value: GeneralSettings) => {
        snapshots.push(value);
        return { persisted: true, settings: value };
      })
    };
    const { coordinator } = harness({ api });

    coordinator.updateLanguage("zh-CN");
    coordinator.updateShowInMenuBar(false);
    coordinator.updateUseNetworkProxy(true);
    coordinator.updateWorkspacePaneLayout("editor-agent");
    coordinator.updateDefaultTextViewMode("preview");
    await coordinator.drain();

    expect(snapshots).toHaveLength(5);
    expect(snapshots[0]).toMatchObject({
      language: "zh-CN",
      showInMenuBar: true
    });
    expect(snapshots[1]).toMatchObject({
      language: "zh-CN",
      showInMenuBar: false
    });
    expect(snapshots[2]).toMatchObject({
      language: "zh-CN",
      showInMenuBar: false,
      useNetworkProxy: true
    });
    expect(snapshots[3]).toMatchObject({
      language: "zh-CN",
      showInMenuBar: false,
      workspacePaneLayout: "editor-agent"
    });
    expect(snapshots[4]).toMatchObject({
      workspacePaneLayout: "editor-agent",
      defaultTextViewMode: "preview"
    });
  });

  it("merges updates made while the initial settings read is pending", async () => {
    const pending = deferred<{
      persisted: boolean;
      settings: GeneralSettings;
    }>();
    const api = {
      list: vi.fn(() => pending.promise),
      save: vi.fn(async (value: GeneralSettings) => ({
        persisted: true,
        settings: value
      }))
    };
    const { coordinator, publishLoaded, settings } = harness({ api });

    const loading = coordinator.load();
    coordinator.updateLanguage("zh-CN");
    coordinator.updateShowInMenuBar(false);
    expect(api.save).not.toHaveBeenCalled();

    pending.resolve({
      persisted: true,
      settings: {
        ...createDefaultGeneralSettings(),
        permissionMode: "request-approval",
        autoSave: false,
        language: "auto",
        showInMenuBar: true
      }
    });
    await loading;
    await coordinator.drain();

    expect(settings.value).toEqual({
      ...createDefaultGeneralSettings(),
      permissionMode: "request-approval",
      autoSave: false,
      language: "zh-CN",
      showInMenuBar: false
    });
    expect(api.save).toHaveBeenCalledOnce();
    expect(api.save).toHaveBeenCalledWith(settings.value);
    expect(publishLoaded).toHaveBeenLastCalledWith(settings.value);
  });

  it("coordinates auto-save side effects and warns when legacy storage fails", () => {
    const localStorage = storage(true);
    const {
      coordinator,
      autoSaveEnabled,
      cancelAutoSave,
      scheduleDirtyAutoSave,
      warning
    } = harness({ storage: localStorage });

    coordinator.updateAutoSave(false);
    expect(autoSaveEnabled.value).toBe(false);
    expect(cancelAutoSave).toHaveBeenCalledOnce();
    coordinator.updateAutoSave(true);
    expect(scheduleDirtyAutoSave).toHaveBeenCalledOnce();
    expect(warning).toHaveBeenCalledWith(
      "自动保存设置已生效，但暂时无法写入本机配置"
    );
  });

  it("resumes automatic edits only after switching to auto approval", async () => {
    const { coordinator, applyApprovalMode, resumeAutomaticAgentEdits } =
      harness();

    coordinator.updatePermissionMode("request-approval");
    await Promise.resolve();
    expect(resumeAutomaticAgentEdits).not.toHaveBeenCalled();
    coordinator.updatePermissionMode("auto-approve");
    await Promise.resolve();

    expect(applyApprovalMode).toHaveBeenLastCalledWith("auto-approve");
    expect(resumeAutomaticAgentEdits).toHaveBeenCalledOnce();
  });

  it("persists context usage visibility independently", async () => {
    const { coordinator, settings, api } = harness();

    coordinator.updateShowContextUsage(false);
    await coordinator.drain();

    expect(settings.value.showContextUsage).toBe(false);
    expect(api?.save).toHaveBeenCalledWith(
      expect.objectContaining({ showContextUsage: false })
    );
  });

  it("validates, persists, and preserves concurrent editor toolbar updates during load and failure recovery", async () => {
    const pending = deferred<{
      persisted: boolean;
      settings: GeneralSettings;
    }>();
    const save = vi.fn(async (value: GeneralSettings) => ({
      persisted: true,
      settings: value
    }));
    const api = {
      list: vi.fn(() => pending.promise),
      save
    };
    const { coordinator, settings, warning } = harness({ api });

    const loading = coordinator.load();
    const customToolbar = {
      visibility: {
        ...createDefaultGeneralSettings().editorToolbar.visibility,
        replace: false,
        outline: false
      },
      aiPrompts: [
        {
          id: "editor-ai-prompt_1",
          name: "  Polish prose  ",
          prompt: "  Tighten pacing in this scene.  ",
          mode: "send" as const
        }
      ]
    };
    coordinator.updateEditorToolbar(customToolbar);
    expect(settings.value.editorToolbar.aiPrompts[0]).toEqual({
      id: "editor-ai-prompt_1",
      name: "Polish prose",
      prompt: "Tighten pacing in this scene.",
      mode: "send"
    });
    expect(save).not.toHaveBeenCalled();

    pending.resolve({
      persisted: true,
      settings: {
        ...createDefaultGeneralSettings(),
        defaultTextViewMode: "preview"
      }
    });
    await loading;
    await coordinator.drain();

    expect(settings.value.defaultTextViewMode).toBe("preview");
    expect(settings.value.editorToolbar.visibility.replace).toBe(false);
    expect(settings.value.editorToolbar.visibility.outline).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);

    save.mockRejectedValueOnce(new Error("disk unavailable"));
    coordinator.updateEditorToolbar({
      visibility: {
        ...settings.value.editorToolbar.visibility,
        find: false
      },
      aiPrompts: []
    });
    await coordinator.drain();

    expect(settings.value.editorToolbar.visibility.find).toBe(true);
    expect(settings.value.editorToolbar.aiPrompts).toHaveLength(1);
    expect(warning).toHaveBeenCalledWith(
      "正文工具栏配置保存失败，已恢复为上次保存的设置：disk unavailable"
    );
  });

  it("syncs defaultTextViewMode, keeps at least one view button visible, and rolls back both on save failure", async () => {
    const save = vi.fn(async (value: GeneralSettings) => ({
      persisted: true,
      settings: value
    }));
    const api = {
      list: vi.fn(async () => ({
        persisted: true,
        settings: createDefaultGeneralSettings()
      })),
      save
    };
    const { coordinator, settings } = harness({ api });
    await coordinator.load();

    // Hiding edit switches defaultTextViewMode to preview
    coordinator.updateEditorToolbar({
      ...settings.value.editorToolbar,
      visibility: {
        ...settings.value.editorToolbar.visibility,
        edit: false
      }
    });
    expect(settings.value.editorToolbar.visibility.edit).toBe(false);
    expect(settings.value.editorToolbar.visibility.preview).toBe(true);
    expect(settings.value.defaultTextViewMode).toBe("preview");
    await coordinator.drain();

    // Attempting to hide both keeps the currently visible preview button
    coordinator.updateEditorToolbar({
      ...settings.value.editorToolbar,
      visibility: {
        ...settings.value.editorToolbar.visibility,
        edit: false,
        preview: false
      }
    });
    expect(settings.value.editorToolbar.visibility.edit).toBe(false);
    expect(settings.value.editorToolbar.visibility.preview).toBe(true);
    expect(settings.value.defaultTextViewMode).toBe("preview");
    await coordinator.drain();

    // Re-showing edit then hiding preview switches defaultTextViewMode back to edit
    coordinator.updateEditorToolbar({
      ...settings.value.editorToolbar,
      visibility: {
        ...settings.value.editorToolbar.visibility,
        edit: true,
        preview: false
      }
    });
    expect(settings.value.editorToolbar.visibility.edit).toBe(true);
    expect(settings.value.editorToolbar.visibility.preview).toBe(false);
    expect(settings.value.defaultTextViewMode).toBe("edit");
    await coordinator.drain();

    // Save failure while hiding edit rolls back both editorToolbar and defaultTextViewMode
    save.mockRejectedValueOnce(new Error("disk unavailable"));
    coordinator.updateEditorToolbar({
      ...settings.value.editorToolbar,
      visibility: {
        ...settings.value.editorToolbar.visibility,
        edit: false,
        preview: true
      }
    });
    expect(settings.value.defaultTextViewMode).toBe("preview");
    await coordinator.drain();

    expect(settings.value.editorToolbar.visibility.edit).toBe(true);
    expect(settings.value.editorToolbar.visibility.preview).toBe(false);
    expect(settings.value.defaultTextViewMode).toBe("edit");
  });
});
