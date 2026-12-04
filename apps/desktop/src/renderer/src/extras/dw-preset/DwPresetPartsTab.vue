<script setup lang="ts">
import type { DwPreset, DwPresetSummary } from "@deepwrite/contracts/renderer";
import { computed, ref, watch } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";
import DwPresetDialog from "./DwPresetDialog.vue";
import {
  addGroup,
  addVariant,
  canAddGroup,
  canAddVariant,
  copyVariant,
  countLabel,
  guideKeyForGroup,
  moveGroup,
  removeGroup,
  removeVariant,
  renameGroup,
  updateVariant,
  eventValue,
  type DwPresetPartFocus
} from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";

const props = defineProps<{
  preset: DwPreset;
  others: readonly DwPresetSummary[];
  focus: DwPresetPartFocus | null;
  loadPreset: (id: string) => Promise<DwPreset | null>;
}>();
const emit = defineEmits<{ change: [preset: DwPreset] }>();

const guideLabels = {
  world: "guideWorld",
  chapter: "guideChapter",
  style: "guideStyle",
  emotion: "guideEmotion",
  tone: "guideTone",
  pov: "guidePov"
} as const;

const selectedGroupId = ref<string | null>(props.preset.groups[0]?.id ?? null);
const selectedVariantId = ref<string | null>(null);
const copyOpen = ref(false);
const collapsed = ref(new Set<string>());
const guideOpen = ref(false);
const sourceId = ref("");
const source = ref<DwPreset | null>(null);
const sourceGroupId = ref("");
const sourceVariantId = ref("");

const group = computed(
  () =>
    props.preset.groups.find(({ id }) => id === selectedGroupId.value) ??
    props.preset.groups[0] ??
    null
);
const variant = computed(
  () =>
    group.value?.variants.find(({ id }) => id === selectedVariantId.value) ??
    group.value?.variants[0] ??
    null
);
const usedBy = computed(() =>
  group.value && variant.value
    ? props.preset.modes.filter(
        (mode) => mode.selection[group.value!.id] === variant.value!.id
      )
    : []
);
const guide = computed(() => {
  const key = group.value ? guideKeyForGroup(group.value.id) : null;
  return key ? t(guideLabels[key]) : "";
});

watch(
  () => props.preset.id,
  () => {
    selectedGroupId.value = props.preset.groups[0]?.id ?? null;
    selectedVariantId.value = null;
    collapsed.value = new Set();
    closeCopy();
  }
);

// The guide helps most before anything is written; afterwards it is noise.
watch(
  () => group.value?.id,
  () => {
    guideOpen.value = !group.value?.variants.some(({ content }) =>
      content.trim()
    );
  },
  { immediate: true }
);

watch(
  () => props.focus,
  (focus) => {
    if (!focus) return;
    if (focus.variantId) selectVariant(focus.groupId, focus.variantId);
    else selectGroup(focus.groupId);
  },
  { immediate: true }
);

function isExpanded(id: string): boolean {
  return !collapsed.value.has(id);
}

