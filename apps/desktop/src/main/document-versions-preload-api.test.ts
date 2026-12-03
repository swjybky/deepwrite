import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  type ListDocumentVersionsInput,
  type RestoreDocumentVersionInput
} from "@deepwrite/contracts";

vi.mock("../preload/invoke", () => ({
  browserId: (prefix: string) => `${prefix}_test`,
  invokeCommand: vi.fn()
}));
import { invokeCommand } from "../preload/invoke";
import { versions } from "../preload/document-versions-api";

const target = {
  workspace: "catalog",
  bookId: "book-a",
  documentId: "draft"
} as const;
const current = { sha256: "a".repeat(64), charCount: 4 };
const version = {
  id: "v1-1234abcd",
  seq: 1,
  kind: "pre_conversation",
  createdAt: "2026-11-11T00:00:00.000Z",
  updatedAt: "2026-11-11T00:00:00.000Z",
  ...current
};
const mockedInvoke = vi.mocked(invokeCommand);

describe("document versions Preload API", () => {
  beforeEach(() => mockedInvoke.mockReset());

  it("rejects invalid targets and restore hashes at the Main boundary", async () => {
    mockedInvoke.mockResolvedValue({});
    await versions.list({
      target: { workspace: "catalog", bookId: "book-a" }
    } as ListDocumentVersionsInput);
    expect(
      CommandEnvelopeSchema.safeParse(mockedInvoke.mock.lastCall?.[0]).success
    ).toBe(false);

    await versions.restore({
      target,
      versionId: "v1-1234abcd",
      expectedCurrentSha256: "invalid"
    } as RestoreDocumentVersionInput);
    expect(
      CommandEnvelopeSchema.safeParse(mockedInvoke.mock.lastCall?.[0]).success
    ).toBe(false);
  });

  it("routes valid requests through the Envelope with resourceId context", async () => {
    mockedInvoke.mockResolvedValueOnce({ versions: [version], current });
    await expect(versions.list({ target })).resolves.toEqual({
      versions: [version],
      current
    });
    const listEnvelope = mockedInvoke.mock.lastCall?.[0];
    expect(CommandEnvelopeSchema.safeParse(listEnvelope).success).toBe(true);
    expect(listEnvelope).toEqual(
      expect.objectContaining({
        type: "versions.list",
        payload: { target },
        context: expect.objectContaining({ resourceId: "book-a" })
      })
    );
    mockedInvoke.mockResolvedValueOnce({ version, content: "text" });
    await expect(
      versions.read({ target, versionId: version.id })
    ).resolves.toEqual({ version, content: "text" });
    expect(
      CommandEnvelopeSchema.safeParse(mockedInvoke.mock.lastCall?.[0]).success
    ).toBe(true);

    mockedInvoke.mockResolvedValueOnce({
      workspace: "catalog",
      version: null,
      current,
      document: {
        id: "draft",
        title: "正文",
        content: "text",
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
        projectRevision: 2
      }
    });
    await expect(
      versions.restore({
        target,
        versionId: version.id,
        expectedCurrentSha256: current.sha256
      })
    ).resolves.toMatchObject({
      workspace: "catalog",
      version: null,
      document: { content: "text" }
    });
    expect(
      CommandEnvelopeSchema.safeParse(mockedInvoke.mock.lastCall?.[0]).success
    ).toBe(true);
  });
});
