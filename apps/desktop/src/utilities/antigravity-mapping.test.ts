import { describe, expect, it } from "vitest";
import {
  lstat,
  mkdir,
  readdir,
  realpath,
  symlink,
  unlink,
  writeFile
} from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  prepareAntigravityLongMapping,
  prepareAntigravityMapping,
  readMappingFiles
} from "./antigravity-mapping";
import { LongWorkspaceService } from "./long-workspace-service";
import {
  antigravityMappingChanges,
  applyAntigravityMappingWriteback
} from "./antigravity-writeback";
import {
  asCreativeBook,
  catalogFixture,
  FolderCatalogStore,
  join,
  makeTemporaryRoot,
  readFile,
  rm
} from "./folder-catalog-store.test-support";

async function fileContents(root: string): Promise<string[]> {
  const result: string[] = [];
  for (const name of await readdir(root)) {
    const path = join(root, name);
    const stat = await lstat(path);
    expect(stat.isSymbolicLink()).toBe(false);
    if (stat.isDirectory()) result.push(...(await fileContents(path)));
    else result.push(await readFile(path, "utf8"));
  }
  return result;
}

const input = {
  workType: "short" as const,
  workId: "book-existing",
  instructions: "Synthetic system prompt",
  rules: "Use the workspace tools",
  members: [
    {
      id: "member-1",
      name: "Synthetic Reviewer",
      description: "Review the draft",
      prompt: "Check continuity"
    }
  ]
};

