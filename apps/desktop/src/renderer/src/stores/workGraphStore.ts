import { deepwriteApi } from "../api/deepwrite";
import { defineStore } from "pinia";
import { computed, ref, shallowRef, onScopeDispose } from "vue";
import type {
  WorkGraphAutoUpdateSettings,
  WorkGraphBookRef,
  WorkGraphDocument,
  WorkGraphKind,
  WorkGraphPatch,
  WorkGraphIndexManifest
} from "@deepwrite/contracts/renderer";
import {
  jsonClone as copy,
  nodeSuppressionKey,
  edgeSuppressionKey,
  locationSuppressionKey,
  routeSuppressionKey
} from "@deepwrite/shared";
import { graphCounts } from "../utils/workGraphBuiltinSkills";
import { graphItems, itemType, type GraphItem } from "../utils/workGraphView";

export interface OpenGraphOptions {
  graphId?: string;
  kind?: WorkGraphKind;
  locateEntityId?: string;
  locateLabel?: string;
  filterStage?: string;
  standalone?: boolean;
}
import { formatError } from "../i18n/errors";
import { t } from "../i18n";
const same = (a: WorkGraphBookRef | null, b: WorkGraphBookRef) =>
  a?.projectId === b.projectId && a.projectType === b.projectType;
export const useWorkGraphStore = defineStore("workGraphs", () => {
  function api() {
    const bridge = deepwriteApi()?.workGraphs;
    if (!bridge) throw new Error("Work graphs unavailable");
    return bridge;
  }
  const book = shallowRef<WorkGraphBookRef | null>(null);
  const manifest = shallowRef<WorkGraphIndexManifest | null>(null);
  const activeDocument = ref<WorkGraphDocument | null>(null);
  const activeGraphId = computed(() => activeDocument.value?.id ?? null);
  const loading = ref(false),
    saving = ref(false),
    updating = ref(false),
    standaloneOpen = ref(false),
    wide = ref(false),
    inlineOpen = ref(false);
  const floatingGraph = shallowRef<{
    book: WorkGraphBookRef;
    graphId: string | null;
  } | null>(null);
  const focusNodeId = ref<string | null>(null),
    selectedItem = ref<GraphItem | null>(null);
  const pendingRequest = shallowRef<OpenGraphOptions>({});
  const error = ref("");
  const remembered = new Map<string, string>();
  let generation = 0,
    dirty = false,
    timer: ReturnType<typeof setTimeout> | undefined,
    inFlight: Promise<void> | undefined;
  function report(e: unknown) {
    error.value = formatError(e, t("components.longBookActionMenu.graphError"));
  }
  function current() {
    if (!book.value) throw new Error("Missing graph workspace");
    return book.value;
  }
  async function refreshCounts(target: WorkGraphBookRef) {
    const result = await api().list({ book: copy(target) });
    graphCounts.set(target.projectId, result.graphs);
    return result;
  }
  function saveDocumentDebounced() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => void flushSave().catch(report), 800);
  }
  async function flushSave(): Promise<void> {
    clearTimeout(timer);
    if (inFlight) {
      await inFlight;
      return flushSave();
    }
    const doc = activeDocument.value;
    if (!doc || !dirty) return;
    const target = current();
    dirty = false;
    saving.value = true;
    inFlight = api()
      .save({ book: target, document: copy(doc) })
      .then((saved) => {
        doc.updatedAt = saved.updatedAt;
        doc.suppressedKeys = [
          ...new Set([...doc.suppressedKeys, ...saved.suppressedKeys])
        ];
        error.value = "";
      })
      .catch((e) => {
        dirty = true;
        report(e);
        throw e;
      })
      .finally(() => {
        inFlight = undefined;
        saving.value = false;
      });
    await inFlight;
    if (dirty) await flushSave();
  }
  function resetSelection() {
    selectedItem.value = null;
    focusNodeId.value = null;
  }
  async function loadManifest(
    target: WorkGraphBookRef = current(),
    request?: OpenGraphOptions
  ) {
    const seq = ++generation;
    loading.value = true;
    try {
      await flushSave();
      if (seq !== generation) return;
      if (!same(book.value, target)) {
        book.value = copy(target);
        activeDocument.value = null;
        manifest.value = null;
        resetSelection();
        if (floatingGraph.value && !same(floatingGraph.value.book, target)) {
          floatingGraph.value = null;
        }
      }
      const result = await refreshCounts(target);
      if (seq !== generation) return;
      manifest.value = result;
      const entries = result.graphs;
      const requestedKind =
        request?.kind ??
        (!request && !activeDocument.value
          ? pendingRequest.value.kind
          : undefined);
      const id =
        request?.graphId ??
        (requestedKind
          ? undefined
          : (activeGraphId.value ?? remembered.get(target.projectId)));
      const found =
        entries.find((g) => g.id === id) ??
        entries.find(
          (g) => g.kind === (requestedKind ?? "character_relation")
        ) ??
        (requestedKind ? undefined : entries[0]);
      if (
        !request &&
        !activeDocument.value &&
        pendingRequest.value.kind &&
        !entries.some((g) => g.kind === pendingRequest.value.kind)
      )
        return;
      const doc = found
        ? await api().read({ book: current(), graphId: found.id })
        : null;
      if (seq !== generation || dirty || saving.value) return;
      const previous = selectedItem.value;
      if (request || doc?.id !== activeGraphId.value) resetSelection();
      else if (previous)
        selectedItem.value = doc
          ? (graphItems(doc.payload).find(
              (i) => i.id === previous.id && itemType(i) === itemType(previous)
            ) ?? null)
          : null;
      activeDocument.value = doc;
      if (doc) remembered.set(target.projectId, doc.id);
      if (floatingGraph.value)
        floatingGraph.value = { book: current(), graphId: doc?.id ?? null };
      if (request) pendingRequest.value = request;
      if (
        doc &&
        focusNodeId.value &&
        !graphItems(doc.payload).some((i) => i.id === focusNodeId.value)
      )
        focusNodeId.value = null;
      if (
        doc?.payload.renderer === "network" &&
        (request?.locateEntityId || request?.locateLabel)
      ) {
        const match =
          doc.payload.nodes.find(
            (n) =>
              request.locateEntityId &&
              (n.sourceRef?.entityId === request.locateEntityId ||
                n.id === request.locateEntityId)
          ) ??
          doc.payload.nodes.find(
            (n) =>
              n.label === request.locateLabel ||
              n.aliases?.includes(request.locateLabel ?? "")
          );
        if (match) {
          selectedItem.value = match;
          focusNodeId.value = match.id;
        }
      }
      error.value = "";
    } catch (e) {
      if (seq === generation) report(e);
      throw e;
    } finally {
      if (seq === generation) loading.value = false;
    }
  }
  async function openGraphWorkspace(
    target: WorkGraphBookRef,
    options: OpenGraphOptions = {}
  ) {
    standaloneOpen.value = options.standalone !== false;
    inlineOpen.value = !standaloneOpen.value;
    floatingGraph.value = null;
    await loadManifest(target, options).catch(report);
  }
  function closeStandalone() {
    standaloneOpen.value = false;
    inlineOpen.value = false;
    wide.value = false;
    void flushSave().catch(report);
  }
  function openFloating() {
    floatingGraph.value = { book: current(), graphId: activeGraphId.value };
    closeStandalone();
  }
  async function openFloatingGraph(
    target: WorkGraphBookRef,
    options: OpenGraphOptions = {}
  ) {
    closeStandalone();
    floatingGraph.value = {
      book: copy(target),
      graphId: options.graphId ?? null
    };
    await loadManifest(target, options).catch(report);
  }
  function closeFloating() {
    floatingGraph.value = null;
    void flushSave().catch(report);
  }
  function hasPendingPatchForBook(
    projectId: string | null | undefined
  ): boolean {
    if (!projectId) return false;
    if (
      book.value?.projectId === projectId &&
      Boolean(activeDocument.value?.pendingPatch)
    ) {
      return true;
    }
    return (
      graphCounts.get(projectId)?.some((entry) => entry.hasPendingPatch) ??
      false
    );
  }
  async function selectGraph(graphId: string) {
    const filterStage = pendingRequest.value.filterStage;
    await loadManifest(current(), {
      graphId,
      ...(filterStage ? { filterStage } : {})
    });
  }
  async function change<T>(fn: (target: WorkGraphBookRef) => Promise<T>) {
    const target = current();
    try {
      await flushSave();
      const value = await fn(target);
      if (same(book.value, target)) await loadManifest(target);
      return value;
    } catch (e) {
      report(e);
      throw e;
    }
  }
  async function createGraph(kind: WorkGraphKind, title: string) {
    const target = current();
    const doc = await change((book) => api().create({ book, kind, title }));
    if (same(book.value, target)) await selectGraph(doc.id);
    return doc;
  }
  const applyPatch = (graphId: string, patch?: WorkGraphPatch) =>
    change((book) =>
      api().applyPatch({
        book,
        graphId,
        ...(patch ? { patch: copy(patch) } : {})
      })
    );
  const discardPendingPatch = (graphId: string) =>
    change((book) => api().discardPendingPatch({ book, graphId }));
  const renameGraph = (graphId: string, title: string) =>
    change((book) => api().rename({ book, graphId, title }));
  const reorderGraphs = (graphIds: string[]) =>
    change((book) => api().reorder({ book, graphIds }));
  const deleteGraph = (graphId: string) =>
    change((book) => api().delete({ book, graphId }));
  const clearSuppressedKeys = (graphId: string) =>
    change((book) => api().clearSuppressedKeys({ book, graphId }));
  const updateSettings = (settings: WorkGraphAutoUpdateSettings) =>
    change((book) => api().updateSettings({ book, settings: copy(settings) }));
  const listHistory = (graphId: string) =>
    api().listHistory({ book: current(), graphId });
  const restoreHistory = (graphId: string, snapshotId: string) =>
    change((book) => api().restoreHistory({ book, graphId, snapshotId }));
  const clearAllGraphs = () => change((book) => api().clearAll({ book }));
  async function triggerManualUpdate(graphId?: string) {
    updating.value = true;
    try {
      return await change((book) =>
        api().triggerAutoUpdate({
          book,
          ...(graphId ? { graphId } : {}),
          trigger: "manual",
          force: true
        })
      );
    } finally {
      updating.value = false;
    }
  }
  function deleteItem(item: GraphItem) {
    const doc = activeDocument.value;
    if (!doc) return;
    const p = doc.payload;
    function keep(candidate: GraphItem) {
      if (
        (itemType(candidate) === itemType(item) && candidate.id === item.id) ||
        (("position" in item || "category" in item) &&
          "source" in candidate &&
          [candidate.source, candidate.target].includes(item.id))
      ) {
        if ("origin" in candidate && candidate.origin === "agent") {
          const key =
            "position" in candidate
              ? nodeSuppressionKey(candidate)
              : "category" in candidate
                ? locationSuppressionKey(candidate)
                : "polarity" in candidate
                  ? edgeSuppressionKey(candidate)
                  : routeSuppressionKey(candidate);
          if (!doc!.suppressedKeys.includes(key)) doc!.suppressedKeys.push(key);
        }
        return false;
      }
      return true;
    }
    if (p.renderer === "network") {
      p.edges = p.edges.filter(keep);
      p.nodes = p.nodes.filter(keep);
    } else {
      p.locations = p.locations.filter(keep);
      p.routes = p.routes.filter(keep);
      p.regions = p.regions.filter(keep);
      if ("polygon" in item)
        for (const loc of p.locations)
          if (loc.regionId === item.id) delete loc.regionId;
    }
    resetSelection();
    saveDocumentDebounced();
  }
  const unsubscribe = deepwriteApi()?.events?.subscribe((event) => {
    if (event.type !== "workGraphs.updated") return;
    const target = event.payload.book;
    // A save event is emitted by the utility before the save promise resolves.
    // Its refresh must not supersede an explicit selection awaiting that save.
    if (
      same(book.value, target) &&
      event.payload.reason === "save" &&
      saving.value &&
      event.payload.graphId === activeGraphId.value
    ) {
      void refreshCounts(target)
        .then((result) => {
          if (same(book.value, target) && !loading.value)
            manifest.value = result;
        })
        .catch(report);
      return;
    }
    if (same(book.value, target)) void loadManifest(target).catch(report);
    else if (graphCounts.has(target.projectId))
      void refreshCounts(target).catch(report);
  });
  onScopeDispose(() => {
    unsubscribe?.();
    void flushSave().catch(report);
  });
  return {
    book,
    manifest,
    activeGraphId,
    activeDocument,
    loading,
    saving,
    updating,
    standaloneOpen,
    inlineOpen,
    wide,
    floatingGraph,
    focusNodeId,
    selectedItem,
    pendingRequest,
    error,
    refreshCounts,
    loadManifest,
    openGraphWorkspace,
    closeStandalone,
    openFloating,
    openFloatingGraph,
    closeFloating,
    hasPendingPatchForBook,
    selectGraph,
    createGraph,
    saveDocumentDebounced,
    flushSave,
    applyPatch,
    discardPendingPatch,
    renameGraph,
    reorderGraphs,
    deleteGraph,
    clearSuppressedKeys,
    updateSettings,
    listHistory,
    restoreHistory,
    clearAllGraphs,
    triggerManualUpdate,
    deleteItem,
    report
  };
});
