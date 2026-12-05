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

export const ExternalManageLongStructureInputSchema =
  ExternalPreviewLongStructureInputSchema.extend({
    updatedAt: LongWorkspaceOperationBatchSchema.shape.updatedAt.describe(
      "Copy updatedAt from preview_long_structure."
    ),
    expectedImpact: LongWorkspaceImpactConfirmationSchema.describe(
      "Copy preview.confirmation from preview_long_structure after reviewing the effects. The app rejects mismatches."
    )
  }).strict();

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
