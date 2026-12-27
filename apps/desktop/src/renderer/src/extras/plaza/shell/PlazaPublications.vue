<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import type { PlazaMyPublication } from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../../api/deepwrite";
import AgentTeamSwitch from "../../../components/AgentTeamSwitch.vue";
import PopupSelect from "../../../components/PopupSelect.vue";
import { contentTypeLabel } from "../../skill-marketplace/skillMarketplaceLabels";
import { plazaT, plazaTypeLabel, sharedT, statusLabel } from "../plazaLabels";
import { modelLabel } from "../writing/writingLabels";
import PlazaPagination from "./PlazaPagination.vue";
import {
  PLAZA_KINDS,
  plazaKindLabel,
  publicationTarget,
  type PlazaKind
} from "./plazaKinds";
import { shellT as t } from "./shellLabels";
import type { PlazaAccount } from "./usePlazaAccount";
import { usePublications } from "./usePublications";
import { useReloadWhenShown } from "./useReloadWhenShown";

const props = defineProps<{ active: boolean; account: PlazaAccount }>();
const emit = defineEmits<{
  open: [item: PlazaMyPublication];
  edit: [item: PlazaMyPublication];
}>();

const { list, kind, busy, load, setEnabled, remove } = usePublications({
  api: () => deepwriteApi(),
  account: props.account
});
useReloadWhenShown(
  () => props.active,
  props.account,
  () => void load()
);

const kindOptions = computed(() => [
  { value: "", label: t("allKinds") },
  ...PLAZA_KINDS.map((value) => ({ value, label: plazaKindLabel(value) }))
]);
function setKind(value: PlazaKind | ""): void {
  kind.value = value;
  void load(1);
}
defineExpose({ showAll: () => setKind("") });

function badges(item: PlazaMyPublication): string[] {
  switch (item.kind) {
    case "skill":
    case "skill_library":
    case "skill_group": {
      const target = publicationTarget(item);
      return [
        ...(target.kind === "skills"
          ? [contentTypeLabel(target.contentType)]
          : []),
        ...(item.kind === "skill"
          ? []
          : [
              t(item.kind === "skill_group" ? "memberCount" : "entryCount", {
                count: item.summary.entryCount
              })
            ])
      ];
    }
    case "agent_team":
      return [
        workspaceLabel(item.workspaceType),
        sharedT("memberCount", { count: item.summary.memberCount })
      ];
    case "dw_preset":
      return [plazaT("groupCount", { count: item.summary.groupCount })];
    case "experience":
      return [
        workspaceLabel(item.workspaceType),
        ...(item.summary.recordCount > 0
          ? [plazaT("recordCount", { count: item.summary.recordCount })]
          : [])
      ];
    case "writing_sample":
      return [modelLabel(item.writing)];
  }
}
function workspaceLabel(type: string): string {
  return type
    ? plazaTypeLabel(type as Parameters<typeof plazaTypeLabel>[0])
    : "";
}
function metaText(item: PlazaMyPublication): string {
  const kindName = plazaKindLabel(publicationTarget(item).kind);
  if (item.status === "deleted")
    return [
      kindName,
      item.purgeAt
        ? sharedT("retainedUntil", {
            date: new Date(item.purgeAt).toLocaleDateString()
          })
        : sharedT("deleted")
    ].join(" · ");
  return [
    kindName,
    ...badges(item),
    `v${item.version}`,
    item.kind === "writing_sample" && item.ratings.count > 0
      ? t("scores", {
          aiFlavor: item.ratings.aiFlavor ?? 0,
          fluency: item.ratings.fluency ?? 0,
          appeal: item.ratings.appeal ?? 0
        })
      : "",
    t("updatedAt", { date: new Date(item.updatedAt).toLocaleString() })
  ]
    .filter(Boolean)
    .join(" · ");
}

const deleteTarget = ref<PlazaMyPublication | null>(null);
const deletePending = ref(false);
const cancelButton = ref<HTMLButtonElement>();
async function askDelete(item: PlazaMyPublication): Promise<void> {
  deleteTarget.value = item;
  await nextTick();
  cancelButton.value?.focus();
}
function cancelDelete(): void {
  if (!deletePending.value) deleteTarget.value = null;
}
async function confirmDelete(): Promise<void> {
  if (!deleteTarget.value || deletePending.value) return;
  deletePending.value = true;
  if (await remove(deleteTarget.value)) deleteTarget.value = null;
  deletePending.value = false;
}
</script>

