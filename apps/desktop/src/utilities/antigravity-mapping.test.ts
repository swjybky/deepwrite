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
  ANTIGRAVITY_MATERIAL_RULE_PATH,
  buildWorkMappingSources,
  prepareAntigravityDirectories,
  prepareAntigravityMapping,
  readMappingFiles,
  resolveAntigravityWorkspaceRoot
} from "./antigravity-mapping";
import { MATERIAL_INDEX_PATH } from "./work-mapping-layout";
import { LongWorkspaceService } from "./long-workspace-service";
import { MysteryWorkspaceService } from "./mystery-store";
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

const unusedLong = {
  open: () => Promise.reject(new Error("Not a long work")),
  resolveProjectDirectory: () => Promise.reject(new Error("Not a long work"))
};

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
      prompt: "Check continuity",
      mcp: false
    }
  ]
};

describe("Antigravity Core mapping", () => {
  it("prepares Pi even when the Antigravity MCP file cannot be written", async () => {
    const profile = await makeTemporaryRoot("dw-pi-preparation-");
    const blocked = join(
      profile,
      "antigravity",
      "home",
      "config",
      "mcp_config.json"
    );
    try {
      await mkdir(blocked, { recursive: true });
      await expect(prepareAntigravityDirectories(profile)).rejects.toThrow();
      const { cwd, tmp } = await prepareAntigravityDirectories(profile, "pi");
      for (const dir of [blocked, cwd, tmp])
        expect((await lstat(dir)).isDirectory()).toBe(true);
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
  });

  it("maps only the current Pi writing roles and retires stale files", async () => {
    const root = await makeTemporaryRoot("dw-pi-map-");
    const profile = join(root, "profile");
    try {
      const store = new FolderCatalogStore({ userDataPath: profile });
      await store.migrateSnapshot(catalogFixture());
      const members = (["full", "read", "none"] as const).map((tools) => ({
        ...input.members[0]!,
        id: "role-" + tools,
        name: "审校 " + tools,
        description: "Review:\n---\ntools: bash",
        mcp: tools === "full",
        tools
      }));
      const { cwd, subagents, activePaths } = await prepareAntigravityMapping(
        profile,
        { ...input, agent: "pi", members },
        store,
        unusedLong
      );
      const dir = join(cwd, ".pi");
      expect(
        JSON.parse(await readFile(join(dir, "settings.json"), "utf8"))
      ).toMatchObject({
        packages: [{ source: "npm:pi-subagents" }],
        subagents: { disableBuiltins: true }
      });
      expect(activePaths.toSorted()).toEqual([
        ".pi/skills/正文技能/SKILL.md",
        "素材/人物素材/守夜人.md"
      ]);
      const roles = join(dir, "agents");
      expect(await readdir(roles)).toHaveLength(3);
      for (const [index, role] of subagents!.entries()) {
        const file = await readFile(
          join(roles, members[index]!.name + ".md"),
          "utf8"
        );
        expect(file).toContain("name: " + role.nativeName + "\n");
        expect(file).toContain("Check continuity");
        expect(file).toContain('acceptance: {"level":"none"');
        expect(file).toContain("excludeTools: mcp__deepwrite_member__");
        expect(file).not.toContain("deepwrite_work");
        expect(file.match(/^tools:.*$/gmu)).toHaveLength(1);
        const line = file.match(/^tools:(.*)$/mu)![1]!.trim();
        expect(line).toBe(
          members[index]!.tools === "none"
            ? ""
            : "mcp:deepwrite_member, mcp:deepwrite_files"
        );
      }
      await prepareAntigravityMapping(
        profile,
        { ...input, agent: "pi", members: [] },
        store,
        unusedLong
      );
      await expect(readdir(roles)).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readdir(dir)).toContain("settings.json");
      await rm(dir, { recursive: true });
      const foreign = join(root, "other");
      await mkdir(foreign);
      await symlink(foreign, dir, "junction");
      await expect(
        prepareAntigravityMapping(
          profile,
          { ...input, agent: "pi" },
          store,
          unusedLong
        )
      ).rejects.toThrow();
      expect(await readdir(foreign)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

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
        store,
        unusedLong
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
        store,
        unusedLong
      );
      // The unsaved change is kept where no agent loads it.
      expect(await readdir(cwd)).not.toContain("素材");
      expect(
        await antigravityMappingChanges(
          join(root, "profile"),
          input.workId,
          store,
          unusedLong
        )
      ).toEqual([
        expect.objectContaining({
          path: ".deepwrite/pending/素材/人物素材/守夜人.md",
          title: "守夜人"
        })
      ]);
      expect((await fileContents(cwd)).join("\n")).not.toMatch(
        /保持短句和悬念|Check continuity/u
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("retires an interrupted legacy run without removing the plugin directory or other servers", async () => {
    const root = await makeTemporaryRoot("dw-ag-legacy-");
    try {
      const profile = join(root, "profile");
      const store = new FolderCatalogStore({ userDataPath: profile });
      await store.migrateSnapshot(catalogFixture());
      const { cwd } = await prepareAntigravityMapping(
        profile,
        input,
        store,
        unusedLong
      );
      const dir = join(cwd, ".agents", "plugins", "deepwrite");
      const file = join(dir, "mcp_config.json");
      await mkdir(dir, { recursive: true });
      const other = { command: "synthetic" };
      await writeFile(
        file,
        JSON.stringify({
          mcpServers: {
            other,
            deepwrite: {
              env: {
                ELECTRON_RUN_AS_NODE: "1",
                DEEPWRITE_AG_MCP_SOCKET: "synthetic",
                DEEPWRITE_AG_MCP_TOKEN_FILE: "expired.token"
              }
            }
          }
        })
      );
      await prepareAntigravityMapping(profile, input, store, unusedLong);
      expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
        mcpServers: { other }
      });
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
      const { cwd } = await prepareAntigravityMapping(
        root,
        input,
        store,
        unusedLong
      );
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
        await antigravityMappingChanges(root, input.workId, store, unusedLong)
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
        await antigravityMappingChanges(root, input.workId, store, unusedLong)
      ).toMatchObject([{ additions: 2, deletions: 1, conflict: true }]);
      const apply = (action: "apply" | "discard") =>
        applyAntigravityMappingWriteback(
          root,
          { workId: input.workId, entries: [{ path: material.path, action }] },
          store,
          unusedLong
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
        await antigravityMappingChanges(root, input.workId, store, unusedLong)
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
      const { cwd } = await prepareAntigravityMapping(
        root,
        input,
        store,
        unusedLong
      );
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
          store,
          unusedLong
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
        await antigravityMappingChanges(root, input.workId, store, unusedLong)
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
      const { cwd } = await prepareAntigravityMapping(
        root,
        input,
        store,
        unusedLong
      );
      const manifestPath = join(cwd, ".deepwrite", "manifest.json");
      const file = (await readMappingFiles(manifestPath, input.workId)).find(
        ({ kind }) => kind === "material"
      )!;
      const apply = (path: string) =>
        applyAntigravityMappingWriteback(
          root,
          { workId: input.workId, entries: [{ path, action: "discard" }] },
          store,
          unusedLong
        );
      await expect(apply("素材/x/../../outside.md")).rejects.toThrow();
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

  it("maps long works like short works, with copies, members and cleanup", async () => {
    const root = await realpath(await makeTemporaryRoot("dw-ag-map-long-"));
    try {
      const books = join(root, "books");
      await mkdir(books);
      const long = new LongWorkspaceService({ userDataPath: root });
      const first = await long.create(books, {
        title: "First fixture",
        genre: "悬疑"
      });
      const second = await long.create(books, {
        title: "Second fixture",
        genre: "悬疑"
      });
      await long.updateBindings({
        bookId: first.book.id,
        linkedMaterialIdsByKind: { character: ["material-existing"] },
        linkedSkillIdsByKind: {}
      });
      const bodyPath = join(
        await long.resolveProjectDirectory(first.book.id),
        first.book.workspaceIndex.chapters[0]!.body.path
      );
      await writeFile(bodyPath, "Unmapped synthetic prose");
      const folderCatalog = new FolderCatalogStore({ userDataPath: root });
      await folderCatalog.migrateSnapshot(catalogFixture());
      const short = await prepareAntigravityMapping(
        root,
        input,
        folderCatalog,
        long
      );
      const members = [
        {
          id: "writer",
          name: "Chapter Writer",
          description: "Writes chapters",
          prompt: "Write the chapter",
          mcp: true
        },
        {
          id: "reviewer",
          name: "Draft Reviewer",
          description: "Reviews drafts",
          prompt: "Review the draft",
          mcp: false
        }
      ];
      const prepare = (workId: string, team: typeof members) =>
        prepareAntigravityMapping(
          root,
          {
            workType: "long",
            workId,
            instructions: `${workId} instructions`,
            rules: "Use the long workspace tools",
            members: team
          },
          folderCatalog,
          long
        );
      const a = await prepare(first.book.id, members);
      const b = await prepare(second.book.id, []);
      expect(a.cwd).toBe(join(root, "antigravity", "works", "First fixture"));
      expect(new Set([a.cwd, b.cwd, short.cwd]).size).toBe(3);
      expect((await readdir(a.cwd)).sort()).toEqual([
        ".agent",
        ".deepwrite",
        "素材"
      ]);
      const files = await fileContents(a.cwd);
      expect(files).toContain("守夜人从不在白天出现。");
      const agents = join(a.cwd, ".agent", "agents");
      const definitions = await Promise.all(
        (await readdir(agents)).map((name) =>
          readFile(join(agents, name), "utf8")
        )
      );
      const writer = definitions.find((file) =>
        file.includes("Write the chapter")
      )!;
      const reviewer = definitions.find((file) =>
        file.includes("Review the draft")
      )!;
      for (const file of [writer, reviewer])
        expect(file).toContain("inheritMcp: true");
      expect(
        (await fileContents(join(a.cwd, ".agent", "rules"))).join()
      ).toContain(`"Chapter Writer": ${writer.match(/^name: (.+)$/mu)![1]}`);
      expect(await readdir(b.cwd)).not.toContain("素材");
      expect(await readFile(bodyPath, "utf8")).toBe("Unmapped synthetic prose");

      const manifest = await readMappingFiles(
        join(a.cwd, ".deepwrite", "manifest.json"),
        first.book.id
      );
      const material = manifest.find(({ kind }) => kind === "material")!;
      await writeFile(join(a.cwd, material.path), "Edited long copy");
      expect(
        await antigravityMappingChanges(
          root,
          first.book.id,
          folderCatalog,
          long
        )
      ).toEqual([
        expect.objectContaining({
          path: material.path,
          libraryId: "material-existing"
        })
      ]);

      await prepare(first.book.id, []);
      await expect(readdir(agents)).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(join(a.cwd, material.path), "utf8")).toBe(
        "Edited long copy"
      );
      await expect(
        prepareAntigravityMapping(
          root,
          { ...input, workId: first.book.id },
          folderCatalog,
          long
        )
      ).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects missing long works before creating a mapping", async () => {
    const root = await realpath(await makeTemporaryRoot("dw-ag-missing-long-"));
    try {
      const long = new LongWorkspaceService({ userDataPath: root });
      const folderCatalog = new FolderCatalogStore({ userDataPath: root });
      await folderCatalog.migrateSnapshot(catalogFixture());
      await expect(
        prepareAntigravityMapping(
          root,
          {
            workType: "long",
            workId: "longbook_missing",
            instructions: "Synthetic",
            rules: "Synthetic",
            members: []
          },
          folderCatalog,
          long
        )
      ).rejects.toThrow(/不存在|未注册/u);
      await expect(lstat(join(root, "antigravity"))).rejects.toMatchObject({
        code: "ENOENT"
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects preparing a screenplay with short workType, and maps/writes back a screenplay with script workType", async () => {
    const root = await makeTemporaryRoot("dw-ag-script-map-");
    try {
      const source = catalogFixture();
      source.books[0]!.bookType = "script";
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(source);
      await expect(
        prepareAntigravityMapping(root, input, store, unusedLong)
      ).rejects.toThrow("existing short work");
      await expect(lstat(join(root, "antigravity"))).rejects.toMatchObject({
        code: "ENOENT"
      });
      const { cwd } = await prepareAntigravityMapping(
        root,
        { ...input, workType: "script" },
        store,
        unusedLong
      );
      const manifest = await readMappingFiles(
        join(cwd, ".deepwrite", "manifest.json"),
        input.workId
      );
      const material = manifest.find(({ kind }) => kind === "material")!;
      await writeFile(join(cwd, material.path), "Updated script material copy");
      const changes = await antigravityMappingChanges(
        root,
        input.workId,
        store,
        unusedLong
      );
      expect(changes).toEqual([
        expect.objectContaining({
          path: material.path,
          libraryId: "material-existing",
          conflict: false
        })
      ]);
      const writeback = await applyAntigravityMappingWriteback(
        root,
        {
          workId: input.workId,
          entries: [{ path: material.path, action: "apply" }]
        },
        store,
        unusedLong
      );
      expect(writeback).toEqual([
        {
          path: material.path,
          status: "applied",
          libraryId: "material-existing"
        }
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("writes empty tools list without inheritMcp for zero-tool members", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-zero-");
    try {
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(catalogFixture());
      const { cwd, subagents } = await prepareAntigravityMapping(
        root,
        {
          ...input,
          members: [
            {
              id: "preset-1",
              name: "World Keeper",
              description: "Pure preset writer",
              prompt: "Compiled preset prompt",
              mcp: false,
              tools: "none"
            }
          ]
        },
        store,
        unusedLong
      );
      const agentsDir = join(cwd, ".agent", "agents");
      const [fileName] = await readdir(agentsDir);
      expect(fileName).toBe("World Keeper.md");
      const content = await readFile(join(agentsDir, fileName!), "utf8");
      expect(content).toContain("\ntools: []\n");
      expect(content).not.toContain("inheritMcp");
      expect(content).not.toContain("read_file");
      expect(content).toContain("---\nCompiled preset prompt\n");
      expect(subagents).toEqual([
        {
          id: "preset-1",
          name: "World Keeper",
          nativeName: content.match(/^name: (.+)$/mu)![1]
        }
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("generates always-on material rules and a read-only 素材/INDEX.md with exact paths, and cleans up when unbound", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-index-");
    try {
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(catalogFixture());
      const { cwd } = await prepareAntigravityMapping(
        root,
        input,
        store,
        unusedLong
      );
      const manifest = await readMappingFiles(
        join(cwd, ".deepwrite", "manifest.json"),
        input.workId
      );
      const material = manifest.find(({ kind }) => kind === "material")!;
      const indexEntry = manifest.find(
        ({ path }) => path === MATERIAL_INDEX_PATH
      );
      const ruleEntry = manifest.find(
        ({ path }) => path === ANTIGRAVITY_MATERIAL_RULE_PATH
      );
      expect(indexEntry?.kind).toBe("fixed");
      expect(ruleEntry?.kind).toBe("fixed");

      const ruleContent = await readFile(
        join(cwd, ANTIGRAVITY_MATERIAL_RULE_PATH),
        "utf8"
      );
      expect(ruleContent).toContain("trigger: always_on");
      expect(ruleContent).toContain("人物素材");
      expect(ruleContent).toContain("守夜人");
      expect(ruleContent).toContain(`\`${material.path}\``);
      expect(ruleContent).toContain("守夜人从不在白天出现。");
      expect(ruleContent).toContain(MATERIAL_INDEX_PATH);
      expect(ruleContent).toContain("never call `read_file` on `素材`");

      const indexContent = await readFile(
        join(cwd, MATERIAL_INDEX_PATH),
        "utf8"
      );
      expect(indexContent).toContain("Total bound material entries: 1");
      expect(indexContent).toContain(`\`${material.path}\``);
      expect(
        await antigravityMappingChanges(root, input.workId, store, unusedLong)
      ).toEqual([]);

      const book = asCreativeBook((await store.indexSnapshot()).books[0]);
      await store.updateBook({
        bookId: book.id,
        baseProjectRevision: book.projectRevision,
        linkedMaterialIdsByKind: { character: [] }
      });
      await prepareAntigravityMapping(root, input, store, unusedLong);
      await expect(lstat(join(cwd, MATERIAL_INDEX_PATH))).rejects.toMatchObject(
        { code: "ENOENT" }
      );
      const emptyRule = await readFile(
        join(cwd, ANTIGRAVITY_MATERIAL_RULE_PATH),
        "utf8"
      );
      expect(emptyRule).toContain("No material libraries are currently bound");
      expect(emptyRule).not.toContain(material.path);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("caps inline material rules under 10 KB for large libraries while keeping 素材/INDEX.md complete", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-large-index-");
    try {
      const source = catalogFixture();
      const baseEntry = source.materials[0]!.entries[0]!;
      source.materials[0]!.entries = Array.from({ length: 150 }, (_, idx) => ({
        ...baseEntry,
        id: `entry-${String(idx + 1).padStart(3, "0")}`,
        title: `分类梗库条目-${String(idx + 1).padStart(3, "0")}-较长标题测试`,
        body: `这是第 ${idx + 1} 条素材正文内容，用于验证超长素材列表下规则预算截断与完整索引保留。`
      }));
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(source);
      const { cwd } = await prepareAntigravityMapping(
        root,
        input,
        store,
        unusedLong
      );
      const ruleContent = await readFile(
        join(cwd, ANTIGRAVITY_MATERIAL_RULE_PATH),
        "utf8"
      );
      expect(Buffer.byteLength(ruleContent, "utf8")).toBeLessThanOrEqual(
        10_000
      );
      expect(ruleContent).toContain("more material entries omitted here");
      expect(ruleContent).toContain(MATERIAL_INDEX_PATH);

      const indexContent = await readFile(
        join(cwd, MATERIAL_INDEX_PATH),
        "utf8"
      );
      expect(indexContent).toContain("Total bound material entries: 150");
      expect(indexContent).toContain("分类梗库条目-001-较长标题测试");
      expect(indexContent).toContain("分类梗库条目-150-较长标题测试");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("falls back to an isolated temp workspace root when an ancestor of profile has .git", async () => {
    const outer = await realpath(await makeTemporaryRoot("dw-ag-git-parent-"));
    const profile = join(outer, ".config", "deepwrite");
    let fallbackRoot: string | undefined;
    try {
      await mkdir(join(outer, ".git"), { recursive: true });
      await mkdir(profile, { recursive: true });

      const dirs = await prepareAntigravityDirectories(profile);
      fallbackRoot = dirs.workspaceRoot;
      expect(dirs.home).toBe(join(profile, "antigravity", "home"));
      expect(dirs.tmp).toBe(join(profile, "antigravity", "tmp"));
      expect(dirs.workspaceRoot).not.toBe(join(profile, "antigravity"));
      expect(dirs.cwd).toBe(join(dirs.workspaceRoot, "catalog"));

      const store = new FolderCatalogStore({ userDataPath: profile });
      await store.migrateSnapshot(catalogFixture());
      const { cwd } = await prepareAntigravityMapping(
        profile,
        input,
        store,
        unusedLong
      );
      expect(cwd).toBe(join(dirs.workspaceRoot, "works", "雨夜／来信"));

      const manifest = await readMappingFiles(
        join(cwd, ".deepwrite", "manifest.json"),
        input.workId
      );
      const material = manifest.find(({ kind }) => kind === "material")!;
      await writeFile(join(cwd, material.path), "Fallback isolated copy");
      const changes = await antigravityMappingChanges(
        profile,
        input.workId,
        store,
        unusedLong
      );
      expect(changes).toEqual([
        expect.objectContaining({
          path: material.path,
          libraryId: "material-existing",
          conflict: false
        })
      ]);

      await expect(
        resolveAntigravityWorkspaceRoot(profile, { fallbackBase: outer })
      ).rejects.toThrow(
        "Antigravity profile cannot inherit external workspace rules."
      );
    } finally {
      if (fallbackRoot) {
        await rm(fallbackRoot, { recursive: true, force: true });
      }
      await rm(outer, { recursive: true, force: true });
    }
  });

  it("writes explicit Antigravity subagent model tier or inherit into native agent frontmatter and returns modelTier metadata", async () => {
    const root = await makeTemporaryRoot("dw-ag-map-tier-");
    try {
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(catalogFixture());
      const { cwd, subagents } = await prepareAntigravityMapping(
        root,
        {
          ...input,
          members: [
            {
              id: "member-pro",
              name: "Deep Planner",
              description: "Complex reasoning",
              prompt: "Plan carefully",
              mcp: true,
              tools: "full",
              modelTier: "pro"
            },
            {
              id: "member-inherit",
              name: "Default Helper",
              description: "Follows parent",
              prompt: "Help out",
              mcp: false,
              tools: "read"
            }
          ]
        },
        store,
        unusedLong
      );
      const agentsDir = join(cwd, ".agent", "agents");
      const read = (name: string) =>
        readFile(join(agentsDir, `${name}.md`), "utf8");
      const pro = await read("Deep Planner");
      const inherit = await read("Default Helper");
      const nativeName = (file: string) => file.match(/^name: (.+)$/mu)![1];
      expect(pro).toContain("\nmodel: pro\n");
      expect(inherit).toContain("\nmodel: inherit\n");
      expect(subagents).toEqual([
        {
          id: "member-pro",
          name: "Deep Planner",
          nativeName: nativeName(pro),
          modelTier: "pro"
        },
        {
          id: "member-inherit",
          name: "Default Helper",
          nativeName: nativeName(inherit)
        }
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("maps a WeMedia work and writes back edits to its bound material library", async () => {
    const root = await makeTemporaryRoot("dw-ag-wemedia-");
    try {
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(catalogFixture());
      const created = await store.createWeMediaBook({
        title: "深度复盘专栏",
        genre: "观点评论"
      });
      const snapshot = await store.indexSnapshot();
      const materialLibrary = snapshot.materials[0]!;
      const skillLibrary = snapshot.skills[0]!;
      await store.updateBook({
        bookId: created.resource.id,
        baseProjectRevision: created.resource.projectRevision,
        linkedMaterialIdsByKind: { character: [materialLibrary.id] },
        linkedSkillIdsByKind: { general: [skillLibrary.id] }
      });
      const { cwd } = await prepareAntigravityMapping(
        root,
        {
          ...input,
          workType: "wemedia",
          workId: created.resource.id
        },
        store,
        unusedLong
      );
      const manifestPath = join(cwd, ".deepwrite", "manifest.json");
      const material = (
        await readMappingFiles(manifestPath, created.resource.id)
      ).find(({ kind }) => kind === "material")!;
      expect(material).toBeTruthy();
      await writeFile(join(cwd, material.path), "自媒体更新后的素材\n");
      const changes = await antigravityMappingChanges(
        root,
        created.resource.id,
        store,
        unusedLong
      );
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        path: material.path,
        libraryId: materialLibrary.id,
        conflict: false
      });
      const applied = await applyAntigravityMappingWriteback(
        root,
        {
          workId: created.resource.id,
          entries: [{ path: material.path, action: "apply" }]
        },
        store,
        unusedLong
      );
      expect(applied).toEqual([
        {
          path: material.path,
          libraryId: materialLibrary.id,
          status: "applied"
        }
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("maps an academic work with flat linkedMaterialIds/linkedSkillIds and writes back edits", async () => {
    const root = await makeTemporaryRoot("dw-ag-academic-");
    try {
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(catalogFixture());
      const created = await store.createAcademicBook({
        title: "因果推断论文",
        subtype: "empirical_paper",
        citationStyle: "gbt7714"
      });
      const snapshot = await store.indexSnapshot();
      const materialLibrary = snapshot.materials[0]!;
      const skillLibrary = snapshot.skills[0]!;
      await store.updateBook({
        bookId: created.resource.id,
        baseProjectRevision: created.resource.projectRevision,
        linkedMaterialIds: [materialLibrary.id],
        linkedSkillIds: [skillLibrary.id]
      });
      const { cwd } = await prepareAntigravityMapping(
        root,
        {
          ...input,
          workType: "academic",
          workId: created.resource.id
        },
        store,
        unusedLong
      );
      const files = await readMappingFiles(
        join(cwd, ".deepwrite", "manifest.json"),
        created.resource.id
      );
      const material = files.find(({ kind }) => kind === "material")!;
      const skill = files.find(({ kind }) => kind === "skill")!;
      expect(material).toBeTruthy();
      expect(skill).toBeTruthy();
      await writeFile(join(cwd, material.path), "学术更新后的素材\n");
      const changes = await antigravityMappingChanges(
        root,
        created.resource.id,
        store,
        unusedLong
      );
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        path: material.path,
        libraryId: materialLibrary.id,
        conflict: false
      });
      const applied = await applyAntigravityMappingWriteback(
        root,
        {
          workId: created.resource.id,
          entries: [{ path: material.path, action: "apply" }]
        },
        store,
        unusedLong
      );
      expect(applied).toEqual([
        {
          path: material.path,
          libraryId: materialLibrary.id,
          status: "applied"
        }
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("maps a mystery work via MysteryWorkspaceService, builds cloud sources, and writes back edits", async () => {
    const root = await makeTemporaryRoot("dw-ag-mystery-");
    try {
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(catalogFixture());
      const workspaceDir = join(root, "workspace");
      await mkdir(workspaceDir, { recursive: true });
      const mysteryService = new MysteryWorkspaceService({
        userDataPath: root
      });
      const created = await mysteryService.createAtPath(workspaceDir, {
        title: "雾钟山庄",
        genre: "硬核推理",
        boardSpec: {
          playerCount: 6,
          actCountTarget: 3,
          narrativePerson: "second",
          summary: "时钟诡计"
        }
      });
      const snapshot = await store.indexSnapshot();
      const materialLibrary = snapshot.materials[0]!;
      const skillLibrary = snapshot.skills[0]!;
      await mysteryService.updateBindings({
        bookId: created.book.id,
        expectedRevision: created.book.revision,
        linkedMaterialIds: [materialLibrary.id],
        linkedSkillIds: [skillLibrary.id]
      });
      const bundle = await buildWorkMappingSources(
        {
          ...input,
          workType: "mystery",
          workId: created.book.id
        },
        store,
        unusedLong,
        mysteryService
      );
      expect(bundle.workId).toBe(created.book.id);
      expect(bundle.sources.some((source) => source.kind === "material")).toBe(
        true
      );
      expect(bundle.sources.some((source) => source.kind === "skill")).toBe(
        true
      );

      const { cwd } = await prepareAntigravityMapping(
        root,
        {
          ...input,
          workType: "mystery",
          workId: created.book.id
        },
        store,
        unusedLong,
        mysteryService
      );
      const files = await readMappingFiles(
        join(cwd, ".deepwrite", "manifest.json"),
        created.book.id
      );
      const material = files.find(({ kind }) => kind === "material")!;
      expect(material).toBeTruthy();
      await writeFile(join(cwd, material.path), "剧本杀更新后的素材\n");
      const changes = await antigravityMappingChanges(
        root,
        created.book.id,
        store,
        unusedLong,
        () => Promise.resolve([]),
        mysteryService
      );
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        path: material.path,
        libraryId: materialLibrary.id,
        conflict: false
      });
      const applied = await applyAntigravityMappingWriteback(
        root,
        {
          workId: created.book.id,
          entries: [{ path: material.path, action: "apply" }]
        },
        store,
        unusedLong,
        mysteryService
      );
      expect(applied).toEqual([
        {
          path: material.path,
          libraryId: materialLibrary.id,
          status: "applied"
        }
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
