import {
  parseCatalogDraftDocumentId,
  type WorkGraphBookRef
} from "@deepwrite/contracts";
import type { WorkGraphAutoUpdateCoordinator } from "./auto-update";

type Timer = ReturnType<typeof setTimeout>;
type Edit = { unitId: string; idle: Timer; scene?: Timer };
type Signal = Parameters<WorkGraphAutoUpdateCoordinator["trigger"]>[0];

export class GraphCompletionSignals {
  private readonly drafts = new Map<string, Edit>();
  private readonly states = new Map<string, Timer>();
  private readonly runs = new Map<string, Map<string, () => void>>();
  constructor(
    private readonly coordinator: Pick<
      WorkGraphAutoUpdateCoordinator,
      "trigger"
    >,
    private readonly catalogBook: (
      id: string
    ) => Promise<{ bookType: "short" | "script" } | undefined>
  ) {}
  private send(projectId: string, long: boolean, input: Omit<Signal, "book">) {
    const resolve = async (): Promise<WorkGraphBookRef | undefined> => {
      if (long) return { projectId, projectType: "long" };
      const book = await this.catalogBook(projectId);
      if (book) return { projectId, projectType: book.bookType };
      return undefined;
    };
    void resolve()
      .then((book) => book && this.coordinator.trigger({ book, ...input }))
      .catch((error) => console.warn("Work graph update failed", error));
  }
  commit(bookId: string, unitId: string) {
    this.send(bookId, true, {
      unitId,
      trigger: "on_continuity_settled",
      cause: "accepted"
    });
  }
  chapter(bookId: string, unitId: string) {
    this.clear("long:" + bookId);
    this.send(bookId, true, {
      unitId,
      trigger: "on_unit_written",
      cause: "accepted"
    });
  }
  longDocument(
    bookId: string,
    fileId: string,
    mode: "read" | "save" | "accepted"
  ) {
    const unitId = /^file_(chapter_.+):body$/u.exec(fileId)?.[1];
    if (!unitId) return;
    if (mode === "accepted") this.chapter(bookId, unitId);
    else this.draft(bookId, true, unitId, mode === "save");
  }
  catalogDocument(
    bookId: string,
    documentId: string,
    mode: "save" | "read",
    runId?: string
  ) {
    const draft = parseCatalogDraftDocumentId(documentId);
    if (!draft) return;
    const { fileKind, sectionId: unitId } = draft;
    if (fileKind === "character-state") {
      if (mode === "read") return;
      const key = JSON.stringify([bookId, unitId]);
      clearTimeout(this.states.get(key));
      const settle = () => {
        this.states.delete(key);
        this.send(bookId, false, {
          unitId,
          trigger: "on_continuity_settled",
          cause: runId ? "accepted" : "manual-edit"
        });
      };
      if (runId) settle();
      else this.states.set(key, setTimeout(settle, 60000));
    } else if (runId) {
      this.clear("catalog:" + bookId);
      const send = () =>
        this.send(bookId, false, {
          unitId,
          trigger: "on_unit_written",
          cause: "accepted"
        });
      const pending = this.runs.get(runId);
      if (pending) pending.set(JSON.stringify([bookId, unitId]), send);
      else send();
    } else this.draft(bookId, false, unitId, mode === "save");
  }
  waitForDrain(runId: string) {
    if (!this.runs.has(runId)) this.runs.set(runId, new Map());
  }
  drained(runId: string) {
    const pending = this.runs.get(runId);
    this.runs.delete(runId);
    pending?.forEach((send) => send());
  }
  private clear(key: string) {
    const old = this.drafts.get(key);
    if (!old) return;
    clearTimeout(old.idle);
    clearTimeout(old.scene);
    this.drafts.delete(key);
  }
  private draft(bookId: string, long: boolean, unitId: string, save: boolean) {
    const key = (long ? "long:" : "catalog:") + bookId;
    const old = this.drafts.get(key);
    const finish = (id: string) => {
      this.clear(key);
      this.send(bookId, long, {
        unitId: id,
        trigger: "on_unit_written",
        cause: "manual-edit"
      });
    };
    if (old && old.unitId !== unitId) finish(old.unitId);
    if (!save) return;
    // The save path only updates timers. File reads, hashing and parsing run after it has settled.
    this.clear(key);
    this.drafts.set(key, {
      unitId,
      idle: setTimeout(() => finish(unitId), 180000),
      ...(!long
        ? {
            scene: setTimeout(
              () =>
                this.send(bookId, false, {
                  unitId,
                  trigger: "on_unit_written",
                  cause: "scene"
                }),
              5000
            )
          }
        : {})
    });
  }
}
