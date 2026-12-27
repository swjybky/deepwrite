import { mkdir, realpath, writeFile, link } from "node:fs/promises";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { effectScope } from "vue";
import {
  DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES,
  type LocalAgentProvider,
  type LocalAgentRuntime,
  type SystemEventEnvelope
} from "@deepwrite/contracts";
import type {
  AgentRunInput,
  AgentRuntimeEvent
} from "@deepwrite/pi-runtime-adapter";
import {
  shortProfile,
  shortWorkspace
} from "../../../../packages/pi-runtime-adapter/src/short-agent-tools.test-support";
import {
  documentExecutor,
  fixtureIndex,
  workspace,
  profile
} from "../../../../packages/pi-runtime-adapter/src/long-agent-tools.test-support";
import {
  asCreativeBook,
  catalogFixture,
  FolderCatalogStore,
  join,
  makeTemporaryRoot,
  rm,
  readFile
} from "./folder-catalog-store.test-support";
import { prepareAntigravityMapping } from "./antigravity-mapping";
import {
  antigravityMappingChanges,
  applyAntigravityMappingWriteback,
  editBoundLocalCopy
} from "./antigravity-writeback";
import { readLocalAgentContext } from "./local-agent-context";
import type { LocalSdkRun } from "./local-agent-sdk";
import { runLocalAgent } from "./local-agent-run";
import { piCopyTools } from "./local-pi-copies";
import { systemEventCenter } from "../renderer/src/events/systemEventCenter";
import { useAntigravityWriteback } from "../renderer/src/composables/useAntigravityWriteback";

const sdk = vi.hoisted(() => vi.fn<(input: LocalSdkRun) => Promise<void>>());
vi.mock("./local-codex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./local-codex")>();
  return {
    ...actual,
    runCodex: sdk,
    inspectCodex: vi.fn()
  };
});
vi.mock("./local-claude", () => ({ runClaude: sdk, inspectClaude: vi.fn() }));
vi.mock("./local-pi", () => ({ runPi: sdk, inspectPi: vi.fn() }));
const long = {
  open: () => Promise.reject(new Error("Not a novel")),
  resolveProjectDirectory: () => Promise.reject(new Error("Not a novel"))
};
const instructions = {
  instructions: "Main role",
  rules: "Work rules",
  members: []
};
const ids = { runId: "local-run", sessionId: "local-session" };
const broker = {
  waitForUserInput: vi.fn(() => {
    throw new Error("Unexpected manual review");
  })
};
let root: string;
let store: FolderCatalogStore;
let userData: string;
beforeEach(async () => {
  sdk.mockReset();
  root = await realpath(await makeTemporaryRoot("dw-local-run-"));
  userData = join(root, "profile");
  store = new FolderCatalogStore({ userDataPath: userData });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(root, { force: true, recursive: true });
});

async function execute(
  provider: LocalAgentProvider,
  mapping: Pick<LocalAgentRuntime, "workId" | "cwd" | "activePaths">,
  input: AgentRunInput,
  members: LocalAgentRuntime["members"] = []
) {
  const selection = { provider, model: "mock-model" };
  const events: AgentRuntimeEvent[] = [];
  for await (const event of runLocalAgent(
    input,
    selection,
    {
      ...mapping,
      provider,
      version: "1.0.0",
      identity: "fake",
      executable: "test",
      bridgeCommand: "test",
      bridgeEntry: "test",
      rules: "main",
      members,
      tmp: root
    },
    { ...selection, mode: "provider" },
    broker
  ))
    events.push(event);
  return events;
}
async function prepared() {
  await store.migrateSnapshot(catalogFixture());
  const args = {
    ...instructions,
    workId: "book-existing",
    workType: "short" as const
  };
  const mapping = await prepareAntigravityMapping(userData, args, store, long);
  const input: AgentRunInput = {
    ...ids,
    prompt: "使用正文技能，结合守夜人写一段",
    workspaceContext: {
      shortWorkspace: { ...shortWorkspace(), id: args.workId }
    },
    agentProfile: shortProfile(),
    writingCommandExecutor: vi.fn()
  };
  return { mapping, args, input };
}

