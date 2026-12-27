import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  OfficialAgentCoreWritebackResultSchema,
  OfficialAgentMappingBundleSchema
} from "@deepwrite/contracts";
import { buildWorkMappingSources } from "./antigravity-mapping";
import { createOfficialAgentWritebackStore } from "./official-agent-writeback";
import {
  catalogFixture,
  FolderCatalogStore,
  join,
  makeTemporaryRoot,
  rm
} from "./folder-catalog-store.test-support";

const sha256 = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");

const unusedLong = {
  open: () => Promise.reject(new Error("Not a long work"))
};

const baseInput = {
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
    },
    {
      id: "member-2",
      name: "Draft Writer",
      description: "Write scenes",
      prompt: "Write with tension",
      mcp: true
    }
  ]
};

describe("Official Agent Core mapping & writeback", () => {
  it("builds deterministic in-memory mapping sources for fixed files, materials, and skills with treeHash", async () => {
    const root = await makeTemporaryRoot("dw-oa-map-");
    try {
      const store = new FolderCatalogStore({
        userDataPath: join(root, "profile")
      });
      await store.migrateSnapshot(catalogFixture());

      const first = await buildWorkMappingSources(baseInput, store, unusedLong);
      const second = await buildWorkMappingSources(
        baseInput,
        store,
        unusedLong
      );

      expect(OfficialAgentMappingBundleSchema.parse(first)).toEqual(first);
      expect(first).toEqual(second);
      expect(first.workId).toBe(baseInput.workId);

      // Lexicographically sorted paths
      const paths = first.sources.map((s) => s.path);
      const expectedSorted = [...paths].sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0
      );
      expect(paths).toEqual(expectedSorted);

      // Includes fixed files, bound material, bound skill; excludes draft prose
      const kinds = new Set(first.sources.map((s) => s.kind));
      expect(kinds).toEqual(new Set(["fixed", "material", "skill"]));
      expect(paths).toContain(".agent/rules/role.md");
      expect(paths).toContain(".agent/rules/deepwrite.md");
      expect(paths).toContain(".agent/rules/materials.md");
      expect(paths).toContain("素材/INDEX.md");
      expect(paths.filter((p) => p.startsWith(".agent/agents/")).length).toBe(
        2
      );
      // Nothing may still name the folders of the older bundle.
      expect(
        first.sources.filter(({ path, content }) =>
          /AGENTS\.md|\.agents\/|materials\//u.test(`${path}\n${content}`)
        )
      ).toEqual([]);
      expect(
        first.sources.some((s) => s.content.includes("门外一直在下雨"))
      ).toBe(false);

      const material = first.sources.find((s) => s.kind === "material")!;
      expect(material.content).toBe("守夜人从不在白天出现。");
      expect(material.sha256).toBe(sha256(material.content));
      expect(material.size).toBe(Buffer.byteLength(material.content, "utf8"));
      expect(material.libraryId).toBe("material-existing");
      expect(material.entryId).toBe("material-entry");
      expect(material.libraryTitle).toBe("人物素材");
      expect(material.title).toBe("守夜人");
      expect(material.baseRevision).toMatch(/^v1:/u);

      const skill = first.sources.find((s) => s.kind === "skill")!;
      expect(skill.path).toMatch(/^\.agent\/skills\/[^/]+\/SKILL\.md$/u);
      expect(skill.content).toContain("保持短句和悬念。");
      expect(skill.sha256).toBe(sha256(skill.content));
      expect(skill.size).toBe(Buffer.byteLength(skill.content, "utf8"));

      // Deterministic treeHash formula
      const expectedTreeHash = sha256(
        first.sources.map((s) => `${s.path}\0${s.sha256}`).join("\n")
      );
      expect(first.treeHash).toBe(expectedTreeHash);

      // Modifying instructions changes treeHash
      const modified = await buildWorkMappingSources(
        { ...baseInput, instructions: "Updated prompt" },
        store,
        unusedLong
      );
      expect(modified.treeHash).not.toBe(first.treeHash);

      // Antigravity cuts a rule file at about 24 KB without saying so.
      const long = await buildWorkMappingSources(
        { ...baseInput, instructions: "长篇设定。\n".repeat(4_000) },
        store,
        unusedLong
      );
      const roles = long.sources.filter(({ path }) =>
        path.startsWith(".agent/rules/role")
      );
      expect(roles.length).toBeGreaterThan(1);
      expect(Math.max(...roles.map(({ size }) => size))).toBeLessThan(24_000);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reports line counts, conflict, readOnly, and sharedWorks in listChanges", async () => {
    const root = await makeTemporaryRoot("dw-oa-changes-");
    try {
      const fixture = catalogFixture();
      fixture.books.push({
        ...fixture.books[0]!,
        id: "book-other",
        title: "另一本短篇"
      });
      fixture.materials[0]!.entries[0]!.body = "first\nsecond\nthird\n";
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(fixture);

      const bundle = await buildWorkMappingSources(
        baseInput,
        store,
        unusedLong
      );
      const writeback = createOfficialAgentWritebackStore();
      writeback.recordSources(bundle.workId, bundle.sources);

      const material = bundle.sources.find((s) => s.kind === "material")!;
      const fixedRules = bundle.sources.find((s) => s.kind === "fixed")!;
      const edited = "first\nreplace\nthird\nfourth\n";

      writeback.recordDirtyFiles(bundle.workId, [
        {
          path: material.path,
          baseSha256: material.sha256,
          newSha256: sha256(edited),
          content: edited
        },
        {
          // Fixed files must be ignored by writeback tracking
          path: fixedRules.path,
          baseSha256: fixedRules.sha256,
          newSha256: sha256("modified rules"),
          content: "modified rules"
        }
      ]);

      const changes = await writeback.listChanges(
        bundle.workId,
        store,
        async () => [
          {
            id: "longbook_shared",
            title: "共享长篇",
            genre: "悬疑",
            status: "editing",
            chapterCount: 1,
            updatedAt: "2026-07-19T01:02:03.000Z",
            linkedMaterialIds: ["material-existing"],
            linkedSkillIds: []
          } as unknown as Awaited<
            ReturnType<NonNullable<Parameters<typeof writeback.listChanges>[2]>>
          >[number]
        ]
      );

      expect(changes).toEqual([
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
          sharedWorks: ["另一本短篇", "共享长篇"]
        }
      ]);

      // Local edit creates conflict, and refreshing sources preserves pending dirty file baseline
      const docRef = {
        target: "document" as const,
        projectId: material.libraryId!,
        documentId: material.entryId!
      };
      const beforeDoc = await store.readDocument(docRef);
      await store.saveLibraryEntry({
        domain: "material",
        libraryId: material.libraryId!,
        entryId: material.entryId!,
        baseProjectRevision: beforeDoc.projectRevision,
        baseRevision: beforeDoc.revision,
        content: "local edit\n"
      });

      const refreshedBundle = await buildWorkMappingSources(
        baseInput,
        store,
        unusedLong
      );
      writeback.recordSources(refreshedBundle.workId, refreshedBundle.sources);

      const conflictedChanges = await writeback.listChanges(
        bundle.workId,
        store
      );
      expect(conflictedChanges).toMatchObject([
        {
          path: material.path,
          additions: 2,
          deletions: 1,
          conflict: true,
          readOnly: false
        }
      ]);

      // Builtin library reports readOnly: true
      const builtinCatalog = {
        indexSnapshot: async () => {
          const snapshot = await store.indexSnapshot();
          return {
            ...snapshot,
            materials: snapshot.materials.map((lib) =>
              lib.id === "material-existing" ? { ...lib, isBuiltin: true } : lib
            )
          };
        },
        readDocument: store.readDocument.bind(store)
      };
      const readOnlyChanges = await writeback.listChanges(
        bundle.workId,
        builtinCatalog
      );
      expect(readOnlyChanges).toMatchObject([
        { path: material.path, readOnly: true, conflict: true }
      ]);

      // Empty dirtyFiles clears pending changes
      writeback.recordDirtyFiles(bundle.workId, []);
      expect(await writeback.listChanges(bundle.workId, store)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("retains both versions when a fresh mapping and a cloud edit have different base hashes", async () => {
    const root = await makeTemporaryRoot("dw-oa-fork-");
    try {
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(catalogFixture());
      const { sources, workId } = await buildWorkMappingSources(
        baseInput,
        store,
        unusedLong
      );
      const material = sources.find((source) => source.kind === "material")!;
      const writeback = createOfficialAgentWritebackStore();
      writeback.recordSources(workId, sources);
      const dirty = {
        path: material.path,
        baseSha256: sha256("previous shared version"),
        newSha256: sha256("cloud edit"),
        content: "cloud edit"
      };
      writeback.recordDirtyFiles(workId, [dirty]);

      expect(await writeback.listChanges(workId, store)).toMatchObject([
        { path: material.path, conflict: true }
      ]);
      expect(
        await writeback.applyWriteback(
          {
            workId,
            entries: [{ path: material.path, action: "apply" }]
          },
          store
        )
      ).toEqual({
        results: [{ path: material.path, status: "conflict" }],
        ackEntries: [],
        discardPaths: []
      });
      expect(
        (
          await store.readDocument({
            target: "document",
            projectId: material.libraryId!,
            documentId: material.entryId!
          })
        ).content
      ).toBe(material.content);
      expect(await writeback.listChanges(workId, store)).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("applies material and skill writebacks with ackEntries, preserves skill frontmatter, and handles conflict/read_only/discard", async () => {
    const root = await makeTemporaryRoot("dw-oa-apply-");
    try {
      const fixture = catalogFixture();
      fixture.skills[0]!.entries[0]!.body =
        "---\nname: DeepWrite name\ndescription: help\ncustom: keep\n---\nBefore\n";
      const store = new FolderCatalogStore({ userDataPath: root });
      await store.migrateSnapshot(fixture);

      const bundle = await buildWorkMappingSources(
        baseInput,
        store,
        unusedLong
      );
      const writeback = createOfficialAgentWritebackStore();
      writeback.recordSources(bundle.workId, bundle.sources);

      const material = bundle.sources.find((s) => s.kind === "material")!;
      const skill = bundle.sources.find((s) => s.kind === "skill")!;
      const editedMaterial = "New cloud material\n";
      const editedSkill = skill.content
        .replace('"help"', '"new help"')
        .replace("Before", "After");

      writeback.recordDirtyFiles(bundle.workId, [
        {
          path: material.path,
          baseSha256: material.sha256,
          newSha256: sha256(editedMaterial),
          content: editedMaterial
        },
        {
          path: skill.path,
          baseSha256: skill.sha256,
          newSha256: sha256(editedSkill),
          content: editedSkill
        }
      ]);

      // Reject read_only before writing
      const builtinCatalog = {
        indexSnapshot: async () => {
          const snapshot = await store.indexSnapshot();
          return {
            ...snapshot,
            materials: snapshot.materials.map((lib) =>
              lib.id === "material-existing" ? { ...lib, isBuiltin: true } : lib
            )
          };
        },
        readDocument: store.readDocument.bind(store),
        saveLibraryEntry: store.saveLibraryEntry.bind(store)
      };
      const readOnlyResult = await writeback.applyWriteback(
        {
          workId: bundle.workId,
          entries: [{ path: material.path, action: "apply" }]
        },
        builtinCatalog
      );
      expect(readOnlyResult).toEqual({
        results: [{ path: material.path, status: "read_only" }],
        ackEntries: [],
        discardPaths: []
      });

      // Apply both material and skill cleanly
      const applied = await writeback.applyWriteback(
        {
          workId: bundle.workId,
          entries: [
            { path: material.path, action: "apply" },
            { path: skill.path, action: "apply" }
          ]
        },
        store
      );
      expect(OfficialAgentCoreWritebackResultSchema.parse(applied)).toEqual(
        applied
      );
      expect(applied).toEqual({
        results: [
          {
            path: material.path,
            status: "applied",
            libraryId: "material-existing"
          },
          { path: skill.path, status: "applied", libraryId: "skill-existing" }
        ],
        ackEntries: [
          { path: material.path, sha256: sha256(editedMaterial) },
          { path: skill.path, sha256: sha256(editedSkill) }
        ],
        discardPaths: []
      });

      const savedMaterial = await store.readDocument({
        target: "document",
        projectId: material.libraryId!,
        documentId: material.entryId!
      });
      const savedSkill = await store.readDocument({
        target: "document",
        projectId: skill.libraryId!,
        documentId: skill.entryId!
      });
      expect(savedMaterial.content).toBe(editedMaterial);
      expect(savedSkill.content).toBe(
        "---\nname: DeepWrite name\ndescription: new help\ncustom: keep\n---\nAfter\n"
      );
      expect(await writeback.listChanges(bundle.workId, store)).toEqual([]);

      // Simulate a new cloud dirty edit + concurrent local edit -> conflict rejects write
      const cloudEdit2 = "Cloud second edit\n";
      const localEdit2 = "Local competing edit\n";
      writeback.recordDirtyFiles(bundle.workId, [
        {
          path: material.path,
          baseSha256: sha256(editedMaterial),
          newSha256: sha256(cloudEdit2),
          content: cloudEdit2
        }
      ]);
      await store.saveLibraryEntry({
        domain: "material",
        libraryId: material.libraryId!,
        entryId: material.entryId!,
        baseProjectRevision: savedMaterial.projectRevision,
        baseRevision: savedMaterial.revision,
        content: localEdit2
      });

      const conflictResult = await writeback.applyWriteback(
        {
          workId: bundle.workId,
          entries: [{ path: material.path, action: "apply" }]
        },
        store
      );
      expect(conflictResult).toEqual({
        results: [{ path: material.path, status: "conflict" }],
        ackEntries: [],
        discardPaths: []
      });
      expect(
        (
          await store.readDocument({
            target: "document",
            projectId: material.libraryId!,
            documentId: material.entryId!
          })
        ).content
      ).toBe(localEdit2);

      // Discard removes dirty file and returns discardPaths
      const discardResult = await writeback.applyWriteback(
        {
          workId: bundle.workId,
          entries: [{ path: material.path, action: "discard" }]
        },
        store
      );
      expect(discardResult).toEqual({
        results: [{ path: material.path, status: "discarded" }],
        ackEntries: [],
        discardPaths: [material.path]
      });
      expect(await writeback.listChanges(bundle.workId, store)).toEqual([]);

      // Subsequent call on already-cleared path reports unchanged
      const unchangedResult = await writeback.applyWriteback(
        {
          workId: bundle.workId,
          entries: [{ path: material.path, action: "discard" }]
        },
        store
      );
      expect(unchangedResult).toEqual({
        results: [{ path: material.path, status: "unchanged" }],
        ackEntries: [],
        discardPaths: []
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
