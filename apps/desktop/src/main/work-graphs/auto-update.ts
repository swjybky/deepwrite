import { createHash } from "node:crypto";
import {
  type WorkGraphBookRef,
  type WorkGraphDocument,
  type WorkGraphPatch,
  type WorkGraphSourceCursor,
  type WorkGraphTriggerAutoUpdateInput,
  type WorkGraphTriggerAutoUpdateResult,
  type WorkGraphsApi
} from "@deepwrite/contracts";
import {
  computeWorkGraphCursorHash,
  parseScriptScenes,
  formatScriptPreparseSummary
} from "@deepwrite/shared";

export interface GraphSource {
  id: string;
  content: string;
  unitId?: string;
  kind?: "body" | "state";
}
export interface GraphSnapshot {
  documents: GraphSource[];
  committedThroughChapterId?: string | null;
}
export interface GraphExtraction {
  document: WorkGraphDocument;
  evidence: string;
}
interface Dependencies extends Pick<
  WorkGraphsApi,
  "list" | "read" | "applyPatch"
> {
  snapshot(book: WorkGraphBookRef): Promise<GraphSnapshot>;
  extract(input: GraphExtraction): Promise<WorkGraphPatch>;
}
type Signal = WorkGraphTriggerAutoUpdateInput & {
  cause?: "manual-edit" | "scene" | "accepted";
};
type Result = WorkGraphTriggerAutoUpdateResult;
const skip = (skippedReason: string): Result => ({
  scheduled: false,
  skippedReason
});
const keyOf = (book: WorkGraphBookRef) =>
  JSON.stringify([book.projectType, book.projectId]);

function sources(book: WorkGraphBookRef, snapshot: GraphSnapshot) {
  const { documents, committedThroughChapterId } = snapshot;
  const scenes =
    book.projectType === "script"
      ? parseScriptScenes(
          documents.flatMap((d) =>
            d.kind === "body" && d.unitId
              ? [{ episodeId: d.unitId, title: d.unitId, body: d.content }]
              : []
          )
        )
      : undefined;
  const cursor: WorkGraphSourceCursor = {
    lastUpdatedAt: new Date().toISOString(),
    documentHashes: Object.fromEntries(
      documents.map((d) => [
        d.id,
        createHash("sha256").update(d.content).digest("hex")
      ])
    ),
    ...(committedThroughChapterId !== undefined
      ? { committedThroughChapterId }
      : {}),
    ...(scenes ? { episodeSceneCounts: scenes.episodeSceneCounts } : {})
  };
  return { cursor, scenes, documents };
}

// Prioritize the completed unit and distribute the remaining excerpt budget across changed files.
function graphEvidence(
  changed: GraphSource[],
  unitId: string | undefined,
  sceneSummary: string
) {
  const excerpts = [sceneSummary.slice(0, 12000)];
  let budget = 90000 - excerpts[0]!.length;
  const ordered = changed
    .filter((d) => d.content.trim())
    .sort((a, b) => Number(b.unitId === unitId) - Number(a.unitId === unitId));
  for (const [index, source] of ordered.entries()) {
    const allowance =
      source.unitId && source.unitId === unitId
        ? Math.min(budget, 24000)
        : Math.floor(budget / (ordered.length - index));
    const text = source.id + "\n" + source.content;
    if (allowance <= source.id.length + 10) continue;
    const excerpt =
      text.length <= allowance
        ? text
        : text.slice(0, Math.floor(allowance / 2) - 3) +
          "\n…\n" +
          text.slice(-Math.floor(allowance / 2));
    budget -= excerpt.length + 1;
    excerpts.push(excerpt);
  }
  return excerpts.join("\n").trim();
}

