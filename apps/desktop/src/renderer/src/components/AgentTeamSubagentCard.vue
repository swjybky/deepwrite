<script setup lang="ts">
import {
  activeSubagentDraw,
  dwPresetMemberModes,
  type ShortAgentSubagentDefinition
} from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import { createScopedTranslator } from "../i18n";
import { openPresetInWorkbench } from "../stores/dwPresetWorkbenchTarget";
import { dwPresetMemberT } from "./dwPresetMemberLabels";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import AppIcon from "./AppIcon.vue";
import { SUBAGENT_AGENT_MODE_LABELS } from "./agentTeamSettingsMeta";

const t = createScopedTranslator("components.agentTeamSubagentCard");

const props = defineProps<{
  subagent: ShortAgentSubagentDefinition;
  editing: boolean;
  disabled: boolean;
  readOnly?: boolean;
  duplicateDisabled: boolean;
  modelSummary: string;
  dwPresetEnabled?: boolean;
}>();

const emit = defineEmits<{
  toggle: [enabled: boolean];
  edit: [];
  duplicate: [];
  remove: [];
}>();

const dwPresetBadge = computed(() => {
  const member = props.subagent.dwPreset;
  if (!member) return null;
  const personaName = member.preset.persona.name;
  const modes = dwPresetMemberModes(member);
  if (modes.length > 1) {
    const modeList = modes
      .map((mode) =>
        mode.id === member.defaultMode
          ? dwPresetMemberT("dwPresetBadgeDefaultSuffix", { arg0: mode.name })
          : mode.name
      )
      .join(dwPresetMemberT("listSeparator"));
    return {
      text: dwPresetMemberT("dwPresetBadgeMulti", {
        arg0: personaName,
        arg1: modes.length
      }),
      title: dwPresetMemberT("dwPresetBadgeModesTitle", { arg0: modeList }),
      multi: true
    };
  }
  const modeName =
    modes.find((mode) => mode.id === member.defaultMode)?.name ??
    member.defaultMode;
  return {
    text: dwPresetMemberT("dwPresetBadge", {
      arg0: personaName,
      arg1: modeName
    }),
    title: undefined,
    multi: false
  };
});
</script>

