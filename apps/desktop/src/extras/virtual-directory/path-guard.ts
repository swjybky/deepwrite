import {
  lstat,
  readdir,
  realpath,
  mkdir,
  rmdir,
  readFile,
  writeFile,
  rename,
  rm,
  appendFile
} from "node:fs/promises";
import {
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep
} from "node:path";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { overlapsInstallationDirectory } from "../../main/installation-directory-guard";

export const missing = (e: unknown) =>
  (e as NodeJS.ErrnoException)?.code === "ENOENT";
export const statPath = (path: string) =>
  lstat(path).catch((e: unknown) => {
    if (!missing(e)) throw e;
    return undefined;
  });
export function sanitizeFolderName(name: string, limit = 48) {
  let cleaned = Array.from(name.normalize("NFC").replace(/[<>:"/\\|?*]/gu, ""))
    .filter((c) => c.charCodeAt(0) >= 32)
    .slice(0, limit)
    .join("")
    .trim()
    .replace(/[. ]+$/gu, "");
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(cleaned))
    cleaned = "_" + cleaned;
  return cleaned || "Untitled";
}
export function allocateBookFolderName(
  title: string,
  id: string,
  existing: Iterable<string>,
  limit = 48
) {
  const key = (s: string) => s.normalize("NFC").toLowerCase();
  const names = new Set(Array.from(existing, key));
  const base = sanitizeFolderName(title, limit);
  if (!names.has(key(base))) return base;
  for (let i = 1; ; i++) {
    const suffix = "__" + sanitizeFolderName(id, 8) + (i === 1 ? "" : "-" + i);
    const name =
      sanitizeFolderName(base, Math.max(1, limit - suffix.length)) + suffix;
    if (!names.has(key(name))) return name;
  }
}
export interface DirectoryLimits {
  installationDirectory: string;
  userDataPath: string;
  configurationPath: string;
  workspaceDirectory?: string | null;
  home?: string;
}
async function checkAncestors(path: string, git = false, stopGitAt?: string) {
  const stop = stopGitAt ? resolve(stopGitAt) : undefined;
  let checkGit = git;
  for (let p = path; ; p = dirname(p)) {
    if ((await statPath(p))?.isSymbolicLink())
      throw Error("Symbolic links are not allowed: " + p);
    if (checkGit && stop && relative(stop, p) === "") checkGit = false;
    if (checkGit && (await statPath(join(p, ".git"))))
      throw Error("Git repository: " + p);
    if (p === dirname(p)) break;
  }
}
async function checkChildren(path: string) {
  for (const item of await readdir(path, { withFileTypes: true })) {
    if (item.name.toLowerCase() === ".git" || item.isSymbolicLink())
      throw Error("Git repository or symbolic link: " + item.name);
    if (item.isDirectory()) await checkChildren(join(path, item.name));
  }
}
export async function validateVirtualDirectoryRoot(
  path: string,
  limits: DirectoryLimits
) {
  if (!isAbsolute(path)) throw Error("Select an absolute folder path.");
  const root = resolve(path);
  const volume = parse(root).root;
  const forbidden =
    process.platform === "win32"
      ? ["Windows", "Program Files", "Program Files (x86)", "ProgramData"]
      : [
          "etc",
          "bin",
          "sbin",
          "usr",
          "boot",
          "sys",
          "proc",
          "dev",
          "lib",
          "lib64",
          "root",
          "System",
          "Library",
          "Applications",
          "opt",
          "var/lib",
          "var/log"
        ];
  if (
    root === volume ||
    relative(limits.home ?? homedir(), root) === "" ||
    root.split(sep).some((name) => name.toLowerCase() === ".git")
  )
    throw Error("Protected directory.");
  for (const other of [
    limits.installationDirectory,
    limits.userDataPath,
    limits.configurationPath,
    limits.workspaceDirectory,
    ...forbidden.map((d) => join(volume, d))
  ]) {
    if (other && (await overlapsInstallationDirectory(root, other)))
      throw Error("Directory overlaps a protected path: " + other);
  }
  await checkAncestors(root, true, limits.home ?? homedir());
  if (await statPath(root)) {
    const actual = await realpath(root);
    if (relative(actual.normalize("NFC"), root.normalize("NFC")))
      throw Error("Symbolic link.");
    await checkChildren(root);
    for (const item of await readdir(root, { withFileTypes: true })) {
      if (item.name === ".DS_Store" || item.name === "Thumbs.db") continue;
      if (
        !item.isDirectory() ||
        !(
          await statPath(join(root, item.name, ".deepwrite/marker.json"))
        )?.isFile()
      )
        throw Error("Choose an empty or managed directory.");
    }
  }
  return root;
}

// Check each component even for reads. The mounted process can replace a subdirectory at runtime.
export class BookFolder {
  constructor(readonly path: string) {}
  async checked(rel: string) {
    const target = resolve(this.path, rel);
    if (
      !target.startsWith(resolve(this.path) + sep) ||
      isAbsolute(rel) ||
      rel.split(/[\\/]/u).includes("..")
    )
      throw Error("Unsafe virtual path.");
    await checkAncestors(target);
    return target;
  }
  async sameFile(a: string, b: string) {
    const stat = async (path: string) =>
      lstat(await this.checked(path), { bigint: true }).catch((e: unknown) => {
        if (!missing(e)) throw e;
        return undefined;
      });
    const [left, right] = await Promise.all([stat(a), stat(b)]);
    return (
      !!left && !!right && left.dev === right.dev && left.ino === right.ino
    );
  }
  async read(rel: string) {
    const file = await this.checked(rel);
    try {
      const info = await lstat(file);
      if (!info.isFile() || info.nlink > 1) throw Error("Unsafe file: " + rel);
      return await readFile(
        file,
        rel.startsWith("book/images/") ? "base64" : "utf8"
      );
    } catch (e) {
      if (!missing(e)) throw e;
      return null;
    }
  }
  async mkdir(rel: string) {
    await mkdir(await this.checked(rel), { recursive: true });
  }
  async removeEmpty(rel: string) {
    await rmdir(await this.checked(rel));
  }
  async remove(rel: string) {
    await rm(await this.checked(rel), { force: true });
  }
  async write(rel: string, text: string) {
    const file = await this.checked(rel);
    await mkdir(dirname(file), { recursive: true });
    const tmp = join(dirname(file), ".dw-tmp-" + randomUUID());
    try {
      await writeFile(
        tmp,
        rel.startsWith("book/images/") ? Buffer.from(text, "base64") : text,
        {
          flag: "wx",
          mode: rel === "tools/dw" ? 0o755 : 0o600
        }
      );
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(tmp, file);
          break;
        } catch (e) {
          if (
            attempt >= 5 ||
            !["EBUSY", "EPERM"].includes(
              (e as NodeJS.ErrnoException).code ?? ""
            )
          )
            throw e;
          await delay(Math.min(200, 20 * 2 ** attempt));
        }
      }
    } finally {
      await rm(tmp, { force: true });
    }
  }
  async notice(message: string, details: Record<string, unknown> = {}) {
    const file = await this.checked(".deepwrite/notices.jsonl");
    await mkdir(dirname(file), { recursive: true });
    if (((await statPath(file))?.nlink ?? 1) > 1)
      throw Error("Unsafe notice file.");
    await appendFile(
      file,
      JSON.stringify({ time: new Date().toISOString(), message, ...details }) +
        "\n"
    );
  }
}
export async function ensureRoot(path: string, home = homedir()) {
  await checkAncestors(path, true, home);
  await mkdir(path, { recursive: true });
}