it("loads only live virtual copies and retains a single writeback baseline across both providers", async () => {
  const { mapping, args, input } = await prepared();
  const active = await readLocalAgentContext(mapping, input);
  expect(active.references).toContain("保持短句和悬念");
  expect(active.references).toContain("守夜人从不在白天出现");
  expect(active.references).not.toContain("门外一直在下雨");
  expect(active.references).not.toContain(".deepwrite");
  expect(active.target).toBeUndefined();
  const { target } = await readLocalAgentContext(mapping, {
    ...input,
    prompt: "修改素材《守夜人》"
  });
  const edit = { ...target!, content: "副本改动" };
  await editBoundLocalCopy(userData, edit, store, long);
  await expect(
    editBoundLocalCopy(userData, edit, store, long)
  ).rejects.toThrow();
  const next = await prepareAntigravityMapping(userData, args, store, long);
  expect(next.cwd).toEqual(mapping.cwd);
  expect((await readLocalAgentContext(next, input)).references).toContain(
    "副本改动"
  );
  const book = asCreativeBook((await store.indexSnapshot()).books[0]);
  await store.updateBook({
    bookId: book.id,
    baseProjectRevision: book.projectRevision,
    linkedMaterialIdsByKind: { character: [] },
    linkedSkillIdsByKind: { general: [] }
  });
  const detached = await prepareAntigravityMapping(userData, args, store, long);
  expect((await readLocalAgentContext(detached, input)).references).toBe("");
  expect(await readFile(join(mapping.cwd, edit.path), "utf8")).toBe("副本改动");
  expect(
    await antigravityMappingChanges(
      userData,
      args.workId,
      store,
      long,
      async () => []
    )
  ).toHaveLength(1);
  await expect(
    editBoundLocalCopy(userData, edit, store, long)
  ).rejects.toThrow();
});
it("gives Pi path-scoped skill and material tools without exposing manuscript files", async () => {
  const { mapping, args, input } = await prepared();
  const save = vi.fn(async (edit: Parameters<typeof editBoundLocalCopy>[1]) => {
    await editBoundLocalCopy(userData, edit, store, long);
  });
  const { call } = piCopyTools(mapping, save);
  const index = (await call("read", {})).content[0]!.text;
  const material = mapping.activePaths.find((file) =>
    file.startsWith("materials/")
  )!;
  const skill = mapping.activePaths.find((file) => file.endsWith("SKILL.md"))!;
  expect(index).toContain(material);
  expect(index).toContain(skill);
  const context = await readLocalAgentContext(
    { ...mapping, provider: "pi" },
    {
      ...input,
      prompt: "修改素材《守夜人》"
    }
  );
  expect(context.target).toBeUndefined();
  expect(context.references).toContain(material);
  for (const path of [
    "../outside.md",
    ".pi/settings.json",
    ".deepwrite/manifest.json",
    "stages/draft/intro.body.md",
    join(mapping.cwd, material)
  ]) {
    expect((await call("read", { path })).isError).toBe(true);
    expect((await call("write", { path, content: "unreviewed" })).isError).toBe(
      true
    );
  }
  const change = { path: material, oldText: "白天", newText: "夜间" };
  expect((await call("edit", change)).isError).toBe(true);
  expect(save).not.toHaveBeenCalled();
  expect(
    (await call("read", { path: material, offset: 1, limit: 2 })).content[0]!
      .text
  ).toContain("夜人");
  expect((await call("edit", { ...change, oldText: "absent" })).isError).toBe(
    true
  );
  expect((await call("edit", change)).isError).toBe(true);
  await call("read", { path: material, offset: 6, limit: 2 });
  expect((await call("edit", change)).isError).toBeFalsy();
  expect(await readFile(join(mapping.cwd, material), "utf8")).toBe(
    "守夜人从不在夜间出现。"
  );
  const oldSkill = (await call("read", { path: skill })).content[0]!.text;
  expect(oldSkill).toContain("保持短句和悬念");
  expect(
    (await call("write", { path: skill, content: "只用短句。" })).isError
  ).toBeFalsy();
  expect(await readFile(join(mapping.cwd, skill), "utf8")).toBe(
    oldSkill.replace("保持短句和悬念。", "只用短句。")
  );
  expect(
    await antigravityMappingChanges(
      userData,
      args.workId,
      store,
      long,
      async () => []
    )
  ).toHaveLength(2);
  await call("read", { path: material });
  await writeFile(join(mapping.cwd, material), "作者另改");
  expect(
    (await call("write", { path: material, content: "冲突" })).isError
  ).toBe(true);
  await link(join(mapping.cwd, skill), join(root, "foreign.md"));
  expect((await call("read", { path: skill })).isError).toBe(true);
  expect(save).toHaveBeenCalledTimes(2);
});

