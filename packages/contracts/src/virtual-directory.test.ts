import { expect, it } from "vitest";
import {
  MappedBookEntrySchema,
  VirtualDirectorySettingsSchema,
  VirtualDirectoryCommandSchemas
} from "./virtual-directory";
import { CommandEnvelopeSchema } from "./system";
import { createEnvelope } from "./envelope";
it("defaults to no mappings, includes unbound assets and locks the folder name", () => {
  expect(VirtualDirectorySettingsSchema.parse({ version: 2 })).toEqual({
    version: 2,
    enabled: false,
    includeGlobalLibrary: true,
    rootPath: null,
    mappedBooks: []
  });
  const book = {
    bookId: "id",
    bookType: "script",
    createdAt: "now",
    folderName: "Safe"
  };
  expect(MappedBookEntrySchema.parse(book)).toMatchObject({
    enabled: true,
    lastSyncedAt: null
  });
  for (const folderName of ["..", "../other", "a\\b", ""])
    expect(
      MappedBookEntrySchema.safeParse({ ...book, folderName }).success
    ).toBe(false);
});
it("registers all directory commands and rejects invalid conflict resolutions", () => {
  expect(VirtualDirectoryCommandSchemas).toHaveLength(16);
  expect(
    CommandEnvelopeSchema.safeParse(
      createEnvelope(
        "virtualDirectory.buildPrompt",
        { bookId: "a" },
        { id: "test" }
      )
    ).success
  ).toBe(false);
  const cmd = createEnvelope(
    "virtualDirectory.resolveConflict",
    { bookId: "a", conflictId: "c", resolution: "keep-truth" },
    { id: "test" }
  );
  expect(CommandEnvelopeSchema.safeParse(cmd).success).toBe(true);
  expect(
    CommandEnvelopeSchema.safeParse({
      ...cmd,
      payload: { ...cmd.payload, resolution: "overwrite" }
    }).success
  ).toBe(false);
  expect(
    CommandEnvelopeSchema.safeParse(
      createEnvelope(
        "virtualDirectory.resolveConflicts",
        { bookId: "a", resolution: "keep-truth" },
        { id: "test" }
      )
    ).success
  ).toBe(true);
  expect(
    CommandEnvelopeSchema.safeParse(
      createEnvelope(
        "virtualDirectory.resolveConflicts",
        { bookId: "a", conflictIds: ["c1", "c2"], resolution: "keep-truth" },
        { id: "test" }
      )
    ).success
  ).toBe(true);
});
