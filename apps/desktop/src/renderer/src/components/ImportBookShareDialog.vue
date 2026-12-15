<script setup lang="ts">
import { wm } from "../i18n/weMedia";
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { formatBytes } from "@deepwrite/shared";
import type {
  BookShareAuxiliaryStatus,
  BookShareImportPreview,
  LocalBackupConflictPolicy,
  LocalBackupPreviewStatus,
  LocalBackupWorkSubtype
} from "@deepwrite/contracts/renderer";
import { registerFeatureMessages } from "../i18n";
import bookShareZh from "../i18n/messages/components/bookShare/zh-CN";
import bookShareEn from "../i18n/messages/components/bookShare/en-US";

const t = registerFeatureMessages("components.bookShare", {
  "zh-CN": bookShareZh,
  "en-US": bookShareEn
});

const props = defineProps<{
  preview: BookShareImportPreview | null;
  selectedMaterialKeys: string[];
  selectedSkillKeys: string[];
  selectedTeamIds: string[];
  selectedPresetIds: string[];
  conflictPolicy: LocalBackupConflictPolicy;
  conflictCount: number;
  isReplaceDanger: boolean;
  importing: boolean;
}>();

const emit = defineEmits<{
  close: [];
  "update:selectedMaterialKeys": [keys: string[]];
  "update:selectedSkillKeys": [keys: string[]];
  "update:selectedTeamIds": [ids: string[]];
  "update:selectedPresetIds": [ids: string[]];
  "update:conflictPolicy": [policy: LocalBackupConflictPolicy];
  submit: [];
}>();

const titleId = useId();
const modalRef = ref<HTMLElement>();
let prevFocusEl: HTMLElement | undefined;

function restoreFocus(): void {
  const target = prevFocusEl;
  prevFocusEl = undefined;
  void nextTick(() => target?.focus({ preventScroll: true }));
}

watch(
  () => Boolean(props.preview),
  async (open) => {
    if (!open) {
      restoreFocus();
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      prevFocusEl = document.activeElement;
    }
    await nextTick();
    modalRef.value?.focus({ preventScroll: true });
  },
  { immediate: true }
);
onBeforeUnmount(restoreFocus);

const platformLabel = computed(() => {
  const plat = props.preview?.sourcePlatform;
  if (plat === "win32") return t("platWin");
  if (plat === "darwin") return t("platDarwin");
  if (plat === "linux") return t("platLinux");
  return "";
});

const selectedAuxCount = computed(
  () =>
    props.selectedMaterialKeys.length +
    props.selectedSkillKeys.length +
    props.selectedTeamIds.length +
    props.selectedPresetIds.length
);

function subtypeLabel(subtype?: LocalBackupWorkSubtype): string {
  switch (subtype) {
    case "short":
      return t("subtypeShort");
    case "script":
      return t("subtypeScript");
    case "long":
      return t("subtypeLong");
    case "wemedia":
      return wm("type");
    case "academic":
      return t("subtypeAcademic");
    case "mystery":
      return t("subtypeMystery");
    default:
      return "";
  }
}

function itemStatusLabel(
  status: LocalBackupPreviewStatus | BookShareAuxiliaryStatus
): string {
  switch (status) {
    case "new":
      return t("stNew");
    case "conflict_same_id":
      return t("stConflictId");
    case "conflict_same_name":
      return t("stConflictName");
    case "identical":
      return t("stIdentical");
    case "builtin_skipped":
      return t("stBuiltin");
  }
}

