import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  VoiceSettingsSchema,
  createDefaultVoiceSettings
} from "@deepwrite/contracts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../../preload/invoke", () => ({
  invokeCommand: invoke,
  browserId: () => "voice_command_test"
}));
import { voice } from "../../preload/voice-api";

describe("voice preload and Main contract boundary", () => {
  beforeEach(() => invoke.mockReset());

  it("exposes settings and rejects secret-bearing payloads at the Main contract schema", async () => {
    const settings = createDefaultVoiceSettings();
    invoke.mockResolvedValue(settings);
    await expect(voice.getSettings()).resolves.toEqual(settings);
    expect(
      VoiceSettingsSchema.safeParse({
        ...settings,
        apiKey: "invalid-placeholder"
      }).success
    ).toBe(false);
  });

  it("forwards recording input and rejects invalid duration at the Main boundary", async () => {
    invoke.mockResolvedValue({});
    await voice.transcribe({
      requestId: "voice_test",
      profileId: "mimo-api",
      audioBase64: "invalid",
      durationMs: 200_000
    });
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[0]).success
    ).toBe(false);
  });

  it("routes cancellation and OS permission commands", async () => {
    invoke.mockResolvedValueOnce({ cancelled: true });
    await expect(
      voice.cancel({ requestId: "voice_test" })
    ).resolves.toBeUndefined();
    const cancelCommand = invoke.mock.calls[0]![0];
    expect(CommandEnvelopeSchema.safeParse(cancelCommand).success).toBe(true);
    expect(cancelCommand).toMatchObject({
      type: "voice.cancel",
      payload: { requestId: "voice_test" }
    });
    invoke.mockResolvedValueOnce(true);
    await expect(voice.requestMicrophoneAccess()).resolves.toBe(true);
  });
});
