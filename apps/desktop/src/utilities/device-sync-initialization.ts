import { access } from "node:fs/promises";
import { join } from "node:path";
import { recoverProjectTransaction } from "./project-transaction";

/** Finishes a registry replacement that an earlier version started and did not complete. */
export async function recoverDesktopInitialization(
  userDataPath: string
): Promise<void> {
  try {
    await access(join(userDataPath, ".deepwrite", "transaction.json"));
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
  await recoverProjectTransaction(userDataPath);
}
