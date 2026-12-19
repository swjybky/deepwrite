<script setup lang="ts">
import { deepwriteApi } from "../../api/deepwrite";
import { computed, ref, watch, inject, nextTick, onBeforeUnmount } from "vue";
import {
  getWorkGraphBuiltinSkillsForWorkspace,
  NetworkEdgePolaritySchema,
  NetworkLayoutModeSchema,
  GeoMapPayloadSchema,
  type WorkGraphPayload,
  type NetworkGraphNode,
  type NetworkGraphEdge,
  type GeoMapLocation,
  type GeoMapRoute
} from "@deepwrite/contracts/renderer";
import {
  layoutNetworkGraph,
  layoutGeoMap,
  exportWorkGraphToMarkdown
} from "@deepwrite/shared";
import { locale } from "../../i18n";
import { uiMessage } from "../../ui-feedback";
import { graphRebuildKey, itemType } from "../../utils/workGraphView";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import { kindName, t } from "./messages";
import { download } from "./graphExport";
import AppIcon from "../AppIcon.vue";
import GraphCanvasHost from "./GraphCanvasHost.vue";
import WorkGraphListView from "./WorkGraphListView.vue";
import WorkGraphInspector from "./WorkGraphInspector.vue";
import NewGraphForm from "./NewGraphForm.vue";
import "./graph.css";
defineProps<{ standalone?: boolean; floating?: boolean }>();
const store = useWorkGraphStore();
const rebuild = inject(graphRebuildKey);
const doc = computed(() => store.activeDocument);
const p = computed(() => doc.value?.payload);
const type = computed(() => store.book?.projectType);
const kind = computed(
  () => doc.value?.kind ?? store.pendingRequest.kind ?? "character_relation"
);
const canvas = ref<InstanceType<typeof GraphCanvasHost>>();
const list = ref(false),
  dialog = ref<"new" | "node" | "edge" | null>(null);
const stage = ref(""),
  polarity = ref(""),
  group = ref(""),
  scene = ref("");
const name = ref(""),
  from = ref(""),
  to = ref("");
