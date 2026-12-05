import {
  LongApplyOperationsResultSchema,
  LongPreviewOperationsResultSchema,
  LongRestoreOperationsResultSchema,
  LongWorkspaceIndexResultSchema,
  longWorkspaceOperationsRequireImpactConfirmation
} from "@deepwrite/contracts";
import type {
  ExternalGetLongStructureInput,
  ExternalManageLongStructureInput,
  ExternalPreviewLongStructureInput,
  ExternalRestoreLongStructureInput
} from "@deepwrite/contracts/external-control";
import { readCore } from "./core-client";
import {
  assertNoActiveRun,
  runCommand,
  type MutationContext
} from "./mutation-client";
import { assertLongEditorSaved } from "./work-write-tools";

export async function getLongStructure(
  context: MutationContext,
  { workId }: ExternalGetLongStructureInput
) {
  const { workspaceIndex } = await readCore(
    context.core,
    "long.getWorkspaceIndex",
    { bookId: workId },
    LongWorkspaceIndexResultSchema,
    "找不到这部长篇作品。请用 list_works 重新确认作品 ID。"
  );
  return { workId, workspaceIndex };
}

export async function previewLongStructure(
  context: MutationContext,
  { workId, operations }: ExternalPreviewLongStructureInput
) {
  const updatedAt = new Date().toISOString();
  const { preview } = await runCommand(
    context,
    "long.previewOperations",
    { bookId: workId, batch: { updatedAt, operations, documentWrites: [] } },
    LongPreviewOperationsResultSchema
  );
  // Format conversions may materialize document writes in Core. The structural
  // preview exposes their impact, never the actual generated document text.
  return {
    workId,
    updatedAt,
    requiresConfirmation: longWorkspaceOperationsRequireImpactConfirmation(
      operations,
      preview
    ),
    preview: {
      ...preview.confirmation,
      confirmation: preview.confirmation,
      provisionalIdMap: preview.provisionalIdMap
    }
  };
}

export async function manageLongStructure(
  context: MutationContext,
  {
    workId,
    operations,
    updatedAt,
    expectedImpact
  }: ExternalManageLongStructureInput
) {
  assertNoActiveRun(context, [workId]);
  await assertLongEditorSaved(context, workId);
  assertNoActiveRun(context, [workId]);
  const { operationResult, restorePoint } = await runCommand(
    context,
    "long.applyOperations",
    {
      bookId: workId,
      batch: { updatedAt, operations, documentWrites: [], expectedImpact },
      captureRestorePoint: true
    },
    LongApplyOperationsResultSchema
  );
  context.broadcastChange({ domain: "work", resourceId: workId });
  return {
    workId,
    workspaceIndex: operationResult.snapshot,
    impact: operationResult.impact,
    provisionalIdMap: operationResult.provisionalIdMap,
    ...(restorePoint ? { restorePoint } : {})
  };
}

export async function restoreLongStructure(
  context: MutationContext,
  { workId, restorePointId }: ExternalRestoreLongStructureInput
) {
  assertNoActiveRun(context, [workId]);
  await assertLongEditorSaved(context, workId);
  assertNoActiveRun(context, [workId]);
  const { restoredFileCount } = await runCommand(
    context,
    "long.restoreOperations",
    { bookId: workId, restorePointId },
    LongRestoreOperationsResultSchema
  );
  context.broadcastChange({ domain: "work", resourceId: workId });
  return { workId, restoredFileCount };
}