it("preserves the unread tail when Pi changes are automatically written back", async () => {
  const snapshot = catalogFixture();
  const original = `START${"a".repeat(63995)}UNREAD_TAIL`;
  snapshot.materials[0]!.entries[0]!.body = original;
  await store.migrateSnapshot(snapshot);
  const mapping = await prepareAntigravityMapping(
    userData,
    { ...instructions, workId: "book-existing", workType: "short" },
    store,
    long
  );
  const path = mapping.activePaths.find((file) =>
    file.startsWith("materials/")
  )!;
  const { call } = piCopyTools(
    mapping,
    (edit) => editBoundLocalCopy(userData, edit, store, long).then(() => {}),
    true
  );
  const source = async () =>
    store.readDocument({
      target: "document",
      projectId: "material-existing",
      documentId: "material-entry"
    });
  const mappingChanges = vi.fn(() =>
    antigravityMappingChanges(userData, "book-existing", store, long)
  );
  const applyMappingWriteback = vi.fn(
    (
      workId: string,
      entries: Array<{ path: string; action: "apply" | "discard" }>
    ) =>
      applyAntigravityMappingWriteback(
        userData,
        { workId, entries },
        store,
        long
      )
  );
  vi.stubGlobal("window", {
    deepwrite: { antigravity: { mappingChanges, applyMappingWriteback } }
  });
  const scope = effectScope();
  scope.run(() =>
    useAntigravityWriteback(
      () => "book-existing",
      () => "session",
      () => true
    )
  );
  const finishRun = () =>
    systemEventCenter.publish({
      type: "agent.message_completed",
      payload: { sessionId: "session", runtime: { provider: "pi" } }
    } as unknown as SystemEventEnvelope);
  try {
    await vi.waitFor(() => expect(mappingChanges).toHaveBeenCalled());
    await call("read", { path });
    expect((await call("write", { path, content: "truncated" })).isError).toBe(
      true
    );
    finishRun();
    await vi.waitFor(() => expect(mappingChanges).toHaveBeenCalledTimes(2));
    expect(applyMappingWriteback).not.toHaveBeenCalled();
    expect((await source()).content).toBe(original);
    expect(
      (await call("edit", { path, oldText: "START", newText: "BEGIN" })).isError
    ).toBeFalsy();
    finishRun();
    await vi.waitFor(async () =>
      expect((await source()).content).toBe(original.replace("START", "BEGIN"))
    );
    expect(applyMappingWriteback).toHaveBeenCalledExactlyOnceWith(
      "book-existing",
      [{ path, action: "apply" }]
    );
  } finally {
    scope.stop();
  }
});

it("rejects a foreign work or hard-linked copy before entering the SDK", async () => {
  const { mapping, input } = await prepared();
  await expect(
    readLocalAgentContext({ ...mapping, workId: "other" }, input)
  ).rejects.toThrow();
  await link(
    join(mapping.cwd, mapping.activePaths[0]!),
    join(root, "foreign.md")
  );
  const events = await execute("codex", mapping, input);
  expect(events.at(-1)?.type).toBe("agent.error");
  expect(sdk).not.toHaveBeenCalled();
});

