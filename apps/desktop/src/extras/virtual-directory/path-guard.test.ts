import { afterEach, beforeEach, expect, it } from "vitest";
import {
  mkdtemp,
  mkdir,
  realpath,
  rm,
  symlink,
  writeFile
} from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { join, parse } from "node:path";
import {
  allocateBookFolderName,
  BookFolder,
  sanitizeFolderName,
  validateVirtualDirectoryRoot
} from "./path-guard";
let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "vd-root-")));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
function check(path: string) {
  return validateVirtualDirectoryRoot(path, {
    installationDirectory: join(root, "app"),
    userDataPath: join(root, "data"),
    configurationPath: join(root, "config"),
    workspaceDirectory: join(root, "work")
  });
}
it("rejects system, home, application, workspace and ancestor paths", async () => {
  for (const p of [
    parse(root).root,
    homedir(),
    root,
    join(root, "app", "lib"),
    join(root, "config"),
    join(root, "work", "book"),
    join(root, "data"),
    "relative"
  ])
    await expect(check(p)).rejects.toThrow();
});
it("distinguishes empty, unmanaged and marked directories, including nested git", async () => {
  const dir = join(root, "safe");
  await mkdir(dir);
  expect(await check(dir)).toBe(dir);
  const folder = new BookFolder(dir);
  await folder.write("book/a.txt", "hello");
  await expect(check(dir)).rejects.toThrow();
  await folder.write("book/.deepwrite/marker.json", "{}");
  expect(await check(dir)).toBe(dir);
  await folder.mkdir("book/.git");
  await expect(check(dir)).rejects.toThrow();
  await expect(check(join(dir, "book", "inner"))).rejects.toThrow();
});
it("accepts system metadata files and mixed managed roots, and allows non-empty roots on activate", async () => {
  const sysOnly = join(root, "sys-only");
  await mkdir(sysOnly);
  await writeFile(join(sysOnly, "desktop.ini"), "[.ShellClassInfo]\r\n");
  await writeFile(join(sysOnly, ".localized"), "");
  await writeFile(join(sysOnly, "._AppleDouble"), "");
  expect(await check(sysOnly)).toBe(sysOnly);

  const mixed = join(root, "mixed");
  const mixedFolder = new BookFolder(mixed);
  await mixedFolder.write("Rain/.deepwrite/marker.json", '{"bookId":"b1"}');
  await mixedFolder.write("HalfBaked/.deepwrite/notices.jsonl", "");
  await writeFile(join(mixed, "notes.txt"), "stray");
  await writeFile(join(mixed, "desktop.ini"), "[.ShellClassInfo]\r\n");
  expect(await check(mixed)).toBe(mixed);

  const unmanaged = join(root, "unmanaged");
  await mkdir(unmanaged);
  await writeFile(join(unmanaged, "notes.txt"), "stray");
  await expect(check(unmanaged)).rejects.toThrow();
  expect(
    await validateVirtualDirectoryRoot(
      unmanaged,
      {
        installationDirectory: join(root, "app"),
        userDataPath: join(root, "data"),
        configurationPath: join(root, "config"),
        workspaceDirectory: join(root, "work")
      },
      { mode: "activate" } as never
    )
  ).toBe(unmanaged);
});
it("ignores a dotfiles .git folder directly inside home when validating subdirectories", async () => {
  const fakeHome = join(root, "home");
  await mkdir(join(fakeHome, ".git"), { recursive: true });
  const target = join(fakeHome, "Documents", "DeepWrite-Virtual");
  await expect(
    validateVirtualDirectoryRoot(target, {
      installationDirectory: join(root, "app"),
      userDataPath: join(root, "data"),
      configurationPath: join(root, "config"),
      workspaceDirectory: join(root, "work"),
      home: fakeHome
    })
  ).resolves.toBe(target);
});
it("does not follow a link to another directory on read or write", async () => {
  const folder = new BookFolder(root);
  await folder.mkdir("other");
  await writeFile(join(root, "other", "x"), "safe");
  await symlink(join(root, "other"), join(root, "link"), "junction");
  await expect(check(join(root, "link"))).rejects.toThrow();
  await expect(folder.write("link/x", "oops")).rejects.toThrow();
  await expect(folder.read("../x")).rejects.toThrow();
  expect(await folder.read("other/x")).toBe("safe");
});
it("normalizes NFC, reserved names, length and case-insensitive collisions", () => {
  expect(sanitizeFolderName(' e\u0301<>:"/\\|?*.. ')).toBe("é");
  for (const name of ["CON", "aux", "PRN.txt", "Nul", "COM1", "lpt9"])
    expect(sanitizeFolderName(name)).toBe("_" + name);
  expect(allocateBookFolderName("É", "abcdefghijk", ["e\u0301"])).toBe(
    "É__abcdefgh"
  );
  expect(sanitizeFolderName("x".repeat(500)).length).toBeLessThan(100);
});
