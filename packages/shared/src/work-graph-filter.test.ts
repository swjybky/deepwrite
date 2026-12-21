import { describe, it, expect } from "vitest";
import {
  collectNetworkStages,
  filterNetworkPayload,
  resolveNodeRoleTier
} from "./work-graph-filter";
import { network, node } from "./work-graph-fixtures.test-support";

describe("work-graph-filter", () => {
  it("resolves explicit roleTier first and falls back to long character group", () => {
    const groups = new Map([
      ["char_1", "protagonist"],
      ["char_2", "passerby"],
      ["char_3", "custom_villain"]
    ]);
    expect(
      resolveNodeRoleTier(
        {
          roleTier: "major_supporting",
          sourceRef: {
            workspace: "long",
            entityKind: "long_character",
            entityId: "char_1"
          }
        },
        groups
      )
    ).toBe("major_supporting");
    expect(
      resolveNodeRoleTier(
        {
          sourceRef: {
            workspace: "long",
            entityKind: "long_character",
            entityId: "char_2"
          }
        },
        groups
      )
    ).toBe("passerby");
    expect(
      resolveNodeRoleTier(
        {
          sourceRef: {
            workspace: "long",
            entityKind: "long_character",
            entityId: "char_3"
          }
        },
        groups
      )
    ).toBeUndefined();
  });

  it("collects stages from nodes and edges ordered by book volume order", () => {
    const payload = {
      ...network(),
      nodes: [
        { ...node("a"), stages: ["第二卷", "番外"] },
        { ...node("b"), stages: ["第一卷"] }
      ],
      edges: [
        {
          id: "e1",
          source: "a",
          target: "b",
          label: "同门",
          directed: false,
          polarity: "positive" as const,
          strength: 2 as const,
          stage: "第三卷",
          origin: "agent" as const
        },
        {
          id: "e2",
          source: "a",
          target: "b",
          label: "师徒",
          directed: true,
          polarity: "positive" as const,
          strength: 3 as const,
          stage: "all",
          origin: "agent" as const
        }
      ]
    };
    expect(
      collectNetworkStages(payload, ["第一卷", "第二卷", "第三卷"])
    ).toEqual(["第一卷", "第二卷", "第三卷", "番外"]);
  });

  it("filters both nodes and edges by volume/stage and keeps global edges only between active volume nodes", () => {
    const payload = {
      ...network(),
      nodes: [
        {
          ...node("hero"),
          roleTier: "protagonist" as const,
          stages: ["第一卷", "第二卷"]
        },
        {
          ...node("v1_ally"),
          roleTier: "major_supporting" as const,
          stages: ["第一卷"]
        },
        {
          ...node("v2_ally"),
          roleTier: "major_supporting" as const,
          stages: ["第二卷"]
        },
        {
          ...node("v2_passerby"),
          roleTier: "passerby" as const,
          stages: ["第二卷"]
        }
      ],
      edges: [
        {
          id: "e_v1",
          source: "hero",
          target: "v1_ally",
          label: "同伴",
          directed: false,
          polarity: "positive" as const,
          strength: 2 as const,
          stage: "第一卷",
          origin: "agent" as const
        },
        {
          id: "e_global_v1",
          source: "hero",
          target: "v1_ally",
          label: "青梅竹马",
          directed: false,
          polarity: "positive" as const,
          strength: 3 as const,
          origin: "agent" as const
        },
        {
          id: "e_v2",
          source: "hero",
          target: "v2_ally",
          label: "结盟",
          directed: false,
          polarity: "positive" as const,
          strength: 2 as const,
          stage: "第二卷",
          origin: "agent" as const
        },
        {
          id: "e_global_v2",
          source: "hero",
          target: "v2_ally",
          label: "宿命对手",
          directed: false,
          polarity: "complex" as const,
          strength: 3 as const,
          stage: "all",
          origin: "agent" as const
        },
        {
          id: "e_passerby",
          source: "hero",
          target: "v2_passerby",
          label: "问路",
          directed: true,
          polarity: "neutral" as const,
          strength: 1 as const,
          stage: "第二卷",
          origin: "agent" as const
        }
      ]
    };

    const v2All = filterNetworkPayload(payload, { stage: "第二卷" });
    expect(v2All.nodes.map((n) => n.id)).toEqual([
      "hero",
      "v2_ally",
      "v2_passerby"
    ]);
    expect(v2All.edges.map((e) => e.id)).toEqual([
      "e_v2",
      "e_global_v2",
      "e_passerby"
    ]);

    const v2NoPasserby = filterNetworkPayload(payload, {
      stage: "第二卷",
      visibleTiers: new Set([
        "protagonist",
        "major_supporting",
        "minor_supporting"
      ])
    });
    expect(v2NoPasserby.nodes.map((n) => n.id)).toEqual(["hero", "v2_ally"]);
    expect(v2NoPasserby.edges.map((e) => e.id)).toEqual([
      "e_v2",
      "e_global_v2"
    ]);
  });

  it("falls back to stage edge endpoints for legacy graphs without node.stages", () => {
    const payload = {
      ...network(),
      nodes: [node("a"), node("b"), node("c")],
      edges: [
        {
          id: "e1",
          source: "a",
          target: "b",
          label: "交锋",
          directed: true,
          polarity: "negative" as const,
          strength: 2 as const,
          stage: "第二卷",
          origin: "agent" as const
        }
      ]
    };
    const filtered = filterNetworkPayload(payload, { stage: "第二卷" });
    expect(filtered.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(filtered.edges.map((e) => e.id)).toEqual(["e1"]);
  });

  it("keeps untiered legacy nodes visible when hiding only passersby", () => {
    const payload = {
      ...network(),
      nodes: [
        { ...node("hero"), roleTier: "protagonist" as const },
        node("legacy"),
        { ...node("extra"), roleTier: "passerby" as const }
      ],
      edges: []
    };
    const filtered = filterNetworkPayload(payload, {
      visibleTiers: new Set([
        "protagonist",
        "major_supporting",
        "minor_supporting"
      ])
    });
    expect(filtered.nodes.map((n) => n.id)).toEqual(["hero", "legacy"]);
  });
});
