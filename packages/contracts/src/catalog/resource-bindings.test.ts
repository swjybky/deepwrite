import { describe, expect, it } from "vitest";
import {
  LinkedResourceEntriesByLibrarySchema,
  canonicalizeResourceEntryBindings,
  collectAllBoundLibraryIds,
  getLibraryBindingMode,
  removeEntrySelection,
  resolveResourceBindings,
  rewriteMovedEntryBindings,
  setLibrariesWholeSelection,
  toggleEntrySelection,
  toggleWholeLibrarySelection,
  withOptionalResourceEntryBindings,
  type ResourceBindingSelectionState
} from "./resource-bindings";
import {
  syncDependencies,
  withoutSyncReferences
} from "../device-sync/dependencies";
import { mergeSyncItems } from "../device-sync/merge";
import type { SyncItem } from "../device-sync/schemas";

function makeSyncItem(
  manifest: Record<string, unknown>,
  kind: SyncItem["kind"] = "book"
): SyncItem {
  return {
    kind,
    id: String(manifest.id ?? "book-1"),
    title: String(manifest.title ?? "测试作品"),
    files: {
      "deepwrite.json": `${JSON.stringify(manifest)}\n`
    }
  };
}

describe("resource-bindings schema and domain helpers", () => {
  it("accepts valid entry binding records and rejects duplicates or empty arrays", () => {
    expect(
      LinkedResourceEntriesByLibrarySchema.parse({
        "lib-1": ["entry-a", "entry-b"]
      })
    ).toEqual({ "lib-1": ["entry-a", "entry-b"] });
    expect(LinkedResourceEntriesByLibrarySchema.parse({})).toEqual({});
    expect(
      LinkedResourceEntriesByLibrarySchema.safeParse({
        "lib-1": []
      }).success
    ).toBe(false);
    expect(
      LinkedResourceEntriesByLibrarySchema.safeParse({
        "lib-1": ["entry-a", "entry-a"]
      }).success
    ).toBe(false);
  });

  it("canonicalizes entry bindings by absorbing whole libraries, sorting stably, and omitting when empty", () => {
    expect(
      canonicalizeResourceEntryBindings(["lib-whole"], {
        "lib-whole": ["e-1"],
        "lib-b": ["e-2", "e-1", "e-2"],
        "lib-a": ["e-3"],
        "lib-empty": []
      })
    ).toEqual({
      "lib-a": ["e-3"],
      "lib-b": ["e-1", "e-2"]
    });

    expect(
      canonicalizeResourceEntryBindings(["lib-whole"], {
        "lib-whole": ["e-1"]
      })
    ).toBeUndefined();
    expect(canonicalizeResourceEntryBindings([], {})).toBeUndefined();
    expect(withOptionalResourceEntryBindings(undefined, undefined)).toEqual({});
  });

  it("resolves bindings with whole-library precedence and exposes three-state mode", () => {
    const spec = resolveResourceBindings(["lib-whole"], {
      "lib-whole": ["e-1"],
      "lib-part": ["e-2", "e-3"]
    });
    expect(getLibraryBindingMode(spec, "lib-whole")).toEqual({ mode: "all" });
    expect(getLibraryBindingMode(spec, "lib-part")).toEqual({
      mode: "entries",
      entryIds: ["e-2", "e-3"]
    });
    expect(getLibraryBindingMode(spec, "lib-none")).toEqual({ mode: "none" });
    expect(
      collectAllBoundLibraryIds(["lib-whole"], {
        "lib-whole": ["e-1"],
        "lib-part": ["e-2"]
      })
    ).toEqual(["lib-whole", "lib-part"]);
  });

  it("handles three-state transitions including auto-upgrade on full selection and downgrade on uncheck", () => {
    const libEntries = ["e-1", "e-2", "e-3"];
    let state: ResourceBindingSelectionState = {
      wholeLibraryIds: [],
      entryBindings: undefined
    };

    // none -> entries
    state = toggleEntrySelection(state, "lib-1", "e-1", libEntries);
    expect(state).toEqual({
      wholeLibraryIds: [],
      entryBindings: { "lib-1": ["e-1"] }
    });

    // entries -> entries
    state = toggleEntrySelection(state, "lib-1", "e-2", libEntries);
    expect(state).toEqual({
      wholeLibraryIds: [],
      entryBindings: { "lib-1": ["e-1", "e-2"] }
    });

    // entries (all current entries checked) -> auto-upgrade to all
    state = toggleEntrySelection(state, "lib-1", "e-3", libEntries);
    expect(state).toEqual({
      wholeLibraryIds: ["lib-1"],
      entryBindings: undefined
    });

    // all -> uncheck one entry -> downgrade to entries
    state = toggleEntrySelection(state, "lib-1", "e-2", libEntries);
    expect(state).toEqual({
      wholeLibraryIds: [],
      entryBindings: { "lib-1": ["e-1", "e-3"] }
    });

    // entries -> click whole checkbox -> upgrade to all
    state = toggleWholeLibrarySelection(state, "lib-1");
    expect(state).toEqual({
      wholeLibraryIds: ["lib-1"],
      entryBindings: undefined
    });

    // all -> click whole checkbox -> none
    state = toggleWholeLibrarySelection(state, "lib-1");
    expect(state).toEqual({
      wholeLibraryIds: [],
      entryBindings: undefined
    });
  });

  it("never upgrades unbound libraries to whole library selection", () => {
    let state: ResourceBindingSelectionState = {
      wholeLibraryIds: [],
      entryBindings: undefined
    };
    state = toggleEntrySelection(state, "unbound-1", "e-only", ["e-only"], {
      allowWholeUpgrade: false
    });
    expect(state).toEqual({
      wholeLibraryIds: [],
      entryBindings: { "unbound-1": ["e-only"] }
    });

    state = removeEntrySelection(state, "unbound-1", "e-only");
    expect(state).toEqual({
      wholeLibraryIds: [],
      entryBindings: undefined
    });
  });

  it("supports group whole-selection toggling and cross-library move rewrite", () => {
    const initial = {
      wholeLibraryIds: ["lib-a"],
      entryBindings: { "lib-b": ["e-1"], "lib-c": ["e-2"] }
    };
    const selected = setLibrariesWholeSelection(
      initial,
      ["lib-a", "lib-b"],
      true
    );
    expect(selected).toEqual({
      wholeLibraryIds: ["lib-a", "lib-b"],
      entryBindings: { "lib-c": ["e-2"] }
    });
    const cleared = setLibrariesWholeSelection(
      selected,
      ["lib-a", "lib-b"],
      false
    );
    expect(cleared).toEqual({
      wholeLibraryIds: [],
      entryBindings: { "lib-c": ["e-2"] }
    });

    // Move entry from lib-src to lib-dst (not whole)
    const moved = rewriteMovedEntryBindings(
      ["lib-whole"],
      { "lib-src": ["e-1", "e-2"] },
      [
        {
          sourceLibraryId: "lib-src",
          targetLibraryId: "lib-dst",
          entryId: "e-1"
        }
      ]
    );
    expect(moved).toEqual({
      changed: true,
      entryBindings: {
        "lib-dst": ["e-1"],
        "lib-src": ["e-2"]
      }
    });

    // Move entry into a whole-bound library absorbs the single-entry binding
    const absorbed = rewriteMovedEntryBindings(
      ["lib-whole"],
      { "lib-src": ["e-1"] },
      [
        {
          sourceLibraryId: "lib-src",
          targetLibraryId: "lib-whole",
          entryId: "e-1"
        }
      ]
    );
    expect(absorbed).toEqual({
      changed: true,
      entryBindings: undefined
    });
  });
});

