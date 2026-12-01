<script setup lang="ts">
import type { DwPreset, DwPresetSummary } from "@deepwrite/contracts/renderer";
import { computed, ref, watch } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";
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
  eventValue
} from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";

const props = defineProps<{
  preset: DwPreset;
  others: readonly DwPresetSummary[];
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
    closeCopy();
  }
);

function selectGroup(id: string): void {
  if (selectedGroupId.value !== id) selectedVariantId.value = null;
  selectedGroupId.value = id;
  closeCopy();
}

function selectVariant(groupId: string, variantId: string): void {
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
          class="dw-small-button"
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
        <li v-for="(item, index) in preset.groups" :key="item.id">
          <button
            type="button"
            class="dw-tree-group"
            :class="{ 'is-active': item.id === group?.id }"
            :aria-current="
              item.id === group?.id && !item.variants.length
                ? 'true'
                : undefined
            "
            @click="selectGroup(item.id)"
          >
            <span class="dw-tree-index">{{ index + 1 }}</span>
            <span class="dw-tree-name">{{ item.name }}</span>
            <span class="dw-count">{{ item.variants.length }}</span>
          </button>
          <ul class="dw-tree-variants">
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
        :disabled="!group || !others.length || !canAddVariant(group)"
        :aria-expanded="copyOpen"
        @click="copyOpen ? closeCopy() : (copyOpen = true)"
      >
        <AppIcon name="copy" :size="14" />{{ t("copyFromPreset") }}
      </button>
    </nav>

    <section v-if="group" class="dw-split-main">
      <div class="dw-detail-head">
        <label class="dw-field dw-detail-name">
          <span class="dw-label">{{ t("groupName") }}</span>
          <input
            class="dw-input"
            type="text"
            :value="group.name"
            @input="
              emit('change', renameGroup(preset, group.id, eventValue($event)))
            "
          />
        </label>
        <span class="dw-row-actions">
          <button
            type="button"
            class="dw-square-button"
            :disabled="preset.groups[0]?.id === group.id"
            :aria-label="t('moveGroupUp', { name: group.name })"
            :title="t('moveUp')"
            @click="emit('change', moveGroup(preset, group.id, -1))"
          >
            <AppIcon name="arrow-up" :size="14" />
          </button>
          <button
            type="button"
            class="dw-square-button is-down"
            :disabled="preset.groups.at(-1)?.id === group.id"
            :aria-label="t('moveGroupDown', { name: group.name })"
            :title="t('moveDown')"
            @click="emit('change', moveGroup(preset, group.id, 1))"
          >
            <AppIcon name="arrow-up" :size="14" />
          </button>
          <button
            type="button"
            class="dw-square-button is-danger"
            :aria-label="t('deleteGroup', { name: group.name })"
            :title="t('deleteGroup', { name: group.name })"
            @click="deleteGroup(group.id, group.name)"
          >
            <AppIcon name="trash" :size="14" />
          </button>
        </span>
      </div>

      <p v-if="guide" class="dw-guide">
        <strong>{{ t("guideLead", { name: group.name }) }}</strong>
        {{ guide }}
      </p>

      <div v-if="copyOpen" class="dw-copy-panel">
        <PopupSelect
          :model-value="sourceId"
          :options="sourceOptions"
          :placeholder="t('chooseSourcePreset')"
          :accessible-label="t('chooseSourcePreset')"
          @update:model-value="chooseSource(String($event))"
        />
        <PopupSelect
          :model-value="sourceGroupId"
          :options="sourceGroupOptions"
          :disabled="!source"
          :placeholder="t('chooseSourceGroup')"
          :accessible-label="t('chooseSourceGroup')"
          @update:model-value="chooseSourceGroup(String($event))"
        />
        <PopupSelect
          :model-value="sourceVariantId"
          :options="sourceVariantOptions"
          :disabled="!sourceVariantOptions.length"
          :placeholder="t('chooseSourceVariant')"
          :accessible-label="t('chooseSourceVariant')"
          @update:model-value="sourceVariantId = String($event)"
        />
        <button
          type="button"
          class="dw-primary-button"
          :disabled="!sourceVariant"
          @click="copyFromSource"
        >
          {{ t("copyToGroup", { name: group.name }) }}
        </button>
        <button type="button" @click="closeCopy">{{ t("cancel") }}</button>
      </div>

      <template v-if="variant">
        <div class="dw-detail-head">
          <label class="dw-field dw-detail-name">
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
          <span class="dw-row-actions">
            <button
              type="button"
              class="dw-small-button"
              :disabled="!canAddVariant(group)"
              @click="duplicateVariant"
            >
              <AppIcon name="copy" :size="14" />{{ t("duplicateVariant") }}
            </button>
            <button
              type="button"
              class="dw-square-button is-danger"
              :aria-label="t('deleteVariant', { name: variant.name })"
              :title="t('deleteVariant', { name: variant.name })"
              @click="deleteVariant"
            >
              <AppIcon name="trash" :size="14" />
            </button>
          </span>
        </div>
        <p class="dw-used-in">
          <span>{{ t("usedInModes") }}</span>
          <span v-for="mode in usedBy" :key="mode.id" class="dw-pill">{{
            mode.name
          }}</span>
          <span v-if="!usedBy.length" class="dw-muted">{{
            t("unusedVariant")
          }}</span>
        </p>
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
        <button
          type="button"
          class="dw-small-button"
          :disabled="!canAddVariant(group)"
          @click="createVariant(group.id)"
        >
          <AppIcon name="plus" :size="14" />{{ t("addVariant") }}
        </button>
      </div>
    </section>
    <section v-else class="dw-split-main">
      <p class="dw-empty">{{ t("noGroups") }}</p>
    </section>
  </div>
</template>
