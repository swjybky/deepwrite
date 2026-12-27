import type { AntigravityMappingChange } from "@deepwrite/contracts/renderer";
import type { SystemEventEnvelope } from "@deepwrite/contracts";
import { effectScope } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { systemEventCenter } from "../events/systemEventCenter";
import { useAntigravityWriteback } from "./useAntigravityWriteback";

const change = (path: string, conflict = false, entryId = path) =>
  ({
    path,
    conflict,
    readOnly: false,
    libraryId: "library",
    entryId
  }) as AntigravityMappingChange;

function setup(
  automatic: boolean,
  copies = [change("saved.md"), change("both.md", true)]
) {
  const applyMappingWriteback = vi.fn(
    async (_work: string, entries: { path: string }[]) =>
      entries.map(({ path }) => ({ path, status: "applied" }))
  );
  vi.stubGlobal("window", {
    deepwrite: {
      antigravity: {
        mappingChanges: async () => copies,
        applyMappingWriteback
      }
    }
  });
  const scope = effectScope();
  const writeback = scope.run(() =>
    useAntigravityWriteback(
      () => "book",
      () => "session",
      () => automatic
    )
  )!;
  return { scope, writeback, applyMappingWriteback };
}

function finishRun(): void {
  systemEventCenter.publish({
    type: "agent.message_completed",
    payload: { sessionId: "session", runtime: { provider: "antigravity" } }
  } as unknown as SystemEventEnvelope);
}

const paths = (changes: readonly AntigravityMappingChange[]) =>
  changes.map(({ path }) => path);

describe("library copies changed by an external agent", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are saved after an automatic run, except for conflicts", async () => {
    const { scope, writeback, applyMappingWriteback } = setup(true);
    await vi.waitFor(() => expect(writeback.changes.value).toHaveLength(2));
    expect(applyMappingWriteback).not.toHaveBeenCalled();
    finishRun();
    await vi.waitFor(() =>
      expect(paths(writeback.changes.value)).toEqual(["both.md"])
    );
    expect(applyMappingWriteback.mock.calls).toEqual([
      ["book", [{ path: "saved.md", action: "apply" }]]
    ]);
    scope.stop();
  });

  it("wait for the user when changes are reviewed manually", async () => {
    const { scope, writeback, applyMappingWriteback } = setup(false);
    finishRun();
    await vi.waitFor(() => expect(writeback.changes.value).toHaveLength(2));
    expect(applyMappingWriteback).not.toHaveBeenCalled();
    scope.stop();
  });

  it("shows another agent's copy of a saved entry as a conflict", async () => {
    const { scope, writeback } = setup(false, [
      change(".codex/skill", false, "skill"),
      change(".claude/skill", false, "skill"),
      change("other.md")
    ]);
    await vi.waitFor(() => expect(writeback.changes.value).toHaveLength(3));
    await writeback.settle("apply", ".codex/skill");
    expect(writeback.changes.value).toMatchObject([
      { path: ".claude/skill", conflict: true },
      { path: "other.md", conflict: false }
    ]);
    await writeback.settle("overwrite", ".claude/skill");
    expect(paths(writeback.changes.value)).toEqual(["other.md"]);
    scope.stop();
  });
});
