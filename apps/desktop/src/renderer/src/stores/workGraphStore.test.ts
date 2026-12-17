import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import {
  defaultWorkGraphAutoUpdateSettings,
  type WorkGraphDocument,
  type WorkGraphBookRef
} from "@deepwrite/contracts/renderer";
import {
  isGraphViewTabAllowedForDocument as allowed,
  resolveWorkGraphQuickTarget
} from "../utils/workGraphView";
import { useWorkGraphStore } from "./workGraphStore";
import zh from "../i18n/messages/components/workGraphs/zh-CN";
import en from "../i18n/messages/components/workGraphs/en-US";
const book: WorkGraphBookRef = { projectType: "script", projectId: "script-1" };
function setup() {
  setActivePinia(createPinia());
  const time = new Date().toISOString();
  const doc: WorkGraphDocument = {
    schemaVersion: 1,
    id: "graph_1",
    title: "Cast",
    createdAt: time,
    updatedAt: time,
    kind: "character_relation",
    suppressedKeys: [],
    sourceCursor: { lastUpdatedAt: time, documentHashes: {} },
    payload: {
      renderer: "network",
      layoutMode: "force_cluster",
      nodes: [
        {
          id: "a",
          label: "A",
          importance: 1,
          origin: "agent",
          position: { x: 1, y: 2, pinned: false }
        }
      ],
      groups: [],
      edges: []
    }
  };
  const entry = {
    id: doc.id,
    kind: doc.kind,
    title: doc.title,
    updatedAt: time,
    nodeCount: 1,
    edgeCount: 0,
    order: 0,
    hasPendingPatch: false
  };
  const manifest = {
    schemaVersion: 1,
    autoUpdate: defaultWorkGraphAutoUpdateSettings("script"),
    graphs: [entry]
  };
  const api = {
    list: vi.fn(async () => structuredClone(manifest)),
    read: vi.fn(async () => structuredClone(doc)),
    save: vi.fn(async ({ document }: { document: WorkGraphDocument }) =>
      Object.assign(doc, document)
    ),
    applyPatch: vi.fn(async () => {
      doc.pendingPatch = null;
      return { document: doc };
    }),
    discardPendingPatch: vi.fn(async () => {
      doc.pendingPatch = null;
      return doc;
    }),
    triggerAutoUpdate: vi.fn(async () => ({ scheduled: true }))
  };
  const subscribe = vi.fn((_callback: (event: unknown) => void) => vi.fn());
  vi.stubGlobal("window", {
    deepwrite: { workGraphs: api, events: { subscribe } }
  });
  const store = useWorkGraphStore();
  const notify = (reason: string) =>
    subscribe.mock.calls[0]![0]({
      type: "workGraphs.updated",
      payload: { book, graphId: doc.id, reason }
    });
  return { store, api, doc, manifest, notify };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("work graphs", () => {
  it("refreshes on events, preserves selection and handles deletion", async () => {
    const { store, doc, manifest, notify } = setup();
    await store.openGraphWorkspace(book, { locateLabel: "A" });
    expect(store.focusNodeId).toBe("a");
    doc.title = "Revised";
    notify("rename");
    await vi.waitFor(() => expect(store.activeDocument?.title).toBe("Revised"));
    expect(store.selectedItem?.id).toBe("a");
    manifest.graphs = [];
    notify("delete");
    await vi.waitFor(() => expect(store.activeDocument).toBeNull());
    expect(store.selectedItem).toBeNull();
    expect(store.focusNodeId).toBeNull();
  });
  it("drains edits made during a save with the latest timestamp before switching", async () => {
    const { store, api, doc, notify, manifest } = setup();
    manifest.graphs.push({ ...manifest.graphs[0]!, id: "graph_other" });
    await store.openGraphWorkspace(book);
    const next = new Date(Date.parse(doc.updatedAt) + 100).toISOString();
    api.save.mockImplementationOnce(async ({ document }) => {
      notify("save");
      store.activeDocument!.title = "Changed again";
      store.saveDocumentDebounced();
      return { ...document, updatedAt: next };
    });
    api.read.mockResolvedValueOnce({ ...doc, id: "graph_other" });
    store.saveDocumentDebounced();
    await store.selectGraph("graph_other");
    expect(store.activeGraphId).toBe("graph_other");
    expect(api.save.mock.calls[1]![0].document).toMatchObject({
      updatedAt: next,
      title: "Changed again"
    });
  });
  it("debounces edits for 800 ms and remembers deleted agent nodes", async () => {
    vi.useFakeTimers();
    const { store, api } = setup();
    await store.openGraphWorkspace(book, { locateLabel: "A" });
    store.saveDocumentDebounced();
    await vi.advanceTimersByTimeAsync(300);
    store.deleteItem(store.selectedItem!);
    await vi.advanceTimersByTimeAsync(799);
    expect(api.save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(api.save).toHaveBeenCalledOnce();
    expect(api.save.mock.calls[0]![0].document.suppressedKeys).toHaveLength(1);
    store.saveDocumentDebounced();
    await store.flushSave();
    expect(api.save).toHaveBeenCalledTimes(2);
  });
  it("applies and discards the persisted pending patch and runs manual extraction", async () => {
    const { store, api, doc } = setup();
    const pending = {
      summary: "change",
      trigger: "manual" as const,
      generatedAt: doc.updatedAt,
      patch: { summary: "change" }
    };
    doc.pendingPatch = pending;
    await store.openGraphWorkspace(book);
    await store.applyPatch(doc.id);
    expect(api.applyPatch).toHaveBeenCalledWith({ book, graphId: doc.id });
    expect(store.activeDocument?.pendingPatch).toBeNull();
    doc.pendingPatch = pending;
    await store.loadManifest();
    await store.discardPendingPatch(doc.id);
    expect(api.discardPendingPatch).toHaveBeenCalledWith({
      book,
      graphId: doc.id
    });
    expect(store.activeDocument?.pendingPatch).toBeNull();
    await store.triggerManualUpdate(doc.id);
    expect(api.triggerAutoUpdate).toHaveBeenCalledWith({
      book,
      graphId: doc.id,
      trigger: "manual",
      force: true
    });
  });
  it("keeps every manuscript body and non-creation domain free of graph tabs", () => {
    expect(
      allowed({ workspaceType: "long", key: "chapter:1", role: "body" })
    ).toBe(false);
    for (const workspaceType of ["short", "script"]) {
      expect(
        allowed({ workspaceType, stageId: "draft", draftFileKind: "body" })
      ).toBe(false);
      expect(
        allowed({
          workspaceType,
          stageId: "draft",
          draftFileKind: "character-state"
        })
      ).toBe(workspaceType === "script");
      expect(allowed({ workspaceType, stageId: "character_design" })).toBe(
        true
      );
      expect(allowed({ workspaceType, stageId: "worldbuilding" })).toBe(true);
    }
    for (const key of [
      "character-overview",
      "worldbuilding:world_factions",
      "worldbuilding:world_geography:item:1"
    ])
      expect(allowed({ workspaceType: "long", key })).toBe(true);
    expect(
      allowed({
        workspaceType: "long",
        key: "character-group:a",
        role: "relationships"
      })
    ).toBe(true);
    expect(
      allowed({
        workspaceType: "long",
        key: "character-group:a",
        role: "core-profile"
      })
    ).toBe(false);
    expect(
      allowed({ workspaceType: "academic", stageId: "worldbuilding" })
    ).toBe(false);
  });
  it("ships matching feature translation keys and parameters", () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(zh) as (keyof typeof zh)[])
      expect(zh[key].match(/\{\w+\}/g)?.sort()).toEqual(
        en[key].match(/\{\w+\}/g)?.sort()
      );
  });
  it("opens floating graphs directly on a cold store and tracks pending patches", async () => {
    const { store, doc, manifest } = setup();
    manifest.graphs[0]!.hasPendingPatch = true;
    await store.refreshCounts(book);
    expect(store.hasPendingPatchForBook(book.projectId)).toBe(true);
    expect(store.hasPendingPatchForBook("other-book")).toBe(false);
    await store.openFloatingGraph(book, {
      kind: "character_relation",
      locateLabel: "A"
    });
    expect(store.standaloneOpen).toBe(false);
    expect(store.floatingGraph).toEqual({ book, graphId: doc.id });
    expect(store.focusNodeId).toBe("a");
    store.closeFloating();
    expect(store.floatingGraph).toBeNull();
    manifest.graphs[0]!.hasPendingPatch = false;
    await store.refreshCounts(book);
    expect(store.hasPendingPatchForBook(book.projectId)).toBe(false);
  });
  it("resolves smart work graph quick-entry targets and hides unsupported genres", () => {
    expect(
      resolveWorkGraphQuickTarget({
        activeFeature: "long-workspace",
        longBookId: "long-1",
        longSelection: {
          key: "character-group:protagonist",
          characterId: "char-1",
          title: "林雾"
        }
      })
    ).toEqual({
      book: { projectType: "long", projectId: "long-1" },
      options: {
        kind: "character_relation",
        locateEntityId: "char-1",
        locateLabel: "林雾"
      }
    });
    expect(
      resolveWorkGraphQuickTarget({
        activeFeature: "long-workspace",
        longBookId: "long-1",
        longSelection: {
          key: "worldbuilding:world_factions",
          worldbuildingItemId: "fac-1",
          title: "白塔"
        }
      })
    ).toEqual({
      book: { projectType: "long", projectId: "long-1" },
      options: {
        kind: "faction_relation",
        locateEntityId: "fac-1",
        locateLabel: "白塔"
      }
    });
    expect(
      resolveWorkGraphQuickTarget({
        activeFeature: "long-workspace",
        longBookId: "long-1",
        longSelection: { key: "worldbuilding:world_geography" }
      })
    ).toEqual({
      book: { projectType: "long", projectId: "long-1" },
      options: { kind: "world_map" }
    });
    expect(
      resolveWorkGraphQuickTarget({
        activeFeature: "long-workspace",
        longBookId: "long-1",
        longSelection: { key: "chapter:ch-1" }
      })
    ).toEqual({
      book: { projectType: "long", projectId: "long-1" },
      options: {}
    });
    expect(
      resolveWorkGraphQuickTarget({
        activeFeature: "conversation",
        document: {
          domain: "creation",
          workspaceType: "short",
          workspaceId: "short-1",
          stageId: "character_design",
          characterItemId: "char-2",
          title: "沈青"
        }
      })
    ).toEqual({
      book: { projectType: "short", projectId: "short-1" },
      options: {
        kind: "character_relation",
        locateEntityId: "char-2",
        locateLabel: "沈青"
      }
    });
    expect(
      resolveWorkGraphQuickTarget({
        activeFeature: "conversation",
        document: {
          domain: "creation",
          workspaceType: "script",
          workspaceId: "script-1",
          stageId: "worldbuilding"
        }
      })
    ).toEqual({
      book: { projectType: "script", projectId: "script-1" },
      options: { kind: "world_map" }
    });
    expect(
      resolveWorkGraphQuickTarget({
        activeFeature: "conversation",
        document: {
          domain: "creation",
          workspaceType: "short",
          workspaceId: "short-1",
          stageId: "draft",
          draftFileKind: "body"
        }
      })
    ).toEqual({
      book: { projectType: "short", projectId: "short-1" },
      options: {}
    });
    for (const doc of [
      {
        domain: "creation",
        workspaceType: "academic",
        workspaceId: "acad-1"
      },
      {
        domain: "creation",
        workspaceType: "wemedia",
        workspaceId: "wm-1"
      },
      {
        domain: "creation",
        workspaceType: "mystery",
        workspaceId: "mys-1"
      },
      {
        domain: "skill",
        workspaceType: "short",
        workspaceId: "short-1"
      },
      {
        domain: "creation",
        workspaceType: "short"
      }
    ]) {
      expect(
        resolveWorkGraphQuickTarget({
          activeFeature: "conversation",
          document: doc
        })
      ).toBeNull();
    }
    expect(
      resolveWorkGraphQuickTarget({
        activeFeature: "mystery-workspace",
        document: {
          domain: "creation",
          workspaceType: "short",
          workspaceId: "short-1"
        }
      })
    ).toBeNull();
  });
});
