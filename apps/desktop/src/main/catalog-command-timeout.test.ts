import { describe, expect, it } from "vitest";
import { createEnvelope, CommandEnvelopeSchema } from "@deepwrite/contracts";
import {
  CATALOG_INTERACTIVE_COMMAND_TIMEOUT_MS,
  catalogCommandTimeoutMessage,
  catalogCommandTimeoutMs
} from "./catalog-command-timeout";

describe("catalog command timeout", () => {
  it("bounds editor reads and approval writes at 60 seconds", () => {
    expect(CATALOG_INTERACTIVE_COMMAND_TIMEOUT_MS).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.saveDocument")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.saveDraftRecovery")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.loadDraftRecovery")).toBe(60_000);
    expect(catalogCommandTimeoutMs("long.writeDocument")).toBe(60_000);
    expect(catalogCommandTimeoutMs("long.readDocument")).toBe(60_000);
    expect(catalogCommandTimeoutMs("versions.restore")).toBe(60_000);
    expect(catalogCommandTimeoutMs("versions.list")).toBe(60_000);
    expect(catalogCommandTimeoutMs("versions.read")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.snapshot")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.index")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.readDocument")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.readWritingContext")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.writeWritingContext")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.createDraftSection")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.createDraftSections")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.deleteDraftSection")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.moveDraftSection")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.mutatePlotStructure")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.mutateCharacterStructure")).toBe(
      60_000
    );
    expect(catalogCommandTimeoutMs("catalog.createLibraryEntry")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.saveLibraryEntry")).toBe(60_000);
    expect(catalogCommandTimeoutMs("catalog.updateLibrary")).toBe(60_000);
  });

  it.each(["volume.update", "arc.update"] as const)(
    "bounds %s summary edits but not destructive batches",
    (operationType) => {
      const batch = {
        updatedAt: "2026-12-06T00:00:00.000Z",
        operations: [
          {
            type: operationType,
            id: operationType === "volume.update" ? "volume_1" : "arc_1",
            patch: { summary: "draft" }
          }
        ],
        documentWrites: []
      };
      const apply = CommandEnvelopeSchema.parse(
        createEnvelope(
          "long.applyOperations",
          { bookId: "longbook_1", batch },
          { id: "cmd_save" }
        )
      );
      const preview = CommandEnvelopeSchema.parse(
        createEnvelope(
          "long.previewOperations",
          { bookId: "longbook_1", batch },
          { id: "cmd_preview" }
        )
      );
      expect(catalogCommandTimeoutMs(apply)).toBe(60_000);
      expect(catalogCommandTimeoutMessage(apply)).toContain("保存结果尚未确认");
      expect(catalogCommandTimeoutMs(preview)).toBe(60_000);
      const destructive = CommandEnvelopeSchema.parse(
        createEnvelope(
          "long.applyOperations",
          {
            bookId: "longbook_1",
            batch: {
              ...batch,
              operations: [{ type: "volume.delete", id: "volume_1" }]
            }
          },
          { id: "cmd_delete" }
        )
      );
      expect(catalogCommandTimeoutMs(destructive)).toBe(0);
    }
  );

  it("leaves potentially long catalog operations on their existing policy", () => {
    expect(catalogCommandTimeoutMs("catalog.duplicateProject")).toBe(0);
    expect(catalogCommandTimeoutMs("catalog.deleteProject")).toBe(0);
    expect(catalogCommandTimeoutMs("long.duplicateBook")).toBe(0);
  });

  it("warns that a timed-out save can have an ambiguous disk result", () => {
    expect(catalogCommandTimeoutMessage("catalog.saveDocument")).toContain(
      "保存结果尚未确认"
    );
    expect(
      catalogCommandTimeoutMessage("catalog.writeWritingContext")
    ).toContain("保存结果尚未确认");
    expect(
      catalogCommandTimeoutMessage("catalog.createDraftSections")
    ).toContain("保存结果尚未确认");
    expect(
      catalogCommandTimeoutMessage("catalog.mutateCharacterStructure")
    ).toContain("保存结果尚未确认");
    expect(catalogCommandTimeoutMessage("catalog.snapshot")).toContain(
      "检查项目所在磁盘"
    );
    expect(catalogCommandTimeoutMessage("catalog.index")).toContain(
      "检查项目所在磁盘"
    );
    expect(catalogCommandTimeoutMessage("catalog.readDocument")).toContain(
      "检查项目所在磁盘"
    );
    expect(
      catalogCommandTimeoutMessage("catalog.readWritingContext")
    ).toContain("检查项目所在磁盘");
  });
});
