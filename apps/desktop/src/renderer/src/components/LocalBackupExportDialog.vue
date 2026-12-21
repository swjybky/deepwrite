<script setup lang="ts">
import { formatBytes } from "@deepwrite/shared";
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import type {
  LocalBackupBundleId,
  LocalBackupInventoryBundleItem,
  LocalBackupInventoryItem,
  LocalBackupInventoryPresetItem,
  LocalBackupInventoryTeamItem
} from "@deepwrite/contracts";
import { createScopedTranslator } from "../i18n";

const props = defineProps<{
  open: boolean;
  loading: boolean;
  exporting: boolean;
  hasData: boolean;
  groups: {
    works: LocalBackupInventoryItem[];
    materials: LocalBackupInventoryItem[];
    skills: LocalBackupInventoryItem[];
    presets: LocalBackupInventoryPresetItem[];
    agentTeams: LocalBackupInventoryTeamItem[];
    workspaceBundles: LocalBackupInventoryBundleItem[];
    userBundles: LocalBackupInventoryBundleItem[];
  };
  selectedKeys: string[];
  includeApiKeys: boolean;
  selectedBytes: number;
  missingLinkedTitles: string[];
  unavailableTitles: string[];
  dependencyLabelsFor: (item: LocalBackupInventoryItem) => string[];
  presetLabelsForTeam: (team: LocalBackupInventoryTeamItem) => string[];
}>();

const emit = defineEmits<{
  close: [];
  "update:selectedKeys": [keys: string[]];
  "update:includeApiKeys": [value: boolean];
  toggleGroup: [keys: string[], checked: boolean];
  selectAll: [];
  selectCore: [];
  clearAll: [];
  submit: [];
  cancelExport: [];
}>();

const t = createScopedTranslator("components.storageSettingsPanel");
const titleId = useId();
const panel = ref<HTMLElement>();
let previousFocus: HTMLElement | undefined;

const hasWorkspaceData = computed(
  () =>
    props.groups.works.length > 0 ||
    props.groups.materials.length > 0 ||
    props.groups.skills.length > 0 ||
    props.groups.presets.length > 0 ||
    props.groups.workspaceBundles.length > 0
);

const hasUserData = computed(
  () =>
    props.groups.agentTeams.length > 0 || props.groups.userBundles.length > 0
);

function restoreFocus(): void {
  const target = previousFocus;
  previousFocus = undefined;
  void nextTick(() => target?.focus({ preventScroll: true }));
}

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) {
      restoreFocus();
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      previousFocus = document.activeElement;
    }
    await nextTick();
    panel.value?.focus({ preventScroll: true });
  },
  { immediate: true }
);
onBeforeUnmount(restoreFocus);

function toggleOne(key: string, event: Event): void {
  const { checked } = event.target as HTMLInputElement;
  emit(
    "update:selectedKeys",
    checked
      ? [...new Set([...props.selectedKeys, key])]
      : props.selectedKeys.filter((item) => item !== key)
  );
}

function toggleIncludeApiKeys(event: Event): void {
  const { checked } = event.target as HTMLInputElement;
  emit("update:includeApiKeys", checked);
}

function bundleTitle(id: LocalBackupBundleId): string {
  switch (id) {
    case "model-configs":
      return t("bundleModelConfigsTitle");
    case "workspace-agents":
      return t("bundleWorkspaceAgentsTitle");
    case "preferences-appearance":
      return t("bundlePreferencesTitle");
    case "workspace-analysis-data":
      return t("bundleWorkspaceAnalysisTitle");
    case "conversation-history":
      return t("bundleConversationHistoryTitle");
    case "usage-records":
      return t("bundleUsageRecordsTitle");
  }
}

