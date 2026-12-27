import { describe, expect, it, vi } from "vitest";
import {
  createDefaultGeneralSettings,
  type GeneralSettingsSnapshot
} from "@deepwrite/contracts";
import { deferred, harness } from "./generalSettingsCoordinator.test-support";

describe("more features persistence", () => {
  it("adopts a remote snapshot without re-saving it and uses it for rollback", async () => {
    const test = harness();
    const save = vi.mocked(test.api!.save);
    const remote = {
      ...createDefaultGeneralSettings(),
      autoSave: false,
      language: "en-US" as const,
      sidebarVisibility: {
        dwPresets: true,
        agentTeams: false,
        moreFeatures: true
      }
    };
    test.coordinator.syncGeneralSettings(remote);
    expect(test.autoSaveEnabled.value).toBe(false);
    expect(test.settings.value).toEqual(remote);
    expect(save).not.toHaveBeenCalled();
    save.mockRejectedValueOnce(new Error("disk unavailable"));
    test.coordinator.sidebar.setVisible("agentTeams", true);
    await test.coordinator.drain();
    expect(test.settings.value).toEqual(remote);
  });

  it("hides top-level entries independently, restores defaults atomically and rolls back failed saves", async () => {
    const test = harness();
    const { sidebar } = test.coordinator;
    const save = vi.mocked(test.api!.save);
    save.mockImplementation(async (settings) => ({
      persisted: true,
      settings
    }));
    const reordered = [...test.settings.value.moreFeatures].reverse();
    test.coordinator.updateMoreFeatures(reordered);
    sidebar.setVisible("dwPresets", false);
    sidebar.setVisible("agentTeams", false);
    sidebar.setVisible("moreFeatures", false);
    await test.coordinator.drain();
    expect(sidebar.visibility).toEqual({
      dwPresets: false,
      agentTeams: false,
      moreFeatures: false
    });
    expect(test.settings.value.moreFeatures).toEqual(reordered);

    save.mockRejectedValueOnce(new Error("disk unavailable"));
    sidebar.restoreDefaults();
    expect(sidebar.visibility).toEqual({
      dwPresets: true,
      agentTeams: true,
      moreFeatures: true
    });
    await test.coordinator.drain();
    expect(sidebar.visibility).toEqual({
      dwPresets: false,
      agentTeams: false,
      moreFeatures: false
    });
    expect(test.settings.value.moreFeatures).toEqual(reordered);

    save.mockClear();
    sidebar.restoreDefaults();
    await test.coordinator.drain();
    expect(save).toHaveBeenCalledTimes(1);
    expect(sidebar.visibility).toEqual({
      dwPresets: true,
      agentTeams: true,
      moreFeatures: true
    });
    expect(test.settings.value.moreFeatures).toEqual(
      createDefaultGeneralSettings().moreFeatures
    );
  });

  it("updates both marketplace aliases and preserves other edits when undoing a hide", () => {
    const test = harness({ api: null });
    const { sidebar } = test.coordinator;
    const marketplace = () =>
      test.settings.value.moreFeatures
        .filter(({ id }) => id.endsWith("marketplace"))
        .map(({ visible }) => visible);
    sidebar.setVisible("skill-marketplace", false);
    expect(marketplace()).toEqual([false, false]);
    sidebar.setVisible("chat-assistant", false);
    sidebar.setVisible("skill-marketplace", true);
    expect(marketplace()).toEqual([true, true]);
    expect(
      test.settings.value.moreFeatures.find(({ id }) => id === "chat-assistant")
        ?.visible
    ).toBe(false);
  });

  it("applies changes immediately and ignores older replies while serializing rapid edits", async () => {
    const test = harness();
    const pending = deferred<GeneralSettingsSnapshot>();
    const save = vi.mocked(test.api!.save);
    save
      .mockImplementationOnce(() => pending.promise)
      .mockImplementation(async (settings) => ({ persisted: true, settings }));
    const hidden = test.settings.value.moreFeatures.map((entry) => ({
      ...entry,
      visible: false
    }));
    const reordered = [...hidden].reverse();
    test.coordinator.updateMoreFeatures(hidden);
    await Promise.resolve();
    test.coordinator.updateMoreFeatures(reordered);
    expect(test.settings.value.moreFeatures).toEqual(reordered);
    pending.resolve({
      persisted: true,
      settings: { ...test.settings.value, moreFeatures: hidden }
    });
    await test.coordinator.drain();
    expect(save).toHaveBeenCalledTimes(2);
    expect(test.settings.value.moreFeatures).toEqual(reordered);
    expect(save.mock.calls[0]![0].moreFeatures).toEqual(hidden);
    expect(save.mock.calls[1]![0].moreFeatures).toEqual(reordered);
  });

  it.each(["disk", "broadcast"])(
    "merges edits made during the initial read with the latest %s preferences",
    async (source) => {
      const pending = deferred<GeneralSettingsSnapshot>();
      const test = harness({
        api: {
          list: () => pending.promise,
          save: vi.fn(async (settings) => ({ persisted: true, settings }))
        }
      });
      const loading = test.coordinator.load();
      const reordered = [...test.settings.value.moreFeatures].reverse();
      test.coordinator.updateMoreFeatures(reordered);
      test.coordinator.sidebar.setVisible("moreFeatures", false);
      const latest = {
        ...createDefaultGeneralSettings(),
        autoSave: false,
        sidebarVisibility: {
          dwPresets: false,
          agentTeams: false,
          moreFeatures: true
        }
      };
      if (source === "broadcast") test.coordinator.syncGeneralSettings(latest);
      pending.resolve({
        persisted: true,
        settings: source === "disk" ? latest : createDefaultGeneralSettings()
      });
      await loading;
      await test.coordinator.drain();
      expect(test.settings.value).toMatchObject({
        autoSave: false,
        sidebarVisibility: {
          dwPresets: false,
          agentTeams: false,
          moreFeatures: false
        },
        moreFeatures: reordered
      });
    }
  );

  it("restores the last saved configuration after a failure and supports subsequent edits", async () => {
    const test = harness();
    const save = vi.mocked(test.api!.save);
    save.mockImplementation(async (settings) => ({
      persisted: true,
      settings
    }));
    const reordered = [...test.settings.value.moreFeatures].reverse();
    test.coordinator.updateMoreFeatures(reordered);
    await test.coordinator.drain();
    save.mockRejectedValueOnce(new Error("disk unavailable"));
    test.coordinator.updateMoreFeatures(
      reordered.map((entry) => ({ ...entry, visible: false }))
    );
    expect(
      test.settings.value.moreFeatures.every(({ visible }) => !visible)
    ).toBe(true);
    await test.coordinator.drain();
    expect(test.settings.value.moreFeatures).toEqual(reordered);
    expect(test.warning).toHaveBeenCalledWith(
      expect.stringContaining("disk unavailable")
    );
    test.coordinator.updateMoreFeatures(
      createDefaultGeneralSettings().moreFeatures
    );
    await test.coordinator.drain();
    expect(test.settings.value.moreFeatures).toEqual(
      createDefaultGeneralSettings().moreFeatures
    );
  });

  it("keeps the latest choice when an earlier save fails and a later snapshot succeeds", async () => {
    const test = harness();
    const save = vi.mocked(test.api!.save);
    save
      .mockRejectedValueOnce(new Error("disk unavailable"))
      .mockImplementation(async (settings) => ({ persisted: true, settings }));
    const reordered = [...test.settings.value.moreFeatures].reverse();
    test.coordinator.updateMoreFeatures(reordered);
    test.coordinator.updateAutoSave(true);
    await test.coordinator.drain();
    expect(test.settings.value.moreFeatures).toEqual(reordered);
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ moreFeatures: reordered })
    );
  });
});
