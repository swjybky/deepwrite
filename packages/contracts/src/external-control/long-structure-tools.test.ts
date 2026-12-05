import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ExternalGetLongStructureInputSchema,
  ExternalManageLongStructureInputSchema,
  ExternalPreviewLongStructureInputSchema,
  ExternalRestoreLongStructureInputSchema
} from "./long-structure-tools";

describe("external long structure inputs", () => {
  it("exposes the domain operations as MCP input JSON schemas", () => {
    for (const schema of [
      ExternalGetLongStructureInputSchema,
      ExternalPreviewLongStructureInputSchema,
      ExternalManageLongStructureInputSchema,
      ExternalRestoreLongStructureInputSchema
    ]) {
      expect(z.toJSONSchema(schema, { io: "input" })).toMatchObject({
        type: "object",
        additionalProperties: false
      });
    }
  });

  it("requires exact preview impact and rejects raw core write fields", () => {
    const input = {
      workId: "longbook_test",
      operations: [{ type: "volume.delete", id: "volume_test" }]
    };
    expect(
      ExternalPreviewLongStructureInputSchema.safeParse(input).success
    ).toBe(true);
    expect(
      ExternalManageLongStructureInputSchema.safeParse({
        ...input,
        updatedAt: "2026-12-05T12:00:00.000Z"
      }).success
    ).toBe(false);
    expect(
      ExternalPreviewLongStructureInputSchema.safeParse({
        ...input,
        documentWrites: []
      }).success
    ).toBe(false);
    expect(
      ExternalPreviewLongStructureInputSchema.safeParse({
        ...input,
        operations: [{ type: "long.writeDocument", fileId: "file_test" }]
      }).success
    ).toBe(false);
    expect(
      ExternalRestoreLongStructureInputSchema.safeParse({
        workId: input.workId,
        restorePointId: "../outside"
      }).success
    ).toBe(false);
  });
});
