<script setup lang="ts">
import { computed, inject } from "vue";
import type { MoreFeatureId, MoreFeaturesSettings } from "@deepwrite/contracts";
import { sidebarControlKey } from "../composables/sidebarControl";
import { createScopedTranslator } from "../i18n";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import AppIcon from "./AppIcon.vue";
import { configuredMoreFeatures } from "./sidebarMoreFeatures";

const t = createScopedTranslator("components.moreFeaturesSettings");
const navT = createScopedTranslator("components.leftSidebar");
const sidebar = inject(sidebarControlKey)!;
const props = defineProps<{ settings: MoreFeaturesSettings }>();
const emit = defineEmits<{ update: [settings: MoreFeaturesSettings] }>();
const features = computed(() => configuredMoreFeatures(props.settings));
const groups = computed(() =>
  [true, false].map((pinned) => ({
    pinned,
    features: features.value.filter((entry) => entry.pinned === pinned)
  }))
);

function swapFeatures(id: MoreFeatureId, neighbor: MoreFeatureId): void {
  const next: MoreFeaturesSettings = features.value.map(
    ({ id, visible, pinned }) => ({ id, visible, pinned })
  );
  const from = next.findIndex((entry) => entry.id === id);
  const to = next.findIndex((entry) => entry.id === neighbor);
  [next[from], next[to]] = [next[to]!, next[from]!];
  next.push({ id: "agent-team-marketplace", visible: false, pinned: false });
  props.settings.forEach((preference, index) => {
    if (!next.some(({ id }) => id === preference.id)) {
      next.splice(index, 0, preference);
    }
  });
  emit("update", next);
}
</script>

<template>
  <section class="settings-group more-features-settings">
    <template v-for="group in groups" :key="String(group.pinned)">
      <div class="more-features-heading">
        <h2 class="settings-group-title">
          {{ group.pinned ? t("pinned") : navT("moreFeatures") }}
        </h2>
        <button
          v-if="group.pinned"
          type="button"
          class="dialog-primary-button"
          @click="sidebar.restoreDefaults"
        >
          {{ t("restoreDefaults") }}
        </button>
        <span v-else class="settings-toggle" data-sidebar-entry="moreFeatures">
          <AgentTeamSwitch
            :model-value="sidebar.isVisible('moreFeatures')"
            :label="t('showFeature', { name: navT('moreFeatures') })"
            @update:model-value="sidebar.setVisible('moreFeatures', $event)"
          />
        </span>
      </div>
      <p
        v-if="group.pinned && !group.features.length"
        class="more-features-empty"
      >
        {{ t("noPinned") }}
      </p>
      <div v-if="group.features.length" class="settings-card">
        <div
          v-for="({ feature, visible }, index) in group.features"
          :key="feature.id"
          class="settings-item more-features-row"
          :data-more-feature-id="feature.id"
        >
          <span class="more-features-icon"
            ><AppIcon :name="feature.icon" :size="18"
          /></span>
          <span class="settings-item-text">
            <strong>{{ feature.label }}</strong>
            <small>{{ feature.description }}</small>
          </span>
          <div class="more-features-controls">
            <button
              type="button"
              class="more-features-move"
              :class="{ 'is-pinned': group.pinned }"
              :aria-label="
                t(group.pinned ? 'unpin' : 'pin', { name: feature.label })
              "
              :title="
                t(group.pinned ? 'unpin' : 'pin', { name: feature.label })
              "
              @click="sidebar.setPinned(feature.id, !group.pinned)"
            >
              <AppIcon name="pin" :size="15" />
            </button>
            <button
              type="button"
              class="more-features-move"
              :disabled="index === 0"
              :aria-label="t('moveUp', { name: feature.label })"
              :title="t('moveUp', { name: feature.label })"
              @click="swapFeatures(feature.id, group.features[index - 1]!.id)"
            >
              <AppIcon name="arrow-up" :size="15" />
            </button>
            <button
              type="button"
              class="more-features-move more-features-move-down"
              :disabled="index === group.features.length - 1"
              :aria-label="t('moveDown', { name: feature.label })"
              :title="t('moveDown', { name: feature.label })"
              @click="swapFeatures(feature.id, group.features[index + 1]!.id)"
            >
              <AppIcon name="arrow-up" :size="15" />
            </button>
            <span class="settings-toggle">
              <AgentTeamSwitch
                :model-value="visible"
                :label="t('showFeature', { name: feature.label })"
                @update:model-value="sidebar.setVisible(feature.id, $event)"
              />
            </span>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped src="./settings-page.css"></style>
<style scoped>
.more-features-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  margin-bottom: 18px;
}

.more-features-heading .settings-group-title {
  margin: 0;
}

:is(.settings-card, .more-features-empty) + .more-features-heading {
  margin-top: 24px;
}

.more-features-empty {
  margin: 0;
  color: var(--text-tertiary);
}

.more-features-move.is-pinned {
  color: var(--accent);
}

.more-features-row {
  cursor: default;
  flex-wrap: wrap;
  gap: 12px;
}

.more-features-row .settings-item-text {
  flex: 1 1 180px;
  overflow-wrap: anywhere;
}

.more-features-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: none;
  border: 1px solid var(--theme-line-soft);
  border-radius: 9px;
  background: var(--surface-main);
  color: var(--text-secondary);
}

.more-features-controls {
  display: flex;
  align-items: center;
  flex: none;
  gap: 6px;
  margin-left: auto;
}

.more-features-controls .settings-toggle {
  display: flex;
  margin-left: 8px;
}

.more-features-move {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid var(--theme-line-soft);
  border-radius: 7px;
  background: var(--surface-main);
  color: var(--text-secondary);
  cursor: pointer;
}

.more-features-move:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}

.more-features-move:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.more-features-move:disabled {
  color: var(--text-tertiary);
  opacity: 0.4;
  cursor: not-allowed;
}

.more-features-move-down :deep(svg) {
  transform: rotate(180deg);
}
</style>
