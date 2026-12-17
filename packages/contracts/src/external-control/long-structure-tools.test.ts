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

  it("publishes a flat token input and keeps legacy copies opaque to clients", () => {
    const schema = z.toJSONSchema(ExternalManageLongStructureInputSchema, {
      io: "input"
    });
    expect(schema).toMatchObject({
      type: "object",
      properties: {
        previewToken: { type: "string" },
        operations: { type: "array", items: { type: "object" } },
        expectedImpact: { type: "object" }
      }
    });
    expect(schema.required ?? []).toEqual([]);
    expect(JSON.stringify(schema)).not.toMatch(/"oneOf"|"anyOf"|"\$ref"/u);
    const parse = (input: unknown) =>
      ExternalManageLongStructureInputSchema.safeParse(input).success;
    expect(parse({ previewToken: "token" })).toBe(true);
    expect(parse({})).toBe(false);
    expect(parse({ previewToken: "" })).toBe(false);
    expect(parse({ previewToken: "token", documentWrites: [] })).toBe(false);
    expect(parse({ previewToken: "token", operations: [{}] })).toBe(false);
    expect(parse({ previewToken: "token", expectedImpact: {} })).toBe(false);
  });

  it("requires exact legacy preview impact and rejects raw core write fields", () => {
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
