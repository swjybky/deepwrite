import type {
  CreateUnboundEntryInput,
  CreateUnboundEntryResult,
  LibraryOrganization,
  LibraryStructurePlan,
  LibraryStructureRequest,
  ReorderLibraryInput
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export function reorderLibrary(
  input: ReorderLibraryInput
): Promise<LibraryOrganization> {
  return callCommand<LibraryOrganization>(
    "catalog.reorderLibrary",
    input,
    undefined,
    "cmd_catalog_reorder_library"
  );
}

export function createUnboundEntry(
  input: CreateUnboundEntryInput
): Promise<CreateUnboundEntryResult> {
  return callCommand<CreateUnboundEntryResult>(
    "catalog.createUnboundEntry",
    input,
    undefined,
    "cmd_catalog_unbound_entry"
  );
}

export function previewLibraryStructure(
  input: LibraryStructureRequest
): Promise<LibraryStructurePlan> {
  return callCommand<LibraryStructurePlan>(
    "catalog.previewLibraryStructure",
    input,
    undefined,
    "cmd_library_preview"
  );
}

export function applyLibraryStructure(
  input: LibraryStructurePlan
): Promise<{ requestId: string; applied: true }> {
  return callCommand<{ requestId: string; applied: true }>(
    "catalog.applyLibraryStructure",
    input,
    undefined,
    "cmd_library_apply"
  );
}
