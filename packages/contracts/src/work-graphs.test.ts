import { describe, it, expect } from "vitest";
import {
  WorkGraphIndexManifestSchema,
  WorkGraphDocumentSchema,
  WorkGraphPatchSchema,
  WorkGraphCommandEnvelopeSchema,
  WorkGraphBookRefSchema
} from "./work-graphs";
import { CommandEnvelopeSchema } from "./system";
import { createEnvelope } from "./envelope";
import { safeSyncFile } from "./device-sync/value";
import {
  WORK_GRAPH_BUILTIN_SKILLS,
  getWorkGraphBuiltinSkillInstructions,
  getWorkGraphBuiltinSkillsForWorkspace,
  hasWorkGraphExcludePasserbyDirective,
  matchWorkGraphBuiltinSkillCommand
} from "./builtin-workspace-skills";

describe("work graph contracts", () => {
  it("validates book refs and rejects unsupported project types", () => {
    for (const projectType of ["short", "script", "long", "mystery"] as const)
      expect(
        WorkGraphBookRefSchema.safeParse({ projectType, projectId: "a" })
          .success
      ).toBe(true);
    expect(
      WorkGraphBookRefSchema.safeParse({
        projectType: "academic",
        projectId: "a"
      }).success
    ).toBe(false);
  });
  it("validates the envelope in both dispatchers, rejecting path traversal and malformed updates", () => {
    const book = { projectType: "mystery", projectId: "bookA" };
    const command = createEnvelope(
      "workGraphs.read",
      { book, graphId: "graph_a" },
      { id: "r" }
    );
    expect(CommandEnvelopeSchema.parse(command)).toEqual(command);
    expect(
      WorkGraphCommandEnvelopeSchema.safeParse({
        ...command,
        payload: { book, graphId: "../graph_a" }
      }).success
    ).toBe(false);
    expect(
      WorkGraphPatchSchema.parse({
        summary: "one",
        updateNodes: [{ id: "bob", subtitle: "king" }]
      }).updateNodes
    ).toHaveLength(1);
    expect(
      WorkGraphPatchSchema.safeParse({
        summary: "a",
        updateNodes: [{ subtitle: "king" }]
      }).success
    ).toBe(false);
  });
  it("keeps identity out of files and rejects incompatible renderers", () => {
    const time = new Date().toISOString();
    const doc = {
      id: "graph_a",
      title: "test",
      schemaVersion: 1,
      createdAt: time,
      updatedAt: time,
      suppressedKeys: [],
      sourceCursor: { lastUpdatedAt: time, documentHashes: {} },
      kind: "custom_network",
      payload: {
        renderer: "network",
        layoutMode: "hierarchical",
        groups: [],
        nodes: [],
        edges: []
      }
    };
    expect(WorkGraphDocumentSchema.parse(doc)).toEqual(doc);
    expect(
      WorkGraphDocumentSchema.safeParse({ ...doc, bookId: "book" }).success
    ).toBe(false);
    expect(
      WorkGraphDocumentSchema.safeParse({ ...doc, kind: "world_map" }).success
    ).toBe(false);
    expect(
      WorkGraphIndexManifestSchema.safeParse({
        schemaVersion: 1,
        bookId: "book",
        graphs: []
      }).success
    ).toBe(false);
  });
  it("syncs visible graph JSON only", () => {
    for (const file of ["graphs/index.json", "graphs/graph_abc.json"])
      expect(safeSyncFile(file)).toBe(true);
    for (const file of [
      ".deepwrite/graph-history/graph_a/snap_1.json.gz",
      "graphs/a/b.json",
      "graphs/../index.json",
      "graphs/x.tmp-a.json"
    ])
      expect(safeSyncFile(file)).toBe(false);
  });
  it("matches both command languages, respecting workspace and token boundaries", () => {
    expect(getWorkGraphBuiltinSkillsForWorkspace("mystery")).toEqual([]);
    for (const workspace of ["long", "short", "script"]) {
      const skills = getWorkGraphBuiltinSkillsForWorkspace(workspace);
      expect(skills).toHaveLength(4);
      expect(
        skills.find((s) => s.graphKind === "world_map")?.labels["en-US"]
      ).toBe(
        workspace === "script" ? "generate-scene-map" : "generate-world-map"
      );
    }
    for (const skill of WORK_GRAPH_BUILTIN_SKILLS) {
      expect(skill.isBuiltin && skill.pinned).toBe(true);
      for (const label of Object.values(skill.labels))
        expect(
          matchWorkGraphBuiltinSkillCommand("/" + label + "  1-4")
        ).toEqual({
          skillId: skill.id,
          graphKind: skill.graphKind,
          remainder: "1-4"
        });
    }
    expect(
      matchWorkGraphBuiltinSkillCommand("/generate-scene-map-extra")
    ).toBeNull();
    expect(matchWorkGraphBuiltinSkillCommand("text /更新作品图谱")).toBeNull();
  });
  it("validates roleTier, node stages, generationPolicy and exclude-passerby directives", () => {
    const time = new Date().toISOString();
    const doc = {
      id: "graph_char",
      title: "人物关系图",
      schemaVersion: 1,
      createdAt: time,
      updatedAt: time,
      suppressedKeys: [],
      sourceCursor: { lastUpdatedAt: time, documentHashes: {} },
      kind: "character_relation",
      generationPolicy: { excludePasserby: true },
      payload: {
        renderer: "network",
        layoutMode: "force_cluster",
        groups: [],
        nodes: [
          {
            id: "n1",
            label: "林渊",
            importance: 3,
            roleTier: "protagonist",
            stages: ["第一卷", "第二卷"],
            origin: "agent",
            position: { x: 0, y: 0, pinned: false }
          }
        ],
        edges: []
      }
    };
    expect(WorkGraphDocumentSchema.parse(doc)).toEqual(doc);
    expect(
      hasWorkGraphExcludePasserbyDirective("/生成人物关系图 排除路人")
    ).toBe(true);
    expect(
      hasWorkGraphExcludePasserbyDirective(
        "/generate-character-graph exclude passersby"
      )
    ).toBe(true);
    expect(
      getWorkGraphBuiltinSkillInstructions(
        "long",
        "character_relation",
        "zh-CN"
      )
    ).toContain("role_tier");
    for (const locale of ["zh-CN", "en-US"] as const) {
      const charInstructions = getWorkGraphBuiltinSkillInstructions(
        "long",
        "character_relation",
        locale
      );
      expect(charInstructions).toContain("exists: false");
      expect(charInstructions).toContain('kind="character_relation"');
      expect(charInstructions).toContain('target_mode="create_new"');
      const mapInstructions = getWorkGraphBuiltinSkillInstructions(
        "long",
        "world_map",
        locale
      );
      expect(mapInstructions).toContain("exists: false");
      expect(mapInstructions).toContain('target_mode="create_new"');
      expect(mapInstructions).not.toContain('kind="world_map"');
    }
  });
});
