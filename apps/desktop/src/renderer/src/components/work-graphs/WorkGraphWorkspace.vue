<script setup lang="ts">
import { deepwriteApi } from "../../api/deepwrite";
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch
} from "vue";
import {
  CHARACTER_ROLE_TIERS,
  GeoMapLocationSchema,
  GeoMapPayloadSchema,
  getWorkGraphBuiltinSkillsForWorkspace,
  NetworkEdgePolaritySchema,
  NetworkLayoutModeSchema,
  WORK_GRAPH_EXCLUDE_PASSERBY_DIRECTIVE,
  type CharacterRoleTier,
  type GeoMapLocation,
  type GeoMapRoute,
  type NetworkGraphEdge,
  type NetworkGraphNode,
  type WorkGraphPayload
} from "@deepwrite/contracts/renderer";
import {
  collectNetworkStages,
  exportWorkGraphToMarkdown,
  filterNetworkPayload,
  layoutGeoMap,
  layoutNetworkGraph,
  resolveNodeRoleTier
} from "@deepwrite/shared";
import { locale } from "../../i18n";
import { uiMessage } from "../../ui-feedback";
import {
  graphAgentRunningKey,
  graphRebuildKey,
  itemType
} from "../../utils/workGraphView";
import { useLongWorkspaceStore } from "../../stores/longWorkspaceStore";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import { kindName, t } from "./messages";
import { download } from "./graphExport";
import AppIcon from "../AppIcon.vue";
import GraphCanvasHost from "./GraphCanvasHost.vue";
import WorkGraphListView from "./WorkGraphListView.vue";
import WorkGraphInspector from "./WorkGraphInspector.vue";
import NewGraphForm from "./NewGraphForm.vue";
import WorkGraphManagementPanel from "./WorkGraphManagementPanel.vue";
import "./graph.css";

const props = defineProps<{ standalone?: boolean; floating?: boolean }>();

type MenuId = "filter" | "layout" | "agent" | "more";
type AgentAction = "incremental" | "rebuild" | "generate";

const store = useWorkGraphStore();
const longWorkspaceStore = useLongWorkspaceStore();
const rebuild = inject(graphRebuildKey, null);
const agentRunning = inject(graphAgentRunningKey, null);

const doc = computed(() => store.activeDocument);
const p = computed(() => doc.value?.payload);
const type = computed(() => store.book?.projectType);
const kind = computed(
  () => doc.value?.kind ?? store.pendingRequest.kind ?? "character_relation"
);
const graphs = computed(() => store.manifest?.graphs ?? []);

const canvas = ref<InstanceType<typeof GraphCanvasHost>>();
const list = ref(false);
const dialog = ref<"new" | "node" | "edge" | "manage" | null>(null);
const stage = ref("");
const polarity = ref("");
const group = ref("");
const scene = ref("");
const hiddenTiers = ref<CharacterRoleTier[]>([]);
const excludePasserby = ref(false);
const name = ref("");
const from = ref("");
const to = ref("");

const isCharacterGraph = computed(() => kind.value === "character_relation");
const activeLongIndex = computed(() => {
  const index = longWorkspaceStore.workspaceIndex;
  if (
    type.value !== "long" ||
    !index ||
    index.bookId !== store.book?.projectId
  ) {
    return null;
  }
  return index;
});
const longVolumeTitles = computed(() =>
  activeLongIndex.value
    ? [...activeLongIndex.value.plot.volumes]
        .sort((a, b) => a.order - b.order)
        .map((volume) => volume.title)
    : []
);
const characterGroupsById = computed(() => {
  const map = new Map<string, string>();
  for (const character of activeLongIndex.value?.characters ?? []) {
    map.set(character.id, character.group);
  }
  return map;
});

const openMenu = ref<MenuId | null>(null);
const menuPos = ref({ top: 0, left: 0 });
const menuEl = ref<HTMLElement | null>(null);
const triggerEls = ref<Partial<Record<MenuId, HTMLButtonElement | null>>>({});
const graphRunActive = ref(false);
let runStartGraceTimer: ReturnType<typeof setTimeout> | undefined;

watch(
  () => agentRunning?.value,
  (running, prev) => {
    if (running) {
      clearTimeout(runStartGraceTimer);
    } else if (prev && graphRunActive.value) {
      graphRunActive.value = false;
    }
  }
);

const agentUpdating = computed(() => graphRunActive.value);