describe("Antigravity Core mapping", () => {
  it("copies only bound libraries and holds a changed copy when the binding is removed", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-");
    try {
      const store = new FolderCatalogStore({
        userDataPath: join(root, "profile")
      });
      await store.migrateSnapshot(catalogFixture());
      const { cwd } = await prepareAntigravityMapping(
        join(root, "profile"),
        input,
        store
      );
      const files = await fileContents(cwd);
      expect(files.join("\n")).not.toContain("门外一直在下雨");
      expect(files).toContain("守夜人从不在白天出现。");
      expect(files.some((file) => file.includes("保持短句和悬念。"))).toBe(
        true
      );
      expect(
        files.some(
          (file) =>
            file.includes("subagent: true") && !file.includes("run_command")
        )
      ).toBe(true);
      const manifest = JSON.parse(
        await readFile(join(cwd, ".deepwrite", "manifest.json"), "utf8")
      ) as {
        files: {
          path: string;
          kind: string;
          baseRevision?: string;
          sha256: string;
        }[];
      };
      const material = manifest.files.find(({ kind }) => kind === "material")!;
      expect(material.baseRevision).toMatch(/^v1:/u);
      expect(material.sha256).toBe(
        createHash("sha256").update("守夜人从不在白天出现。").digest("hex")
      );
      await writeFile(join(cwd, material.path), "Edited mapping copy");
      const book = asCreativeBook((await store.indexSnapshot()).books[0]);
      await store.updateBook({
        bookId: book.id,
        baseProjectRevision: book.projectRevision,
        linkedMaterialIdsByKind: { character: [] },
        linkedSkillIdsByKind: { general: [] }
      });
      await prepareAntigravityMapping(
        join(root, "profile"),
        { ...input, members: [] },
        store
      );
      expect(await readFile(join(cwd, material.path), "utf8")).toBe(
        "Edited mapping copy"
      );
      expect((await fileContents(cwd)).join("\n")).not.toMatch(
        /保持短句和悬念|Check continuity/u
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reports base-relative changes and shared works, rejects a conflict and rebases on discard", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-");
    try {
      const source = catalogFixture();
      source.books.push({
        ...source.books[0]!,
        id: "book-other",
        title: "另一本作品"
      });
      source.materials[0]!.entries[0]!.body = "first\nsecond\nthird\n";
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(source);
      const { cwd } = await prepareAntigravityMapping(root, input, store);
      const manifestPath = join(cwd, ".deepwrite", "manifest.json");
      const before = await readMappingFiles(manifestPath, input.workId);
      const material = before.find(({ kind }) => kind === "material")!;
      const document = {
        target: "document" as const,
        projectId: material.libraryId!,
        documentId: material.entryId!
      };
      const sourceBefore = await store.readDocument(document);
      const copyPath = join(cwd, material.path);
      const changed = "first\nreplace\nthird\nfourth\n";
      await writeFile(copyPath, changed);
      expect(
        await antigravityMappingChanges(root, input.workId, store)
      ).toEqual([
        {
          path: material.path,
          libraryId: "material-existing",
          libraryTitle: "人物素材",
          entryId: "material-entry",
          title: "守夜人",
          additions: 2,
          deletions: 1,
          conflict: false,
          readOnly: false,
          sharedWorks: ["另一本作品"]
        }
      ]);
      const current = "unrelated new source\n";
      await store.saveLibraryEntry({
        domain: "material",
        libraryId: material.libraryId!,
        entryId: material.entryId!,
        baseProjectRevision: sourceBefore.projectRevision,
        baseRevision: sourceBefore.revision,
        content: current
      });
      expect(
        await antigravityMappingChanges(root, input.workId, store)
      ).toMatchObject([{ additions: 2, deletions: 1, conflict: true }]);
      const apply = (action: "apply" | "discard") =>
        applyAntigravityMappingWriteback(
          root,
          { workId: input.workId, entries: [{ path: material.path, action }] },
          store
        );
      expect(await apply("apply")).toEqual([
        { path: material.path, status: "conflict" }
      ]);
      expect((await store.readDocument(document)).content).toBe(current);
      expect(await readFile(copyPath, "utf8")).toBe(changed);
      expect(await readMappingFiles(manifestPath, input.workId)).toEqual(
        before
      );
      expect(await apply("discard")).toEqual([
        { path: material.path, status: "discarded" }
      ]);
      expect(await readFile(copyPath, "utf8")).toBe(current);
      const next = (await readMappingFiles(manifestPath, input.workId)).find(
        ({ path }) => path === material.path
      );
      expect(next).toMatchObject({
        baseRevision: (await store.readDocument(document)).revision,
        sha256: createHash("sha256").update(current).digest("hex")
      });
      expect(
        await antigravityMappingChanges(root, input.workId, store)
      ).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("saves material and skill copies in one batch, preserving DeepWrite skill metadata", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-");
    try {
      const source = catalogFixture();
      source.skills[0]!.entries[0]!.body =
        "---\nname: DeepWrite name\ndescription: help\ncustom: keep\n---\nBefore\n";
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(source);
      const { cwd } = await prepareAntigravityMapping(root, input, store);
      const manifestPath = join(cwd, ".deepwrite", "manifest.json");
      const copies = (
        await readMappingFiles(manifestPath, input.workId)
      ).filter(({ kind }) => kind !== "fixed");
      for (const copy of copies) {
        const path = join(cwd, copy.path);
        const content = await readFile(path, "utf8");
        await writeFile(
          path,
          copy.kind === "material"
            ? "New material\n"
            : content.replace('"help"', '"new help"').replace("Before", "After")
        );
      }
      expect(
        await applyAntigravityMappingWriteback(
          root,
          {
            workId: input.workId,
            entries: copies.map(({ path }) => ({ path, action: "apply" }))
          },
          store
        )
      ).toEqual(
        copies.map(({ path, libraryId }) => ({
          path,
          libraryId,
          status: "applied"
        }))
      );
      for (const copy of copies) {
        const document = await store.readDocument({
          target: "document",
          projectId: copy.libraryId!,
          documentId: copy.entryId!
        });
        expect(document.content).toBe(
          copy.kind === "material"
            ? "New material\n"
            : "---\nname: DeepWrite name\ndescription: new help\ncustom: keep\n---\nAfter\n"
        );
        expect(
          (await readMappingFiles(manifestPath, input.workId)).find(
            ({ path }) => path === copy.path
          )?.baseRevision
        ).toBe(document.revision);
      }
      expect(
        await antigravityMappingChanges(root, input.workId, store)
      ).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects traversal and symbolic links before overwriting data outside the mapping", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-");
    try {
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(catalogFixture());
      const { cwd } = await prepareAntigravityMapping(root, input, store);
      const manifestPath = join(cwd, ".deepwrite", "manifest.json");
      const file = (await readMappingFiles(manifestPath, input.workId)).find(
        ({ kind }) => kind === "material"
      )!;
      const apply = (path: string) =>
        applyAntigravityMappingWriteback(
          root,
          { workId: input.workId, entries: [{ path, action: "discard" }] },
          store
        );
      await expect(apply("materials/x/../../outside.md")).rejects.toThrow();
      await expect(apply("C:\\outside.md")).rejects.toThrow();
      const outside = join(root, "outside.md");
      await writeFile(outside, "untouched");
      await unlink(join(cwd, file.path));
      await symlink(outside, join(cwd, file.path));
      await expect(apply(file.path)).rejects.toThrow("symbolic links");
      expect(await readFile(outside, "utf8")).toBe("untouched");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("writes only rules for registered long works and isolates each mapping", async () => {
    const root = await realpath(await makeTemporaryRoot("dw-ag-map-long-"));
    try {
      const books = join(root, "books");
      await mkdir(books);
      const catalog = new LongWorkspaceService({ userDataPath: root });
      const first = await catalog.create(books, {
        title: "First fixture",
        genre: "悬疑"
      });
      const second = await catalog.create(books, {
        title: "Second fixture",
        genre: "悬疑"
      });
      const bodyPath = join(
        await catalog.resolveProjectDirectory(first.book.id),
        first.book.workspaceIndex.chapters[0]!.body.path
      );
      await writeFile(bodyPath, "Unmapped synthetic prose");
      const folderCatalog = new FolderCatalogStore({ userDataPath: root });
      await folderCatalog.migrateSnapshot(catalogFixture());
      const short = await prepareAntigravityMapping(root, input, folderCatalog);
      const prepare = (workId: string, instructions: string) =>
        prepareAntigravityLongMapping(
          root,
          {
            workType: "long",
            workId,
            instructions,
            rules: "Use the long workspace tools only"
          },
          catalog
        );
      const a = await prepare(first.book.id, "First work instructions");
      const b = await prepare(second.book.id, "Second work instructions");
      expect(a.cwd).toBe(join(root, "antigravity", "works", first.book.id));
      expect(new Set([a.cwd, b.cwd, short.cwd]).size).toBe(3);
      expect((await readdir(a.cwd)).sort()).toEqual([".agents", "AGENTS.md"]);
      expect(await readdir(join(a.cwd, ".agents"))).toEqual(["rules"]);
      expect(await readdir(join(a.cwd, ".agents", "rules"))).toEqual([
        "deepwrite.md"
      ]);
      expect((await fileContents(a.cwd)).sort()).toEqual([
        "---\ntrigger: always_on\n---\nUse the long workspace tools only\n",
        "First work instructions\n"
      ]);
      expect(await readFile(join(b.cwd, "AGENTS.md"), "utf8")).toBe(
        "Second work instructions\n"
      );
      expect(await readFile(bodyPath, "utf8")).toBe("Unmapped synthetic prose");
      await expect(
        antigravityMappingChanges(root, first.book.id, folderCatalog)
      ).rejects.toThrow();
      await expect(
        prepareAntigravityMapping(
          root,
          { ...input, workId: first.book.id },
          folderCatalog
        )
      ).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects missing long works before creating a mapping", async () => {
    const root = await realpath(await makeTemporaryRoot("dw-ag-missing-long-"));
    try {
      const catalog = new LongWorkspaceService({ userDataPath: root });
      await expect(
        prepareAntigravityLongMapping(
          root,
          {
            workType: "long",
            workId: "longbook_missing",
            instructions: "Synthetic",
            rules: "Synthetic"
          },
          catalog
        )
      ).rejects.toThrow(/不存在|未注册/u);
      await expect(lstat(join(root, "antigravity"))).rejects.toMatchObject({
        code: "ENOENT"
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not prepare a screenplay", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-");
    try {
      const source = catalogFixture();
      source.books[0]!.bookType = "script";
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(source);
      await expect(
        prepareAntigravityMapping(root, input, store)
      ).rejects.toThrow("existing short work");
      await expect(lstat(join(root, "antigravity"))).rejects.toMatchObject({
        code: "ENOENT"
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
