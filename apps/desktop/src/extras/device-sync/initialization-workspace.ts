import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  DeviceSyncInitializationInspectionSchema,
  DeviceSyncInitializationMetadataIntentSchema,
  type DeviceSyncWorkspaceRequest,
  type SyncMetadataStore
} from "@deepwrite/contracts";

/**
 * Finishes local writes that did not complete. Earlier versions could also replace every work at once, with the
 * sync state following in a file of its own; one interrupted between the two is still completed here.
 */
export async function recoverSyncWorkspace(
  root: string,
  metadata: SyncMetadataStore,
  request: (input: DeviceSyncWorkspaceRequest) => Promise<unknown>
): Promise<void> {
  await request({ operation: "recover" });
  const intentPath = join(root, "device-sync-initialization-metadata.json");
  let raw: string;
  try {
    raw = await readFile(intentPath, "utf8");
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return;
    throw error;
  }
  const intent = DeviceSyncInitializationMetadataIntentSchema.parse(
    JSON.parse(raw)
  );
  const receipt = DeviceSyncInitializationInspectionSchema.parse(
    await request({ operation: "inspect-initialization" })
  );
  // A receipt is only durable with the complete Core registry transaction.
  // If Core never started, the old metadata must remain authoritative.
  if (receipt.lastToken === intent.token) await metadata.write(intent.metadata);
  await rm(intentPath);
}
