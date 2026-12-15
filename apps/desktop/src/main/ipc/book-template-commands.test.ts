import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WEMEDIA_STAGES,
  WeMediaBookTemplateDraftSchema,
  AcademicBookTemplateDraftSchema,
  ShortBookTemplateDraftSchema,
  CommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope
} from "@deepwrite/contracts";
import { BookTemplateStore } from "../book-template-store";
import type { IpcCommandContext } from "./command-types";
import { handleCatalogProjectCommands } from "./catalog-project-commands";
import { handleBookTemplateCommands } from "./book-template-commands";
import {
  createInitialWeMediaBook,
  createInitialAcademicBook,
  createNewShortBook,
  createNewScriptBook
} from "../../utilities/folder-catalog-store/book-creation";
vi.mock("electron", () => ({ app: { getPath: vi.fn() } }));
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  );
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "deepwrite-template-ipc-"));
  roots.push(root);
  const store = new BookTemplateStore(root);
  const requestCommand = vi.fn(
    async (_worker: string, command: CommandEnvelope) => {
      if (
        command.type !== "catalog.createShortBookAtPath" &&
        command.type !== "catalog.createScriptBookAtPath" &&
        command.type !== "catalog.createWeMediaBookAtPath" &&
        command.type !== "catalog.createAcademicBookAtPath"
      )
        throw new Error("Unexpected command");
      const payload =
        command.type === "catalog.createShortBookAtPath"
          ? createNewShortBook(
              command.payload.input,
              "2026-01-01T00:00:00.000Z"
            )
          : command.type === "catalog.createScriptBookAtPath"
            ? createNewScriptBook(
                command.payload.input,
                "2026-01-01T00:00:00.000Z"
              )
            : command.type === "catalog.createWeMediaBookAtPath"
              ? createInitialWeMediaBook(
                  command.payload.input,
                  "2026-01-01T00:00:00.000Z"
                )
              : createInitialAcademicBook(
                  command.payload.input,
                  "2026-01-01T00:00:00.000Z"
                );
      return { status: "accepted", requestId: command.id, payload };
    }
  );
  const requireSelectedWorkspaceDirectory = vi.fn(
    async (): Promise<string | null> => join(root, "workspace")
  );
  const ctx = {
    requireSelectedWorkspaceDirectory,
    workspaceResourceParent: (directory: string) => join(directory, "books"),
    supervisor: { requestCommand }
  } as unknown as IpcCommandContext;
  const configuration = ShortBookTemplateDraftSchema.parse({
    name: "创建模板",
    workspaceType: "short",
    genre: "其他",
    characterFormat: "list",
    defaultPlotStageIds: ["outline"],
    linkedMaterialIdsByKind: {
      character: [],
      gimmick: [],
      plot: [],
      draft: [],
      other: []
    },
    linkedSkillIdsByKind: {
      general: [],
      plot: [],
      style: ["skill_test"],
      other: []
    }
  });
  return {
    store,
    ctx,
    configuration,
    requestCommand,
    requireSelectedWorkspaceDirectory
  };
}
function command(templateId: string) {
  return CommandEnvelopeSchema.parse(
    createEnvelope(
      "catalog.createBookFromTemplate",
      { templateId, title: "新作品" },
      { id: "cmd_template_test" }
    )
  );
}
describe("book template IPC routing", () => {
  it("creates WeMedia templates with local stages and all three defaults enabled", async () => {
    const h = await setup();
    const saved = await h.store.save({
      configuration: WeMediaBookTemplateDraftSchema.parse({
        name: "自媒体",
        workspaceType: "wemedia",
        genre: "人物故事",
        stages: [
          { ...DEFAULT_WEMEDIA_STAGES[0], enabled: false },
          ...DEFAULT_WEMEDIA_STAGES.slice(1),
          {
            id: "stage_interview",
            title: "采访",
            description: "记录",
            role: "custom",
            enabled: true,
            builtin: false
          }
        ],
        linkedMaterialIdsByKind: h.configuration.linkedMaterialIdsByKind,
        linkedSkillIdsByKind: h.configuration.linkedSkillIdsByKind
      })
    });
    expect(
      await handleBookTemplateCommands(h.ctx, command(saved.id), () => h.store)
    ).toMatchObject({
      status: "accepted",
      payload: {
        bookType: "wemedia",
        stages: [...DEFAULT_WEMEDIA_STAGES, { id: "stage_interview" }]
      }
    });
  });
  it("keeps a template's team choice out of the Core creation command", async () => {
    const h = await setup();
    const saved = await h.store.save({
      configuration: { ...h.configuration, linkedAgentTeamIds: ["team-a"] }
    });

    const result = await handleBookTemplateCommands(
      h.ctx,
      command(saved.id),
      () => h.store
    );

    expect(result).toMatchObject({ status: "accepted" });
    expect(saved.configuration.linkedAgentTeamIds).toEqual(["team-a"]);
    expect((await h.store.list())[0]?.configuration.linkedAgentTeamIds).toEqual(
      ["team-a"]
    );
    expect(JSON.stringify(h.requestCommand.mock.calls[0]?.[1])).not.toContain(
      "linkedAgentTeamIds"
    );
  });

  it("omits the team field from templates that bind no team", async () => {
    const h = await setup();

    const saved = await h.store.save({ configuration: h.configuration });

    expect(saved.configuration).not.toHaveProperty("linkedAgentTeamIds");
  });

  it.each(["short", "script"] as const)(
    "resolves saved %s configuration in Main and forwards it through the existing authorized path",
    async (workspaceType) => {
      const h = await setup();
      const saved = await h.store.save({
        configuration: { ...h.configuration, workspaceType }
      });
      const result = await handleBookTemplateCommands(
        h.ctx,
        command(saved.id),
        () => h.store
      );
      expect(result).toMatchObject({
        status: "accepted",
        requestId: "cmd_template_test",
        payload: {
          title: "新作品",
          bookType: workspaceType,
          characterStructure: { format: "list", items: [] }
        }
      });
      expect(h.requestCommand.mock.calls[0]?.[1]).toMatchObject({
        type:
          workspaceType === "short"
            ? "catalog.createShortBookAtPath"
            : "catalog.createScriptBookAtPath",
        payload: {
          input: {
            title: "新作品",
            characterFormat: "list",
            defaultPlotStageIds: ["outline"],
            linkedSkillIdsByKind: { style: ["skill_test"] }
          }
        }
      });
      expect(h.requestCommand.mock.calls[0]?.[1].payload).not.toHaveProperty(
        "templateId"
      );
    }
  );
  it("does not call Core for deleted templates or when workspace selection is canceled", async () => {
    const h = await setup();
    const saved = await h.store.save({ configuration: h.configuration });
    h.requireSelectedWorkspaceDirectory.mockResolvedValueOnce(null);
    expect(
      await handleBookTemplateCommands(h.ctx, command(saved.id), () => h.store)
    ).toMatchObject({ status: "accepted", payload: null });
    await h.store.delete(saved.id);
    expect(
      await handleBookTemplateCommands(h.ctx, command(saved.id), () => h.store)
    ).toMatchObject({
      status: "rejected",
      error: { message: "模板已删除，请重新选择模板。" }
    });
    expect(h.requestCommand).not.toHaveBeenCalled();
  });

  it("saves and creates academic books from AcademicBookTemplateDraft", async () => {
    const h = await setup();
    const academicConfig = AcademicBookTemplateDraftSchema.parse({
      name: "实证论文模板",
      workspaceType: "academic",
      subtype: "empirical_paper",
      citationStyle: "ieee",
      defaultFrameworkStageIds: ["problem_and_gap", "method_framework"],
      linkedMaterialIds: ["mat_papers"],
      linkedSkillIds: ["skill_academic"]
    });
    const saved = await h.store.save({ configuration: academicConfig });
    const result = await handleBookTemplateCommands(
      h.ctx,
      command(saved.id),
      () => h.store
    );
    expect(result).toMatchObject({
      status: "accepted",
      requestId: "cmd_template_test",
      payload: {
        title: "新作品",
        bookType: "academic",
        subtype: "empirical_paper",
        citationStyle: "ieee"
      }
    });
    expect(h.requestCommand.mock.calls[0]?.[1]).toMatchObject({
      type: "catalog.createAcademicBookAtPath",
      payload: {
        input: {
          title: "新作品",
          subtype: "empirical_paper",
          citationStyle: "ieee",
          defaultFrameworkStageIds: ["problem_and_gap", "method_framework"],
          linkedMaterialIds: ["mat_papers"],
          linkedSkillIds: ["skill_academic"]
        }
      }
    });
  });
});

it("limits WeMedia creation by path to the selected workspace book directory", async () => {
  const h = await setup();
  const command = (parentDirectory: string) =>
    CommandEnvelopeSchema.parse(
      createEnvelope(
        "catalog.createWeMediaBookAtPath",
        { parentDirectory, input: { title: "专栏", genre: "行业分析" } },
        { id: "cmd_path" }
      )
    );
  const workspace = (await h.requireSelectedWorkspaceDirectory())!;
  expect(
    await handleCatalogProjectCommands(
      h.ctx,
      command(join(workspace, "elsewhere"))
    )
  ).toMatchObject({
    status: "rejected",
    error: { code: "catalog.invalid_path" }
  });
  expect(h.requestCommand).not.toHaveBeenCalled();
  expect(
    await handleCatalogProjectCommands(h.ctx, command(join(workspace, "books")))
  ).toMatchObject({
    status: "accepted",
    payload: { bookType: "wemedia" }
  });
  expect(h.requestCommand).toHaveBeenCalledOnce();
});
