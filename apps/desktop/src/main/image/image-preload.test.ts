import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  ImageModelSettingsSchema,
  ImageModelTestResultSchema
} from "@deepwrite/contracts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../../preload/invoke", () => ({
  invokeCommand: invoke,
  browserId: () => "image_command_test"
}));
import { imageModels } from "../../preload/image-models-api";
import { bookIdentity } from "../../preload/book-identity-api";

describe("image and identity preload and Main contract boundary", () => {
  beforeEach(() => invoke.mockReset());

  it("rejects secret-bearing settings responses at the Main contract schema", () => {
    expect(
      ImageModelSettingsSchema.safeParse({
        activeProfileId: null,
        profiles: [],
        apiKey: "invalid-placeholder"
      }).success
    ).toBe(false);
    expect(
      ImageModelTestResultSchema.safeParse({
        requestId: "request_test",
        previewDataUrl: "https://signed.example.test/image.png",
        width: 600,
        height: 800
      }).success
    ).toBe(false);
  });

  it("rejects invalid HTTPS endpoints at the Main boundary", async () => {
    invoke.mockResolvedValue({ activeProfileId: null, profiles: [] });
    await imageModels.saveSettings({
      activeProfileId: null,
      profiles: [
        {
          name: "test",
          presetId: "openai-compatible",
          baseUrl: "http://image.example.test/v1",
          model: "invalid-test-model",
          defaultAspectRatio: "1:1"
        }
      ]
    });
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[0]).success
    ).toBe(false);
  });

  it("sends a valid MiniMax configuration through the existing API", async () => {
    const profile = {
      id: "img_test",
      name: "MiniMax test",
      presetId: "minimax-image" as const,
      baseUrl: "https://image.example.test/v1",
      model: "image-01",
      defaultAspectRatio: "9:16" as const,
      watermark: false
    };
    invoke.mockResolvedValue({
      activeProfileId: profile.id,
      profiles: [{ ...profile, hasApiKey: true }]
    });
    const saved = await imageModels.saveSettings({
      activeProfileId: profile.id,
      profiles: [{ ...profile, apiKey: "invalid-test-image-key" }]
    });
    const sent = invoke.mock.calls[0]![0];
    expect(CommandEnvelopeSchema.safeParse(sent).success).toBe(true);
    expect(sent.payload.profiles[0].presetId).toBe("minimax-image");
    expect(saved.profiles[0]).toMatchObject({
      presetId: "minimax-image",
      hasApiKey: true
    });
    expect(saved.profiles[0]).not.toHaveProperty("apiKey");
  });

  it("routes cancellation commands cleanly", async () => {
    invoke.mockResolvedValue({ cancelled: true });
    await expect(
      imageModels.cancel({ requestId: "request_test" })
    ).resolves.toBeUndefined();
    await expect(
      bookIdentity.cancelRender({ requestId: "request_test" })
    ).resolves.toBeUndefined();
    expect(invoke.mock.calls.at(-1)![0].type).toBe("bookIdentity.cancelRender");
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.calls.at(-1)![0]).success
    ).toBe(true);
  });

  it("rejects inconsistent export references at the Main boundary", async () => {
    invoke.mockResolvedValue({ cancelled: true });
    await bookIdentity.exportCover({
      book: { projectType: "short", projectId: "book_test" },
      size: "original",
      imageId: "img_test"
    });
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[0]).success
    ).toBe(false);
  });
});