function toggleGroup(id: string): void {
  const next = new Set(collapsed.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  collapsed.value = next;
}

function selectGroup(id: string): void {
  if (selectedGroupId.value !== id) selectedVariantId.value = null;
  selectedGroupId.value = id;
  closeCopy();
  if (collapsed.value.has(id)) {
    const next = new Set(collapsed.value);
    next.delete(id);
    collapsed.value = next;
  }
}

function selectVariant(groupId: string, variantId: string): void {
  if (selectedGroupId.value !== groupId) closeCopy();
  selectedGroupId.value = groupId;
  selectedVariantId.value = variantId;
}

function createGroup(): void {
  const created = addGroup(props.preset, t("newGroupName"));
  emit("change", created.preset);
  selectGroup(created.id);
}

async function deleteGroup(id: string, name: string): Promise<void> {
  const confirmed = await uiConfirm({
    message: t("deleteGroupConfirm", { name }),
    confirmLabel: t("delete"),
    danger: true
  });
  if (confirmed) emit("change", removeGroup(props.preset, id));
}

function createVariant(groupId: string): void {
  const created = addVariant(props.preset, groupId, t("newVariantName"));
  emit("change", created.preset);
  selectVariant(groupId, created.id);
}

function duplicateVariant(): void {
  if (!group.value || !variant.value) return;
  const copied = copyVariant(
    props.preset,
    group.value.id,
    variant.value,
    (name) => t("copyName", { name })
  );
  emit("change", copied.preset);
  selectVariant(group.value.id, copied.id);
}

async function deleteVariant(): Promise<void> {
  if (!group.value || !variant.value) return;
  const confirmed = await uiConfirm({
    message: t("deleteVariantConfirm", { name: variant.value.name }),
    confirmLabel: t("delete"),
    danger: true
  });
  if (confirmed)
    emit(
      "change",
      removeVariant(props.preset, group.value.id, variant.value.id)
    );
}

function closeCopy(): void {
  copyOpen.value = false;
  sourceId.value = "";
  source.value = null;
  sourceGroupId.value = "";
  sourceVariantId.value = "";
}

async function chooseSource(id: string): Promise<void> {
  sourceId.value = id;
  source.value = null;
  sourceGroupId.value = "";
  sourceVariantId.value = "";
  const loaded = await props.loadPreset(id);
  if (sourceId.value !== id || !loaded) return;
  source.value = loaded;
  chooseSourceGroup(loaded.groups.find(({ variants }) => variants.length)?.id);
}

function chooseSourceGroup(id: string | undefined): void {
  sourceGroupId.value = id ?? "";
  sourceVariantId.value =
    source.value?.groups.find((item) => item.id === id)?.variants[0]?.id ?? "";
}

const sourceOptions = computed(() =>
  props.others.map(({ id, name }) => ({ value: id, label: name }))
);
const sourceGroupOptions = computed(() =>
  (source.value?.groups ?? []).map(({ id, name }) => ({
    value: id,
    label: name
  }))
);
const sourceVariantOptions = computed(() =>
  (
    source.value?.groups.find(({ id }) => id === sourceGroupId.value)
      ?.variants ?? []
  ).map(({ id, name }) => ({ value: id, label: name }))
);
const sourceVariant = computed(
  () =>
    source.value?.groups
      .find(({ id }) => id === sourceGroupId.value)
      ?.variants.find(({ id }) => id === sourceVariantId.value) ?? null
);

function copyFromSource(): void {
  if (!group.value || !sourceVariant.value) return;
  const copied = copyVariant(
    props.preset,
    group.value.id,
    sourceVariant.value,
    (name) => name
  );
  emit("change", copied.preset);
  selectVariant(group.value.id, copied.id);
  closeCopy();
  uiMessage.success(t("variantCopied"));
}
</script>

<template>
  <div class="dw-split">
    <nav class="dw-split-nav" :aria-label="t('partsTree')">
      <header class="dw-nav-head">
        <h3>{{ t("partsTitle") }}</h3>
        <span class="dw-count">{{ preset.groups.length }}</span>
        <button
          type="button"
          class="dw-button"
          :disabled="!canAddGroup(preset)"
          :title="t('addGroup')"
          @click="createGroup"
        >
          <AppIcon name="plus" :size="14" />{{ t("addGroupShort") }}
        </button>
      </header>
      <p class="dw-nav-hint">{{ t("partsHint") }}</p>
      <p v-if="!preset.groups.length" class="dw-empty">{{ t("noGroups") }}</p>
      <ol class="dw-tree">
        <li
          v-for="(item, index) in preset.groups"
          :key="item.id"
          class="dw-tree-node"
          :class="{ 'is-active': item.id === group?.id }"
        >
          <div class="dw-tree-row">
            <button
              type="button"
              class="dw-tree-caret"
              :class="{ 'is-open': isExpanded(item.id) }"
              :aria-expanded="isExpanded(item.id)"
              :aria-label="
                isExpanded(item.id)
                  ? t('collapseGroup', { name: item.name })
                  : t('expandGroup', { name: item.name })
              "
              @click="toggleGroup(item.id)"
            >
              <AppIcon name="chevron" :size="11" />
            </button>
            <button
              type="button"
              class="dw-tree-group"
              :aria-current="
                item.id === group?.id && !variant ? 'true' : undefined
              "
              :title="item.name"
              @click="selectGroup(item.id)"
            >
              <span class="dw-tree-index">{{ index + 1 }}</span>
              <span class="dw-tree-name">{{ item.name }}</span>
              <span class="dw-count">{{ item.variants.length }}</span>
            </button>
          </div>
          <ul v-if="isExpanded(item.id)" class="dw-tree-variants">
            <li v-for="entry in item.variants" :key="entry.id">
              <button
                type="button"
                class="dw-tree-variant"
                :class="{
                  'is-selected':
                    item.id === group?.id && entry.id === variant?.id
                }"
                :aria-current="
                  item.id === group?.id && entry.id === variant?.id
                    ? 'true'
                    : undefined
                "
                :title="entry.name"
                @click="selectVariant(item.id, entry.id)"
              >
                {{ entry.name }}
              </button>
            </li>
            <li v-if="item.id === group?.id">
              <button
                type="button"
                class="dw-tree-add"
                :disabled="!canAddVariant(item)"
                @click="createVariant(item.id)"
              >
                <AppIcon name="plus" :size="13" />{{ t("addVariant") }}
              </button>
            </li>
          </ul>
        </li>
      </ol>
      <button
        type="button"
        class="dw-nav-foot"
        :disabled="!group || !canAddVariant(group)"
        @click="copyOpen = true"
      >
        <AppIcon name="copy" :size="14" />{{ t("copyFromPreset") }}
      </button>
    </nav>

    <section v-if="group" class="dw-split-main dw-parts-main">
      <div class="dw-context-bar">
        <input
          class="dw-title-input"
          type="text"
          :value="group.name"
          :aria-label="t('groupName')"
          :title="t('groupName')"
          @input="
            emit('change', renameGroup(preset, group.id, eventValue($event)))
          "
        />
        <span class="dw-count dw-nowrap">{{
          t("groupVersions", { count: group.variants.length })
        }}</span>
        <span class="dw-row-actions">
          <button
            v-if="guide"
            type="button"
            class="dw-icon-button dw-help-button"
            :class="{ 'is-on': guideOpen }"
            :aria-expanded="guideOpen"
            :aria-label="t('toggleGuide', { name: group.name })"
            :title="t('toggleGuide', { name: group.name })"
            @click="guideOpen = !guideOpen"
          >
            ?
          </button>
          <button
            type="button"
            class="dw-icon-button"
            :disabled="preset.groups[0]?.id === group.id"
            :aria-label="t('moveGroupUp', { name: group.name })"
            :title="t('moveUp')"
            @click="emit('change', moveGroup(preset, group.id, -1))"
          >
            <AppIcon name="arrow-up" :size="14" />
          </button>
          <button
            type="button"
            class="dw-icon-button is-down"
            :disabled="preset.groups.at(-1)?.id === group.id"
            :aria-label="t('moveGroupDown', { name: group.name })"
            :title="t('moveDown')"
            @click="emit('change', moveGroup(preset, group.id, 1))"
          >
            <AppIcon name="arrow-up" :size="14" />
          </button>
          <button
            type="button"
            class="dw-icon-button is-danger"
            :aria-label="t('deleteGroup', { name: group.name })"
            :title="t('deleteGroup', { name: group.name })"
            @click="deleteGroup(group.id, group.name)"
          >
            <AppIcon name="trash" :size="14" />
          </button>
        </span>
      </div>

      <p v-if="guide && guideOpen" class="dw-guide">
        <strong>{{ t("guideLead", { name: group.name }) }}</strong>
        {{ guide }}
      </p>

      <template v-if="variant">
        <div class="dw-variant-bar">
          <label class="dw-field dw-variant-name">
            <span class="dw-label">{{ t("variantName") }}</span>
            <input
              class="dw-input"
              type="text"
              :value="variant.name"
              @input="
                emit(
                  'change',
                  updateVariant(preset, group.id, variant.id, {
                    name: eventValue($event)
                  })
                )
              "
            />
          </label>
          <div class="dw-used-in">
            <span class="dw-label">{{ t("usedInModes") }}</span>
            <span class="dw-used-in-list">
              <span v-for="mode in usedBy" :key="mode.id" class="dw-pill">{{
                mode.name
              }}</span>
              <span v-if="!usedBy.length" class="dw-muted">{{
                t("unusedVariant")
              }}</span>
            </span>
          </div>
          <span class="dw-row-actions">
            <button
              type="button"
              class="dw-button"
              :disabled="!canAddVariant(group)"
              @click="duplicateVariant"
            >
              <AppIcon name="copy" :size="14" />{{ t("duplicateVariant") }}
            </button>
            <button
              type="button"
              class="dw-icon-button is-danger"
              :aria-label="t('deleteVariant', { name: variant.name })"
              :title="t('deleteVariant', { name: variant.name })"
              @click="deleteVariant"
            >
              <AppIcon name="trash" :size="14" />
            </button>
          </span>
        </div>
        <label class="dw-field dw-grow">
          <span class="dw-label">
            {{ t("variantContent") }}
            <span class="dw-count">{{ countLabel(variant.content) }}</span>
          </span>
          <textarea
            class="dw-textarea dw-fill-textarea"
            :value="variant.content"
            @input="
              emit(
                'change',
                updateVariant(preset, group.id, variant.id, {
                  content: eventValue($event)
                })
              )
            "
          />
        </label>
      </template>
      <div v-else class="dw-empty-state">
        <p class="dw-empty">{{ t("noVariantsHint", { name: group.name }) }}</p>
        <span class="dw-row-actions">
          <button
            type="button"
            class="dw-primary-button"
            :disabled="!canAddVariant(group)"
            @click="createVariant(group.id)"
          >
            <AppIcon name="plus" :size="14" />{{ t("addVariant") }}
          </button>
          <button
            type="button"
            class="dw-button"
            :disabled="!canAddVariant(group)"
            @click="copyOpen = true"
          >
            <AppIcon name="copy" :size="14" />{{ t("copyFromPreset") }}
          </button>
        </span>
      </div>
    </section>
    <section v-else class="dw-split-main">
      <div class="dw-empty-state">
        <p class="dw-empty">{{ t("noGroups") }}</p>
        <button
          type="button"
          class="dw-primary-button"
          :disabled="!canAddGroup(preset)"
          @click="createGroup"
        >
          <AppIcon name="plus" :size="14" />{{ t("addGroup") }}
        </button>
      </div>
    </section>

    <DwPresetDialog
      v-if="copyOpen && group"
      :title="t('copyFromPreset')"
      :lede="t('copyDialogLede', { name: group.name })"
      :width="560"
      @close="closeCopy"
    >
      <p v-if="!others.length" class="dw-dialog-empty">
        {{ t("noOtherPresets") }}
      </p>
      <div v-else class="dw-dialog-form">
        <label class="dw-dialog-field">
          <span>{{ t("chooseSourcePreset") }}</span>
          <PopupSelect
            :model-value="sourceId"
            :options="sourceOptions"
            :placeholder="t('chooseSourcePreset')"
            :accessible-label="t('chooseSourcePreset')"
            :menu-z-index="1200"
            @update:model-value="chooseSource(String($event))"
          />
        </label>
        <div class="dw-dialog-row">
          <label class="dw-dialog-field">
            <span>{{ t("chooseSourceGroup") }}</span>
            <PopupSelect
              :model-value="sourceGroupId"
              :options="sourceGroupOptions"
              :disabled="!source"
              :placeholder="t('chooseSourceGroup')"
              :accessible-label="t('chooseSourceGroup')"
              :menu-z-index="1200"
              @update:model-value="chooseSourceGroup(String($event))"
            />
          </label>
          <label class="dw-dialog-field">
            <span>{{ t("chooseSourceVariant") }}</span>
            <PopupSelect
              :model-value="sourceVariantId"
              :options="sourceVariantOptions"
              :disabled="!sourceVariantOptions.length"
              :placeholder="t('chooseSourceVariant')"
              :accessible-label="t('chooseSourceVariant')"
              :menu-z-index="1200"
              @update:model-value="sourceVariantId = String($event)"
            />
          </label>
        </div>
        <div v-if="sourceVariant" class="dw-dialog-field">
          <span>
            {{ t("copyPreview") }}
            <small class="dw-count">{{
              countLabel(sourceVariant.content)
            }}</small>
          </span>
          <pre class="dw-pre">{{
            sourceVariant.content || t("previewEmpty")
          }}</pre>
        </div>
      </div>
      <template #actions>
        <button
          type="button"
          class="dialog-secondary-button"
          @click="closeCopy"
        >
          {{ t("cancel") }}
        </button>
        <button
          type="button"
          class="dialog-primary-button"
          :disabled="!sourceVariant"
          @click="copyFromSource"
        >
          {{ t("copyToGroup", { name: group.name }) }}
        </button>
      </template>
    </DwPresetDialog>
  </div>
</template>
