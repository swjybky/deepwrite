import { describe, expect, it, vi } from "vitest";
import {
  BookImagesPickResultSchema,
  CommandEnvelopeSchema,
  createEnvelope
} from "@deepwrite/contracts";
import { bookImages } from "../../preload/book-images-api";
import { isForbiddenRendererCommand } from "../ipc/forbidden-commands";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("electron", () => ({ ipcRenderer: { invoke } }));

describe("book image preload and Main contract boundary", () => {
  it("rejects invalid projectType at the Main boundary", async () => {
    invoke.mockImplementationOnce(async (_channel, command) => ({
      status: "accepted",
      requestId: command.id,
      payload: { status: "cancelled" }
    }));
    await bookImages.pick({
      book: { projectType: "material", projectId: "bad" }
    } as never);
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[1]).success
    ).toBe(false);
  });

  it("rejects private paths in Main pick result schema and forbids Core file commands", () => {
    expect(
      BookImagesPickResultSchema.safeParse({
        status: "saved",
        images: [{ path: "/private/file.png", alt: "bad" }],
        rejected: []
      }).success
    ).toBe(false);
    expect(isForbiddenRendererCommand("bookImages.write")).toBe(true);
    expect(isForbiddenRendererCommand("bookImages.resolve")).toBe(true);
    expect(isForbiddenRendererCommand("bookImages.pick")).toBe(false);
  });

  it("sends the public command with book scope", async () => {
    invoke.mockImplementationOnce(async (_channel, command) => ({
      status: "accepted",
      requestId: command.id,
      payload: { status: "cancelled" }
    }));
    expect(
      await bookImages.pick({
        book: { projectType: "long", projectId: "book_test" }
      })
    ).toEqual({ status: "cancelled" });
    const sent = invoke.mock.lastCall?.[1];
    expect(CommandEnvelopeSchema.safeParse(sent).success).toBe(true);
    expect(sent).toMatchObject({
      ...createEnvelope(
        "bookImages.pick",
        { book: { projectType: "long", projectId: "book_test" } },
        {
          id: sent.id,
          correlationId: sent.id,
          context: { resourceId: "book_test" }
        }
      ),
      timestamp: expect.any(String)
    });
  });
});
