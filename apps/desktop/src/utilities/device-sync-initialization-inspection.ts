import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DeviceSyncInitializationReceiptSchema } from "@deepwrite/contracts";

export const INITIALIZATION_RECEIPT = "device-sync-initialization-receipt.json";

/** Which registry replacement, if any, completed last. */
export async function inspectDesktopInitialization(
  userDataPath: string
): Promise<{ lastToken: string | null }> {
  let receipt: string;
  try {
    receipt = await readFile(
      join(userDataPath, INITIALIZATION_RECEIPT),
      "utf8"
    );
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return { lastToken: null };
    throw error;
  }
  return {
    lastToken: DeviceSyncInitializationReceiptSchema.parse(JSON.parse(receipt))
      .token
  };
}
