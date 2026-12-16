<script setup lang="ts">
import { deepwriteApi } from "../../api/deepwrite";
import { computed, ref, watch } from "vue";
import type {
  WorkGraphBookRef,
  WorkGraphAutoUpdateSettings,
  WorkGraphHistorySnapshotMeta
} from "@deepwrite/contracts/renderer";
import { useWorkGraphStore } from "../../stores/workGraphStore";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";
import { t } from "./messages";
import { locale } from "../../i18n";
import NewGraphForm from "./NewGraphForm.vue";
import "./graph.css";
const props = defineProps<{ book: WorkGraphBookRef }>();
const emit = defineEmits<{ open: [] }>();
const store = useWorkGraphStore();
const creating = ref(false),
  busy = ref(false),
  historyId = ref("");
const history = ref<WorkGraphHistorySnapshotMeta[]>([]);
const counts = ref<Record<string, number>>({});
const graphs = computed(() => store.manifest?.graphs ?? []);
const settings = ref<WorkGraphAutoUpdateSettings>();
watch(
  () => props.book.projectId,
  () => void store.loadManifest(props.book, {}).catch(store.report),
  { immediate: true }
);
watch(
  () => store.manifest,
  async (manifest) => {
    if (!manifest) return;
    settings.value = {
      ...manifest.autoUpdate,
      enabledGraphIds: [...manifest.autoUpdate.enabledGraphIds]
    };
    const book = store.book;
    if (!book) return;
    const values = await Promise.all(
      manifest.graphs.map(async (g) => {
        const doc = await deepwriteApi()!.workGraphs.read({
          book,
          graphId: g.id
        });
        return [g.id, doc.suppressedKeys.length] as const;
      })
    );
    if (manifest === store.manifest) counts.value = Object.fromEntries(values);
  },
  { immediate: true }
);
async function open(graphId: string) {
  await store.openGraphWorkspace(props.book, { graphId });
  if (!store.error) emit("open");
}
async function run(action: () => Promise<unknown>, confirm?: string) {
  if (
    busy.value ||
    (confirm &&
      !(await uiConfirm({
        message: confirm,
        danger: true,
        confirmLabel: t("confirm")
      })))
  )
    return;
  busy.value = true;
  try {
    await action();
  } catch (e) {
    store.report(e);
  } finally {
    busy.value = false;
  }
}
function move(index: number, delta: number) {
  const ids = graphs.value.map((g) => g.id);
  ids.splice(index + delta, 0, ...ids.splice(index, 1));
  void run(() => store.reorderGraphs(ids));
}
function rename(id: string, old: string, e: Event) {
  const field = e.target as HTMLInputElement;
  const title = field.value.trim();
  if (!title || title === old) {
    field.value = old;
    return;
  }
  void run(() => store.renameGraph(id, title));
}
async function showHistory(id: string) {
  if (historyId.value === id) {
    historyId.value = "";
    return;
  }
  history.value = await store.listHistory(id);
  historyId.value = id;
}
function saveSettings() {
  const next = settings.value;
  if (!next) return;
  next.minDraftChars = Math.max(0, Math.floor(Number(next.minDraftChars) || 0));
  if (next.trigger !== "on_unit_written") next.scriptPerSceneTrigger = false;
  void run(() => store.updateSettings(next));
}
async function update() {
  for (const id of settings.value?.enabledGraphIds ?? []) {
    const result = await store.triggerManualUpdate(id);
    if (!result.scheduled) uiMessage.info(t("skipped"));
  }
}
</script>
<template>
  <div class="graph-ui graph-management">
    <p v-if="store.error" role="alert">{{ store.error }}</p>
    <header>
      <strong>{{ t("title") }}</strong
      ><button class="accent" @click="creating = true">
        + {{ t("newGraph") }}
      </button>
      <button
        v-if="graphs.length"
        class="danger"
        @click="run(() => store.clearAllGraphs(), t('clearAll'))"
      >
        {{ t("clearAll") }}
      </button>
    </header>
    <NewGraphForm v-if="creating" @close="creating = false" />
    <fieldset :disabled="busy">
      <section v-for="(g, index) in graphs" :key="g.id" class="graph-row">
        <div class="actions">
          <input
            :value="g.title"
            :aria-label="t('rename')"
            maxlength="512"
            @change="rename(g.id, g.title, $event)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />
          <button
            :disabled="!index"
            :aria-label="t('up')"
            @click="move(index, -1)"
          >
            ↑
          </button>
          <button
            :disabled="index === graphs.length - 1"
            :aria-label="t('down')"
            @click="move(index, 1)"
          >
            ↓
          </button>
          <button class="accent" @click="open(g.id)">{{ t("view") }}</button>
        </div>
        <div class="actions">
          <button
            :disabled="!counts[g.id]"
            @click="
              run(() => store.clearSuppressedKeys(g.id), t('clearSuppressed'))
            "
          >
            {{ t("clearSuppressed") }} ({{ counts[g.id] ?? 0 }})
          </button>
          <button @click="run(() => showHistory(g.id))">
            {{ t("history") }}
          </button>
          <button
            class="danger"
            @click="
              run(() => store.deleteGraph(g.id), t('delete') + ' · ' + g.title)
            "
          >
            {{ t("delete") }}
          </button>
        </div>
        <template v-if="historyId === g.id">
          <p v-if="!history.length">{{ t("noHistory") }}</p>
          <div v-for="h in history" :key="h.snapshotId" class="snapshot">
            <span
              >{{ new Date(h.createdAt).toLocaleString(locale) }} ·
              {{ h.summary || h.reason }}</span
            >
            <button
              @click="
                run(
                  async () => {
                    await store.restoreHistory(g.id, h.snapshotId);
                    historyId = '';
                  },
                  t('rollback') + ' · ' + g.title
                )
              "
            >
              {{ t("rollback") }}
            </button>
          </div>
        </template>
      </section>
    </fieldset>
    <fieldset
      v-if="settings"
      :disabled="busy"
      class="settings"
      @change="saveSettings"
    >
      <strong>{{ t("auto") }}</strong>
      <label
        >{{ t("trigger")
        }}<select v-model="settings.trigger">
          <option value="manual">{{ t("manual") }}</option>
          <option
            v-if="book.projectType !== 'short'"
            value="on_continuity_settled"
          >
            {{
              t(
                book.projectType === "long"
                  ? "on_continuity_settled"
                  : "scriptSettled"
              )
            }}
          </option>
          <option value="on_unit_written">
            {{
              t(
                book.projectType === "script"
                  ? "scriptWritten"
                  : book.projectType === "long"
                    ? "longWritten"
                    : "shortWritten"
              )
            }}
          </option>
        </select></label
      >
      <label
        v-if="
          book.projectType === 'script' &&
          settings.trigger === 'on_unit_written'
        "
        ><input v-model="settings.scriptPerSceneTrigger" type="checkbox" />{{
          t("perScene")
        }}</label
      >
      <label
        >{{ t("mode")
        }}<select v-model="settings.applyMode">
          <option value="stage_pending">{{ t("stage_pending") }}</option>
          <option value="auto_merge">{{ t("auto_merge") }}</option>
        </select></label
      >
      <label
        >{{ t("min")
        }}<input v-model.number="settings.minDraftChars" type="number" min="0"
      /></label>
      <div>{{ t("enabled") }}</div>
      <label v-for="g in graphs" :key="g.id"
        ><input
          v-model="settings.enabledGraphIds"
          type="checkbox"
          :value="g.id"
        />{{ g.title }}</label
      >
      <button
        class="primary"
        :disabled="store.updating || !settings.enabledGraphIds.length"
        @click="run(update)"
      >
        {{ t(store.updating ? "updating" : "run") }}
      </button>
    </fieldset>
  </div>
</template>
<style scoped>
.graph-management {
  padding: 4px 0;
  overflow: auto;
}
header,
.actions,
.snapshot,
label {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
header strong,
.actions input,
.snapshot span {
  flex: 1;
}
fieldset {
  min-width: 0;
  padding: 0;
  margin: 10px 0;
  border: 0;
}
.graph-row {
  border-bottom: 1px solid var(--theme-line-soft);
  padding: 10px 0;
}
.actions + .actions {
  margin-top: 6px;
}
.settings {
  display: grid;
  gap: 12px;
}
.settings strong {
  margin-top: 8px;
}
label select,
label input[type="number"] {
  margin-left: auto;
  max-width: 70%;
}
.primary {
  justify-self: start;
}
.snapshot {
  padding: 6px;
  background: var(--surface-muted);
}
</style>