function toggleValue(
  current: readonly string[],
  value: string,
  checked: boolean
): string[] {
  return checked
    ? [...new Set([...current, value])]
    : current.filter((item) => item !== value);
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="preview"
      class="dialog-backdrop export-dialog-backdrop"
      @mousedown.self="!importing && emit('close')"
    >
      <section
        ref="modalRef"
        class="workspace-dialog book-share-import-dialog"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        @keydown.esc.stop.prevent="!importing && emit('close')"
      >
        <header>
          <div>
            <span class="dialog-eyebrow">{{ t("importEyebrow") }}</span>
            <h2 :id="titleId">{{ t("importTitle") }}</h2>
          </div>
          <button
            type="button"
            class="dialog-close"
            :aria-label="t('close')"
            :disabled="importing"
            @click="emit('close')"
          >
            ×
          </button>
        </header>

        <div class="dialog-content book-share-import-body">
          <div class="book-share-meta">
            <span class="book-share-pill">{{
              preview.packageType === "book-bundle"
                ? t("packageFullBundle")
                : t("packageBookOnly")
            }}</span>
            <span>{{ preview.fileName }}</span>
            <span v-if="preview.exportedAt">{{
              t("metaExportedAt", {
                time: new Date(preview.exportedAt).toLocaleString()
              })
            }}</span>
            <span v-if="platformLabel">{{
              t("metaPlatform", { platform: platformLabel })
            }}</span>
            <span>{{
              t("metaSize", { size: formatBytes(preview.totalBytes) })
            }}</span>
          </div>

          <p
            v-if="!preview.diskSpaceSufficient"
            class="book-share-banner is-danger"
          >
            {{
              t("diskInsufficient", {
                required: formatBytes(preview.requiredDiskBytes),
                available: formatBytes(preview.availableDiskBytes)
              })
            }}
          </p>

          <fieldset
            v-if="conflictCount > 0"
            class="book-share-policy"
            :disabled="importing"
          >
            <legend>
              {{ t("conflictPolicyLegend", { count: String(conflictCount) }) }}
            </legend>
            <label>
              <input
                type="radio"
                name="book-share-conflict-policy"
                value="keep_both"
                :checked="conflictPolicy === 'keep_both'"
                @change="emit('update:conflictPolicy', 'keep_both')"
              />
              <span>
                <strong>{{ t("policyKeepBoth") }}</strong>
                <small>{{ t("policyKeepBothDesc") }}</small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="book-share-conflict-policy"
                value="replace"
                :checked="conflictPolicy === 'replace'"
                @change="emit('update:conflictPolicy', 'replace')"
              />
              <span>
                <strong>{{ t("policyReplace") }}</strong>
                <small>{{ t("policyReplaceDesc") }}</small>
              </span>
            </label>
            <p v-if="isReplaceDanger" class="book-share-banner is-danger">
              {{ t("replaceDangerBanner", { count: String(conflictCount) }) }}
            </p>
          </fieldset>

          <!-- Primary Book -->
          <section class="book-share-group">
            <div class="book-share-group-head">
              <h3>{{ t("groupBook") }}</h3>
            </div>
            <ul class="book-share-list">
              <li class="book-share-row">
                <label class="book-share-check">
                  <input type="checkbox" checked disabled />
                  <span class="book-share-row-text">
                    <strong>
                      {{ preview.book.title }}
                      <em
                        v-if="subtypeLabel(preview.book.workSubtype)"
                        class="book-share-tag"
                      >
                        {{ subtypeLabel(preview.book.workSubtype) }}
                      </em>
                      <em
                        class="book-share-status"
                        :class="`is-${preview.book.status}`"
                      >
                        {{ itemStatusLabel(preview.book.status) }}
                      </em>
                    </strong>
                    <small>
                      {{ formatBytes(preview.book.sizeBytes) }}
                      <template v-if="preview.book.hasTitleCollision">
                        · {{ t("titleCollisionHint") }}
                      </template>
                    </small>
                  </span>
                </label>
              </li>
            </ul>
          </section>

          <!-- Materials -->
          <section v-if="preview.materials.length" class="book-share-group">
            <div class="book-share-group-head">
              <h3>
                {{ t("groupMaterials") }} ({{ preview.materials.length }})
              </h3>
              <div class="book-share-group-actions">
                <button
                  type="button"
                  class="dialog-link-button"
                  :disabled="importing"
                  @click="
                    emit(
                      'update:selectedMaterialKeys',
                      preview.materials.map((item) => item.key)
                    )
                  "
                >
                  {{ t("selectAll") }}
                </button>
                <button
                  type="button"
                  class="dialog-link-button"
                  :disabled="importing"
                  @click="emit('update:selectedMaterialKeys', [])"
                >
                  {{ t("clearAll") }}
                </button>
              </div>
            </div>
            <ul class="book-share-list">
              <li
                v-for="item in preview.materials"
                :key="item.key"
                class="book-share-row"
              >
                <label class="book-share-check">
                  <input
                    type="checkbox"
                    :checked="selectedMaterialKeys.includes(item.key)"
                    :disabled="importing || item.status === 'builtin_skipped'"
                    @change="
                      emit(
                        'update:selectedMaterialKeys',
                        toggleValue(
                          selectedMaterialKeys,
                          item.key,
                          ($event.target as HTMLInputElement).checked
                        )
                      )
                    "
                  />
                  <span class="book-share-row-text">
                    <strong>
                      {{ item.title }}
                      <em
                        class="book-share-status"
                        :class="`is-${item.status}`"
                      >
                        {{ itemStatusLabel(item.status) }}
                      </em>
                    </strong>
                    <small>{{ formatBytes(item.sizeBytes) }}</small>
                  </span>
                </label>
              </li>
            </ul>
          </section>

          <!-- Skills -->
          <section v-if="preview.skills.length" class="book-share-group">
            <div class="book-share-group-head">
              <h3>{{ t("groupSkills") }} ({{ preview.skills.length }})</h3>
              <div class="book-share-group-actions">
                <button
                  type="button"
                  class="dialog-link-button"
                  :disabled="importing"
                  @click="
                    emit(
                      'update:selectedSkillKeys',
                      preview.skills
                        .filter((item) => item.status !== 'builtin_skipped')
                        .map((item) => item.key)
                    )
                  "
                >
                  {{ t("selectAll") }}
                </button>
                <button
                  type="button"
                  class="dialog-link-button"
                  :disabled="importing"
                  @click="emit('update:selectedSkillKeys', [])"
                >
                  {{ t("clearAll") }}
                </button>
              </div>
            </div>
            <ul class="book-share-list">
              <li
                v-for="item in preview.skills"
                :key="item.key"
                class="book-share-row"
              >
                <label class="book-share-check">
                  <input
                    type="checkbox"
                    :checked="selectedSkillKeys.includes(item.key)"
                    :disabled="importing || item.status === 'builtin_skipped'"
                    @change="
                      emit(
                        'update:selectedSkillKeys',
                        toggleValue(
                          selectedSkillKeys,
                          item.key,
                          ($event.target as HTMLInputElement).checked
                        )
                      )
                    "
                  />
                  <span class="book-share-row-text">
                    <strong>
                      {{ item.title }}
                      <em
                        class="book-share-status"
                        :class="`is-${item.status}`"
                      >
                        {{ itemStatusLabel(item.status) }}
                      </em>
                    </strong>
                    <small>{{ formatBytes(item.sizeBytes) }}</small>
                  </span>
                </label>
              </li>
            </ul>
          </section>

          <!-- Agent Teams -->
          <section v-if="preview.teams.length" class="book-share-group">
            <div class="book-share-group-head">
              <h3>{{ t("groupTeams") }} ({{ preview.teams.length }})</h3>
              <div class="book-share-group-actions">
                <button
                  type="button"
                  class="dialog-link-button"
                  :disabled="importing"
                  @click="
                    emit(
                      'update:selectedTeamIds',
                      preview.teams.map((item) => item.id)
                    )
                  "
                >
                  {{ t("selectAll") }}
                </button>
                <button
                  type="button"
                  class="dialog-link-button"
                  :disabled="importing"
                  @click="emit('update:selectedTeamIds', [])"
                >
                  {{ t("clearAll") }}
                </button>
              </div>
            </div>
            <ul class="book-share-list">
              <li
                v-for="team in preview.teams"
                :key="team.id"
                class="book-share-row"
              >
                <label class="book-share-check">
                  <input
                    type="checkbox"
                    :checked="selectedTeamIds.includes(team.id)"
                    :disabled="importing"
                    @change="
                      emit(
                        'update:selectedTeamIds',
                        toggleValue(
                          selectedTeamIds,
                          team.id,
                          ($event.target as HTMLInputElement).checked
                        )
                      )
                    "
                  />
                  <span class="book-share-row-text">
                    <strong>
                      {{ team.name }}
                      <em v-if="team.presetIds.length" class="book-share-tag">
                        {{
                          t("teamPresetsBadge", {
                            count: String(team.presetIds.length)
                          })
                        }}
                      </em>
                      <em
                        class="book-share-status"
                        :class="`is-${team.status}`"
                      >
                        {{ itemStatusLabel(team.status) }}
                      </em>
                    </strong>
                    <small v-if="team.existingTeamName">
                      {{
                        t("existingMatchHint", { name: team.existingTeamName })
                      }}
                    </small>
                  </span>
                </label>
              </li>
            </ul>
          </section>

          <!-- DW Presets -->
          <section v-if="preview.presets.length" class="book-share-group">
            <div class="book-share-group-head">
              <h3>{{ t("groupPresets") }} ({{ preview.presets.length }})</h3>
              <div class="book-share-group-actions">
                <button
                  type="button"
                  class="dialog-link-button"
                  :disabled="importing"
                  @click="
                    emit(
                      'update:selectedPresetIds',
                      preview.presets.map((item) => item.id)
                    )
                  "
                >
                  {{ t("selectAll") }}
                </button>
                <button
                  type="button"
                  class="dialog-link-button"
                  :disabled="importing"
                  @click="emit('update:selectedPresetIds', [])"
                >
                  {{ t("clearAll") }}
                </button>
              </div>
            </div>
            <ul class="book-share-list">
              <li
                v-for="preset in preview.presets"
                :key="preset.id"
                class="book-share-row"
              >
                <label class="book-share-check">
                  <input
                    type="checkbox"
                    :checked="selectedPresetIds.includes(preset.id)"
                    :disabled="importing"
                    @change="
                      emit(
                        'update:selectedPresetIds',
                        toggleValue(
                          selectedPresetIds,
                          preset.id,
                          ($event.target as HTMLInputElement).checked
                        )
                      )
                    "
                  />
                  <span class="book-share-row-text">
                    <strong>
                      {{ preset.name }}
                      <em class="book-share-tag">{{
                        t("presetVersionBadge", {
                          version: String(preset.version)
                        })
                      }}</em>
                      <em
                        class="book-share-status"
                        :class="`is-${preset.status}`"
                      >
                        {{ itemStatusLabel(preset.status) }}
                      </em>
                    </strong>
                    <small v-if="preset.existingPresetName">
                      {{
                        t("existingMatchHint", {
                          name: preset.existingPresetName
                        })
                      }}
                    </small>
                  </span>
                </label>
              </li>
            </ul>
          </section>
        </div>

        <footer class="book-share-footer">
          <span class="book-share-footer-summary">
            {{
              selectedAuxCount > 0
                ? t("summarySelected", { count: String(selectedAuxCount) })
                : t("summaryBookOnly")
            }}
          </span>
          <div class="dialog-actions">
            <button
              type="button"
              class="dialog-secondary-button"
              :disabled="importing"
              @click="emit('close')"
            >
              {{ t("cancel") }}
            </button>
            <button
              type="button"
              class="dialog-primary-button"
              :class="{ 'is-danger': isReplaceDanger }"
              :disabled="importing || !preview.diskSpaceSufficient"
              @click="emit('submit')"
            >
              {{ importing ? t("importing") : t("confirmImport") }}
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.book-share-import-dialog {
  width: min(640px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
}
.book-share-import-body {
  display: grid;
  gap: 14px;
}
.book-share-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  color: var(--text-secondary);
  font-size: 0.785714rem;
}
.book-share-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.book-share-banner {
  margin: 0;
  padding: 9px 11px;
  border-radius: 8px;
  font-size: 0.8rem;
  line-height: 1.5;
}
.book-share-banner.is-danger {
  border: 1px solid color-mix(in srgb, var(--danger, #d93025) 40%, transparent);
  background: color-mix(
    in srgb,
    var(--danger, #d93025) 10%,
    var(--surface-main)
  );
  color: var(--danger, #d93025);
}
.book-share-policy {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--theme-line);
  border-radius: 9px;
  background: var(--surface-raised);
}
.book-share-policy legend {
  padding: 0 4px;
  color: var(--text-primary);
  font-size: 0.82rem;
  font-weight: 600;
}
.book-share-policy label {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
}
.book-share-policy input {
  margin-top: 2px;
  accent-color: var(--accent);
}
.book-share-policy strong {
  display: block;
  color: var(--text-primary);
  font-size: 0.83rem;
}
.book-share-policy small {
  display: block;
  color: var(--text-secondary);
  font-size: 0.76rem;
}
.book-share-group {
  display: grid;
  gap: 6px;
}
.book-share-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.book-share-group-head h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 0.86rem;
  font-weight: 600;
}
.book-share-group-actions {
  display: flex;
  gap: 10px;
}
.dialog-link-button {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 0.78rem;
  cursor: pointer;
}
.dialog-link-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.book-share-list {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.book-share-row {
  padding: 8px 10px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 8px;
  background: var(--surface-raised);
}
.book-share-check {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  cursor: pointer;
}
.book-share-check input {
  margin-top: 2px;
  accent-color: var(--accent);
}
.book-share-row-text {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.book-share-row-text strong {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  color: var(--text-primary);
  font-size: 0.85rem;
  font-weight: 560;
}
.book-share-row-text small {
  color: var(--text-secondary);
  font-size: 0.76rem;
}
.book-share-tag,
.book-share-status {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 0.72rem;
  font-style: normal;
  font-weight: 500;
}
.book-share-status.is-new {
  background: var(--accent-soft);
  color: var(--accent);
}
.book-share-status.is-conflict_same_id,
.book-share-status.is-conflict_same_name {
  background: color-mix(in srgb, #e67e22 15%, var(--surface-muted));
  color: #c25e00;
}
.book-share-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 22px;
  border-top: 1px solid var(--theme-line-soft);
}
.book-share-footer-summary {
  color: var(--text-secondary);
  font-size: 0.8rem;
}
.book-share-footer .dialog-actions {
  margin: 0 0 0 auto;
}
</style>
