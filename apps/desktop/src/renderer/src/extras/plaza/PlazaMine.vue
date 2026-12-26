<script setup lang="ts">
import type { PlazaSummary } from "@deepwrite/contracts/renderer";
import AgentTeamSwitch from "../../components/AgentTeamSwitch.vue";
import TeamPlazaPagination from "../agent-team-marketplace/TeamPlazaPagination.vue";
import { plazaT as t, sharedT, statusLabel } from "./plazaLabels";
import { PLAZA_PAGE_SIZE, type PlazaController } from "./usePlaza";

defineProps<{ plaza: PlazaController }>();
const emit = defineEmits<{ edit: [item: PlazaSummary]; publish: [] }>();

function metaText(item: PlazaSummary): string {
  if (item.status === "deleted")
    return item.purgeAt
      ? sharedT("retainedUntil", {
          date: new Date(item.purgeAt).toLocaleString()
        })
      : sharedT("deleted");
  return sharedT("mineMeta", {
    version: item.version,
    visibility:
      item.enabled && item.status === "published"
        ? sharedT("visible")
        : sharedT("hidden"),
    updatedAt: new Date(item.updatedAt).toLocaleString()
  });
}
</script>

<template>
  <section>
    <div class="plaza-heading">
      <h2>{{ sharedT("mineTitle") }}</h2>
      <button
        class="secondary-button"
        type="button"
        :disabled="plaza.mine.loading"
        @click="plaza.loadMine()"
      >
        {{ plaza.mine.loading ? sharedT("refreshing") : sharedT("refresh") }}
      </button>
    </div>

    <div v-if="plaza.mine.items.length === 0" class="plaza-empty">
      <span v-if="plaza.mine.loading">{{ t("loadingItems") }}</span>
      <template v-else>
        <span>{{ t("noPublications") }}</span>
        <button
          type="button"
          class="primary-button compact"
          @click="emit('publish')"
        >
          {{ t("publish") }}
        </button>
      </template>
    </div>
    <ul v-else class="mine-list">
      <li v-for="item in plaza.mine.items" :key="item.id" class="mine-row">
        <button
          class="mine-main"
          type="button"
          :disabled="item.status === 'deleted'"
          @click="plaza.openDetail(item, true)"
        >
          <span>
            <strong>{{ item.title }}</strong>
            <small>{{ metaText(item) }}</small>
          </span>
        </button>
        <span class="badge" :data-status="item.status">
          {{ statusLabel(item.status) }}
        </span>
        <div v-if="item.status !== 'deleted'" class="mine-actions">
          <label class="visibility-switch">
            <AgentTeamSwitch
              :model-value="item.enabled"
              :label="sharedT('showInPlaza')"
              :disabled="plaza.busy.has(item.id)"
              @update:model-value="plaza.setEnabled(item, $event)"
            />
            <span>{{ sharedT("showInPlaza") }}</span>
          </label>
          <button
            class="secondary-button compact"
            type="button"
            @click="emit('edit', item)"
          >
            {{ sharedT("edit") }}
          </button>
          <button
            class="danger-outline-button compact"
            type="button"
            @click="plaza.deleteTarget.value = item"
          >
            {{ sharedT("delete") }}
          </button>
        </div>
      </li>
    </ul>
    <TeamPlazaPagination
      :page="plaza.mine.page"
      :total-pages="plaza.mine.totalPages"
      :total="plaza.mine.total"
      :page-size="PLAZA_PAGE_SIZE"
      :loading="plaza.mine.loading"
      @change="plaza.loadMine"
    />
  </section>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../agent-team-marketplace/plaza-mine.css"></style>
