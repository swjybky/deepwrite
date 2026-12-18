import { describe, expect, it, vi } from "vitest";
import { longStructurePreviewsFor } from "./long-structure-previews";

const batch = {
  workId: "longbook_sample",
  operations: [{ type: "volume.delete" as const, id: "volume_sample" }],
  updatedAt: "2026-12-16T00:00:00.000Z",
  expectedImpact: {
    impact: {
      createdEntityIds: [],
      updatedEntityIds: [],
      deletedEntityIds: ["volume_sample"],
      createdFileIds: [],
      deletedFileIds: [],
      documentWriteProposalIds: []
    },
    entityChanges: [],
    relationshipChanges: [],
    fileIntents: [],
    ledgerRecordEdits: []
  }
};

describe("external long structure previews", () => {
  it("expires even during an editor check and releases unused previews", () => {
    vi.useFakeTimers();
    try {
      const previews = longStructurePreviewsFor({}).forClient("client", "data");
      const { previewToken, previewExpiresAt } = previews.issue(batch);
      const ttl = Date.parse(previewExpiresAt) - Date.now();
      expect(ttl).toBe(600_000);
      vi.advanceTimersByTime(ttl - 1);
      expect(previews.read(previewToken)).toEqual(batch);
      vi.advanceTimersByTime(1);
      expect(() => previews.consume(previewToken)).toThrow(
        /preview_long_structure/u
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("isolates app instances, data directories and revocations, and bounds outstanding tokens", () => {
    const app = {};
    const store = longStructurePreviewsFor(app);
    const a = store.forClient("a", "data");
    const b = store.forClient("b", "data");
    const first = a.issue(batch).previewToken;
    for (let i = 0; i < 128; i++) a.issue(batch);
    expect(() => a.read(first)).toThrow(/preview_long_structure/u);
    const last = a.issue(batch).previewToken;
    const other = b.issue(batch).previewToken;
    for (const client of [
      b,
      store.forClient("a", "elsewhere"),
      longStructurePreviewsFor({}).forClient("a", "data")
    ]) {
      expect(() => client.read(last)).toThrow(/preview_long_structure/u);
    }
    expect(
      longStructurePreviewsFor(app).forClient("a", "data").read(last)
    ).toEqual(batch);
    store.clear("a");
    expect(() => a.read(last)).toThrow(/preview_long_structure/u);
    expect(b.read(other)).toEqual(batch);
    store.clear();
    expect(() => b.read(other)).toThrow(/preview_long_structure/u);
  });
});