<template>
  <section :aria-label="t('myPublications')">
    <div class="plaza-heading">
      <h2>{{ t("myPublications") }}</h2>
      <PopupSelect
        :model-value="kind"
        :options="kindOptions"
        :accessible-label="t('kinds')"
        variant="compact"
        align="end"
        @update:model-value="setKind($event as PlazaKind | '')"
      />
    </div>

    <div v-if="list.items.length === 0" class="plaza-empty">
      <button
        v-if="!account.signedIn"
        class="primary-button compact"
        type="button"
        @click="account.requireLogin(() => {})"
      >
        {{ t("signIn") }}
      </button>
      <span v-else>{{
        list.loading ? t("loading") : t("noPublications")
      }}</span>
    </div>
    <ul v-else class="mine-list">
      <li
        v-for="item in list.items"
        :key="`${item.kind}:${item.id}`"
        class="mine-row"
      >
        <button
          class="mine-main"
          type="button"
          :disabled="item.status === 'deleted'"
          @click="emit('open', item)"
        >
          <strong>{{ item.title }}</strong>
          <small>{{ metaText(item) }}</small>
        </button>
        <span class="badge" :data-status="item.status">{{
          statusLabel(item.status)
        }}</span>
        <div v-if="item.status !== 'deleted'" class="mine-actions">
          <label class="visibility-switch">
            <AgentTeamSwitch
              :model-value="item.enabled"
              :label="`${item.title} · ${sharedT('showInPlaza')}`"
              :disabled="busy.has(item.id)"
              @update:model-value="setEnabled(item, $event)"
            />
            <span>{{ sharedT("showInPlaza") }}</span>
          </label>
          <button
            class="secondary-button compact"
            type="button"
            :disabled="busy.has(item.id)"
            @click="emit('edit', item)"
          >
            {{ t("edit") }}
          </button>
          <button
            class="danger-outline-button compact"
            type="button"
            :disabled="busy.has(item.id)"
            @click="askDelete(item)"
          >
            {{ sharedT("delete") }}
          </button>
        </div>
      </li>
    </ul>
    <PlazaPagination
      :page="list.page"
      :total-pages="list.totalPages"
      :total="list.total"
      :loading="list.loading"
      @change="load"
    />

    <Teleport to="body">
      <div
        v-if="deleteTarget"
        class="plaza-modal-backdrop"
        @mousedown.self="cancelDelete"
        @keydown.esc="cancelDelete"
      >
        <section
          class="plaza-modal delete-modal"
          role="alertdialog"
          aria-modal="true"
          :aria-label="sharedT('deleteTitle', { title: deleteTarget.title })"
        >
          <header>
            <h2>{{ sharedT("deleteTitle", { title: deleteTarget.title }) }}</h2>
          </header>
          <p>{{ plazaT("deleteDescription") }}</p>
          <footer>
            <button
              ref="cancelButton"
              class="secondary-button"
              type="button"
              :disabled="deletePending"
              @click="cancelDelete"
            >
              {{ sharedT("cancel") }}
            </button>
            <button
              class="danger-button"
              type="button"
              :disabled="deletePending"
              @click="confirmDelete"
            >
              {{ deletePending ? sharedT("deleting") : sharedT("delete") }}
            </button>
          </footer>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped src="../../agent-team-marketplace/team-plaza.css"></style>
<style scoped>
.plaza-heading h2 {
  margin: 0;
  font-size: 17px;
}
.mine-list {
  display: grid;
  gap: 8px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.mine-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 9px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  padding: 11px;
  background: var(--surface-main);
}
.mine-main {
  display: grid;
  gap: 3px;
  min-width: 0;
  border: 0;
  padding: 1px 6px;
  color: var(--text-primary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.mine-main strong,
.mine-main small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mine-main small {
  color: var(--text-tertiary);
}
.mine-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 9px;
}
.visibility-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  cursor: pointer;
}
.delete-modal {
  grid-template-rows: auto auto auto;
  width: min(500px, 94vw);
}
.delete-modal > p {
  margin: 0;
  padding: 20px;
  color: var(--text-secondary);
  line-height: 1.6;
}
@media (max-width: 1100px) {
  .mine-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .mine-actions {
    grid-column: 1 / -1;
    flex-wrap: wrap;
  }
}
</style>
