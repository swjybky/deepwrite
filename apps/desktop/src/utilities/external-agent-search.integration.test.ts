import {
  createShortWorkspaceContentRevision,
  DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES,
  getDefaultWeMediaAgentProfile
} from "@deepwrite/contracts";
import {
  createExternalAgentWritingTools,
  type AgentRunInput
} from "@deepwrite/pi-runtime-adapter";
import {
  shortProfile,
  shortWorkspace
} from "../../../../packages/pi-runtime-adapter/src/short-agent-tools.test-support";
import {
  describe,
  expect,
  FolderCatalogStore,
  it,
  join,
  makeTemporaryRoot
} from "./folder-catalog-store.test-support";

const ids = { sessionId: "session_search", runId: "run_search" };
const signal = new AbortController().signal;

function searchTools(
  store: FolderCatalogStore,
  context: Partial<AgentRunInput>
) {
  const tools = createExternalAgentWritingTools(
    {
      ...ids,
      prompt: "查找伏笔",
      writeApprovalMode: "auto-approve",
      writingCommandExecutor: async (command) => ({
        status: "accepted",
        requestId: command.id,
        payload: await store.readWritingWorkspace(command.payload, ids.runId)
      }),
      ...context
    },
    { provider: "codex", model: "synthetic", mode: "provider" },
    async () => ({ ...ids, requestId: "unused", answers: [] }),
    () => undefined
  );
  let call = 0;
  return async (name: string, args: unknown) =>
    (await tools.execute(name, `call_${++call}`, args, signal)).content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("\n");
}

describe("whole-work search for external agents", () => {
  it.each(["short", "script"] as const)(
    "finds saved and pending text across a %s work",
    async (bookType) => {
      const root = await makeTemporaryRoot("whole-work-search-");
      const store = new FolderCatalogStore({
        userDataPath: join(root, "profile")
      });
      const { resource } = await (bookType === "short"
        ? store.createShortBook({ title: "短篇", genre: "其他" }, root)
        : store.createScriptBook({ title: "剧本", genre: "其他" }, root));
      const section = resource.draft.sections[0]!;
      const baseRevision = createShortWorkspaceContentRevision("");
      const save = (documentId: string, content: string) =>
        store.saveDocument({
          bookId: resource.id,
          documentId,
          baseRevision,
          baseProjectRevision: 0,
          content
        });
      await save("character_design", "林舟随身带着铜钥匙。");
      await save(section.body.id, "门开了。\n铜钥匙掉在地上。");
      const workspace = {
        ...shortWorkspace("draft"),
        id: resource.id,
        readSource: "core" as const
      };
      const call = searchTools(store, {
        ...(bookType === "short"
          ? {
              agentProfile: shortProfile(),
              workspaceContext: { shortWorkspace: workspace }
            }
          : {
              scriptAgentProfile: DEFAULT_SCRIPT_WORKSPACE_AGENT_PROFILES[0]!,
              workspaceContext: {
                scriptWorkspace: { ...workspace, activeAgentId: "script" }
              }
            })
      });
      const body = { kind: "draft_section", id: section.id, document: "body" };
      const bodyTarget = `kind=draft_section, id=${section.id}, document=body`;

      const saved = await call("search", { query: "铜钥匙" });
      expect(saved).toContain("kind=character_overview, id=character_design");
      expect(saved).toContain(bodyTarget);
      expect(await call("search", { ...body, query: "铜钥匙" })).toBe(
        "铜钥匙掉在地上。"
      );
      expect(await call("search", { query: "银怀表" })).toContain("没有找到");

      // Search results are not a full read, so an overwrite is still refused.
      const overwrite = {
        ...body,
        content: "银怀表停了。",
        overwrite_mode: "replace_all"
      };
      expect(await call("edit", overwrite)).toContain("请先用 read 完整读取");

      // Pending text replaces the saved copy of the same document.
      await call("read", body);
      await call("edit", overwrite);
      expect(await call("search", { query: "银怀表" })).toContain(bodyTarget);
      expect(await call("search", { query: "铜钥匙" })).not.toContain(
        bodyTarget
      );
      await call("create", {
        kind: "draft_section",
        meta: { title: "尾声" },
        content: "银怀表又走了。"
      });
      expect(await call("search", { query: "银怀表" })).toContain("尾声");
    }
  );

  it("finds saved and pending text across WeMedia stages", async () => {
    const root = await makeTemporaryRoot("whole-work-search-");
    const store = new FolderCatalogStore({
      userDataPath: join(root, "profile")
    });
    const { resource } = await store.createWeMediaBook(
      { title: "自媒体", genre: "观点评论" },
      root
    );
    const index = await store.readWritingWorkspace(
      {
        bookId: resource.id,
        bookType: "wemedia",
        query: { mode: "index" }
      },
      ids.runId
    );
    if (!("bookType" in index) || index.bookType !== "wemedia")
      throw new Error("Expected WeMedia workspace index.");
    const { mode: _mode, bookType: _bookType, ...wemediaWorkspace } = index;
    const call = searchTools(store, {
      wemediaAgentProfile: getDefaultWeMediaAgentProfile(),
      workspaceContext: { wemediaWorkspace }
    });
    expect(await call("search", { query: "通勤" })).toContain("没有找到");
    await call("edit", { kind: "stage", id: "body", append: "通勤一小时。" });
    expect(await call("search", { query: "通勤" })).toContain(
      "kind=stage, id=body"
    );
  });
});