const nodes = computed(() =>
  p.value?.renderer === "network" ? p.value.nodes : (p.value?.locations ?? [])
);
const stages = computed(() =>
  Array.from(
    new Set(
      [
        store.pendingRequest.filterStage,
        ...(p.value?.renderer === "network"
          ? p.value.edges.map((e) => e.stage)
          : (p.value?.locations.flatMap((l) => l.episodes ?? []) ?? []))
      ].filter((v): v is string => !!v)
    )
  )
);
watch(
  () => [store.activeGraphId, store.pendingRequest],
  () => {
    stage.value = store.pendingRequest.filterStage ?? "";
    polarity.value = group.value = scene.value = "";
  },
  { immediate: true }
);
const visible = computed<WorkGraphPayload | undefined>(() => {
  const data = p.value;
  if (!data) return;
  const focus = store.focusNodeId;
  const near = new Set([focus]);
  const related = (e: NetworkGraphEdge | GeoMapRoute) => {
    if (!focus) return true;
    if (e.source !== focus && e.target !== focus) return false;
    near.add(e.source);
    near.add(e.target);
    return true;
  };
  if (data.renderer === "network") {
    const edges = data.edges.filter(
      (e) =>
        (!stage.value ||
          !e.stage ||
          e.stage === "all" ||
          e.stage === stage.value) &&
        (!polarity.value || e.polarity === polarity.value) &&
        related(e)
    );
    const filtered = data.nodes.filter(
      (n) =>
        (!focus || near.has(n.id)) &&
        (!group.value || group.value === n.groupId)
    );
    const ids = new Set(filtered.map((n) => n.id));
    return {
      ...data,
      nodes: filtered,
      edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target))
    };
  }
  const routes = data.routes.filter(related);
  const locations = data.locations.filter(
    (l) =>
      (!focus || near.has(l.id)) &&
      (!scene.value || scene.value === l.category) &&
      (!stage.value || !l.episodes?.length || l.episodes.includes(stage.value))
  );
  const ids = new Set(locations.map((n) => n.id));
  return {
    ...data,
    locations,
    routes: routes.filter((r) => ids.has(r.source) && ids.has(r.target))
  };
});
function choose(e: Event) {
  const input = e.target as HTMLSelectElement;
  const id = input.value;
  if (id === "new") {
    dialog.value = "new";
    input.value = store.activeGraphId ?? "";
  } else if (id) void store.selectGraph(id).catch(store.report);
}
async function ensureGraph() {
  return (
    store.activeGraphId ??
    (await store.createGraph(kind.value, kindName(kind.value, type.value))).id
  );
}
function add(link: boolean) {
  name.value = "";
  from.value = nodes.value[0]?.id ?? "";
  to.value = nodes.value[1]?.id ?? "";
  dialog.value = link ? "edge" : "node";
}
const creating = ref(false);
async function submit() {
  if (!name.value.trim() || creating.value) return;
  const link = dialog.value === "edge";
  if (link && (!from.value || !to.value || from.value === to.value)) return;
  creating.value = true;
  try {
    const graphId = await ensureGraph();
    const data = p.value;
    if (!data || store.activeGraphId !== graphId) return;
    const base = {
      id: crypto.randomUUID(),
      label: name.value.trim(),
      origin: "user" as const
    };
    const ends = { ...base, source: from.value, target: to.value };
    const point = { ...base, importance: 2 as const };
    if (data.renderer === "network") {
      if (link) {
        const edge: NetworkGraphEdge = {
          ...ends,
          directed: true,
          strength: 2,
          polarity: "neutral",
          ...(stage.value ? { stage: stage.value } : {})
        };
        data.edges.push(edge);
        store.selectedItem = edge;
      } else {
        const node: NetworkGraphNode = {
          ...point,
          position: { x: 0, y: 0, pinned: false },
          ...(group.value ? { groupId: group.value } : {})
        };
        data.nodes.push(node);
        data.nodes = layoutNetworkGraph(data, {
          onlyIds: new Set([node.id])
        }).nodes;
        store.selectedItem = data.nodes.find((n) => n.id === node.id) ?? null;
      }
    } else if (link) {
      const route: GeoMapRoute = {
        ...ends,
        routeType: type.value === "script" ? "transition" : "road"
      };
      data.routes.push(route);
      store.selectedItem = route;
    } else {
      const loc: GeoMapLocation = {
        ...point,
        category: "landmark",
        x: 0,
        y: 0,
        pinned: false,
        ...(stage.value ? { episodes: [stage.value] } : {})
      };
      data.locations.push(loc);
      data.locations = layoutGeoMap(data, {
        onlyIds: new Set([loc.id])
      }).locations;
      store.selectedItem = data.locations.find((n) => n.id === loc.id) ?? null;
    }
    store.focusNodeId = null;
    scene.value = polarity.value = "";
    dialog.value = null;
    store.saveDocumentDebounced();
    await nextTick();
    canvas.value?.fit();
  } catch (e) {
    store.report(e);
  } finally {
    creating.value = false;
  }
}
async function update(full = false) {
  try {
    const graphId = await ensureGraph();
    if (full && store.book && doc.value && rebuild) {
      await store.flushSave();
      const skills = getWorkGraphBuiltinSkillsForWorkspace(
        store.book.projectType
      );
      const skill =
        skills.find((s) => s.graphKind === kind.value) ??
        skills.find((s) => !s.graphKind);
      if (
        skill &&
        !(await rebuild(
          store.book,
          "/" +
            skill.labels[locale.value] +
            " " +
            t("rebuildPrompt", { id: graphId, title: doc.value.title })
        ))
      )
        uiMessage.info(t("busy"));
      return;
    }
    const result = await store.triggerManualUpdate(graphId);
    if (!result.scheduled) uiMessage.info(t("skipped"));
  } catch (e) {
    store.report(e);
  }
}
async function layout(e: Event) {
  const select = e.target as HTMLSelectElement,
    choice = select.value;
  select.value = "";
  const data = p.value;
  if (!data || !doc.value || !store.book) return;
  try {
    if (data.renderer === "network") {
      if (choice !== "unlock")
        data.layoutMode = NetworkLayoutModeSchema.parse(choice);
      doc.value.payload = layoutNetworkGraph(data, {
        unlockAll: choice === "unlock",
        ...(store.focusNodeId ? { focusNodeId: store.focusNodeId } : {})
      });
      store.selectedItem = null;
    } else if (choice === "pick") {
      const result = await deepwriteApi()!.bookImages.pick({
        book: store.book
      });
      if (result.status !== "saved" || !result.images[0]) return;
      data.backgroundImagePath = result.images[0].path;
    } else if (choice === "removeImage") delete data.backgroundImagePath;
    else data.mapStyle = GeoMapPayloadSchema.shape.mapStyle.parse(choice);
    store.saveDocumentDebounced();
    await nextTick();
    canvas.value?.fit();
  } catch (e) {
    store.report(e);
  }
}
async function exportGraph(e: Event) {
  const select = e.target as HTMLSelectElement,
    format = select.value;
  select.value = "";
  if (!doc.value) return;
  try {
    if (format === "md")
      download(
        new Blob([exportWorkGraphToMarkdown(doc.value, locale.value)], {
          type: "text/markdown"
        }),
        doc.value.title + ".md"
      );
    else {
      list.value = false;
      await nextTick();
      await canvas.value?.exportImage(doc.value.title, format === "png");
    }
  } catch {
    uiMessage.error(t("failed"));
  }
}
onBeforeUnmount(() => void store.flushSave().catch(store.report));
</script>
<template>
  <section class="work-graph-workspace graph-ui" :aria-label="t('title')">
    <header
      class="graph-toolbar"
      @wheel="($event.currentTarget as HTMLElement).scrollLeft += $event.deltaY"
    >
      <button
        v-if="standalone"
        :title="t('back')"
        :aria-label="t('back')"
        @click="store.closeStandalone()"
      >
        ← {{ t("back") }}
      </button>
      <select
        class="graph-picker"
        :value="store.activeGraphId ?? ''"
        :aria-label="t('choose')"
        @change="choose"
      >
        <option v-if="!doc" value="" disabled>
          {{ kindName(kind, type) }}
        </option>
        <option v-for="g in store.manifest?.graphs" :key="g.id" :value="g.id">
          {{ g.title }}
        </option>
        <option value="new">+ {{ t("newGraph") }}</option>
      </select>
      <div class="segment">
        <button :aria-pressed="!list" @click="list = false">
          {{ t("canvas") }}</button
        ><button :aria-pressed="list" @click="list = true">
          {{ t("list") }}
        </button>
      </div>
      <template v-if="p && nodes.length">
        <select v-if="stages.length" v-model="stage" :aria-label="t('stage')">
          <option value="">
            {{
              t(
                type === "script"
                  ? "episode"
                  : type === "long"
                    ? "volume"
                    : "stage"
              )
            }}
          </option>
          <option v-for="s in stages" :key="s">{{ s }}</option>
        </select>
        <template v-if="p.renderer === 'network'">
          <select v-model="polarity" :aria-label="t('polarity')">
            <option value="">{{ t("polarity") }}</option>
            <option
              v-for="v in NetworkEdgePolaritySchema.options"
              :key="v"
              :value="v"
            >
              {{ t(v) }}
            </option>
          </select>
          <select
            v-if="p.groups.length"
            v-model="group"
            :aria-label="t('group')"
          >
            <option value="">{{ t("group") }}</option>
            <option v-for="g in p.groups" :key="g.id" :value="g.id">
              {{ g.label }}
            </option>
          </select>
        </template>
        <select
          v-else-if="type === 'script'"
          v-model="scene"
          :aria-label="t('category')"
        >
          <option value="">{{ t("all") }}</option>
          <option value="interior">INT.</option>
          <option value="exterior">EXT.</option>
        </select>
        <button :disabled="store.updating" class="accent" @click="update()">
          {{ doc?.pendingPatch ? "• " : ""
          }}{{ t(store.updating ? "updating" : "update") }}
        </button>
        <select
          class="compact"
          :aria-label="t('rebuild')"
          @change="
            ($event.target as HTMLSelectElement).value = '';
            update(true);
          "
        >
          <option value="" selected disabled>⋯</option>
          <option value="rebuild">{{ t("rebuild") }}</option>
        </select>
        <select
          :aria-label="t(p.renderer === 'network' ? 'layout' : 'style')"
          @change="layout"
        >
          <option value="" disabled selected>
            {{ t(p.renderer === "network" ? "layout" : "style") }}
          </option>
          <template v-if="p.renderer === 'network'"
            ><option
              v-for="v in NetworkLayoutModeSchema.options"
              :key="v"
              :value="v"
            >
              {{ t(v) }}
            </option>
            <option value="unlock">{{ t("unlock") }}</option></template
          >
          <template v-else
            ><option
              v-for="v in GeoMapPayloadSchema.shape.mapStyle.options"
              :key="v"
              :value="v"
            >
              {{ t(v) }}
            </option>
            <option value="pick">{{ t("pick") }}</option>
            <option v-if="p.backgroundImagePath" value="removeImage">
              {{ t("removeImage") }}
            </option></template
          >
        </select>
        <template v-if="!list"
          ><button @click="canvas?.fit()">{{ t("fit") }}</button
          ><button :aria-label="t('zoomOut')" @click="canvas?.zoom(-0.1)">
            −</button
          >{{ Math.round((canvas?.scale ?? 1) * 100) }}%<button
            :aria-label="t('zoomIn')"
            @click="canvas?.zoom(0.1)"
          >
            +
          </button></template
        >
      </template>
      <template v-if="!floating">
        <button
          :aria-label="t(store.wide ? 'restore' : 'wide')"
          :title="t(store.wide ? 'restore' : 'wide')"
          @click="store.wide = !store.wide"
        >
          ↔
        </button>
        <button
          :aria-label="t('float')"
          :title="t('float')"
          @click="store.openFloating()"
        >
          <AppIcon name="float-window" :size="16" />
        </button>
      </template>
      <select
        v-if="nodes.length"
        :aria-label="t('export')"
        @change="exportGraph"
      >
        <option value="" selected disabled>{{ t("export") }}</option>
        <option value="svg">SVG</option>
        <option value="png">PNG</option>
        <option value="md">{{ t("markdown") }}</option>
      </select>
    </header>
    <div v-if="store.error" role="alert">
      {{ store.error
      }}<button @click="store.flushSave().catch(store.report)">
        {{ t("retry") }}
      </button>
    </div>
    <div v-if="doc?.pendingPatch" class="pending-patch">
      <span :title="doc.pendingPatch.summary"
        >{{ t("pending") }} · {{ doc.pendingPatch.summary }}</span
      ><button
        :disabled="store.loading"
        @click="store.applyPatch(doc.id).catch(store.report)"
      >
        {{ t("apply") }}</button
      ><button @click="store.discardPendingPatch(doc.id).catch(store.report)">
        {{ t("ignore") }}
      </button>
    </div>
    <div class="graph-stage">
      <div v-if="!nodes.length" class="graph-empty">
        <AppIcon name="graph" :size="36" />
        <h3>{{ doc?.title || kindName(kind, type) }}</h3>
        <p>{{ t(store.loading ? "loading" : "empty") }}</p>
        <button
          class="primary"
          :disabled="store.updating || store.loading"
          @click="update()"
        >
          {{ t(store.updating ? "updating" : "generate") }}
        </button>
        <button :disabled="store.loading" @click="add(false)">
          + {{ t("addManually") }}
        </button>
      </div>
      <template v-else-if="visible">
        <WorkGraphListView v-if="list" :payload="visible" @add="add" />
        <GraphCanvasHost v-else ref="canvas" :payload="visible" />
        <button
          v-if="store.focusNodeId"
          class="show-all"
          @click="store.focusNodeId = null"
        >
          {{ t("showAll") }}
        </button>
        <WorkGraphInspector
          v-if="store.selectedItem"
          :key="itemType(store.selectedItem) + store.selectedItem.id"
        />
      </template>
      <div v-if="dialog" class="graph-backdrop" @click.self="dialog = null">
        <NewGraphForm v-if="dialog === 'new'" @close="dialog = null" />
        <form
          v-else
          class="graph-form"
          @submit.prevent="submit"
          @keydown.esc.stop="dialog = null"
        >
          <strong>{{
            t(
              dialog === "edge"
                ? p?.renderer === "geo_map"
                  ? "addRoute"
                  : "addEdge"
                : kind === "world_map"
                  ? "addLocation"
                  : "addNode"
            )
          }}</strong>
          <input
            v-model="name"
            autofocus
            maxlength="512"
            required
            :aria-label="t('name')"
            :placeholder="t('name')"
          />
          <template v-if="dialog === 'edge'"
            ><select v-model="from" :aria-label="t('from')">
              <option v-for="n in nodes" :key="n.id" :value="n.id">
                {{ n.label }}
              </option></select
            >→<select v-model="to" :aria-label="t('to')">
              <option v-for="n in nodes" :key="n.id" :value="n.id">
                {{ n.label }}
              </option>
            </select></template
          >
          <button type="button" @click="dialog = null">{{ t("cancel") }}</button
          ><button
            class="primary"
            :disabled="
              creating || !name.trim() || (dialog === 'edge' && from === to)
            "
          >
            {{ t("create") }}
          </button>
        </form>
      </div>
    </div>
  </section>
