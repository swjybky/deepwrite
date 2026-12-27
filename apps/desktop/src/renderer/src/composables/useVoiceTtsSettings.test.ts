import { expect, it } from "vitest";
import { createDefaultVoiceTtsSettings } from "@deepwrite/contracts/renderer";
import { useVoiceTtsSettings } from "./useVoiceTtsSettings";
import { useVoiceTtsState } from "./useVoiceTtsState";

it("isolates a voice draft from editor playback and preserves newer settings on cancel", () => {
  const playback = useVoiceTtsState();
  const original = playback.settings.value;
  try {
    const saved = createDefaultVoiceTtsSettings();
    saved.activeProfileId = "official-site";
    playback.applySettings(saved);
    const form = useVoiceTtsSettings();
    form.beginEdit("aliyun-api");
    form.currentProfile.value.voice = "draft-voice";
    form.apiKey.value = "test_only_invalid";
    expect(playback.activeProfile.value.id).toBe("official-site");
    expect(
      playback.settings.value.profiles.find((p) => p.id === "aliyun-api")?.voice
    ).not.toBe("draft-voice");

    playback.applySettings({ ...saved, speed: 1.5 });
    form.cancelEdit();
    expect(playback.settings.value.speed).toBe(1.5);
    form.beginEdit("aliyun-api");
    expect(form.apiKey.value).toBe("");
    expect(form.currentProfile.value.voice).not.toBe("draft-voice");
  } finally {
    playback.applySettings(original);
  }
});
