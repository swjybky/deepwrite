import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { MANUAL_REVISION_DIRECTORY_NAME } from "@deepwrite/contracts";
import { isNodeError } from "@deepwrite/shared/node";

export const recordFile = /^mr_[A-Za-z0-9_-]{4,80}\.md$/u;
const noFollow = process.platform === "win32" ? 0 : (constants.O_NOFOLLOW ?? 0);

export async function projectRoot(path: string) {
  const root = resolve(path);
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error("Invalid project directory.");
  return realpath(root);
}

export async function revisionDirectory(
  root: string,
  kind: "formal" | "local" | "snapshots",
  create = false
) {
  const parts =
    kind === "formal"
      ? [MANUAL_REVISION_DIRECTORY_NAME]
      : [".deepwrite", MANUAL_REVISION_DIRECTORY_NAME];
  if (kind === "snapshots") parts.push("snapshots");
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    if (create) {
      try {
        await mkdir(path, { mode: 0o700 });
      } catch (error) {
        if (!isNodeError(error, "EEXIST")) throw error;
      }
    }
    try {
      if ((await projectRoot(path)) !== path)
        throw new Error("Invalid revision directory.");
    } catch (error) {
      if (!create && isNodeError(error, "ENOENT")) return join(root, ...parts);
      throw error;
    }
  }
  return path;
}

export async function fileInfo(path: string) {
  try {
    const info = await lstat(path);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      (await realpath(path)) !== path
    )
      throw new Error("Invalid revision file.");
    return info;
  } catch (error) {
    if (isNodeError(error, "ENOENT")) return undefined;
    throw error;
  }
}

export async function readOptional(path: string) {
  const info = await fileInfo(path);
  if (!info) return undefined;
  const handle = await open(path, constants.O_RDONLY | noFollow);
  try {
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.ino !== info.ino ||
      opened.dev !== info.dev ||
      (await realpath(path)) !== path
    )
      throw new Error("Revision file changed during access.");
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function writeAtomic(path: string, content: Buffer | string) {
  const directory = dirname(path);
  if ((await projectRoot(directory)) !== directory)
    throw new Error("Invalid revision directory.");
  await fileInfo(path);
  const temp = join(directory, `.tmp-${randomUUID()}.tmp`);
  const handle = await open(
    temp,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow,
    0o600
  );
  try {
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if ((await realpath(temp)) !== temp)
      throw new Error("Revision directory changed.");
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

export async function removeFile(path: string) {
  if (!(await fileInfo(path))) return false;
  await unlink(path);
  return true;
}