const nodes = computed(() =>
  p.value?.renderer === "network" ? p.value.nodes : (p.value?.locations ?? [])
);
const totalLinks = computed(() =>
  p.value?.renderer === "network"
    ? p.value.edges.length
    : (p.value?.routes.length ?? 0)
);
const stages = computed(() => {
  const data = p.value;
  if (!data) return [];
  if (data.renderer === "network") {
    return collectNetworkStages(data, longVolumeTitles.value, [
      store.pendingRequest.filterStage
    ]);
  }
  return Array.from(
    new Set(
      [
        store.pendingRequest.filterStage,
        ...data.locations.flatMap((l) => l.episodes ?? [])
      ].filter((v): v is string => !!v)
    )
  );
});
const geoCategories = computed(() => {
  if (p.value?.renderer !== "geo_map") return [];
  if (type.value === "script") return ["interior", "exterior"] as const;
  return Array.from(new Set(p.value.locations.map((l) => l.category)));
});

const hasFilterOptions = computed(() => {
  if (!p.value) return false;
  if (p.value.renderer === "network") return true;
  return stages.value.length > 0 || geoCategories.value.length > 0;
});

const visibleTiers = computed<ReadonlySet<CharacterRoleTier> | null>(() => {
  if (!isCharacterGraph.value || hiddenTiers.value.length === 0) return null;
  return new Set(
    CHARACTER_ROLE_TIERS.filter((tier) => !hiddenTiers.value.includes(tier))
  );
});

const tierCounts = computed<Record<CharacterRoleTier, number>>(() => {
  const counts: Record<CharacterRoleTier, number> = {
    protagonist: 0,
    major_supporting: 0,
    minor_supporting: 0,
    passerby: 0
  };
  if (p.value?.renderer !== "network" || !isCharacterGraph.value) return counts;
  for (const node of p.value.nodes) {
    const tier = resolveNodeRoleTier(node, characterGroupsById.value);
    if (tier) counts[tier]++;
  }
  return counts;
});

function isTierVisible(tier: CharacterRoleTier) {
  return !hiddenTiers.value.includes(tier);
}

function toggleTier(tier: CharacterRoleTier) {
  if (hiddenTiers.value.includes(tier)) {
    hiddenTiers.value = hiddenTiers.value.filter((item) => item !== tier);
  } else {
    hiddenTiers.value = [...hiddenTiers.value, tier];
  }
}

function showAllTiers() {
  hiddenTiers.value = [];
}

function resetFilters() {
  stage.value = "";
  polarity.value = "";
  group.value = "";
  scene.value = "";
  hiddenTiers.value = [];
  store.focusNodeId = null;
}

function toggleExcludePasserby() {
  excludePasserby.value = !excludePasserby.value;
  if (doc.value && isCharacterGraph.value) {
    doc.value.generationPolicy = {
      ...doc.value.generationPolicy,
      excludePasserby: excludePasserby.value
    };
    store.saveDocumentDebounced();
  }
}

const isFiltered = computed(() =>
  Boolean(
    stage.value ||
    polarity.value ||
    group.value ||
    scene.value ||
    (isCharacterGraph.value && hiddenTiers.value.length > 0)
  )
);

watch(
  () => [store.activeGraphId, store.pendingRequest],
  () => {
    stage.value = store.pendingRequest.filterStage ?? "";
    polarity.value = group.value = scene.value = "";
    hiddenTiers.value = [];
    closeMenu();
  },
  { immediate: true }
);

watch(
  () => [doc.value?.id, doc.value?.generationPolicy?.excludePasserby] as const,
  ([, policyValue]) => {
    excludePasserby.value = Boolean(policyValue);
  },
  { immediate: true }
);

