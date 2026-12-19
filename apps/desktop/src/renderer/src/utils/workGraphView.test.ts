import { describe, expect, it } from "vitest";
import type {
  GeoMapPayload,
  NetworkGraphPayload,
  WorkGraphPatch
} from "@deepwrite/contracts/renderer";
import { locale } from "../i18n";
import { graphPatchAffectedIds, graphPatchChangeRows } from "./workGraphView";

const networkBefore: NetworkGraphPayload = {
  renderer: "network",
  layoutMode: "force_cluster",
  groups: [],
  nodes: [
    {
      id: "n_sd",
      label: "沈渡",
      importance: 3,
      origin: "agent",
      position: { x: 0, y: 0, pinned: false }
    },
    {
      id: "n_gcf",
      label: "顾长风",
      importance: 2,
      origin: "agent",
      position: { x: 100, y: 0, pinned: false }
    },
    {
      id: "n_lsn",
      label: "陆三娘",
      importance: 1,
      origin: "agent",
      position: { x: 0, y: 100, pinned: false }
    }
  ],
  edges: [
    {
      id: "e_same",
      source: "n_sd",
      target: "n_gcf",
      label: "同门",
      directed: false,
      polarity: "neutral",
      strength: 2,
      origin: "agent"
    },
    {
      id: "e_save",
      source: "n_lsn",
      target: "n_sd",
      label: "救命之恩",
      directed: true,
      polarity: "positive",
      strength: 2,
      origin: "agent"
    }
  ]
};

describe("graphPatchChangeRows", () => {
  it("formats added, updated, and removed characters and edges in zh-CN", () => {
    const prev = locale.value;
    locale.value = "zh-CN";
    try {
      const patch: WorkGraphPatch = {
        summary: "依据第 11–12 章更新",
        addNodes: [
          {
            id: "n_lqh",
            label: "柳青禾",
            importance: 2,
            origin: "agent",
            position: { x: 0, y: 0, pinned: false }
          },
          {
            id: "n_xy",
            label: "萧衍",
            importance: 2,
            origin: "agent",
            position: { x: 0, y: 0, pinned: false }
          }
        ],
        addEdges: [
          {
            id: "e_master",
            source: "n_sd",
            target: "n_lqh",
            label: "师徒",
            directed: true,
            polarity: "positive",
            strength: 2,
            origin: "agent"
          },
          {
            id: "e_hunt",
            source: "n_xy",
            target: "n_sd",
            label: "追杀",
            directed: true,
            polarity: "negative",
            strength: 3,
            origin: "agent"
          }
        ],
        updateEdges: [
          {
            id: "e_same",
            label: "反目",
            polarity: "negative"
          }
        ],
        removeEdgeIds: ["e_save"]
      };
      const rows = graphPatchChangeRows(
        patch,
        networkBefore,
        "character_relation"
      );
      expect(rows).toEqual([
        { label: "新增人物", value: "柳青禾、萧衍" },
        {
          label: "新增关系",
          value: "沈渡 → 柳青禾「师徒」；萧衍 → 沈渡「追杀」"
        },
        {
          label: "修改关系",
          value: "沈渡 — 顾长风：「同门」改为「反目」"
        },
        {
          label: "移除关系",
          value: "陆三娘 → 沈渡「救命之恩」",
          tone: "danger"
        }
      ]);
      expect(graphPatchAffectedIds(patch)).toEqual([
        "n_lqh",
        "n_xy",
        "e_master",
        "e_hunt",
        "e_same"
      ]);
    } finally {
      locale.value = prev;
    }
  });

  it("uses faction wording for faction_relation and danger tone for removed nodes", () => {
    const prev = locale.value;
    locale.value = "zh-CN";
    try {
      const rows = graphPatchChangeRows(
        {
          summary: "势力变化",
          addNodes: [
            {
              id: "f1",
              label: "白鹭门",
              importance: 3,
              origin: "agent",
              position: { x: 0, y: 0, pinned: false }
            }
          ],
          updateNodes: [{ id: "n_sd", label: "沈渡（掌门）" }],
          removeNodeIds: ["n_lsn"]
        },
        networkBefore,
        "faction_relation"
      );
      expect(rows).toEqual([
        { label: "新增势力", value: "白鹭门" },
        { label: "修改势力", value: "「沈渡」改为「沈渡（掌门）」" },
        { label: "移除势力", value: "陆三娘", tone: "danger" }
      ]);
    } finally {
      locale.value = prev;
    }
  });

  it("formats geo_map regions, locations, and routes in en-US", () => {
    const prev = locale.value;
    locale.value = "en-US";
    try {
      const geoBefore: GeoMapPayload = {
        renderer: "geo_map",
        canvasSize: { width: 1600, height: 1000 },
        mapStyle: "minimal",
        regions: [
          {
            id: "r1",
            label: "North",
            colorToken: "accent",
            polygon: [
              [0, 0],
              [100, 0],
              [100, 100]
            ],
            labelAnchor: { x: 50, y: 50 }
          }
        ],
        locations: [
          {
            id: "l1",
            label: "Harbor",
            importance: 2,
            origin: "agent",
            x: 10,
            y: 20,
            pinned: false,
            category: "city"
          }
        ],
        routes: []
      };
      const rows = graphPatchChangeRows(
        {
          summary: "Expand map",
          addLocations: [
            {
              id: "l2",
              label: "Citadel",
              importance: 3,
              origin: "agent",
              x: 80,
              y: 90,
              pinned: false,
              category: "capital"
            }
          ],
          addRoutes: [
            {
              id: "rt1",
              source: "l1",
              target: "l2",
              label: "King's Road",
              routeType: "road",
              origin: "agent"
            }
          ],
          removeRegionIds: ["r1"]
        },
        geoBefore,
        "world_map"
      );
      expect(rows).toEqual([
        { label: "Added locations", value: "Citadel" },
        { label: "Added routes", value: "Harbor → Citadel “King's Road”" },
        { label: "Removed regions", value: "North", tone: "danger" }
      ]);
    } finally {
      locale.value = prev;
    }
  });

  it("returns empty array when patch has no structural changes", () => {
    expect(
      graphPatchChangeRows({ summary: "No changes" }, networkBefore)
    ).toEqual([]);
  });
});
