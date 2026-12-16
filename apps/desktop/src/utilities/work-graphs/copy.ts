import { lstat, readdir, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { directory, graphFile, readBytes, writeBytes } from "./io";

// Duplicate into the caller's unpublished stage. Local history stays in the source.
export async function copyWorkGraphs(sourceRoot: string, targetRoot: string) {
  const source = await directory(sourceRoot, ["graphs"]);
  if (!source) return;
  const root = await directory(targetRoot, []);
  await mkdir(join(root!, "graphs"), { mode: 0o700 });
  const target = await directory(targetRoot, ["graphs"]);
  if (!target) throw new Error("Missing graph destination");
  for (const name of await readdir(source)) {
    if (!graphFile.test(name) || !(await lstat(join(source, name))).isFile())
      continue;
    await writeBytes(target, name, await readBytes(source, name));
  }
}