it.each(["codex", "claude-code", "pi"] as const)(
  "binds %s to the same short and script tools, with Core reads and deduplicated proposals",
  async (provider) => {
    for (const workType of ["short", "script"] as const) {
      const book = await (workType === "short"
        ? store.createShortBook({ title: "雨夜", genre: "其他" }, root)
        : store.createScriptBook({ title: "夜航", genre: "其他" }, root));
      const workId = book.resource.id;
      const obsolete = await store.createDraftSection({
        bookId: workId,
        title: "旧稿",
        force: true
      });
      const mapping = await prepareAntigravityMapping(
        userData,
        { ...instructions, workType, workId },
        store,
        long
      );
      const base = {
        ...shortWorkspace("draft"),
        id: workId,
        readSource: "core" as const
      };
      const input: AgentRunInput = {
        ...ids,
        prompt: "写一段开头",
        writeApprovalMode: "auto-approve",
        ...(workType === "short"
          ? {
              workspaceContext: { shortWorkspace: base },
              agentProfile: shortProfile()
            }
          : {
              workspaceContext: {
                scriptWorkspace: { ...base, activeAgentId: "script" as const }
              },
              scriptAgentProfile: DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES[0]!
            }),
        writingCommandExecutor: async (command) => ({
          status: "accepted",
          requestId: command.id,
          payload: await store.readWritingWorkspace(command.payload, ids.runId)
        })
      };
      const target = {
        kind: "draft_section",
        id: book.resource.draft.sections[0]!.id,
        document: "state"
      };
      sdk.mockImplementationOnce(async (run) => {
        expect(run.cwd).toBe(mapping.cwd);
        if (provider === "pi") {
          expect(run.prompt).toContain(JSON.stringify(base.title));
          expect(run.prompt).toContain(JSON.stringify(base.activeStageId));
        }
        expect(run.tools.map((t) => t.name).sort()).toEqual([
          "create",
          "delete",
          "edit",
          "list",
          "read",
          "search",
          "write"
        ]);
        const contextTarget = { kind: "agents_md", id: "agents_md" };
        const child = { agentId: "member" };
        expect(
          (await run.call("read", contextTarget, child)).isError
        ).toBeFalsy();
        for (const tool of ["edit", "write"]) {
          const edit = { ...contextTarget, append: "Child edit" };
          expect((await run.call(tool, edit, child)).isError).toBe(true);
          expect((await run.call(tool, edit)).isError).toBe(true);
        }
        expect((await run.call("Bash", {})).isError).toBe(true);
        expect((await run.call("read", target)).isError).toBeFalsy();
        const changed = await run.call("edit", { ...target, append: "夜色" });
        expect(changed.isError).toBeFalsy();
        expect(await run.call("write", { append: "夜色", ...target })).toEqual(
          changed
        );
        const batch = {
          kind: "draft_section",
          items: [{ title: "起雾", content: "灯亮了。" }, { title: "天明" }]
        };
        const created = await run.call("create", batch);
        expect(created.isError).toBeFalsy();
        expect(await run.call("create", batch)).toEqual(created);
        const remove = { kind: target.kind, id: obsolete.id };
        const deleted = await run.call("delete", remove);
        expect(deleted.isError).toBeFalsy();
        expect(await run.call("delete", remove)).toEqual(deleted);
        run.text("完成");
      });
      const events = await execute(provider, mapping, input);
      expect(
        events
          .filter((event) => event.type === "workspace.editor_mutation")
          .map(({ payload }) => payload.mutationTarget)
      ).toMatchObject([
        { kind: "expert-draft-file", sectionId: target.id },
        {
          kind: "expert-draft-section-creation",
          sections: [
            { title: "起雾", bodyContent: "灯亮了。" },
            { title: "天明" }
          ]
        },
        { kind: "expert-draft-section-deletion", sectionId: obsolete.id }
      ]);
      expect(events.at(-1)).toMatchObject({
        type: "agent.completed",
        payload: { content: "完成" }
      });
    }
  }
);
it("stops a submitted edit when review is interrupted without resubmitting it", async () => {
  const { mapping, input } = await prepared();
  const book = asCreativeBook((await store.indexSnapshot()).books[0]);
  const target = {
    kind: "draft_section",
    id: book.draft.sections[0]!.id,
    document: "state"
  };
  broker.waitForUserInput.mockImplementationOnce(() => {
    throw new Error("Review timed out");
  });
  sdk.mockImplementationOnce(async (run) => {
    await run.call("read", target);
    const edit = { ...target, append: "夜色" };
    const pending = await run.call("edit", edit);
    expect(pending.content[0]?.text).toContain("Approval is still pending");
    expect(pending.isError).toBe(true);
    expect(run.signal.aborted).toBe(true);
    expect((await run.call("write", edit)).isError).toBe(true);
    run.signal.throwIfAborted();
  });
  const events = await execute("codex", mapping, {
    ...input,
    writeApprovalMode: "request-approval",
    writingCommandExecutor: async (command) => ({
      status: "accepted",
      requestId: command.id,
      payload: await store.readWritingWorkspace(command.payload, ids.runId)
    })
  });
  expect(
    events.filter((event) => event.type === "workspace.editor_mutation")
  ).toHaveLength(1);
  expect(events.at(-1)).toMatchObject({
    type: "agent.error",
    payload: { code: "local_agent.approval" }
  });
});

