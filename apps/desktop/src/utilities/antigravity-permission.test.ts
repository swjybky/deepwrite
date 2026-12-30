import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mkdtemp,
  mkdir,
  realpath,
  rm,
  symlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  antigravityPermissionReason,
  deepwriteMcpCall,
  permissionOutcome
} from "./antigravity-permission";

const tools = new Set(["mcp_deepwrite_read"]);
let parent: string;
let cwd: string;
beforeEach(async () => {
  parent = await mkdtemp(join(await realpath(tmpdir()), "dw-ag-permission-"));
  cwd = join(parent, "work-a");
  await mkdir(join(cwd, "素材"), { recursive: true });
  await mkdir(join(cwd, ".agent", "skills"), { recursive: true });
  await mkdir(join(cwd, ".agent", "rules"), { recursive: true });
  await mkdir(join(parent, "work-b"));
  await writeFile(join(cwd, "素材", "note.md"), "Synthetic note");
  await writeFile(join(cwd, "素材", "INDEX.md"), "# Mapped Materials");
  await writeFile(
    join(cwd, ".agent", "rules", "materials.md"),
    "---\ntrigger: always_on\n---\n"
  );
});
afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

const gate = (tool: object) => antigravityPermissionReason(cwd, tool, tools);
describe("Antigravity permission gate", () => {
  it("allows read/search and new edits within the allowed mapping folders", async () => {
    expect(
      await gate({ kind: "read", rawInput: { Path: "素材/note.md" } })
    ).toBeUndefined();
    expect(
      await gate({ kind: "read", rawInput: { Path: "素材/INDEX.md" } })
    ).toBeUndefined();
    expect(
      await gate({
        kind: "read",
        rawInput: { Path: ".agent/rules/materials.md" }
      })
    ).toBeUndefined();
    expect(
      await gate({ kind: "search", rawInput: { SearchDirectory: "素材" } })
    ).toBeUndefined();
    expect(
      await gate({
        kind: "edit",
        rawInput: { Path: "素材/new.md" },
        locations: [{ path: join(cwd, "素材", "new.md") }]
      })
    ).toBeUndefined();
    expect(
      await gate({
        kind: "edit",
        rawInput: { Path: ".agent/skills/example/SKILL.md" }
      })
    ).toBeUndefined();
    // Another agent's folder is out of reach, even for reading.
    for (const kind of ["read", "edit"])
      expect(
        await gate({ kind, rawInput: { Path: ".claude/skills/a/SKILL.md" } })
      ).toBeTruthy();
  });

  it("denies paths from different works, traversal, and contradictory raw paths", async () => {
    expect(
      await gate({
        kind: "edit",
        rawInput: { Path: "../work-a/素材/note.md" }
      })
    ).toBeTruthy();
    expect(
      await gate({
        kind: "read",
        toolCallId: "child-uuid:call_1",
        locations: [{ path: join(parent, "work-b") }],
        rawInput: { Path: "素材/note.md" }
      })
    ).toBeTruthy();
    expect(
      await gate({
        kind: "edit",
        rawInput: { Path: join(parent, "work-b", "note.md") },
        locations: [{ path: join(cwd, "素材", "note.md") }]
      })
    ).toBeTruthy();
  });

  it.skipIf(process.platform === "win32")(
    "denies even in-root links, including unresolved raw paths and links in searched directories",
    async () => {
      await symlink(join(cwd, "素材"), join(cwd, "alias"), "dir");
      await symlink(
        join(parent, "work-b"),
        join(cwd, "素材", "elsewhere"),
        "dir"
      );
      expect(
        await gate({
          kind: "read",
          rawInput: { Path: "alias/note.md" },
          locations: [{ path: join(cwd, "素材", "note.md") }]
        })
      ).toBeTruthy();
      expect(
        await gate({
          kind: "edit",
          rawInput: { Path: "素材/elsewhere/new.md" }
        })
      ).toBeTruthy();
      expect(
        await gate({ kind: "search", rawInput: { Path: "素材" } })
      ).toBeTruthy();
    }
  );

  it("denies commands, unknown kinds, unregistered MCP names, missing paths, and protected edits", async () => {
    expect(
      await gate({
        kind: "other",
        name: "mcp_deepwrite_read",
        toolCallId: "child:call_2"
      })
    ).toBeUndefined();
    for (const tool of [
      { kind: "execute", name: "run_command", rawInput: { Cwd: cwd } },
      { kind: "other", name: "mcp_deepwrite_unregistered" },
      { kind: "delete", rawInput: { Path: "素材/note.md" } },
      { kind: "read", rawInput: { Query: "note" } },
      ...[
        "AGENTS.md",
        "素材/INDEX.md",
        ".deepwrite/manifest.json",
        ".agent/rules/deepwrite.md",
        ".agent/rules/materials.md",
        ".agent/agents/writer.md"
      ].map((Path) => ({ kind: "edit", rawInput: { Path } }))
    ])
      expect(await gate(tool)).toBeTruthy();
    expect(
      permissionOutcome([{ kind: "allow_always", optionId: "always" }], true)
    ).toEqual({ outcome: { outcome: "cancelled" } });
    expect(
      permissionOutcome([{ kind: "reject_once", optionId: "deny" }], false)
    ).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
  });

  it("lets subagents call registered DeepWrite tools through the MCP dispatcher", async () => {
    const dispatched = (input: object) => ({
      kind: "other",
      name: "call_mcp_tool",
      toolCallId: "child:call_3",
      rawInput: input
    });
    const read = dispatched({
      ServerName: "deepwrite_work",
      ToolName: "read",
      Arguments: '{"documentId":"plot"}'
    });
    expect(await gate(read)).toBeUndefined();
    expect(deepwriteMcpCall(read)).toEqual({
      name: "read",
      args: { documentId: "plot" }
    });
    expect(
      deepwriteMcpCall({
        kind: "other",
        name: "mcp_deepwrite_read",
        args: { documentId: "plot" }
      })
    ).toEqual({ name: "read", args: { documentId: "plot" } });
    const contextEdit = dispatched({
      ServerName: "deepwrite_work",
      ToolName: "edit",
      Arguments: JSON.stringify({
        kind: "agents_md",
        id: "agents_md",
        content: "# 长期约定\n\n少用感叹号。",
        overwrite_mode: "replace_all"
      })
    });
    expect(
      await antigravityPermissionReason(
        cwd,
        contextEdit,
        new Set(["mcp_deepwrite_read", "mcp_deepwrite_edit"])
      )
    ).toBeTruthy();
    const direct = {
      kind: "other",
      name: "mcp_deepwrite_edit",
      toolCallId: "parent",
      args: { id: "AGENTS.md", append: "ok" }
    };
    const edits = new Set(["mcp_deepwrite_edit"]);
    // An older skill may still call write, the former second name of edit.
    expect(
      await antigravityPermissionReason(
        cwd,
        { ...direct, name: "mcp_deepwrite_write" },
        edits
      )
    ).toBeUndefined();
    for (const args of [
      { kind: "manual_revision", id: "experience", append: "x" },
      { id: "manual_revision_experience", append: "x" }
    ]) {
      expect(
        await antigravityPermissionReason(cwd, { ...direct, args }, edits)
      ).toBeUndefined();
      expect(
        await antigravityPermissionReason(
          cwd,
          { ...direct, args, toolCallId: "child:call" },
          edits
        )
      ).toContain("Only the main agent");
    }
    expect(
      await antigravityPermissionReason(cwd, direct, edits)
    ).toBeUndefined();
    // Main agent calling via call_mcp_tool or mcp_deepwrite_work_ must not be falsely treated as a subagent.
    expect(
      await antigravityPermissionReason(
        cwd,
        {
          kind: "other",
          name: "call_mcp_tool",
          toolCallId: "parent_ctx_edit",
          rawInput: {
            ServerName: "deepwrite_work",
            ToolName: "edit",
            Arguments: JSON.stringify({
              kind: "agents_md",
              id: "agents_md",
              append: "\n保持克制。"
            })
          }
        },
        edits
      )
    ).toBeUndefined();
    expect(
      await antigravityPermissionReason(
        cwd,
        {
          kind: "other",
          name: "mcp_deepwrite_work_edit",
          toolCallId: "parent_work_edit",
          args: { id: "agents_md", append: "\n保持克制。" }
        },
        edits
      )
    ).toBeUndefined();
    expect(
      await antigravityPermissionReason(
        cwd,
        { ...direct, toolCallId: "child:edit" },
        edits
      )
    ).toBeTruthy();
    const nativeAgentsMdReason = await gate({
      kind: "edit",
      rawInput: { Path: "AGENTS.md" }
    });
    expect(nativeAgentsMdReason).toContain("agents_md");
    const proposals = new Set([
      "mcp_deepwrite_graph_propose_map",
      "mcp_deepwrite_propose_distilled_experience",
      "mcp_deepwrite_list_dw_presets",
      "mcp_deepwrite_read_dw_preset",
      "mcp_deepwrite_propose_dw_preset_change"
    ]);
    for (const tool of [
      "graph_propose_map",
      "propose_distilled_experience",
      "list_dw_presets",
      "read_dw_preset",
      "propose_dw_preset_change"
    ]) {
      const main = {
        kind: "other",
        name: "mcp_deepwrite_" + tool,
        toolCallId: "parent",
        args: { summary: "s" }
      };
      expect(
        await antigravityPermissionReason(cwd, main, proposals)
      ).toBeUndefined();
      expect(
        await antigravityPermissionReason(
          cwd,
          {
            kind: "other",
            name: "call_mcp_tool",
            toolCallId: "parent_dispatch",
            rawInput: {
              ServerName: "deepwrite_work",
              ToolName: tool,
              Arguments: { summary: "s" }
            }
          },
          proposals
        )
      ).toBeUndefined();
      for (const member of [
        { ...main, toolCallId: "child:call" },
        { ...main, toolCallId: undefined },
        dispatched({
          ServerName: "deepwrite_work",
          ToolName: tool,
          Arguments: {}
        })
      ])
        expect(
          await antigravityPermissionReason(cwd, member, proposals)
        ).toContain("Only the main agent");
    }
    for (const input of [
      { ServerName: "other", ToolName: "read", Arguments: {} },
      { ServerName: "deepwrite", ToolName: "unregistered", Arguments: {} },
      { ServerName: "deepwrite", ToolName: "read", Arguments: "{" }
    ])
      expect(await gate(dispatched(input))).toBeTruthy();
  });

  it("blocks subagents from editing mystery board_spec while allowing the main agent", async () => {
    const edits = new Set(["mcp_deepwrite_edit", "mcp_deepwrite_write"]);
    const boardArgs = {
      kind: "board_spec",
      board_spec: { playerCount: 7, narrativePerson: "first" }
    };
    // Main agent allowed
    expect(
      await antigravityPermissionReason(
        cwd,
        {
          kind: "other",
          name: "mcp_deepwrite_edit",
          toolCallId: "parent_call_1",
          args: boardArgs
        },
        edits
      )
    ).toBeUndefined();
    // Subagents denied (child toolCallId, missing toolCallId, call_mcp_tool, and legacy write alias)
    for (const call of [
      {
        kind: "other",
        name: "mcp_deepwrite_edit",
        toolCallId: "child_1:call_2",
        args: boardArgs
      },
      {
        kind: "other",
        name: "mcp_deepwrite_edit",
        args: boardArgs
      },
      {
        kind: "other",
        name: "call_mcp_tool",
        toolCallId: "child_1:call_3",
        rawInput: {
          ServerName: "deepwrite_work",
          ToolName: "edit",
          Arguments: JSON.stringify(boardArgs)
        }
      },
      {
        kind: "other",
        name: "call_mcp_tool",
        toolCallId: "child_1:call_4",
        rawInput: {
          ServerName: "deepwrite_work",
          ToolName: "write",
          Arguments: JSON.stringify(boardArgs)
        }
      }
    ]) {
      expect(await antigravityPermissionReason(cwd, call, edits)).toBeTruthy();
    }
  });
});
