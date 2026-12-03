import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  collectProjectFiles,
  countLocalBackupProjects
} from "./catalog-reader";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) =>
      rm(root, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 20
      })
    )
  );
});

it("excludes local document versions while retaining other project internals", async () => {
  const root = await mkdtemp(join(tmpdir(), "deepwrite-backup-versions-"));
  roots.push(root);
  const paths = [
    "deepwrite.json",
    "body.md",
    ".deepwrite/versions/document/index.json",
    ".deepwrite/versions/document/v1-a.md.gz",
    ".deepwrite/restore-points/restore.json",
    "nested/.deepwrite/versions/ordinary.md"
  ];
  for (const path of paths) {
    const parent = path.slice(0, path.lastIndexOf("/"));
    if (path.includes("/"))
      await mkdir(join(root, parent), { recursive: true });
    await writeFile(join(root, path), "fixture");
  }
  expect(
    (await collectProjectFiles(root)).map((file) => file.relativePath)
  ).toEqual(
    paths
      .filter((path) => !path.startsWith(".deepwrite/versions/"))
      .sort((a, b) => a.localeCompare(b))
  );
});

it("counts non-empty registered projects without reading file bodies", async () => {
  const root = await mkdtemp(join(tmpdir(), "deepwrite-backup-count-"));
  roots.push(root);
  const validDir = join(root, "book-1");
  const versionsOnlyDir = join(root, "book-2");
  const missingDir = join(root, "book-missing");
  await mkdir(validDir, { recursive: true });
  await mkdir(join(versionsOnlyDir, ".deepwrite", "versions"), {
    recursive: true
  });
  await writeFile(join(validDir, "deepwrite.json"), "{}");
  await writeFile(
    join(versionsOnlyDir, ".deepwrite", "versions", "v1.md.gz"),
    "ignored"
  );
  await writeFile(join(versionsOnlyDir, ".DS_Store"), "ignored");

  const count = await countLocalBackupProjects([
    { kind: "book", id: "book-1", projectDirectory: validDir },
    { kind: "book", id: "book-2", projectDirectory: versionsOnlyDir },
    { kind: "book", id: "book-3", projectDirectory: missingDir }
  ]);
  expect(count).toBe(1);
});
