import {
  lstat,
  readdir,
  realpath,
  stat,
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
import type { VirtualDirectoryRootErrorCode } from "@deepwrite/contracts";
import { overlapsInstallationDirectory } from "../../main/installation-directory-guard";

export class VirtualDirectoryRootError extends Error {
  constructor(
    readonly code: VirtualDirectoryRootErrorCode,
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "VirtualDirectoryRootError";
  }
}

export async function resolveExistingDirectory(
  targetPath: string
): Promise<string | undefined> {
  if (!isAbsolute(targetPath)) return undefined;
  let current = resolve(targetPath);
  for (;;) {
    try {
      const info = await stat(current);
      if (info.isDirectory()) return current;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") return undefined;
    }
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

export const missing = (e: unknown) =>
  (e as NodeJS.ErrnoException)?.code === "ENOENT";
export const statPath = (path: string) =>
  lstat(path).catch((e: unknown) => {
    if (!missing(e)) throw e;
    return undefined;
  });
const IGNORED_SYSTEM_ENTRIES = new Set([
  ".ds_store",
  "thumbs.db",
  "ehthumbs.db",
  "desktop.ini",
  ".localized",
  ".directory",
  "$recycle.bin",
  "system volume information",
  ".spotlight-v100",
  ".trashes",
  ".fseventsd"
]);
export function isIgnoredSystemEntry(name: string) {
  return (
    name === "Icon\r" ||
    name.startsWith("._") ||
    IGNORED_SYSTEM_ENTRIES.has(name.toLowerCase())
  );
}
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
      throw new VirtualDirectoryRootError(
        "virtualDirectory.root.symlink",
        "Symbolic links are not allowed: " + p,
        { path: p }
      );
    if (checkGit && stop && relative(stop, p) === "") checkGit = false;
    if (checkGit && (await statPath(join(p, ".git"))))
      throw new VirtualDirectoryRootError(
        "virtualDirectory.root.git_repository",
        "Git repository: " + p,
        { path: p }
      );
    if (p === dirname(p)) break;
  }
}
async function checkChildren(path: string) {
  for (const item of await readdir(path, { withFileTypes: true })) {
    if (isIgnoredSystemEntry(item.name)) continue;
    if (item.name.toLowerCase() === ".git")
      throw new VirtualDirectoryRootError(
        "virtualDirectory.root.git_repository",
        "Git repository: " + item.name,
        { name: item.name }
      );
    if (item.isSymbolicLink())
      throw new VirtualDirectoryRootError(
        "virtualDirectory.root.symlink",
        "Symbolic link: " + item.name,
        { name: item.name }
      );
    if (item.isDirectory()) await checkChildren(join(path, item.name));
  }
}
export async function assertSafeBookFolder(folderPath: string) {
  if (await statPath(folderPath)) await checkChildren(folderPath);
}
const BOOK_IDENTITY_PATHS = [
  ".deepwrite/marker.json",
  "tools/.book-context.json",
  "book/_meta.json"
] as const;
async function isManagedBookDir(dirPath: string) {
  for (const rel of [
    ".deepwrite/marker.json",
    ".deepwrite/notices.jsonl",
    "tools/.book-context.json"
  ]) {
    if ((await statPath(join(dirPath, rel)))?.isFile()) return true;
  }
  return false;
}
export interface ValidateRootOptions {
  mode?: "select" | "activate";
}
export async function validateVirtualDirectoryRoot(
  path: string,
  limits: DirectoryLimits,
  options: ValidateRootOptions = {}
) {
  const mode = options.mode ?? "select";
  if (!isAbsolute(path))
    throw new VirtualDirectoryRootError(
      "virtualDirectory.root.not_absolute",
      "Select an absolute folder path."
    );
  const root = resolve(path);
  const home = resolve(limits.home ?? homedir());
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
  if (root === volume)
    throw new VirtualDirectoryRootError(
      "virtualDirectory.root.protected_system",
      "Protected directory.",
      { path: root }
    );
  if (relative(home, root) === "")
    throw new VirtualDirectoryRootError(
      "virtualDirectory.root.protected_home",
      "Protected directory.",
      { path: root }
    );
  if (root.split(sep).some((name) => name.toLowerCase() === ".git"))
    throw new VirtualDirectoryRootError(
      "virtualDirectory.root.git_repository",
      "Git repository: " + root,
      { path: root }
    );
  const protectedChecks: Array<
    readonly [string | null | undefined, VirtualDirectoryRootErrorCode]
  > = [
    [limits.workspaceDirectory, "virtualDirectory.root.overlaps_workspace"],
    [limits.userDataPath, "virtualDirectory.root.overlaps_user_data"],
    [limits.configurationPath, "virtualDirectory.root.overlaps_configuration"],
    [
      limits.installationDirectory,
      "virtualDirectory.root.overlaps_installation"
    ],
    ...forbidden.map(
      (d) =>
        [join(volume, d), "virtualDirectory.root.protected_system"] as const
    )
  ];
  for (const [other, code] of protectedChecks) {
    if (other && (await overlapsInstallationDirectory(root, other)))
      throw new VirtualDirectoryRootError(
        code,
        "Directory overlaps a protected path: " + other,
        { path: other }
      );
  }
  await checkAncestors(root, true, home);
  if (await statPath(root)) {
    const actual = await realpath(root);
    if (relative(actual.normalize("NFC"), root.normalize("NFC")))
      throw new VirtualDirectoryRootError(
        "virtualDirectory.root.symlink",
        "Symbolic link.",
        { path: root }
      );
    if (mode === "select") {
      await checkChildren(root);
      const relevant = (await readdir(root, { withFileTypes: true })).filter(
        (item) => !isIgnoredSystemEntry(item.name)
      );
      if (relevant.length > 0) {
        let hasManagedBook = false;
        for (const item of relevant) {
          if (
            item.isDirectory() &&
            (await isManagedBookDir(join(root, item.name)))
          ) {
            hasManagedBook = true;
            break;
          }
        }
        if (!hasManagedBook)
          throw new VirtualDirectoryRootError(
            "virtualDirectory.root.not_empty",
            "Choose an empty or managed directory.",
            { path: root }
          );
      }
    }
  }
  return root;
}
export interface ManagedBookFolder {
  folderName: string;
  bookId: string;
}
export async function readBookFolderId(folderPath: string) {
  const folder = new BookFolder(folderPath);
  for (const rel of BOOK_IDENTITY_PATHS) {
    try {
      const raw = await folder.read(rel);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { bookId?: unknown };
      if (typeof parsed?.bookId === "string" && parsed.bookId.trim())
        return parsed.bookId.trim();
    } catch {
      continue;
    }
  }
  return null;
}
export async function scanManagedBookFolders(
  rootPath: string
): Promise<ManagedBookFolder[]> {
  const entries = await readdir(rootPath, { withFileTypes: true }).catch(
    (e: unknown) => {
      if (!missing(e)) throw e;
      return [];
    }
  );
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const found: ManagedBookFolder[] = [];
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      entry.isSymbolicLink() ||
      isIgnoredSystemEntry(entry.name) ||
      sanitizeFolderName(entry.name, 100) !== entry.name
    )
      continue;
    const bookId = await readBookFolderId(join(rootPath, entry.name));
    if (bookId) found.push({ folderName: entry.name, bookId });
  }
  return found;
}
const SCAFFOLD_DIRS = new Set([
  "book",
  "book/images",
  "active",
  "active/skills",
  "active/materials",
  "active/presets",
  "active/teams",
  "library",
  "tasks",
  "tasks/inbox",
  "tasks/outbox",
  ".deepwrite"
]);
export async function isReclaimableHalfBakedBookFolder(
  folderPath: string
): Promise<boolean> {
  let sawScaffold = false;
  let sawAnyRelevant = false;
  const walk = async (dir: string, prefix: string): Promise<boolean> => {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (isIgnoredSystemEntry(item.name)) continue;
      sawAnyRelevant = true;
      if (item.isSymbolicLink()) return false;
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isDirectory()) {
        if (!SCAFFOLD_DIRS.has(rel)) return false;
        sawScaffold = true;
        if (!(await walk(join(dir, item.name), rel))) return false;
      } else if (item.isFile()) {
        if (rel === ".deepwrite/notices.jsonl") {
          const info = await statPath(join(dir, item.name));
          if (!info || info.size > 0) return false;
          sawScaffold = true;
        } else return false;
      } else return false;
    }
    return true;
  };
  const ok = await walk(folderPath, "");
  return ok && (!sawAnyRelevant || sawScaffold);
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
