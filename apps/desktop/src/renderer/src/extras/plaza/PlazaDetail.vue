<script setup lang="ts">
import { onMounted, ref } from "vue";
import type {
  DwPreset,
  DwPresetMode,
  PlazaDetail
} from "@deepwrite/contracts/renderer";
import PlazaTags from "./PlazaTags.vue";
import { plazaT as t, sharedT } from "./plazaLabels";
import PlazaRecordList from "./records/PlazaRecordList.vue";
import { recordsT } from "./records/recordLabels";

defineProps<{
  detail: PlazaDetail;
  action: { label: string; disabled: boolean };
}>();
const emit = defineEmits<{ close: []; use: []; like: [] }>();

const tab = ref<"content" | "records">("content");
const dialog = ref<HTMLElement>();
// Escape only reaches the dialog once focus is inside it.
onMounted(() => dialog.value?.focus());

function selectionText(preset: DwPreset, mode: DwPresetMode): string {
  return preset.groups
    .flatMap((group) => {
      const selected = mode.selection[group.id];
      if (selected === undefined) return [];
      const variant = group.variants.find(({ id }) => id === selected);
      return [`${group.name} · ${variant?.name ?? t("notUsed")}`];
    })
    .join("\n");
}
</script>

<template>
  <Teleport to="body">
    <div
      class="plaza-modal-backdrop"
      @mousedown.self="emit('close')"
      @keydown.esc="emit('close')"
    >
      <section
        ref="dialog"
        class="plaza-modal"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        :aria-label="detail.title"
      >
        <header>
          <div>
            <span
              >v{{ detail.version }} ·
              {{ sharedT("author", { name: detail.ownerName }) }}</span
            >
            <h2>{{ detail.title }}</h2>
          </div>
          <button
            type="button"
            :aria-label="sharedT('close')"
            @click="emit('close')"
          >
            ×
          </button>
        </header>
        <div class="modal-scroll">
          <PlazaTags :item="detail" />
          <p v-if="detail.overview" class="plaza-muted overview">
            {{ detail.overview }}
          </p>
          <template v-if="detail.contentType === 'experience'">
            <div
              v-if="detail.records.length"
              class="detail-tabs"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                :aria-selected="tab === 'content'"
                @click="tab = 'content'"
              >
                {{ recordsT("experienceTab") }}
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="tab === 'records'"
                @click="tab = 'records'"
              >
                {{ recordsT("recordsTab", { count: detail.records.length }) }}
              </button>
            </div>
            <PlazaRecordList
              v-if="tab === 'records'"
              :records="detail.records"
            />
            <pre v-else class="member-prompt full-text">{{
              detail.content
            }}</pre>
          </template>
          <template v-else-if="detail.contentType === 'dw_preset'">
            <h3>{{ t("persona") }} · {{ detail.preset.persona.name }}</h3>
            <pre v-if="detail.preset.persona.prompt" class="member-prompt">{{
              detail.preset.persona.prompt
            }}</pre>
            <p
              v-for="(turn, index) in detail.preset.persona.dialogue"
              :key="index"
              class="plaza-muted turn"
            >
              <strong>{{
                turn.speaker === "user" ? t("user") : detail.preset.persona.name
              }}</strong>
              {{ turn.text }}
            </p>
            <h3>{{ t("parts") }}</h3>
            <ul class="member-list">
              <template v-for="group in detail.preset.groups" :key="group.id">
                <li v-for="variant in group.variants" :key="variant.id">
                  <strong>{{ group.name }} · {{ variant.name }}</strong>
                  <pre v-if="variant.content" class="member-prompt">{{
                    variant.content
                  }}</pre>
                </li>
              </template>
            </ul>
            <h3>{{ t("modes") }}</h3>
            <ul class="member-list">
              <li v-for="mode in detail.preset.modes" :key="mode.id">
                <strong>{{ mode.name }}</strong>
                <p v-if="mode.instruction">{{ mode.instruction }}</p>
                <p class="selection">
                  {{ selectionText(detail.preset, mode) }}
                </p>
              </li>
            </ul>
          </template>
        </div>
        <footer v-if="detail.status === 'published' && detail.enabled">
          <button
            type="button"
            class="text-button"
            :aria-pressed="detail.likedByMe"
            :aria-label="sharedT('like')"
            @click="emit('like')"
          >
            <span :class="{ liked: detail.likedByMe }">♥</span>
            {{ detail.likeCount }}
          </button>
          <button
            type="button"
            class="primary-button"
            :disabled="action.disabled"
            @click="emit('use')"
          >
            {{ action.label }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped>
.plaza-modal:focus {
  outline: none;
}
h3 {
  margin: 18px 0 8px;
  font-size: 14px;
}
.overview {
  margin-top: 12px;
  white-space: pre-wrap;
}
.member-prompt {
  font-family: inherit;
}
.full-text {
  max-height: none;
  margin-top: 14px;
}
.detail-tabs {
  display: flex;
  gap: 20px;
  margin: 14px 0 12px;
  border-bottom: 1px solid var(--theme-line-soft);
}
.detail-tabs button {
  border: 0;
  border-bottom: 2px solid transparent;
  padding: 8px 1px;
  color: var(--text-secondary);
  background: transparent;
  cursor: pointer;
}
.detail-tabs button[aria-selected="true"] {
  border-color: var(--accent);
  color: var(--text-primary);
  font-weight: 600;
}
.turn {
  margin-top: 8px;
  white-space: pre-wrap;
}
.selection {
  white-space: pre-line;
}
</style>
