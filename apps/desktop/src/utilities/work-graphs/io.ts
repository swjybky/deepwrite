import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isMissing } from "../book-identity/io";

export const graphFile = /^(index|graph_[a-zA-Z0-9_-]+)\.json$/;
export const maxBytes = 64 * 1024 * 1024;
export function graphFilename(id: string) {
  if (!/^graph_[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid graph ID");
  return id + ".json";
}
async function verifyDirectory(path: string) {
  const stat = await lstat(path);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    (await realpath(path)) !== path
  )
    throw new Error("Unsafe graph directory");
  return stat;
}
export async function directory(
  project: string,
  parts: string[],
  create = false
) {
  const root = resolve(project),
    stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error("Unsafe book root");
  let path = await realpath(root);
  for (const part of parts) {
    if (
      !/^(graphs|\.deepwrite|graph-history|graph_[a-zA-Z0-9_-]+|long)$/.test(
        part
      )
    )
      throw new Error("Invalid directory");
    path = join(path, part);
    if (create)
      await mkdir(path, { mode: 0o700 }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST") throw error;
        }
      );
    try {
      await verifyDirectory(path);
    } catch (error) {
      if (!create && isMissing(error)) return undefined;
      throw error;
    }
  }
  return path;
}
async function checkedPath(dir: string, name: string) {
  if (
    !graphFile.test(name) &&
    !/^snap_[1-9]\d*\.json\.gz$/.test(name) &&
    name !== "deepwrite.json"
  )
    throw new Error("Invalid graph filename");
  await verifyDirectory(dir);
  const file = join(dir, name);
  try {
    const stat = await lstat(file);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      (await realpath(file)) !== file
    )
      throw new Error("Unsafe graph file");
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  return file;
}
export async function readBytes(dir: string, name: string) {
  const parent = await verifyDirectory(dir);
  const path = await checkedPath(dir, name);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat(),
      current = await lstat(path),
      after = await verifyDirectory(dir);
    if (
      !info.isFile() ||
      info.size > maxBytes ||
      current.isSymbolicLink() ||
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      parent.dev !== after.dev ||
      parent.ino !== after.ino ||
      (await realpath(path)) !== path
    )
      throw new Error("Graph file changed or too large");
    const bytes = await file.readFile();
    if (bytes.length !== info.size) throw new Error("Graph file changed");
    return bytes;
  } finally {
    await file.close();
  }
}
export async function writeBytes(
  dir: string,
  name: string,
  bytes: Buffer | string
) {
  // Device sync limits each visible project file to 32 MiB.
  const limit = graphFile.test(name) ? 32 * 1024 * 1024 : maxBytes;
  if (Buffer.byteLength(bytes) > limit) throw new Error("Graph file too large");
  const parent = await verifyDirectory(dir);
  const path = await checkedPath(dir, name);
  const temp = join(dir, ".tmp-" + randomUUID());
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const current = await verifyDirectory(dir);
    if (current.dev !== parent.dev || current.ino !== parent.ino)
      throw new Error("Graph directory changed");
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}
export async function removeFile(dir: string, name: string) {
  try {
    await unlink(await checkedPath(dir, name));
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}
