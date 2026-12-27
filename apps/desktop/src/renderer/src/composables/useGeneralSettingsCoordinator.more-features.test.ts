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
      sidebarVisibility: { moreFeatures: false }
    };
    test.coordinator.syncGeneralSettings(remote);
    expect(test.autoSaveEnabled.value).toBe(false);
    expect(test.settings.value).toEqual(remote);
    expect(save).not.toHaveBeenCalled();
    save.mockRejectedValueOnce(new Error("disk unavailable"));
    test.coordinator.sidebar.setVisible("moreFeatures", true);
    await test.coordinator.drain();
    expect(test.settings.value).toEqual(remote);
  });

  it("hides the more features row independently, restores defaults atomically and rolls back failed saves", async () => {
    const test = harness();
    const { sidebar } = test.coordinator;
    const save = vi.mocked(test.api!.save);
    save.mockImplementation(async (settings) => ({
      persisted: true,
      settings
    }));
    const reordered = [...test.settings.value.moreFeatures].reverse();
    test.coordinator.updateMoreFeatures(reordered);
    sidebar.setVisible("moreFeatures", false);
    await test.coordinator.drain();
    expect(test.settings.value.sidebarVisibility).toEqual({
      moreFeatures: false
    });
    expect(test.settings.value.moreFeatures).toEqual(reordered);

    save.mockRejectedValueOnce(new Error("disk unavailable"));
    sidebar.restoreDefaults();
    expect(test.settings.value.sidebarVisibility).toEqual({
      moreFeatures: true
    });
    await test.coordinator.drain();
    expect(test.settings.value.sidebarVisibility).toEqual({
      moreFeatures: false
    });
    expect(test.settings.value.moreFeatures).toEqual(reordered);

    save.mockClear();
    sidebar.restoreDefaults();
    await test.coordinator.drain();
    expect(save).toHaveBeenCalledTimes(1);
    expect(test.settings.value.sidebarVisibility).toEqual({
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

  it("pins and unpins a feature, and reveals the list an unpinned feature returns to", () => {
    const test = harness({ api: null });
    const { sidebar } = test.coordinator;
    const pinned = () =>
      test.settings.value.moreFeatures
        .filter((entry) => entry.pinned)
        .map(({ id }) => id);
    sidebar.setPinned("skill-marketplace", true);
    expect(pinned()).toEqual([
      "dw-preset-workbench",
      "agent-teams",
      "skill-marketplace",
      "agent-team-marketplace"
    ]);
    sidebar.setVisible("moreFeatures", false);
    sidebar.setPinned("agent-teams", false);
    expect(pinned()).not.toContain("agent-teams");
    expect(sidebar.isVisible("agent-teams")).toBe(true);
    expect(sidebar.isVisible("moreFeatures")).toBe(true);
    sidebar.restoreDefaults();
    expect(pinned()).toEqual(["dw-preset-workbench", "agent-teams"]);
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
        sidebarVisibility: { moreFeatures: true }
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
        sidebarVisibility: { moreFeatures: false },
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
