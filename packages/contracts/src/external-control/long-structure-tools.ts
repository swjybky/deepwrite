import { z } from "zod";
import { LongBookIdSchema } from "../long-workspace";
import {
  LongWorkspaceImpactConfirmationSchema,
  LongWorkspaceOperationBatchSchema,
  LongWorkspaceOperationSchema
} from "../long-workspace-operations";
import { LongRestoreOperationsInputSchema } from "../long-workspace-restore";

const workId = LongBookIdSchema.describe("Long-form work id from list_works.");
const operations = z
  .array(LongWorkspaceOperationSchema)
  .min(1)
  .max(10_000)
  .describe(
    "Ordered domain operations. Use get_long_structure for stable ids and project-relative file references. New file references must use DeepWrite's canonical paths."
  );

export const ExternalGetLongStructureInputSchema = z
  .object({ workId })
  .strict();

export const ExternalPreviewLongStructureInputSchema =
  ExternalGetLongStructureInputSchema.extend({ operations }).strict();

// Advertise a flat tool schema. The full operation schema is already on
// preview_long_structure. Validate legacy copies with the same domain schemas
// in the pipes without exposing their recursive unions to MCP clients twice.
export const ExternalManageLongStructureInputSchema = z
  .strictObject({
    previewToken: z
      .string()
      .min(1)
      .max(128)
      .exactOptional()
      .describe(
        "Preferred. Send only the previewToken returned by preview_long_structure after reviewing the effects. Single use, valid for up to 10 minutes."
      ),
    workId: workId.exactOptional(),
    operations: z
      .array(z.looseObject({}))
      .min(1)
      .max(10_000)
      .pipe(operations)
      .exactOptional()
      .describe("Legacy. Copy the same ordered operations used for preview."),
    updatedAt: LongWorkspaceOperationBatchSchema.shape.updatedAt
      .exactOptional()
      .describe("Legacy. Copy updatedAt from preview_long_structure."),
    expectedImpact: z
      .looseObject({})
      .pipe(LongWorkspaceImpactConfirmationSchema)
      .exactOptional()
      .describe("Legacy. Copy the complete preview.confirmation unchanged.")
  })
  .transform((input, context) => {
    const { previewToken, workId, operations, updatedAt, expectedImpact } =
      input;
    if (previewToken !== undefined) return { ...input, previewToken };
    if (!workId || !operations || !updatedAt || !expectedImpact) {
      context.addIssue({
        code: "custom",
        path: ["previewToken"],
        message:
          "Send previewToken from preview_long_structure or all of workId, operations, updatedAt and expectedImpact."
      });
      return z.NEVER;
    }
    return { workId, operations, updatedAt, expectedImpact };
  });

export const ExternalRestoreLongStructureInputSchema =
  ExternalGetLongStructureInputSchema.extend({
    restorePointId:
      LongRestoreOperationsInputSchema.shape.restorePointId.describe(
        "Restore point id returned by manage_long_structure."
      )
  }).strict();

export type ExternalGetLongStructureInput = z.infer<
  typeof ExternalGetLongStructureInputSchema
>;
export type ExternalPreviewLongStructureInput = z.infer<
  typeof ExternalPreviewLongStructureInputSchema
>;
export type ExternalManageLongStructureInput = z.infer<
  typeof ExternalManageLongStructureInputSchema
>;
export type ExternalRestoreLongStructureInput = z.infer<
  typeof ExternalRestoreLongStructureInputSchema
>;