it("tells the model and the user why a tool call failed", async () => {
  const longWorkspace = workspace("long", "draft", "chapter_one");
  const workId = longWorkspace.bookId;
  const cwd = join(root, "works", workId);
  await mkdir(join(cwd, ".deepwrite"), { recursive: true });
  await writeFile(
    join(cwd, ".deepwrite", "manifest.json"),
    JSON.stringify({ version: 1, workId, files: [] })
  );
  const reason = "长篇搜索游标无效或已失效，请重新搜索。";
  sdk.mockImplementationOnce(async (run) => {
    expect(
      await run.call("search", { query: "推进表", cursor: "v2.broken" })
    ).toEqual({
      content: [{ type: "text", text: expect.stringContaining(reason) }],
      isError: true
    });
    run.text("Done");
  });
  const events = await execute(
    "codex",
    { workId, cwd, activePaths: [] },
    {
      ...ids,
      prompt: "只读评估",
      workspaceContext: { longWorkspace },
      longAgentProfile: profile("long"),
      longCommandExecutor: async (command) => ({
        status: "rejected",
        requestId: command.id,
        error: { code: "utility.command_failed", message: reason }
      })
    }
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "agent.tool_completed",
      payload: expect.objectContaining({
        toolName: "search",
        isError: true,
        resultSummary: expect.stringContaining(reason)
      })
    })
  );
  expect(events.at(-1)?.type).toBe("agent.completed");
});

it.each(["codex", "claude-code", "pi"] as const)(
  "allows %s to retry a blocked chapter edit after reading, then deduplicates the proposal",
  async (provider) => {
    const longWorkspace = workspace("long", "draft", "chapter_one");
    const workId = longWorkspace.bookId;
    const cwd = join(root, "works", workId);
    await mkdir(join(cwd, ".deepwrite"), { recursive: true });
    await writeFile(
      join(cwd, ".deepwrite", "manifest.json"),
      JSON.stringify({ version: 1, workId, files: [] })
    );
    const index = fixtureIndex();
    const input: AgentRunInput = {
      ...ids,
      prompt: "Light the lamp",
      workspaceContext: { longWorkspace },
      longAgentProfile: profile("long"),
      longCommandExecutor: documentExecutor(index, {
        [index.chapters[0]!.body.id]: "The lantern was dark."
      }),
      proposalSettlements: { items: [{ title: "Prior edit", status: "saved" }] }
    };
    sdk.mockImplementationOnce(async (run) => {
      expect(run.prompt).toContain("Prior edit");
      if (provider === "pi") expect(run.prompt).toContain(longWorkspace.title);
      expect(run.tools.map((item) => item.name).sort()).toEqual([
        "create",
        "delete",
        "edit",
        "list",
        "propose_continuity_commit",
        "read",
        "search"
      ]);
      for (const id of ["agents_md", "AGENTS.md"]) {
        const result = await run.call(
          "edit",
          { id, append: "child" },
          { agentId: "member" }
        );
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain("AGENTS.md");
      }
      const distill = await run.call(
        "propose_distilled_experience",
        { content: "child", summary: "child" },
        { agentId: "member" }
      );
      expect(distill.isError).toBe(true);
      expect(distill.content[0]?.text).toContain("Distilled Experience");
      for (const name of ["graph_propose_network", "graph_propose_map"]) {
        const graph = await run.call(
          name,
          { kind: "character_relation", summary: "child" },
          { agentId: "member" }
        );
        expect(graph.isError).toBe(true);
        expect(graph.content[0]?.text).toContain("Only the main agent");
      }
      const target = { id: "chapter_one", document: "body" };
      const edit = {
        ...target,
        replacements: [{ original_text: "was dark", new_text: "was lit" }],
        summary: "Light the lantern"
      };
      // All four can arrive before the first tool has finished executing.
      const [blocked, read, submitted, duplicate] = await Promise.all([
        run.call("edit", edit),
        run.call("read", { ...target, range: "head", max_chars: 8000 }),
        run.call("edit", edit),
        run.call("edit", edit)
      ]);
      expect(blocked.content[0]?.text).toContain("请先用 read 完整读取");
      expect(read.content[0]?.text).toContain("已完整读取");
      expect(submitted).not.toEqual(blocked);
      expect(duplicate).toEqual(submitted);
      expect(await run.call("edit", edit)).toEqual(submitted);
      run.text("Done");
    });
    const events = await execute(
      provider,
      { workId, cwd, activePaths: [] },
      input
    );
    expect(
      events.filter((event) => event.type === "long.chapter_write_proposal")
    ).toHaveLength(1);
    expect(events.at(-1)?.type).toBe("agent.completed");
  }
);
it("passes native Codex members without taking over delegation", async () => {
  const { mapping, input } = await prepared();
  const target = { kind: "agents_md", id: "agents_md" };
  const edit = { ...target, append: "new preference" };
  sdk.mockImplementationOnce(async (run) => {
    expect(run.members).toMatchObject([
      { nativeName: "writer", tools: "full" }
    ]);
    expect((await run.call("read", target)).isError).toBeFalsy();
    expect((await run.call("edit", edit, "main")).isError).toBeFalsy();
    run.text("done");
  });
  const events = await execute(
    "codex",
    mapping,
    {
      ...input,
      writeApprovalMode: "auto-approve",
      writingCommandExecutor: async (command) => ({
        status: "accepted",
        requestId: command.id,
        payload: await store.readWritingWorkspace(command.payload, ids.runId)
      })
    },
    [
      {
        nativeName: "writer",
        description: "writer",
        prompt: "write",
        tools: "full"
      }
    ]
  );
  expect(events.at(-1)?.type).toBe("agent.completed");
  expect(
    events.filter((e) => e.type === "workspace.editor_mutation")
  ).toHaveLength(1);
  expect(sdk).toHaveBeenCalledTimes(1);
});