</template>
<style scoped>
.work-graph-workspace {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  isolation: isolate;
}
.graph-toolbar,
.pending-patch,
.segment {
  display: flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
}
.graph-toolbar,
.pending-patch {
  padding: 0 7px;
  flex: none;
  height: 39px;
  border-bottom: 1px solid var(--theme-line-soft);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.graph-toolbar::-webkit-scrollbar,
.pending-patch::-webkit-scrollbar {
  display: none;
}
.graph-toolbar > * {
  flex: none;
}
.graph-toolbar select {
  max-width: 112px;
  padding: 4px;
  border-color: transparent;
  background: var(--surface-muted);
}
.graph-toolbar select.graph-picker {
  font-weight: 600;
  max-width: 150px;
}
.graph-toolbar select.compact {
  width: 36px;
}
.segment {
  background: var(--surface-muted);
  border-radius: 7px;
}
.graph-toolbar button {
  padding: 4px 6px;
}
.graph-toolbar button > svg {
  display: block;
}
.pending-patch {
  background: var(--accent-soft);
  color: var(--accent);
}
.pending-patch span {
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
}
.graph-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.graph-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 9px;
  text-align: center;
  color: var(--text-secondary);
  padding: 25px;
}
h3,
p {
  margin: 0;
}
h3 {
  color: var(--text-primary);
}
p {
  margin-bottom: 8px;
}
.graph-empty svg {
  color: var(--accent);
}
.graph-backdrop {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: grid;
  place-items: center;
  padding: 16px;
  background: color-mix(in srgb, var(--surface-main) 65%, transparent);
}
.graph-backdrop :deep(form) {
  max-width: 380px;
}
.show-all {
  position: absolute;
  left: 10px;
  bottom: 12px;
  background: var(--surface-raised);
  border-color: var(--theme-line);
}
</style>
