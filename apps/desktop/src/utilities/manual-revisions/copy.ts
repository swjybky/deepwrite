import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  MANUAL_REVISION_DIRECTORY_NAME,
  MANUAL_REVISION_EXPERIENCE_FILE_NAME
} from "@deepwrite/contracts";
import { rewriteManualRevisionBookId } from "@deepwrite/shared";
import { isNodeError } from "@deepwrite/shared/node";
import {
  projectRoot,
  readOptional,
  recordFile,
  revisionDirectory,
  writeAtomic
} from "./io";

export async function copyManualRevisions(
  sourceRoot: string,
  targetRoot: string,
  newBookId: string
) {
  const root = await projectRoot(sourceRoot);
  try {
    if (
      (await lstat(join(root, MANUAL_REVISION_DIRECTORY_NAME))).isSymbolicLink()
    )
      return;
  } catch (error) {
    if (isNodeError(error, "ENOENT")) return;
    throw error;
  }
  const source = await revisionDirectory(root, "formal");
  const target = await revisionDirectory(
    await projectRoot(targetRoot),
    "formal",
    true
  );
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const { name } = entry;
    if (
      !entry.isFile() ||
      (!recordFile.test(name) && name !== MANUAL_REVISION_EXPERIENCE_FILE_NAME)
    )
      continue;
    const bytes = await readOptional(join(source, name));
    if (!bytes) continue;
    await writeAtomic(
      join(target, name),
      name === MANUAL_REVISION_EXPERIENCE_FILE_NAME
        ? bytes
        : rewriteManualRevisionBookId(bytes.toString("utf8"), newBookId)
    );
  }
}