type Job = {
  input: Signal;
  resolve: (value: Result) => void;
  reject: (reason: unknown) => void;
};
export class WorkGraphAutoUpdateCoordinator {
  private readonly queues = new Map<string, Job[]>();
  constructor(private readonly deps: Dependencies) {}
  trigger(input: Signal): Promise<Result> {
    const key = keyOf(input.book);
    return new Promise((resolve, reject) => {
      const job = { input, resolve, reject };
      const queue = this.queues.get(key);
      if (queue) {
        queue.push(job);
        return;
      }
      const pending = [job];
      this.queues.set(key, pending);
      void this.drain(key, pending);
    });
  }
  private async drain(key: string, pending: Job[]) {
    while (pending.length) {
      const batch = pending.splice(0);
      try {
        const result = await this.run(batch.map((j) => j.input));
        for (const job of batch) job.resolve(result);
      } catch (error) {
        for (const job of batch) job.reject(error);
      }
    }
    this.queues.delete(key);
  }
  private async run(inputs: Signal[]): Promise<Result> {
    const { book } = inputs[0]!;
    if (book.projectType === "mystery") return skip("unsupported");
    const { graphs, autoUpdate: settings } = await this.deps.list({ book });
    const requests = inputs.filter(
      (i) =>
        i.force ||
        (i.trigger !== "manual" &&
          settings.trigger === i.trigger &&
          !(
            book.projectType === "short" &&
            i.trigger === "on_continuity_settled"
          ) &&
          (i.cause !== "scene" ||
            (book.projectType === "script" && settings.scriptPerSceneTrigger)))
    );
    if (!requests.length) return skip("disabled");
    const targets = graphs.filter((g) =>
      requests.some(
        (i) =>
          (!i.graphId || i.graphId === g.id) &&
          (i.force || settings.enabledGraphIds.includes(g.id))
      )
    );
    if (!targets.length) return skip("no_graphs");
    const { cursor, scenes, documents } = sources(
      book,
      await this.deps.snapshot(book)
    );
    const hash = computeWorkGraphCursorHash(cursor);
    let scheduled = false;
    let skipped = "unchanged";
    for (const { id: graphId } of targets) {
      const document = await this.deps.read({ book, graphId });
      const previous =
        document.pendingPatch?.patch.sourceCursor ?? document.sourceCursor;
      const request = requests.find((i) => {
        if (i.graphId && i.graphId !== graphId) return false;
        if (i.force) return true;
        if (
          !settings.enabledGraphIds.includes(graphId) ||
          computeWorkGraphCursorHash(previous) === hash
        )
          return false;
        if (!i.unitId) return true;
        const state =
          i.trigger === "on_continuity_settled" &&
          book.projectType === "script";
        if (i.trigger === "on_continuity_settled" && !state) return true;
        const unit = documents.find(
          (d) => d.unitId === i.unitId && d.kind === (state ? "state" : "body")
        );
        if (
          !unit?.content.trim() ||
          previous.documentHashes[unit.id] === cursor.documentHashes[unit.id]
        )
          return false;
        if (i.cause === "scene") {
          const added =
            (cursor.episodeSceneCounts?.[i.unitId] ?? 0) -
            (previous.episodeSceneCounts?.[i.unitId] ?? 0);
          if (added <= 0) return false;
          if (
            added < 2 &&
            Date.now() - Date.parse(previous.lastUpdatedAt) < 180000
          ) {
            skipped = "cooldown";
            return false;
          }
          return true;
        }
        if (
          !state &&
          i.cause === "manual-edit" &&
          unit.content.replace(/\s/gu, "").length < settings.minDraftChars
        ) {
          skipped = "below_minimum";
          return false;
        }
        return true;
      });
      if (!request) continue;
      const changed = documents.filter(
        (d) =>
          request.force ||
          document.sourceCursor.documentHashes[d.id] !==
            cursor.documentHashes[d.id]
      );
      const evidence = graphEvidence(
        changed,
        request.unitId,
        scenes ? formatScriptPreparseSummary(scenes, "en-US") : ""
      );
      const patch = await this.deps.extract({
        document,
        evidence: evidence || "Review current graph."
      });
      // A run can outlive a settings change or a manual edit. Never overwrite a newer review.
      const latest = await this.deps.list({ book });
      if (
        latest.graphs.find((g) => g.id === graphId)?.updatedAt !==
          document.updatedAt ||
        (!request.force &&
          (latest.autoUpdate.trigger !== request.trigger ||
            !latest.autoUpdate.enabledGraphIds.includes(graphId)))
      ) {
        skipped = "changed_during_run";
        continue;
      }
      await this.deps.applyPatch({
        book,
        graphId,
        expectedUpdatedAt: document.updatedAt,
        patch: { ...patch, sourceCursor: cursor },
        trigger: request.trigger,
        stageOnly: latest.autoUpdate.applyMode === "stage_pending"
      });
      scheduled = true;
    }
    return scheduled ? { scheduled: true } : skip(skipped);
  }
}