const visible = computed<WorkGraphPayload | undefined>(() => {
  const data = p.value;
  if (!data) return;
  if (data.renderer === "network") {
    return filterNetworkPayload(data, {
      stage: stage.value,
      polarity: polarity.value,
      groupId: group.value,
      focusNodeId: store.focusNodeId,
      visibleTiers: visibleTiers.value,
      characterGroupsById: characterGroupsById.value
    });
  }
  const focus = store.focusNodeId;
  const near = new Set([focus]);
  const related = (e: GeoMapRoute) => {
    if (!focus) return true;
    if (e.source !== focus && e.target !== focus) return false;
    near.add(e.source);
    near.add(e.target);
    return true;
  };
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

const visibleNodeCount = computed(() => {
  const v = visible.value;
  if (!v) return 0;
  return v.renderer === "network" ? v.nodes.length : v.locations.length;
});

const visibleLinkCount = computed(() => {
  const v = visible.value;
  if (!v) return 0;
  return v.renderer === "network" ? v.edges.length : v.routes.length;
});

watch(
  () => [stage.value, hiddenTiers.value, group.value, polarity.value] as const,
  async () => {
    if (list.value || !visibleNodeCount.value) return;
    await nextTick();
    canvas.value?.fit();
  }
);

const footerText = computed(() => {
  if (!nodes.value.length) return t("emptyFooter");
  const noun =
    kind.value === "character_relation"
      ? t("nounCharacter")
      : kind.value === "faction_relation"
        ? t("nounFaction")
        : kind.value === "world_map"
          ? t("nounLocation")
          : t("nounNode");
  const linkNoun =
    p.value?.renderer === "geo_map" ? t("linkRoute") : t("linkRelation");
  if (isFiltered.value) {
    if (visibleNodeCount.value !== nodes.value.length) {
      return t("footerFilteredBothSummary", {
        shownNodes: visibleNodeCount.value,
        totalNodes: nodes.value.length,
        noun,
        shownLinks: visibleLinkCount.value,
        totalLinks: totalLinks.value,
        linkNoun
      });
    }
    return t("footerFilteredSummary", {
      nodes: nodes.value.length,
      noun,
      shown: visibleLinkCount.value,
      total: totalLinks.value,
      linkNoun
    });
  }
  return t("footerSummary", {
    nodes: nodes.value.length,
    noun,
    edges: totalLinks.value,
    linkNoun
  });
});

const stageSectionLabel = computed(() =>
  t(
    type.value === "script"
      ? "episodeLabel"
      : type.value === "long"
        ? "volumeLabel"
        : "stageLabel"
  )
);

function closeMenu() {
  openMenu.value = null;
}

function setTriggerRef(id: MenuId, el: unknown) {
  triggerEls.value[id] = el instanceof HTMLButtonElement ? el : null;
}

async function toggleMenu(id: MenuId) {
  if (openMenu.value === id) {
    closeMenu();
    return;
  }
  openMenu.value = id;
  await nextTick();
  positionMenu(id);
}

function positionMenu(id: MenuId) {
  const btn = triggerEls.value[id];
  if (!btn) return;
  const r = btn.getBoundingClientRect();
  const width = menuEl.value?.offsetWidth || 168;
  const height = menuEl.value?.offsetHeight || 200;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
  const top =
    r.bottom + 4 + height > window.innerHeight - 8 && r.top - height - 4 > 8
      ? r.top - height - 4
      : r.bottom + 4;
  menuPos.value = { top, left };
}

function onDocumentClick(e: MouseEvent) {
  if (!openMenu.value) return;
  const target = e.target as Node | null;
  if (!target) return;
  if (menuEl.value?.contains(target)) return;
  const trigger = triggerEls.value[openMenu.value];
  if (trigger?.contains(target)) return;
  closeMenu();
}

function onKeydownCapture(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  if (openMenu.value) {
    e.preventDefault();
    e.stopPropagation();
    closeMenu();
    return;
  }
  if (dialog.value) {
    e.preventDefault();
    e.stopPropagation();
    dialog.value = null;
  }
}

function onWindowResize() {
  if (openMenu.value) positionMenu(openMenu.value);
}

onMounted(() => {
  document.addEventListener("click", onDocumentClick);
  window.addEventListener("keydown", onKeydownCapture, true);
  window.addEventListener("resize", onWindowResize);
});

onBeforeUnmount(() => {
  clearTimeout(runStartGraceTimer);
  document.removeEventListener("click", onDocumentClick);
  window.removeEventListener("keydown", onKeydownCapture, true);
  window.removeEventListener("resize", onWindowResize);
  void store.flushSave().catch(store.report);
});

function selectTab(graphId: string) {
  if (graphId === store.activeGraphId) return;
  closeMenu();
  void store.selectGraph(graphId).catch(store.report);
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
          ...(group.value ? { groupId: group.value } : {}),
          ...(stage.value ? { stages: [stage.value] } : {})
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

async function runAgentAction(action: AgentAction) {
  closeMenu();
  if (agentUpdating.value || agentRunning?.value) {
    uiMessage.warning(t("agentRunning"));
    return;
  }
  if (!store.book || !rebuild) return;
  try {
    await store.flushSave();
    const skills = getWorkGraphBuiltinSkillsForWorkspace(
      store.book.projectType
    );
    let prompt = "";
    // The main agent creates missing graphs through graph_propose_patch, so
    // only an existing graph is named here; never pre-create one from the UI.
    const target = doc.value;
    if (action === "incremental" && target) {
      const updateSkill = skills.find((s) => !s.graphKind);
      if (!updateSkill) return;
      prompt = `/${updateSkill.labels[locale.value]} ${target.title || target.id}`;
    } else if (action === "rebuild" && target) {
      const graphId = target.id;
      const title =
        target.title || kindName(kind.value, store.book.projectType);
      const skill =
        skills.find((s) => s.graphKind === kind.value) ??
        skills.find((s) => !s.graphKind);
      if (!skill) return;
      prompt =
        "/" +
        skill.labels[locale.value] +
        " " +
        t("rebuildPrompt", { id: graphId, title });
    } else {
      const skill =
        skills.find((s) => s.graphKind === kind.value) ??
        skills.find((s) => !s.graphKind);
      if (!skill) return;
      prompt = "/" + skill.labels[locale.value];
    }
    if (isCharacterGraph.value && excludePasserby.value) {
      prompt += " " + WORK_GRAPH_EXCLUDE_PASSERBY_DIRECTIVE[locale.value];
    }
    graphRunActive.value = true;
    const sent = await rebuild(store.book, prompt);
    if (!sent) {
      graphRunActive.value = false;
      uiMessage.info(t("busy"));
      return;
    }
    clearTimeout(runStartGraceTimer);
    runStartGraceTimer = setTimeout(() => {
      if (!agentRunning?.value) graphRunActive.value = false;
    }, 1500);
  } catch (e) {
    graphRunActive.value = false;
    store.report(e);
  }
}

async function applyLayoutChoice(choice: string) {
  closeMenu();
  const data = p.value;
  if (!data || !doc.value || !store.book) return;
  try {
    if (data.renderer === "network") {
      if (choice !== "unlock") {
        data.layoutMode = NetworkLayoutModeSchema.parse(choice);
      }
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
    } else if (choice === "removeImage") {
      delete data.backgroundImagePath;
    } else {
      data.mapStyle = GeoMapPayloadSchema.shape.mapStyle.parse(choice);
    }
    store.saveDocumentDebounced();
    await nextTick();
    canvas.value?.fit();
  } catch (e) {
    store.report(e);
  }
}

async function exportGraph(format: "svg" | "png" | "md") {
  closeMenu();
  if (!doc.value) return;
  try {
    if (format === "md") {
      download(
        new Blob([exportWorkGraphToMarkdown(doc.value, locale.value)], {
          type: "text/markdown"
        }),
        doc.value.title + ".md"
      );
    } else {
      list.value = false;
      await nextTick();
      await canvas.value?.exportImage(doc.value.title, format === "png");
    }
  } catch {
    uiMessage.error(t("failed"));
  }
}

function toggleFullscreen() {
  closeMenu();
  store.fullscreen = !store.fullscreen;
}

function openManagement() {
  closeMenu();
  dialog.value = "manage";
}

function geoCategoryLabel(category: string) {
  const parsed = GeoMapLocationSchema.shape.category.safeParse(category);
  return parsed.success ? t(parsed.data) : category;
}
</script>

<template>
  <section
    class="long-workspace-editor wg-pane"
    :aria-label="t('title')"
    data-testid="work-graph-workspace"
  >
    <header class="long-editor-controls">
      <nav class="editor-file-tabs-bar">
        <div
          class="draft-file-tabs"
          role="tablist"
          :aria-label="t('bookGraphs')"
          data-testid="wg-tabs"
        >
          <template v-if="graphs.length">
            <button
              v-for="g in graphs"
              :key="g.id"
              type="button"
              role="tab"
              :class="{ 'is-active': g.id === store.activeGraphId }"
              :aria-selected="g.id === store.activeGraphId"
              :data-graph-id="g.id"
              @click="selectTab(g.id)"
            >
              {{ g.title }}
            </button>
          </template>
          <button
            v-else
            type="button"
            role="tab"
            class="is-active"
            aria-selected="true"
          >
            {{ kindName(kind, type) }}
          </button>
        </div>
        <button
          class="section-tabs-add"
          type="button"
          :aria-label="t('newGraph')"
          :title="t('newGraph')"
          data-testid="wg-new-graph-btn"
          @click="dialog = 'new'"
        >
          <AppIcon name="plus" :size="15" />
        </button>
      </nav>

      <div class="editor-toolbar" data-testid="wg-toolbar">
        <div class="editor-toolbar-actions">
          <div
            class="view-tabs"
            role="tablist"
            :aria-label="t('graphView')"
            data-testid="wg-view-tabs"
          >
            <button
              type="button"
              role="tab"
              :class="{ 'is-active': !list }"
              :aria-selected="!list"
              @click="list = false"
            >
              {{ t("canvas") }}
            </button>
            <button
              type="button"
              role="tab"
              :class="{ 'is-active': list }"
              :aria-selected="list"
              @click="list = true"
            >
              {{ t("list") }}
            </button>
          </div>

          <span class="toolbar-separator" />

          <div
            class="long-editor-text-tools"
            role="group"
            :aria-label="t('graphActions')"
          >
            <button
              :ref="(el) => setTriggerRef('filter', el)"
              class="text-tool-button wg-has-dot"
              :class="{ 'is-filtered': isFiltered }"
              type="button"
              :disabled="!hasFilterOptions || !nodes.length"
              :aria-label="t('filter')"
              :title="t('filter')"
              :aria-expanded="openMenu === 'filter'"
              aria-haspopup="menu"
              data-testid="wg-filter-btn"
              @click.stop="toggleMenu('filter')"
            >
              <AppIcon name="filter" :size="16" />
              <i class="wg-dot" aria-hidden="true" />
            </button>

            <button
              :ref="(el) => setTriggerRef('layout', el)"
              class="text-tool-button"
              type="button"
              :disabled="!p || !nodes.length"
              :aria-label="t(p?.renderer === 'geo_map' ? 'style' : 'layout')"
              :title="t(p?.renderer === 'geo_map' ? 'style' : 'layout')"
              :aria-expanded="openMenu === 'layout'"
              aria-haspopup="menu"
              data-testid="wg-layout-btn"
              @click.stop="toggleMenu('layout')"
            >
              <AppIcon name="graph-layout" :size="16" />
            </button>

            <button
              v-if="!props.floating"
              class="text-tool-button"
              type="button"
              :aria-label="t('float')"
              :title="t('floatTooltip')"
              data-testid="wg-float-btn"
              @click="store.openFloating()"
            >
              <AppIcon name="float-window" :size="16" />
            </button>

            <button
              v-if="!props.floating"
              class="text-tool-button"
              :class="{ 'is-active': store.fullscreen }"
              type="button"
              :aria-label="
                t(store.fullscreen ? 'exitFullscreen' : 'fullscreen')
              "
              :title="
                t(
                  store.fullscreen
                    ? 'exitFullscreenTooltip'
                    : 'fullscreenTooltip'
                )
              "
              :aria-pressed="store.fullscreen"
              data-testid="wg-fullscreen-btn"
              @click="toggleFullscreen"
            >
              <AppIcon
                :name="store.fullscreen ? 'minimize' : 'maximize'"
                :size="16"
              />
            </button>
          </div>

          <span class="wg-spacer" />

          <button
            :ref="(el) => setTriggerRef('agent', el)"
            class="wg-agent-button"
            type="button"
            :disabled="agentUpdating"
            :aria-label="t(agentUpdating ? 'updating' : 'agentUpdate')"
            :title="t(agentUpdating ? 'updating' : 'agentUpdate')"
            :aria-expanded="openMenu === 'agent'"
            aria-haspopup="menu"
            data-testid="wg-agent-btn"
            @click.stop="toggleMenu('agent')"
          >
            <AppIcon name="agent-sparkle" :size="14" />
            <span>{{ t(agentUpdating ? "updating" : "agentUpdate") }}</span>
            <AppIcon name="chevron-down" :size="12" />
          </button>

          <button
            :ref="(el) => setTriggerRef('more', el)"
            class="text-tool-button"
            type="button"
            :aria-label="t('more')"
            :title="t('more')"
            :aria-expanded="openMenu === 'more'"
            aria-haspopup="menu"
            data-testid="wg-more-btn"
            @click.stop="toggleMenu('more')"
          >
            <AppIcon name="more" :size="16" />
          </button>
        </div>

        <button
          v-if="props.standalone && !props.floating"
          class="icon-button wg-close"
          type="button"
          :aria-label="t('closeAndReturn')"
          :title="t('returnTooltip')"
          data-testid="wg-close-btn"
          @click="store.closeStandalone()"
        >
          <AppIcon name="close" :size="17" />
        </button>
      </div>
    </header>

    <div class="long-editor-document wg-stage">
      <div v-if="store.error" class="wg-error-banner" role="alert">
        <span>{{ store.error }}</span>
        <button
          class="wg-link-button"
          type="button"
          @click="store.flushSave().catch(store.report)"
        >
          {{ t("retry") }}
        </button>
      </div>

      <div v-if="!nodes.length" class="wg-empty" data-testid="wg-empty">
        <AppIcon name="graph" :size="36" />
        <h3>{{ doc?.title || kindName(kind, type) }}</h3>
        <button
          class="dialog-primary-button"
          type="button"
          :disabled="agentUpdating || store.loading"
          data-testid="wg-empty-generate"
          @click="runAgentAction('generate')"
        >
          {{ t(agentUpdating ? "updating" : "generateByAgent") }}
        </button>
        <label
          v-if="isCharacterGraph"
          class="wg-empty-policy"
          :title="t('excludePasserbyHint')"
          data-testid="wg-empty-exclude-passerby"
        >
          <input
            :checked="excludePasserby"
            type="checkbox"
            @change="toggleExcludePasserby"
          />
          <span>{{ t("excludePasserby") }}</span>
        </label>
        <button
          class="wg-link-button"
          type="button"
          :disabled="store.loading"
          @click="add(false)"
        >
          + {{ t("addManually") }}
        </button>
      </div>

      <template v-else-if="visible">
        <WorkGraphListView
          v-if="list"
          :payload="visible"
          :kind="kind"
          :character-groups-by-id="characterGroupsById"
          @add="add"
        />
        <GraphCanvasHost
          v-else
          ref="canvas"
          :payload="visible"
          :kind="kind"
          :character-groups-by-id="characterGroupsById"
        />

        <div
          v-if="!list && isFiltered && visibleNodeCount === 0"
          class="wg-filtered-empty"
          data-testid="wg-filtered-empty"
        >
          <span>{{ t("emptyFiltered") }}</span>
          <button class="wg-link-button" type="button" @click="resetFilters">
            {{ t("resetFilters") }}
          </button>
        </div>

        <button
          v-if="store.focusNodeId"
          class="wg-show-all"
          :class="{ 'has-legend': isCharacterGraph && !list }"
          type="button"
          @click="store.focusNodeId = null"
        >
          {{ t("showAll") }}
        </button>

        <div
          v-if="isCharacterGraph && !list"
          class="wg-legend"
          role="group"
          :aria-label="t('tierLegendAria')"
          data-testid="wg-tier-legend"
        >
          <button
            v-for="tier in CHARACTER_ROLE_TIERS"
            :key="tier"
            class="wg-legend-item"
            :class="{ 'is-hidden': !isTierVisible(tier) }"
            type="button"
            :aria-pressed="isTierVisible(tier)"
            :title="t('toggleTierTooltip', { tier: t(tier) })"
            :data-testid="`wg-legend-tier-${tier}`"
            @click="toggleTier(tier)"
          >
            <i :class="['wg-tier-dot', `is-${tier}`]" aria-hidden="true" />
            <span>{{ t(tier) }}</span>
            <span v-if="tierCounts[tier]" class="wg-legend-count">{{
              tierCounts[tier]
            }}</span>
          </button>
        </div>

        <div
          v-if="!list"
          class="wg-zoom"
          role="group"
          :aria-label="t('zoom')"
          data-testid="wg-zoom"
        >
          <button
            type="button"
            :aria-label="t('zoomOut')"
            @click="canvas?.zoom(-0.1)"
          >
            <AppIcon name="minus" :size="14" />
          </button>
          <span>{{ Math.round((canvas?.scale ?? 1) * 100) }}%</span>
          <button
            type="button"
            :aria-label="t('zoomIn')"
            @click="canvas?.zoom(0.1)"
          >
            <AppIcon name="plus" :size="14" />
          </button>
          <i aria-hidden="true" />
          <button
            type="button"
            :aria-label="t('fit')"
            :title="t('fit')"
            @click="canvas?.fit()"
          >
            <AppIcon name="fit-view" :size="14" />
          </button>
        </div>

        <WorkGraphInspector
          v-if="store.selectedItem"
          :key="itemType(store.selectedItem) + store.selectedItem.id"
          :character-groups-by-id="characterGroupsById"
        />
      </template>

      <div
        v-if="dialog && dialog !== 'manage'"
        class="graph-backdrop"
        @click.self="dialog = null"
      >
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
          <template v-if="dialog === 'edge'">
            <select v-model="from" :aria-label="t('from')">
              <option v-for="n in nodes" :key="n.id" :value="n.id">
                {{ n.label }}
              </option>
            </select>
            →
            <select v-model="to" :aria-label="t('to')">
              <option v-for="n in nodes" :key="n.id" :value="n.id">
                {{ n.label }}
              </option>
            </select>
          </template>
          <button type="button" @click="dialog = null">
            {{ t("cancel") }}
          </button>
          <button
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

    <footer class="long-editor-footer wg-footer-row">
      <span class="long-footer-meta" data-testid="wg-footer">{{
        footerText
      }}</span>
      <button
        v-if="isFiltered"
        class="wg-footer-reset"
        type="button"
        data-testid="wg-reset-filters"
        @click="resetFilters"
      >
        {{ t("resetFilters") }}
      </button>
    </footer>

    <Teleport to="body">
      <div
        v-if="openMenu"
        ref="menuEl"
        class="tree-node-action-menu wg-menu"
        :style="{ top: menuPos.top + 'px', left: menuPos.left + 'px' }"
        role="menu"
        :data-testid="`wg-menu-${openMenu}`"
        @click.stop
      >
        <template v-if="openMenu === 'agent'">
          <template v-if="isCharacterGraph">
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemcheckbox"
              :aria-checked="excludePasserby"
              :title="t('excludePasserbyHint')"
              data-testid="wg-action-exclude-passerby"
              @click="toggleExcludePasserby"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ t("excludePasserby") }}</span>
            </button>
            <div class="tree-node-action-menu-divider" />
          </template>
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            data-testid="wg-action-incremental"
            @click="runAgentAction('incremental')"
          >
            <AppIcon name="agent-sparkle" :size="16" />
            <span>{{ t("update") }}</span>
          </button>
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            data-testid="wg-action-rebuild"
            @click="runAgentAction('rebuild')"
          >
            <AppIcon name="graph" :size="16" />
            <span>{{ t("rebuild") }}</span>
          </button>
        </template>

        <template v-else-if="openMenu === 'layout' && p">
          <template v-if="p.renderer === 'network'">
            <button
              v-for="mode in NetworkLayoutModeSchema.options"
              :key="mode"
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemradio"
              :aria-checked="p.layoutMode === mode"
              @click="applyLayoutChoice(mode)"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ t(mode) }}</span>
            </button>
            <div class="tree-node-action-menu-divider" />
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitem"
              @click="applyLayoutChoice('unlock')"
            >
              <span />
              <span>{{ t("unlock") }}</span>
            </button>
          </template>
          <template v-else>
            <div class="wg-menu-label">{{ t("style") }}</div>
            <button
              v-for="styleMode in GeoMapPayloadSchema.shape.mapStyle.options"
              :key="styleMode"
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemradio"
              :aria-checked="p.mapStyle === styleMode"
              @click="applyLayoutChoice(styleMode)"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ t(styleMode) }}</span>
            </button>
            <div class="tree-node-action-menu-divider" />
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitem"
              @click="applyLayoutChoice('pick')"
            >
              <AppIcon name="image" :size="16" />
              <span>{{ t("pick") }}</span>
            </button>
            <button
              v-if="p.backgroundImagePath"
              class="tree-node-action-menu-item is-danger"
              type="button"
              role="menuitem"
              @click="applyLayoutChoice('removeImage')"
            >
              <AppIcon name="trash" :size="16" />
              <span>{{ t("removeImage") }}</span>
            </button>
          </template>
        </template>

        <template v-else-if="openMenu === 'filter' && p">
          <template v-if="p.renderer === 'network'">
            <template v-if="isCharacterGraph">
              <div class="wg-menu-label">{{ t("roleTier") }}</div>
              <button
                class="tree-node-action-menu-item"
                type="button"
                role="menuitemradio"
                :aria-checked="hiddenTiers.length === 0"
                data-testid="wg-filter-tier-all"
                @click="showAllTiers"
              >
                <AppIcon name="check" :size="16" />
                <span>{{ t("allRoles") }}</span>
              </button>
              <button
                v-for="tier in CHARACTER_ROLE_TIERS"
                :key="tier"
                class="tree-node-action-menu-item"
                type="button"
                role="menuitemcheckbox"
                :aria-checked="isTierVisible(tier)"
                :data-testid="`wg-filter-tier-${tier}`"
                @click="toggleTier(tier)"
              >
                <AppIcon name="check" :size="16" />
                <span class="wg-menu-tier-label">
                  <i
                    :class="['wg-tier-dot', `is-${tier}`]"
                    aria-hidden="true"
                  />
                  <span>{{ t(tier) }}</span>
                </span>
              </button>
              <div class="tree-node-action-menu-divider" />
            </template>

            <div class="wg-menu-label">{{ t("polarity") }}</div>
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemradio"
              :aria-checked="polarity === ''"
              @click="polarity = ''"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ t("all") }}</span>
            </button>
            <button
              v-for="pol in NetworkEdgePolaritySchema.options"
              :key="pol"
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemradio"
              :aria-checked="polarity === pol"
              @click="polarity = pol"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ t(pol) }}</span>
            </button>

            <template v-if="p.groups.length">
              <div class="tree-node-action-menu-divider" />
              <div class="wg-menu-label">{{ t("groupLabel") }}</div>
              <button
                class="tree-node-action-menu-item"
                type="button"
                role="menuitemradio"
                :aria-checked="group === ''"
                @click="group = ''"
              >
                <AppIcon name="check" :size="16" />
                <span>{{ t("all") }}</span>
              </button>
              <button
                v-for="g in p.groups"
                :key="g.id"
                class="tree-node-action-menu-item"
                type="button"
                role="menuitemradio"
                :aria-checked="group === g.id"
                @click="group = g.id"
              >
                <AppIcon name="check" :size="16" />
                <span>{{ g.label }}</span>
              </button>
            </template>
          </template>

          <template v-else-if="geoCategories.length">
            <div class="wg-menu-label">{{ t("category") }}</div>
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemradio"
              :aria-checked="scene === ''"
              @click="scene = ''"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ t("all") }}</span>
            </button>
            <button
              v-for="cat in geoCategories"
              :key="cat"
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemradio"
              :aria-checked="scene === cat"
              @click="scene = cat"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ geoCategoryLabel(cat) }}</span>
            </button>
          </template>

          <template v-if="stages.length">
            <div
              v-if="p.renderer === 'network' || geoCategories.length"
              class="tree-node-action-menu-divider"
            />
            <div class="wg-menu-label">{{ stageSectionLabel }}</div>
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemradio"
              :aria-checked="stage === ''"
              @click="stage = ''"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ t("allBook") }}</span>
            </button>
            <button
              v-for="s in stages"
              :key="s"
              class="tree-node-action-menu-item"
              type="button"
              role="menuitemradio"
              :aria-checked="stage === s"
              :data-testid="`wg-filter-stage-${s}`"
              @click="stage = s"
            >
              <AppIcon name="check" :size="16" />
              <span>{{ s }}</span>
            </button>
          </template>

          <template v-if="isFiltered">
            <div class="tree-node-action-menu-divider" />
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitem"
              data-testid="wg-filter-reset"
              @click="resetFilters"
            >
              <AppIcon name="close" :size="14" />
              <span>{{ t("resetFilters") }}</span>
            </button>
          </template>
        </template>

        <template v-else-if="openMenu === 'more'">
          <template v-if="nodes.length">
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitem"
              @click="exportGraph('svg')"
            >
              <AppIcon name="download" :size="16" />
              <span>{{ t("exportSvg") }}</span>
            </button>
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitem"
              @click="exportGraph('png')"
            >
              <AppIcon name="download" :size="16" />
              <span>{{ t("exportPng") }}</span>
            </button>
            <button
              class="tree-node-action-menu-item"
              type="button"
              role="menuitem"
              @click="exportGraph('md')"
            >
              <AppIcon name="download" :size="16" />
              <span>{{ t("exportMarkdown") }}</span>
            </button>
            <div class="tree-node-action-menu-divider" />
          </template>
          <button
            class="tree-node-action-menu-item"
            type="button"
            role="menuitem"
            data-testid="wg-action-manage"
            @click="openManagement"
          >
            <AppIcon name="sliders" :size="16" />
            <span>{{ t("manageGraphs") }}</span>
          </button>
        </template>
      </div>

      <div
        v-if="dialog === 'manage' && store.book"
        class="dialog-backdrop"
        @click.self="dialog = null"
      >
        <section
          class="wg-manage-modal"
          role="dialog"
          aria-modal="true"
          :aria-label="t('manageGraphs')"
        >
          <header class="wg-manage-header">
            <strong>{{ t("manageGraphs") }}</strong>
            <button
              class="icon-button"
              type="button"
              :aria-label="t('close')"
              @click="dialog = null"
            >
              <AppIcon name="close" :size="16" />
            </button>
          </header>
          <div class="wg-manage-body">
            <WorkGraphManagementPanel
              :book="store.book"
              @open="dialog = null"
            />
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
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
</style>
