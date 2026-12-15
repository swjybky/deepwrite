import {
  createDefaultGeneralSettings,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import {
  ExternalUpdateWorkBindingsInputSchema,
  ExternalUpdateWorkContextInputSchema,
  ExternalWorkBindingsSchema,
  ExternalWorkContextSchema
} from "@deepwrite/contracts/external-control";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vitest";
import { AgentTeamBindingConflictError } from "../../main/agent-team-config-error";
import { AgentTeamConfigStore } from "../../main/agent-team-config-store";
import {
  FolderCatalogConflictError,
  FolderCatalogStore
} from "../../utilities/folder-catalog-store";
import { LongDocumentConflictError } from "../../utilities/long-project-store/types";
import { LongWorkspaceService } from "../../utilities/long-workspace-service";
import {
  MysteryDocumentConflictError,
  MysteryWorkspaceService
} from "../../utilities/mystery-store";
import {
  callExternalControlTool,
  type ExternalControlAppState
} from "./tool-routes";
import { createTrashStore } from "./trash-store";

it("requires revisions and exactly one settings service per binding update", () => {
  const input = { workId: "book-example", baseRevision: "r1" };
  expect(
    ExternalUpdateWorkContextInputSchema.safeParse({ ...input, content: "" })
      .success
  ).toBe(true);
  expect(
    ExternalUpdateWorkContextInputSchema.safeParse({
      workId: input.workId,
      content: ""
    }).success
  ).toBe(false);
  for (const patch of [
    {},
    { teamIds: ["a", "a"] },
    { linkedMaterialLibraryIds: ["a", "a"] },
    { teamIds: [], linkedMaterialLibraryIds: [] },
    { force: true, teamIds: [] }
  ]) {
    expect(
      ExternalUpdateWorkBindingsInputSchema.safeParse({ ...input, ...patch })
        .success
    ).toBe(false);
  }
  expect(
    ExternalUpdateWorkBindingsInputSchema.safeParse({
      ...input,
      linkedMaterialLibraryIds: [],
      linkedSkillLibraryIds: []
    }).success
  ).toBe(true);
});

describe("external book settings with real persistence", () => {
  const kinds = [
    "short",
    "script",
    "long",
    "wemedia",
    "academic",
    "mystery"
  ] as const;
  const books = {} as Record<(typeof kinds)[number], string>;
  let root: string;
  let catalog: FolderCatalogStore;
  let long: LongWorkspaceService;
  let mystery: MysteryWorkspaceService;
  let teams: AgentTeamConfigStore;
  let state: ExternalControlAppState;
  let trash: ReturnType<typeof createTrashStore>;
  let materialId: string;
  let skillId: string;
  let activeRuns = 0;
  let beforeWrite: ((command: CommandEnvelope) => Promise<void>) | undefined;
  const broadcast = vi.fn();
  const call = (name: string, args: Record<string, unknown>) =>
    callExternalControlTool(state, name, args, {
      trash,
      client: { name: "settings-test" }
    });
  const context = async (workId: string) =>
    ExternalWorkContextSchema.parse(await call("get_work_context", { workId }));
  const bindings = async (workId: string) =>
    ExternalWorkBindingsSchema.parse(
      await call("get_work_bindings", { workId })
    );
  const updateBindings = async (
    workId: string,
    patch: Record<string, unknown>
  ) =>
    ExternalWorkBindingsSchema.parse(
      await call("update_work_bindings", {
        workId,
        baseRevision: (await bindings(workId)).revision,
        ...patch
      })
    );

  async function execute(command: CommandEnvelope): Promise<unknown> {
    switch (command.type) {
      case "catalog.index":
        return catalog.indexSnapshot();
      case "catalog.readWritingContext":
        return catalog.readWritingContext(command.payload);
      case "catalog.writeWritingContext":
        return catalog.writeWritingContext(command.payload);
      case "catalog.updateBook":
        return catalog.updateBook(command.payload);
      case "long.list":
        return long.list();
      case "long.getWorkspaceIndex":
        return long.getWorkspaceIndex(command.payload);
      case "long.readAgentsMd":
        return long.readAgentsMd(command.payload);
      case "long.writeAgentsMd":
        return long.writeAgentsMd(command.payload);
      case "long.updateBindings":
        return long.updateBindings(command.payload);
      case "mystery.list":
        return mystery.list();
      case "mystery.readAgentsMd":
        return mystery.readAgentsMd(command.payload);
      case "mystery.writeAgentsMd":
        return mystery.writeAgentsMd(command.payload);
      case "mystery.updateBindings":
        return mystery.updateBindings(command.payload);
      case "agentTeams.setBookBinding":
        return teams.setBookBinding(command.payload);
      default:
        throw new Error(`Unexpected command ${command.type}`);
    }
  }

  async function route(command: CommandEnvelope): Promise<CommandResult> {
    try {
      return {
        status: "accepted",
        requestId: command.id,
        payload: await execute(command)
      };
    } catch (error: unknown) {
      return {
        status: "rejected",
        requestId: command.id,
        error: {
          code:
            error instanceof FolderCatalogConflictError
              ? "catalog.conflict"
              : error instanceof LongDocumentConflictError
                ? "long.document_conflict"
                : error instanceof MysteryDocumentConflictError
                  ? "mystery.conflict"
                  : error instanceof AgentTeamBindingConflictError
                    ? "agent_teams.conflict"
                    : "core.failed",
          message: error instanceof Error ? error.message : "failed"
        }
      };
    }
  }

  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "dw-settings-")));
    const userDataPath = join(root, "user-data");
    const parent = join(root, "projects");
    catalog = new FolderCatalogStore({ userDataPath });
    long = new LongWorkspaceService({ userDataPath });
    mystery = new MysteryWorkspaceService({ userDataPath });
    teams = new AgentTeamConfigStore(userDataPath);
    trash = createTrashStore({ directory: () => join(root, "trash") });
    state = {
      appVersion: "1.0.0",
      platform: "darwin",
      rendererReady: () => true,
      generalSettings: createDefaultGeneralSettings,
      dataDirectory: () => root,
      activeRunCount: () => activeRuns,
      core: route,
      command: async (command) => {
        await beforeWrite?.(command);
        return route(command);
      },
      broadcastChange: broadcast,
      windowRequest: async () => ({ dirty: false }),
      agentTeams: () => teams.list()
    };
    books.short = (
      await catalog.createShortBook(
        { title: "Settings short", genre: "悬疑" },
        parent
      )
    ).resource.id;
    books.script = (
      await catalog.createScriptBook(
        { title: "Settings script", genre: "悬疑" },
        parent
      )
    ).resource.id;
    books.long = (
      await long.create(parent, { title: "Settings long", genre: "悬疑" })
    ).book.id;
    books.wemedia = (
      await catalog.createWeMediaBook(
        { title: "Settings wemedia", genre: "行业分析" },
        parent
      )
    ).resource.id;
    books.academic = (
      await catalog.createAcademicBook(
        {
          title: "Settings academic",
          subtype: "empirical_paper",
          citationStyle: "gbt7714"
        },
        parent
      )
    ).resource.id;
    books.mystery = (
      await mystery.createAtPath(parent, {
        title: "Settings mystery",
        genre: "硬核推理"
      })
    ).book.id;
    materialId = (
      await catalog.createLibrary({
        domain: "material",
        name: "Setting material",
        materialKind: "character",
        libraryType: "long",
        parentDirectory: parent
      })
    ).resource.id;
    skillId = (
      await catalog.createLibrary({
        domain: "skill",
        name: "Setting skill",
        skillKind: "style",
        parentDirectory: parent
      })
    ).resource.id;
  });

  afterAll(async () => {
    if (root)
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100
      });
  });
  beforeEach(() => {
    activeRuns = 0;
    beforeWrite = undefined;
    broadcast.mockClear();
  });

  it.each(kinds)(
    "reads, writes, persists, and rejects stale context for %s",
    async (type) => {
      const workId = books[type];
      const original = await context(workId);
      expect(original.type).toBe(type);
      const content = `# Context\n${type} ✨`;
      const updated = ExternalWorkContextSchema.parse(
        await call("update_work_context", {
          workId,
          content,
          baseRevision: original.revision
        })
      );
      expect(updated.content).toBe(content);
      expect(updated.truncated).toBe(false);
      expect(updated.revision).not.toBe(original.revision);
      expect(await context(workId)).toEqual(updated);
      if (
        type === "wemedia" ||
        type === "short" ||
        type === "script" ||
        type === "academic"
      ) {
        expect(
          await readFile(
            join(await catalog.projectDirectory(workId), "AGENTS.md"),
            "utf8"
          )
        ).toBe(content);
      } else if (type === "long") {
        expect(
          await readFile(
            join(await long.resolveProjectDirectory(workId), "AGENTS.md"),
            "utf8"
          )
        ).toBe(content);
      }
      await expect(
        call("update_work_context", {
          workId,
          content: "old",
          baseRevision: original.revision
        })
      ).rejects.toMatchObject({ code: "external.stale_revision" });
      expect(await context(workId)).toEqual(updated);
      expect(broadcast).toHaveBeenCalledWith({
        domain: "work",
        resourceId: workId
      });
    }
  );

  it.each(["short", "long"] as const)(
    "rejects a %s context changed between validation and persistence",
    async (type) => {
      const workId = books[type];
      const original = await context(workId);
      beforeWrite = async () => {
        beforeWrite = undefined;
        if (type === "long")
          await long.writeAgentsMd({
            bookId: workId,
            content: "desktop change"
          });
        else
          await catalog.writeWritingContext({
            bookId: workId,
            content: "desktop change"
          });
      };
      await expect(
        call("update_work_context", {
          workId,
          content: "attempted external write",
          baseRevision: original.revision
        })
      ).rejects.toMatchObject({ code: "external.stale_revision" });
      expect((await context(workId)).content).toBe("desktop change");
      expect(broadcast).not.toHaveBeenCalled();
    }
  );

  it.each(kinds)(
    "binds, replaces and clears library and team bindings for %s",
    async (type) => {
      const workId = books[type];
      const original = await bindings(workId);
      const bound = await updateBindings(workId, {
        linkedMaterialLibraryIds: [materialId],
        linkedSkillLibraryIds: [skillId]
      });
      expect(bound.linkedMaterialLibraryIds).toEqual([materialId]);
      expect(bound.linkedSkillLibraryIds).toEqual([skillId]);
      if (
        type === "wemedia" ||
        type === "short" ||
        type === "script" ||
        type === "long"
      ) {
        expect(bound.linkedMaterialIdsByKind?.character).toEqual([materialId]);
        expect(bound.linkedSkillIdsByKind?.style).toEqual([skillId]);
      }
      await expect(
        call("update_work_bindings", {
          workId,
          baseRevision: original.revision,
          linkedMaterialLibraryIds: []
        })
      ).rejects.toMatchObject({ code: "external.stale_revision" });
      expect(await bindings(workId)).toEqual(bound);
      const team = (await teams.list()).teams.find(
        (entry) => entry.workspaceType === type
      )!;
      const teamBound = await updateBindings(workId, { teamIds: [team.id] });
      expect(teamBound.teamIds).toEqual([team.id]);
      expect(teamBound.effectiveTeamIds).toEqual([team.id]);
      expect(teamBound.teamSource).toBe("bound");
      expect(teamBound.linkedMaterialLibraryIds).toEqual([materialId]);
      expect((await teams.list()).bookBindings?.[workId]).toEqual([team.id]);
      const cleared = await updateBindings(workId, {
        linkedMaterialLibraryIds: []
      });
      expect(cleared.linkedMaterialLibraryIds).toEqual([]);
      expect(cleared.linkedSkillLibraryIds).toEqual([skillId]);
      expect(cleared.teamIds).toEqual([team.id]);
      await updateBindings(workId, { linkedSkillLibraryIds: [] });
      const unbound = await updateBindings(workId, { teamIds: [] });
      expect(unbound.teamIds).toEqual([]);
      expect(unbound.teamSource).toBe("enabled");
      expect(unbound.linkedMaterialLibraryIds).toEqual([]);
      expect(unbound.linkedSkillLibraryIds).toEqual([]);
      expect((await teams.list()).bookBindings?.[workId]).toBeUndefined();
      expect(broadcast).toHaveBeenCalledWith({
        domain: "agent_team",
        resourceId: workId
      });
    }
  );

  it("preserves legacy long stage scopes and omitted binding lists", async () => {
    const workId = books.long;
    const scopes = {
      materials: { [materialId]: ["character_design"] as const },
      skills: {}
    };
    await long.updateBindings({
      bookId: workId,
      linkedMaterialIdsByKind: { character: [materialId] },
      linkedSkillIdsByKind: {},
      linkedResourceStageScopes: {
        materials: { [materialId]: [...scopes.materials[materialId]!] },
        skills: {}
      }
    });
    const bound = await updateBindings(workId, {
      linkedSkillLibraryIds: [skillId]
    });
    expect(bound.linkedResourceStageScopes).toEqual(scopes);
    expect(bound.linkedMaterialLibraryIds).toEqual([materialId]);
    expect(
      (await long.getWorkspaceIndex({ bookId: workId })).metadata
        ?.linkedResourceStageScopes
    ).toEqual(scopes);
  });

  it("rejects truncated and over-limit contexts without changing on-disk text", async () => {
    const workId = books.short;
    const path = join(await catalog.projectDirectory(workId), "AGENTS.md");
    const oversized = "文".repeat(10_001);
    await writeFile(path, oversized, "utf8");
    const read = await context(workId);
    expect(read.truncated).toBe(true);
    expect(read.content).toHaveLength(10_000);
    await expect(
      call("update_work_context", {
        workId,
        content: "replacement",
        baseRevision: read.revision
      })
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    expect(await readFile(path, "utf8")).toBe(oversized);
    await catalog.writeWritingContext({
      bookId: workId,
      content: "desktop recovered"
    });
    const valid = await context(workId);
    await expect(
      call("update_work_context", {
        workId,
        content: oversized,
        baseRevision: valid.revision
      })
    ).rejects.toMatchObject({ code: "external.invalid_input" });
    expect((await context(workId)).content).toBe("desktop recovered");
  });

  it("rejects a concurrent team-binding change rather than replacing it", async () => {
    const workId = books.short;
    const team = (await teams.list()).teams.find(
      ({ workspaceType }) => workspaceType === "short"
    )!;
    const original = await bindings(workId);
    beforeWrite = async () => {
      beforeWrite = undefined;
      await teams.setBookBinding({
        bookId: workId,
        workspaceType: "short",
        teamIds: [team.id]
      });
    };
    await expect(
      call("update_work_bindings", {
        workId,
        baseRevision: original.revision,
        teamIds: []
      })
    ).rejects.toMatchObject({ code: "external.stale_revision" });
    expect((await bindings(workId)).teamIds).toEqual([team.id]);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("rejects a concurrent library change in the catalog and long stores", async () => {
    for (const type of ["script", "long"] as const) {
      const workId = books[type];
      const original = await bindings(workId);
      beforeWrite = async () => {
        beforeWrite = undefined;
        if (type === "script") {
          await catalog.updateBook({
            bookId: workId,
            linkedSkillIdsByKind: { style: [skillId] }
          });
        } else {
          await long.updateBindings({
            bookId: workId,
            linkedSkillIdsByKind: {},
            linkedMaterialIdsByKind: {}
          });
        }
      };
      await expect(
        call("update_work_bindings", {
          workId,
          baseRevision: original.revision,
          linkedMaterialLibraryIds: [materialId]
        })
      ).rejects.toMatchObject({ code: "external.stale_revision" });
      expect((await bindings(workId)).linkedSkillLibraryIds).toEqual(
        type === "script" ? [skillId] : []
      );
      expect(broadcast).not.toHaveBeenCalled();
    }
  });

  it("refuses wrong-domain and missing libraries, wrong-type teams, unknown books and active runs", async () => {
    const workId = books.short;
    const original = await bindings(workId);
    for (const patch of [
      { linkedMaterialLibraryIds: [skillId] },
      { linkedSkillLibraryIds: ["missing"] },
      {
        teamIds: [
          (await teams.list()).teams.find(
            ({ workspaceType }) => workspaceType === "long"
          )!.id
        ]
      }
    ]) {
      await expect(updateBindings(workId, patch)).rejects.toMatchObject({
        code: "external.invalid_input"
      });
    }
    expect(await bindings(workId)).toEqual(original);
    await expect(context("book-missing")).rejects.toMatchObject({
      code: "external.not_found"
    });
    await expect(bindings("book-missing")).rejects.toMatchObject({
      code: "external.not_found"
    });
    const oldContext = await context(workId);
    activeRuns = 1;
    await expect(updateBindings(workId, { teamIds: [] })).rejects.toMatchObject(
      { code: "external.busy" }
    );
    await expect(
      call("update_work_context", {
        workId,
        content: "",
        baseRevision: oldContext.revision
      })
    ).rejects.toMatchObject({ code: "external.busy" });
    expect(broadcast).not.toHaveBeenCalled();
  });
});