it("passes the native Codex roster and member prompts unchanged", async () => {
  const { mapping, input } = await prepared();
  sdk.mockImplementationOnce(async (run) => {
    expect(run.members).toMatchObject([
      { nativeName: "review", tools: "read" },
      { nativeName: "preset", tools: "none" }
    ]);
    expect(run.members[0]?.prompt).toContain("review notes");
    expect(run.members[1]?.prompt).toBe("preset system");
    expect(run.rules).toContain("守夜人");
    run.text("final");
  });
  const events = await execute("codex", mapping, input, [
    {
      nativeName: "review",
      description: "Reviewer",
      prompt: "review notes",
      tools: "read"
    },
    {
      nativeName: "preset",
      description: "Preset",
      prompt: "preset system",
      tools: "none"
    }
  ]);
  expect(events.at(-1)).toMatchObject({
    type: "agent.completed",
    payload: { content: "final" }
  });
  expect(sdk).toHaveBeenCalledTimes(1);
});

it("forwards current userPrompt separately from history and surfaces missing Codex delegation receipts cleanly", async () => {
  const { mapping, input } = await prepared();
  const { LocalTeamDelegationError } = await import("./local-agent-members");
  sdk.mockImplementationOnce(async (run) => {
    expect(run.userPrompt).toBe("请 #掌世者·正文 写第91章");
    expect(run.prompt).toContain("请 #掌世者·正文 写第91章");
    throw new LocalTeamDelegationError([
      { displayName: "掌世者·正文", nativeName: "entry-4651dd6af6b2" }
    ]);
  });
  const events = await execute(
    "codex",
    mapping,
    { ...input, prompt: "请 #掌世者·正文 写第91章" },
    [
      {
        nativeName: "entry-4651dd6af6b2",
        description: "掌世者·正文 — 正文主笔",
        prompt: "write",
        tools: "none"
      }
    ]
  );
  expect(events.at(-1)).toMatchObject({
    type: "agent.error",
    payload: {
      code: "local_agent.delegation",
      message: expect.stringContaining("掌世者·正文")
    }
  });
});

it("projects native Codex child callbacks into the DW subagent event stream", async () => {
  const { mapping, input } = await prepared();
  sdk.mockImplementationOnce(async (run) => {
    run.memberStarted?.("child-thread", "writer", "draft the scene");
    run.memberMessage?.("child-thread", "scene draft");
    run.memberCompleted?.("child-thread", "scene draft", "completed");
    run.text("final");
  });
  const events = await execute("codex", mapping, input, [
    {
      nativeName: "writer",
      description: "Writer",
      prompt: "Write",
      tools: "full"
    }
  ]);
  expect(events.map((event) => event.type)).toContain("subagent.started");
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "subagent.activity",
      payload: expect.objectContaining({
        activity: { type: "message_delta", delta: "scene draft" }
      })
    })
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "subagent.completed",
      payload: expect.objectContaining({ status: "completed" })
    })
  );
});

