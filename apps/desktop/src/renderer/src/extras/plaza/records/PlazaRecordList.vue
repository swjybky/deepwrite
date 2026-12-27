<script setup lang="ts">
import { computed, nextTick, reactive, ref } from "vue";
import type { PublicManualRevisionRecord } from "@deepwrite/contracts/renderer";
import PlazaPagination from "../shell/PlazaPagination.vue";
import { recordsT as t } from "./recordLabels";

const PAGE_SIZE = 20;
const props = defineProps<{
  records: readonly PublicManualRevisionRecord[];
  /** Given while choosing; leave out to only read. */
  selected?: ReadonlySet<string>;
}>();
const emit = defineEmits<{ toggle: [id: string] }>();

const root = ref<HTMLElement>();
const wantedPage = ref(1);
const open = reactive(new Set<string>());
const totalPages = computed(() => Math.ceil(props.records.length / PAGE_SIZE));
const page = computed(() =>
  Math.max(1, Math.min(wantedPage.value, totalPages.value))
);
const shown = computed(() =>
  props.records.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE)
);

async function goTo(next: number): Promise<void> {
  wantedPage.value = next;
  await nextTick();
  root.value?.scrollIntoView({ block: "start" });
}
function expand(id: string): void {
  if (!open.delete(id)) open.add(id);
}
const meta = (record: PublicManualRevisionRecord) =>
  t("meta", {
    savedAt: new Date(record.savedAt).toLocaleString(),
    count: record.changes.length
  });
</script>

<template>
  <!-- The list scrolls itself into view, so its pager must not move the page. -->
  <div ref="root" class="records" data-plaza-scroll>
    <div v-for="record in shown" :key="record.id" class="record">
      <div class="record-head">
        <input
          v-if="selected"
          type="checkbox"
          :aria-label="record.title"
          :checked="selected.has(record.id)"
          @change="emit('toggle', record.id)"
        />
        <button
          type="button"
          :aria-expanded="open.has(record.id)"
          @click="expand(record.id)"
        >
          <strong>{{ record.title }}</strong>
          <small>{{ meta(record) }}</small>
        </button>
      </div>
      <div v-if="open.has(record.id)" class="record-body">
        <small v-if="record.overallNote">{{ record.overallNote }}</small>
        <div v-for="change in record.changes" :key="change.id" class="change">
          <small v-if="change.contextBefore">{{ change.contextBefore }}</small>
          <p v-if="change.before" class="removed">{{ change.before }}</p>
          <p v-if="change.after" class="added">{{ change.after }}</p>
          <small v-if="change.contextAfter">{{ change.contextAfter }}</small>
          <p v-if="change.reason" class="reason">{{ change.reason }}</p>
        </div>
      </div>
    </div>
    <PlazaPagination
      :page="page"
      :total-pages="totalPages"
      :total="records.length"
      :loading="false"
      @change="goTo"
    />
  </div>
</template>

<style scoped>
.records {
  display: grid;
  gap: 8px;
  scroll-margin-top: 12px;
}
.record {
  overflow: hidden;
  border: 1px solid var(--theme-line-soft);
  border-radius: 9px;
  background: var(--surface-raised);
}
.record-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
}
.record-head input {
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent);
}
.record-head button {
  display: grid;
  flex: 1;
  gap: 3px;
  min-width: 0;
  border: 0;
  padding: 0;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.record-head strong {
  overflow: hidden;
  color: var(--text-primary);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
small {
  color: var(--text-tertiary);
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.record-body {
  display: grid;
  gap: 14px;
  padding: 12px;
  border-top: 1px solid var(--theme-line-soft);
}
.change {
  display: grid;
  gap: 5px;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.65;
}
.change p {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.removed,
.added {
  padding: 7px 10px;
  border-radius: 7px;
}
.removed {
  background: color-mix(in srgb, var(--danger) 11%, transparent);
  text-decoration: line-through;
  text-decoration-color: color-mix(in srgb, var(--danger) 55%, transparent);
}
.added {
  background: color-mix(in srgb, var(--success) 14%, transparent);
}
.reason {
  color: var(--text-secondary);
}
</style>