function bundleDesc(id: LocalBackupBundleId): string {
  switch (id) {
    case "model-configs":
      return t("bundleModelConfigsDesc");
    case "workspace-agents":
      return t("bundleWorkspaceAgentsDesc");
    case "preferences-appearance":
      return t("bundlePreferencesDesc");
    case "workspace-analysis-data":
      return t("bundleWorkspaceAnalysisDesc");
    case "conversation-history":
      return t("bundleConversationHistoryDesc");
    case "usage-records":
      return t("bundleUsageRecordsDesc");
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="dialog-backdrop export-dialog-backdrop"
      @mousedown.self="!exporting && emit('close')"
    >
      <section
        ref="panel"
        class="workspace-dialog local-backup-dialog"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        @keydown.esc.stop.prevent="!exporting && emit('close')"
      >
        <header>
          <div>
            <span class="dialog-eyebrow">{{ t("backupSectionTitle") }}</span>
            <h2 :id="titleId">{{ t("exportTitle") }}</h2>
          </div>
          <button
            type="button"
            class="dialog-close"
            :aria-label="t('close')"
            :disabled="exporting"
            @click="emit('close')"
          >
            ×
          </button>
        </header>

        <div class="dialog-content local-backup-dialog-body">
          <p v-if="loading" class="storage-note">{{ t("reading") }}</p>
          <div
            v-if="!loading && unavailableTitles.length"
            class="local-backup-banner is-warn"
          >
            {{ t("unavailableWarn", { list: unavailableTitles.join("、") }) }}
          </div>
          <p v-if="!loading && !hasData" class="storage-note">
            {{ t("emptyInventory") }}
          </p>
          <template v-else-if="!loading">
            <div class="local-backup-quick-bar">
              <button
                type="button"
                class="storage-refresh"
                :disabled="exporting"
                @click="emit('selectAll')"
              >
                {{ t("selectAllEverything") }}
              </button>
              <button
                type="button"
                class="storage-refresh"
                :disabled="exporting"
                @click="emit('selectCore')"
              >
                {{ t("selectCoreOnly") }}
              </button>
              <button
                type="button"
                class="storage-refresh"
                :disabled="exporting"
                @click="emit('clearAll')"
              >
                {{ t("clearAll") }}
              </button>
            </div>

            <div
              v-if="missingLinkedTitles.length"
              class="local-backup-banner is-warn"
            >
              {{
                t("missingDepWarn", {
                  list: missingLinkedTitles.join("、")
                })
              }}
            </div>

            <!-- Workspace folder data -->
            <div v-if="hasWorkspaceData" class="local-backup-scope-block">
              <div class="local-backup-scope-title">
                {{ t("scopeWorkspaceTitle") }}
              </div>

              <section
                v-for="section in [
                  { id: 'works', label: t('groupWorks'), items: groups.works },
                  {
                    id: 'materials',
                    label: t('groupMaterials'),
                    items: groups.materials
                  },
                  {
                    id: 'skills',
                    label: t('groupSkills'),
                    items: groups.skills
                  }
                ]"
                :key="section.id"
                class="local-backup-group"
              >
                <template v-if="section.items.length">
                  <div class="local-backup-group-head">
                    <h3>{{ section.label }} ({{ section.items.length }})</h3>
                    <div class="local-backup-group-actions">
                      <button
                        type="button"
                        class="storage-refresh"
                        :disabled="exporting"
                        @click="
                          emit(
                            'toggleGroup',
                            section.items.map((item) => item.key),
                            true
                          )
                        "
                      >
                        {{ t("selectAll") }}
                      </button>
                      <button
                        type="button"
                        class="storage-refresh"
                        :disabled="exporting"
                        @click="
                          emit(
                            'toggleGroup',
                            section.items.map((item) => item.key),
                            false
                          )
                        "
                      >
                        {{ t("clearAll") }}
                      </button>
                    </div>
                  </div>
                  <ul class="local-backup-list">
                    <li
                      v-for="item in section.items"
                      :key="item.key"
                      class="local-backup-row"
                    >
                      <label class="local-backup-check">
                        <input
                          type="checkbox"
                          :checked="selectedKeys.includes(item.key)"
                          :disabled="exporting"
                          @change="toggleOne(item.key, $event)"
                        />
                        <span class="local-backup-row-text">
                          <strong>
                            {{ item.title }}
                            <em v-if="item.empty" class="local-backup-tag">{{
                              t("emptyTag")
                            }}</em>
                            <em
                              v-if="item.isUnbound"
                              class="local-backup-tag"
                              >{{ t("unboundTag") }}</em
                            >
                          </strong>
                          <small>
                            {{ formatBytes(item.sizeBytes) }}
                            <template v-if="dependencyLabelsFor(item).length">
                              ·
                              {{
                                t("depHint", {
                                  list: dependencyLabelsFor(item).join("、")
                                })
                              }}
                            </template>
                          </small>
                        </span>
                      </label>
                    </li>
                  </ul>
                </template>
              </section>

              <section v-if="groups.presets.length" class="local-backup-group">
                <div class="local-backup-group-head">
                  <h3>{{ t("groupPresets") }} ({{ groups.presets.length }})</h3>
                  <div class="local-backup-group-actions">
                    <button
                      type="button"
                      class="storage-refresh"
                      :disabled="exporting"
                      @click="
                        emit(
                          'toggleGroup',
                          groups.presets.map((item) => item.key),
                          true
                        )
                      "
                    >
                      {{ t("selectAll") }}
                    </button>
                    <button
                      type="button"
                      class="storage-refresh"
                      :disabled="exporting"
                      @click="
                        emit(
                          'toggleGroup',
                          groups.presets.map((item) => item.key),
                          false
                        )
                      "
                    >
                      {{ t("clearAll") }}
                    </button>
                  </div>
                </div>
                <ul class="local-backup-list">
                  <li
                    v-for="preset in groups.presets"
                    :key="preset.key"
                    class="local-backup-row"
                  >
                    <label class="local-backup-check">
                      <input
                        type="checkbox"
                        :checked="selectedKeys.includes(preset.key)"
                        :disabled="exporting"
                        @change="toggleOne(preset.key, $event)"
                      />
                      <span class="local-backup-row-text">
                        <strong>{{ preset.title }}</strong>
                        <small>{{ formatBytes(preset.sizeBytes) }}</small>
                      </span>
                    </label>
                  </li>
                </ul>
              </section>

              <section
                v-if="groups.workspaceBundles.length"
                class="local-backup-group"
              >
                <div class="local-backup-group-head">
                  <h3>{{ t("groupWorkspaceBundles") }}</h3>
                </div>
                <ul class="local-backup-list">
                  <li
                    v-for="bundle in groups.workspaceBundles"
                    :key="bundle.key"
                    class="local-backup-row"
                  >
                    <label class="local-backup-check">
                      <input
                        type="checkbox"
                        :checked="selectedKeys.includes(bundle.key)"
                        :disabled="exporting"
                        @change="toggleOne(bundle.key, $event)"
                      />
                      <span class="local-backup-row-text">
                        <strong>
                          {{ bundleTitle(bundle.id) }}
                          <em
                            v-if="!bundle.defaultSelected"
                            class="local-backup-tag"
                            >{{ t("optionalTag") }}</em
                          >
                        </strong>
                        <small>
                          {{ bundleDesc(bundle.id) }} ·
                          {{ formatBytes(bundle.sizeBytes) }}
                        </small>
                      </span>
                    </label>
                  </li>
                </ul>
              </section>
            </div>

            <!-- User data directory -->
            <div v-if="hasUserData" class="local-backup-scope-block">
              <div class="local-backup-scope-title">
                {{ t("scopeUserDataTitle") }}
              </div>

              <section
                v-if="groups.agentTeams.length"
                class="local-backup-group"
              >
                <div class="local-backup-group-head">
                  <h3>
                    {{ t("groupTeams") }} ({{ groups.agentTeams.length }})
                  </h3>
                  <div class="local-backup-group-actions">
                    <button
                      type="button"
                      class="storage-refresh"
                      :disabled="exporting"
                      @click="
                        emit(
                          'toggleGroup',
                          groups.agentTeams.map((item) => item.key),
                          true
                        )
                      "
                    >
                      {{ t("selectAll") }}
                    </button>
                    <button
                      type="button"
                      class="storage-refresh"
                      :disabled="exporting"
                      @click="
                        emit(
                          'toggleGroup',
                          groups.agentTeams.map((item) => item.key),
                          false
                        )
                      "
                    >
                      {{ t("clearAll") }}
                    </button>
                  </div>
                </div>
                <ul class="local-backup-list">
                  <li
                    v-for="team in groups.agentTeams"
                    :key="team.key"
                    class="local-backup-row"
                  >
                    <label class="local-backup-check">
                      <input
                        type="checkbox"
                        :checked="selectedKeys.includes(team.key)"
                        :disabled="exporting"
                        @change="toggleOne(team.key, $event)"
                      />
                      <span class="local-backup-row-text">
                        <strong>
                          {{ team.title }}
                          <em class="local-backup-tag">{{
                            team.workspaceType
                          }}</em>
                        </strong>
                        <small>
                          {{
                            t("teamMembersCount", {
                              count: String(team.memberCount)
                            })
                          }}
                          · {{ formatBytes(team.sizeBytes) }}
                          <template v-if="presetLabelsForTeam(team).length">
                            ·
                            {{
                              t("depHint", {
                                list: presetLabelsForTeam(team).join("、")
                              })
                            }}
                          </template>
                        </small>
                      </span>
                    </label>
                  </li>
                </ul>
              </section>

              <section
                v-if="groups.userBundles.length"
                class="local-backup-group"
              >
                <div class="local-backup-group-head">
                  <h3>{{ t("groupUserBundles") }}</h3>
                </div>
                <ul class="local-backup-list">
                  <li
                    v-for="bundle in groups.userBundles"
                    :key="bundle.key"
                    class="local-backup-row"
                  >
                    <label class="local-backup-check">
                      <input
                        type="checkbox"
                        :checked="selectedKeys.includes(bundle.key)"
                        :disabled="exporting"
                        @change="toggleOne(bundle.key, $event)"
                      />
                      <span class="local-backup-row-text">
                        <strong>
                          {{ bundleTitle(bundle.id) }}
                          <em
                            v-if="!bundle.defaultSelected"
                            class="local-backup-tag"
                            >{{ t("optionalTag") }}</em
                          >
                          <em
                            v-if="bundle.replacesLocal"
                            class="local-backup-tag"
                            >{{ t("replacesLocalTag") }}</em
                          >
                        </strong>
                        <small>
                          {{ bundleDesc(bundle.id) }} ·
                          {{ formatBytes(bundle.sizeBytes) }}
                        </small>
                      </span>
                    </label>
                    <div
                      v-if="
                        bundle.id === 'model-configs' &&
                        selectedKeys.includes(bundle.key)
                      "
                      class="local-backup-suboption"
                    >
                      <label class="local-backup-suboption-check">
                        <input
                          type="checkbox"
                          :checked="includeApiKeys"
                          :disabled="exporting"
                          @change="toggleIncludeApiKeys($event)"
                        />
                        <span>{{ t("includeApiKeysLabel") }}</span>
                      </label>
                      <p class="local-backup-suboption-hint">
                        {{ t("includeApiKeysHint") }}
                      </p>
                    </div>
                  </li>
                </ul>
              </section>
            </div>
          </template>
        </div>

        <footer class="export-dialog-footer">
          <span class="export-dialog-summary">
            {{
              t("selectedStats", {
                count: String(selectedKeys.length),
                size: formatBytes(selectedBytes)
              })
            }}
          </span>
          <div class="dialog-actions">
            <button
              v-if="exporting"
              type="button"
              class="dialog-secondary-button"
              @click="emit('cancelExport')"
            >
              {{ t("cancelExport") }}
            </button>
            <button
              v-else
              type="button"
              class="dialog-secondary-button"
              @click="emit('close')"
            >
              {{ t("cancel") }}
            </button>
            <button
              type="button"
              class="dialog-primary-button"
              :disabled="loading || exporting || !selectedKeys.length"
              @click="emit('submit')"
            >
              {{ exporting ? t("exporting") : t("exportStart") }}
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped src="./storage-settings.css"></style>