it("displays unidentified Codex roles safely, preserves aborted unfinished tasks, and delivers follow-up round replies", async () => {
  const { mapping, input } = await prepared();
  sdk.mockImplementationOnce(async (run) => {
    run.memberStarted?.("child-unknown", "unidentified_codex_role", "未知任务");
    run.memberCompleted?.(
      "child-unknown",
      "Codex 主智能体在子成员完成前结束了本轮。",
      "aborted"
    );
    run.memberStarted?.("child-reused", "entry-writer", "第一轮任务");
    run.memberTaskUpdated?.(
      "child-reused",
      "第一轮任务\n\n补充指令：把结尾改紧凑"
    );
    run.memberMessage?.("child-reused", "第一轮回复");
    run.memberCompleted?.("child-reused", "第一轮回复", "completed");
    run.memberStarted?.("child-reused#2", "entry-writer", "第二轮任务");
    run.memberMessage?.("child-reused#2", "第二轮回复");
    run.memberCompleted?.("child-reused#2", "第二轮回复", "completed");
    run.memberStarted?.("child-late-role", "unidentified_codex_role", "");
    run.memberTaskUpdated?.(
      "child-late-role",
      "掌世者·正文 entry-writer，default，零工具，禁止再委派。",
      "entry-writer"
    );
    run.memberCompleted?.("child-late-role", "正文草稿", "completed");
    run.text("final");
  });
  const events = await execute("codex", mapping, input, [
    {
      nativeName: "entry-writer",
      description: "掌世者·正文 — 正文撰写",
      prompt: "Write",
      tools: "full"
    }
  ]);
  const started = events.filter((event) => event.type === "subagent.started");
  expect(started).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        payload: expect.objectContaining({
          subagentId: "unidentified_codex_role",
          name: "未识别岗位"
        })
      }),
      expect.objectContaining({
        payload: expect.objectContaining({
          subagentRunId: "ag_sub:child-reused",
          name: "掌世者·正文",
          task: "第一轮任务\n\n补充指令：把结尾改紧凑"
        })
      }),
      expect.objectContaining({
        payload: expect.objectContaining({
          subagentRunId: "ag_sub:child-reused#2",
          name: "掌世者·正文"
        })
      }),
      expect.objectContaining({
        payload: expect.objectContaining({
          subagentRunId: "ag_sub:child-late-role",
          subagentId: "entry-writer",
          name: "掌世者·正文",
          task: "掌世者·正文 entry-writer，default，零工具，禁止再委派。"
        })
      })
    ])
  );
  const completed = events.filter(
    (event) => event.type === "subagent.completed"
  );
  expect(completed).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        payload: expect.objectContaining({
          subagentRunId: "ag_sub:child-unknown",
          status: "aborted",
          errorMessage: "Codex 主智能体在子成员完成前结束了本轮。"
        })
      }),
      expect.objectContaining({
        payload: expect.objectContaining({
          subagentRunId: "ag_sub:child-reused#2",
          status: "completed",
          summary: "第二轮回复"
        })
      }),
      expect.objectContaining({
        payload: expect.objectContaining({
          subagentRunId: "ag_sub:child-late-role",
          subagentId: "entry-writer",
          name: "掌世者·正文",
          status: "completed",
          summary: "正文草稿"
        })
      })
    ])
  );
  expect(events).toContainEqual(
    expect.objectContaining({
      type: "subagent.activity",
      payload: expect.objectContaining({
        subagentRunId: "ag_sub:child-reused#2",
        activity: { type: "message_delta", delta: "第二轮回复" }
      })
    })
  );
});