describe("device-sync entry binding support", () => {
  it("collects dependencies from entry bindings and prunes deleted libraries cleanly", () => {
    const item = makeSyncItem({
      id: "book-1",
      title: "测试",
      linkedMaterialIdsByKind: {
        character: [],
        gimmick: [],
        plot: [],
        draft: [],
        other: []
      },
      linkedSkillIdsByKind: { general: [], plot: [], style: [], other: [] },
      linkedMaterialEntries: {
        "mat-1": ["e-1"],
        "builtin-material-basic-long-plot": ["e-builtin"]
      },
      linkedSkillEntries: {
        "skill-1": ["s-1"]
      }
    });

    expect(syncDependencies(item)).toEqual([
      "material-library:mat-1",
      "skill-library:skill-1"
    ]);

    const pruned = withoutSyncReferences(item, [
      "material-library:mat-1",
      "skill-library:skill-1"
    ]);
    const manifest = JSON.parse(pruned!.files["deepwrite.json"]!);
    expect(manifest.linkedMaterialEntries).toEqual({
      "builtin-material-basic-long-plot": ["e-builtin"]
    });
    expect("linkedSkillEntries" in manifest).toBe(false);
  });

  it("merges concurrent single-entry edits on different libraries without conflict and absorbs whole-vs-entry", () => {
    const baseManifest = {
      id: "book-1",
      title: "测试",
      revision: 1,
      updatedAt: "2026-01-01T00:00:00.000Z",
      linkedMaterialIdsByKind: {
        character: [],
        gimmick: [],
        plot: [],
        draft: [],
        other: []
      },
      linkedSkillIdsByKind: { general: [], plot: [], style: [], other: [] }
    };
    const local = makeSyncItem({
      ...baseManifest,
      revision: 2,
      linkedMaterialEntries: { "mat-a": ["e-1"] }
    });
    const remote = makeSyncItem({
      ...baseManifest,
      revision: 2,
      linkedMaterialEntries: { "mat-b": ["e-2"] }
    });
    const merged = mergeSyncItems(makeSyncItem(baseManifest), local, remote);
    expect(merged.conflicts).toEqual([]);
    const parsed = JSON.parse(merged.item!.files["deepwrite.json"]!);
    expect(parsed.linkedMaterialEntries).toEqual({
      "mat-a": ["e-1"],
      "mat-b": ["e-2"]
    });

    // One side binds lib-a as whole, other side binds single entry in lib-a -> whole absorbs entry
    const localWhole = makeSyncItem({
      ...baseManifest,
      revision: 2,
      linkedMaterialIdsByKind: {
        ...baseManifest.linkedMaterialIdsByKind,
        character: ["mat-a"]
      }
    });
    const remoteEntry = makeSyncItem({
      ...baseManifest,
      revision: 2,
      linkedMaterialEntries: { "mat-a": ["e-1"] }
    });
    const absorbed = mergeSyncItems(
      makeSyncItem(baseManifest),
      localWhole,
      remoteEntry
    );
    expect(absorbed.conflicts).toEqual([]);
    const parsedAbsorbed = JSON.parse(absorbed.item!.files["deepwrite.json"]!);
    expect(parsedAbsorbed.linkedMaterialIdsByKind.character).toEqual(["mat-a"]);
    expect("linkedMaterialEntries" in parsedAbsorbed).toBe(false);
  });
});