<template>
  <article class="subagent-card" :class="{ 'is-editing': editing }">
    <header class="subagent-summary">
      <div
        class="subagent-copy"
        :class="{ 'is-disabled': !subagent.enabled }"
        @click="(!disabled || readOnly) && emit('edit')"
      >
        <span class="subagent-title-row">
          <strong>{{ subagent.name || t("untitledSubagent") }}</strong>
          <span v-if="!subagent.enabled" class="state-badge">{{
            t("disabled")
          }}</span>
          <span
            v-if="dwPresetBadge"
            class="model-badge"
            :class="{ 'is-preset-multi': dwPresetBadge.multi }"
            :title="dwPresetBadge.title"
            >{{ dwPresetBadge.text }}</span
          >
          <span
            v-else-if="subagent.agentMode !== 'standard'"
            class="model-badge"
            >{{ SUBAGENT_AGENT_MODE_LABELS[subagent.agentMode] }}</span
          >
          <span
            v-if="
              subagent.webSearchMode === 'on' &&
              subagent.agentMode !== 'pure-bare'
            "
            class="model-badge"
            >{{ t("webSearchBadge") }}</span
          >
          <span v-if="activeSubagentDraw(subagent)" class="model-badge">{{
            activeSubagentDraw(subagent)!.countMode === "auto"
              ? t("drawBadgeAuto")
              : t("drawBadge", { arg0: activeSubagentDraw(subagent)!.count })
          }}</span>
          <span class="model-badge">{{ modelSummary }}</span>
        </span>
        <span class="subagent-description">{{
          subagent.description ||
          t("describeItsCapabilitiesSoThePrimaryAgentKnowsWhen")
        }}</span>
        <span
          v-if="subagent.dwPreset && !dwPresetEnabled"
          class="subagent-description"
          >{{ dwPresetMemberT("dwPresetDisabledNote") }}</span
        >
      </div>
      <div class="subagent-controls">
        <AgentTeamSwitch
          :model-value="subagent.enabled"
          :disabled="disabled || Boolean(readOnly)"
          :label="
            t('valueEnabledStatus', { arg0: subagent.name || t('subagent') })
          "
          :title="subagent.enabled ? t('disable') : t('enable')"
          @update:model-value="emit('toggle', $event)"
        />
        <div class="subagent-actions">
          <button
            v-if="subagent.dwPreset && dwPresetEnabled"
            type="button"
            class="icon-button"
            :aria-label="dwPresetMemberT('openInWorkbench')"
            :title="dwPresetMemberT('openInWorkbench')"
            @click="openPresetInWorkbench(subagent.dwPreset.preset.id)"
          >
            <AppIcon name="external" :size="15" />
          </button>
          <button
            v-if="readOnly"
            type="button"
            class="icon-button"
            :aria-label="
              editing
                ? t('collapseValue', { arg0: subagent.name })
                : t('viewValue', { arg0: subagent.name })
            "
            :aria-expanded="editing"
            :title="editing ? t('collapse') : t('view')"
            @click="emit('edit')"
          >
            <AppIcon
              name="chevron"
              :size="15"
              class="view-chevron"
              :class="{ 'is-open': editing }"
            />
          </button>
          <template v-else>
            <button
              type="button"
              class="icon-button"
              :disabled="disabled"
              :aria-label="t('editValue', { arg0: subagent.name })"
              :aria-expanded="editing"
              :title="t('edit')"
              @click="emit('edit')"
            >
              <AppIcon name="edit" :size="15" />
            </button>
            <button
              type="button"
              class="icon-button"
              :disabled="disabled || duplicateDisabled"
              :aria-label="t('duplicateValue', { arg0: subagent.name })"
              :title="t('duplicate')"
              @click="emit('duplicate')"
            >
              <AppIcon name="copy" :size="15" />
            </button>
            <button
              type="button"
              class="icon-button is-danger"
              :disabled="disabled"
              :aria-label="t('deleteValue', { arg0: subagent.name })"
              :title="t('delete')"
              @click="emit('remove')"
            >
              <AppIcon name="trash" :size="15" />
            </button>
          </template>
        </div>
      </div>
    </header>
    <slot v-if="editing" />
  </article>
</template>

<style scoped>
.subagent-card {
  overflow: hidden;
  border: 1px solid var(--theme-line-soft);
  border-radius: 12px;
  background: var(--surface-raised);
}
.subagent-card.is-editing {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.subagent-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
  padding: 12px 12px 12px 16px;
}
.subagent-copy {
  display: grid;
  flex: 1 1 240px;
  gap: 3px;
  min-width: 0;
  cursor: pointer;
}
.subagent-copy.is-disabled > * {
  opacity: 0.62;
}
.subagent-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
}
.subagent-title-row strong {
  min-width: 0;
  overflow: hidden;
  font-size: 1rem;
  font-weight: 630;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.subagent-title-row .state-badge,
.subagent-title-row .model-badge {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-selected);
  color: var(--text-secondary);
  font-size: 0.714286rem;
  font-weight: 600;
}
.subagent-title-row .model-badge {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.subagent-title-row .model-badge.is-preset-multi {
  background: var(--accent-soft);
  color: var(--accent);
}
.subagent-title-row .state-badge {
  color: var(--text-tertiary);
}
.subagent-description {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 0.892857rem;
  line-height: 1.55;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.subagent-actions {
  display: flex;
  flex: none;
  gap: 2px;
}
.subagent-controls {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}
.icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.icon-button:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-primary);
}
.icon-button.is-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger, #d65353) 12%, transparent);
  color: var(--danger, #d65353);
}
.icon-button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
.icon-button:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 45%, transparent);
  outline-offset: 2px;
}
.view-chevron {
  transition: transform 150ms ease;
}
.view-chevron.is-open {
  transform: rotate(90deg);
}
</style>