it("does not edit a copy for a negative instruction or replay a previous provider's turns", async () => {
  const { mapping, input } = await prepared();
  const { target } = await readLocalAgentContext(mapping, {
    ...input,
    prompt: "请不要修改素材《守夜人》，只查阅正文。"
  });
  expect(target).toBeUndefined();
  sdk.mockImplementation(async (run) => run.text("done"));
  await execute("codex", mapping, { ...input, runId: "known" });
  const conversationHistory = [
    {
      role: "assistant" as const,
      content: "previous answer",
      createdAt: new Date().toISOString(),
      runId: "known"
    }
  ];
  await execute("codex", mapping, {
    ...input,
    conversationHistory,
    runId: "next"
  });
  await execute("claude-code", mapping, {
    ...input,
    conversationHistory,
    runId: "different"
  });
  expect(sdk.mock.calls[1]?.[0].prompt).toContain("previous answer");
  expect(sdk.mock.calls[2]?.[0].prompt).not.toContain("previous answer");
});
it("rejects late callbacks after cancellation and drops partial copy edits", async () => {
  const { mapping, input } = await prepared();
  const abort = new AbortController();
  let late: LocalSdkRun["call"] | undefined;
  sdk.mockImplementationOnce(async (run) => {
    late = run.call;
    abort.abort();
    run.signal.throwIfAborted();
  });
  const events = await execute("claude-code", mapping, {
    ...input,
    signal: abort.signal
  });
  expect(events.at(-1)).toMatchObject({
    type: "agent.error",
    payload: { code: "pi_agent.aborted" }
  });
  expect((await late!("write", {})).isError).toBe(true);
  sdk.mockImplementationOnce(async (run) => {
    expect(run.tools).toEqual([]);
    run.text('{"replacement":"unfinished');
  });
  const partial = await execute("codex", mapping, {
    ...input,
    prompt: "修改素材《守夜人》"
  });
  expect(partial.at(-1)).toMatchObject({
    type: "agent.error",
    payload: { code: "local_agent.copy" }
  });
  expect((await readLocalAgentContext(mapping, input)).references).toContain(
    "守夜人从不在白天出现。"
  );
});

it.each(["codex", "claude-code", "pi"] as const)(
  "maps WeMedia works for %s with read/edit/write/create/delete and protects AGENTS.md from subagents",
  async (provider) => {
    const created = await store.createWeMediaBook({
      title: "自媒体测试文",
      genre: "观点评论"
    });
    const workId = created.resource.id;
    const mapping = await prepareAntigravityMapping(
      userData,
      { ...instructions, workType: "wemedia", workId },
      store,
      long
    );
    const wemediaIndex = await store.readWritingWorkspace(
      { bookId: workId, bookType: "wemedia", query: { mode: "index" } },
      ids.runId
    );
    if (!("bookType" in wemediaIndex) || wemediaIndex.bookType !== "wemedia") {
      throw new Error("Expected WeMedia workspace index.");
    }
    const {
      mode: _mode,
      bookType: _bookType,
      ...wemediaWorkspace
    } = wemediaIndex;
    const { getDefaultWeMediaAgentProfile } =
      await import("@deepwrite/contracts");
    const input: AgentRunInput = {
      ...ids,
      prompt: "写一段自媒体开头",
      writeApprovalMode: "auto-approve",
      workspaceContext: { wemediaWorkspace },
      wemediaAgentProfile: getDefaultWeMediaAgentProfile(),
      writingCommandExecutor: async (command) => ({
        status: "accepted",
        requestId: command.id,
        payload: await store.readWritingWorkspace(command.payload, ids.runId)
      })
    };
    sdk.mockImplementationOnce(async (run) => {
      expect(run.cwd).toBe(mapping.cwd);
      if (provider === "pi")
        expect(run.prompt).toContain(wemediaWorkspace.title);
      expect(run.tools.map((t) => t.name).sort()).toEqual([
        "create",
        "delete",
        "edit",
        "list",
        "read",
        "search",
        "write"
      ]);
      const child = { agentId: "member" };
      expect(
        (await run.call("read", { kind: "agents_md" }, child)).isError
      ).toBeFalsy();
      expect(
        (
          await run.call(
            "edit",
            { kind: "agents_md", append: "Child edit" },
            child
          )
        ).isError
      ).toBe(true);
      expect(
        (await run.call("read", { kind: "stage", id: "body" })).isError
      ).toBeFalsy();
      const edited = await run.call("write", {
        kind: "stage",
        id: "body",
        append: "\n新增段落。"
      });
      expect(edited.isError).toBeFalsy();
      const createdStage = await run.call("create", {
        kind: "stage",
        title: "资料核对",
        description: "核对关键引用",
        content: "来源一"
      });
      expect(createdStage.isError).toBeFalsy();
      run.text("自媒体已完成");
    });
    const events = await execute(provider, mapping, input);
    expect(
      events
        .filter((event) => event.type === "wemedia.workspace_mutation")
        .map(({ payload }) => payload.target)
    ).toMatchObject([
      { kind: "wemedia-stage-mutation", stageId: "body" },
      { kind: "wemedia-stage-creation", title: "资料核对" }
    ]);
    expect(events.at(-1)).toMatchObject({
      type: "agent.completed",
      payload: { content: "自媒体已完成" }
    });
  }
);
