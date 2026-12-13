<script setup lang="ts">
import {
  DW_PRESET_WORLD_INPUTS,
  type DwPreset,
  type DwPresetSegment,
  type ModelConfig
} from "@deepwrite/contracts/renderer";
import { computed, nextTick, ref, useId, watch } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import { uiMessage } from "../../ui-feedback";
import { extrasModelChoices } from "../../utils/selectableModelSettings";
import AnalysisModelSettings from "../analysis-ui/AnalysisModelSettings.vue";
import { eventValue } from "./dwPresetDraft";
import { copyText, dwPresetT as t } from "./dwPresetLabels";
import {
  FOLLOW_MODE,
  NO_VARIANT,
  canSaveSample,
  saveSample,
  segmentVariantLabel,
  type WorldForm
} from "./dwPresetTestRun";
import type { DwPresetTest, TestRunCard } from "./useDwPresetTest";

const props = defineProps<{
  preset: DwPreset;
  test: DwPresetTest;
  models: readonly ModelConfig[];
  defaultModelId: string | null;
}>();
const emit = defineEmits<{ change: [preset: DwPreset] }>();

type FieldKey = keyof WorldForm;

const inputLabels = {
  rules: "inputRules",
  characters: "inputCharacters",
  entries: "inputEntries",
  state: "inputState",
  previous: "inputPrevious",
  task: "taskLabel"
} as const;
const SEGMENT_LABELS = {
  persona: "segmentPersona",
  mode: "segmentMode",
  boundary: "segmentBoundary",
  dialogue: "segmentDialogue",
  world: "segmentWorld",
  task: "segmentTask"
} as const;

const uid = useId();
const view = ref<"results" | "preview">("results");
const helpOpen = ref(false);
const optionalOpen = ref(false);
const overridesOpen = ref(false);
const sampleEditing = ref(false);
const sampleName = ref("");

const choices = computed(() =>
  extrasModelChoices(props.models, props.defaultModelId)
);
const available = computed(() => choices.value.available);
watch(
  () => choices.value.defaultBlocked,
  (blocked) => {
    if (blocked) props.test.followDefaultModel.value = false;
  },
  { immediate: true }
);
const modelReady = computed(() =>
  props.test.followDefaultModel.value
    ? !choices.value.defaultBlocked
    : available.value.some(({ id }) => id === props.test.modelId.value)
);
const modeOptions = computed(() =>
  props.preset.modes.map(({ id, name }) => ({ value: id, label: name }))
);
const required = computed(
  () => new Set(props.test.currentMode.value?.requiredInputs ?? [])
);
const requiredInputs = computed(() =>
  DW_PRESET_WORLD_INPUTS.filter((input) => required.value.has(input))
);
const optionalInputs = computed(() =>
  DW_PRESET_WORLD_INPUTS.filter((input) => !required.value.has(input))
);
const missing = computed<FieldKey[]>(() =>
  (["task", ...requiredInputs.value] as FieldKey[]).filter(
    (key) => !props.test.world[key].trim()
  )
);
const groupRows = computed(() =>
  props.preset.groups.map((group) => ({
    group,
    options: [
      { value: FOLLOW_MODE, label: t("testFollowMode") },
      { value: NO_VARIANT, label: t("selectNone") },
      ...group.variants.map(({ id, name }) => ({ value: id, label: name }))
    ]
  }))
);
const overrideCount = computed(
  () =>
    Object.values(props.test.choices.value).filter(
      (choice) => choice !== FOLLOW_MODE
    ).length
);
const sampleOptions = computed(() =>
  props.preset.samples.map(({ name }, index) => ({
    value: String(index),
    label: name
  }))
);
const saveable = computed(() => canSaveSample(props.preset, sampleName.value));
const replacing = computed(() =>
  props.preset.samples.some(({ name }) => name === sampleName.value.trim())
);
const previewOk = computed(() => {
  const value = props.test.preview.value;
  return value?.ok ? value : null;
});
const compiledSummary = computed(() => {
  const value = previewOk.value;
  if (!value) return "";
  const fixed = value.compiled.fixedCharacters.toLocaleString("en-US");
  return value.worldCharacters === null
    ? t("compiledSummary", { fixed })
    : t("compiledSummaryWorld", {
        fixed,
        world: value.worldCharacters.toLocaleString("en-US")
      });
});
const segmentTotal = computed(() =>
  (previewOk.value?.compiled.segments ?? []).reduce(
    (sum, segment) => sum + segment.characters,
    0
  )
);
const hasCards = computed(() => props.test.cards.value.some(Boolean));

function fieldId(key: FieldKey): string {
  return `${uid}-${key}`;
}

async function focusField(key: FieldKey): Promise<void> {
  if (optionalInputs.value.includes(key as never)) optionalOpen.value = true;
  await nextTick();
  const field = document.getElementById(fieldId(key));
  field?.scrollIntoView({ block: "center" });
  field?.focus();
}

function pickSample(value: string | number): void {
  const sample = props.preset.samples[Number(value)];
  if (!sample) return;
  props.test.loadSample(sample);
  sampleName.value = sample.name;
}

function storeSample(): void {
  if (!saveable.value) return;
  emit("change", saveSample(props.preset, sampleName.value, props.test.world));
  sampleEditing.value = false;
  uiMessage.success(t("sampleSaved"));
}

function selectModel(id: string): void {
  props.test.selectModel(id, available.value);
}

function useDefaultModel(follow: boolean): void {
  props.test.followDefaultModel.value = follow;
  if (
    !follow &&
    !choices.value.defaultBlocked &&
    !props.test.modelId.value &&
    available.value[0]
  )
    selectModel(available.value[0].id);
}

function run(slot: 0 | 1): void {
  if (!modelReady.value) return;
  view.value = "results";
  void props.test.run(slot, available.value);
}

function segmentLabel(segment: DwPresetSegment): string {
  return segment.kind === "variant"
    ? (segmentVariantLabel(props.preset, segment) ?? segment.title)
    : t(SEGMENT_LABELS[segment.kind]);
}

function share(segment: DwPresetSegment): number {
  return segmentTotal.value
    ? Math.round((segment.characters / segmentTotal.value) * 100)
    : 0;
}

function roleLabel(role: string): string {
  return role === "assistant" ? t("speakerPersona") : t("speakerUser");
}

function seconds(card: TestRunCard): string {
  return ((card.result?.durationMs ?? 0) / 1000).toFixed(1);
}
</script>

<template>
  <div class="dw-test">
    <div class="dw-test-config">
      <div class="dw-test-strip">
        <div class="dw-strip-row">
          <span class="dw-label">{{ t("testMode") }}</span>
          <PopupSelect
            class="dw-strip-select"
            :model-value="test.currentMode.value?.id ?? ''"
            :options="modeOptions"
            :accessible-label="t('testMode')"
            @update:model-value="test.setMode(String($event))"
          />
          <button
            type="button"
            class="dw-icon-button dw-help-button"
            :class="{ 'is-on': helpOpen }"
            :aria-expanded="helpOpen"
            :aria-label="t('testHelp')"
            :title="t('testHelp')"
            @click="helpOpen = !helpOpen"
          >
            ?
          </button>
        </div>
        <p v-if="helpOpen" class="dw-guide">
          {{ t("testIntro") }} {{ t("testModelHint") }}
        </p>
        <div class="dw-strip-row">
          <span class="dw-label">{{ t("testModel") }}</span>
          <div
            class="dw-segmented"
            role="radiogroup"
            :aria-label="t('testModel')"
          >
            <button
              type="button"
              role="radio"
              :aria-checked="test.followDefaultModel.value"
              :class="{ 'is-selected': test.followDefaultModel.value }"
              :disabled="choices.defaultBlocked"
              @click="useDefaultModel(true)"
            >
              {{ t("modelDefault") }}
            </button>
            <button
              type="button"
              role="radio"
              :aria-checked="!test.followDefaultModel.value"
              :class="{ 'is-selected': !test.followDefaultModel.value }"
              :disabled="!available.length"
              @click="useDefaultModel(false)"
            >
              {{ t("modelCustom") }}
            </button>
          </div>
        </div>
        <AnalysisModelSettings
          v-if="!test.followDefaultModel.value && available.length"
          field
          :models="models"
          :model-id="test.modelId.value"
          :thinking-level="test.thinkingLevel.value"
          :label="t('testModel')"
          @update:model-id="selectModel"
          @update:thinking-level="test.thinkingLevel.value = $event"
        />
        <p v-if="choices.defaultBlocked && !modelReady" class="dw-warning">
          {{ t("testFreeDefault") }}
        </p>
        <p v-else-if="!available.length" class="dw-warning">
          {{ t("testNoModels") }}
        </p>
        <div class="dw-strip-row">
          <span class="dw-label">{{ t("samples") }}</span>
          <PopupSelect
            class="dw-strip-select"
            model-value=""
            :options="sampleOptions"
            :disabled="!sampleOptions.length"
            :placeholder="t('loadSample')"
            :accessible-label="t('loadSample')"
            @update:model-value="pickSample"
          />
          <button
            type="button"
            class="dw-button"
            :aria-expanded="sampleEditing"
            @click="sampleEditing = !sampleEditing"
          >
            <AppIcon name="save" :size="14" />{{ t("saveSampleAs") }}
          </button>
        </div>
        <form
          v-if="sampleEditing"
          class="dw-strip-row dw-sample-form"
          @submit.prevent="storeSample"
        >
          <input
            class="dw-input"
            type="text"
            maxlength="80"
            :value="sampleName"
            :placeholder="t('sampleName')"
            :aria-label="t('sampleName')"
            @input="sampleName = eventValue($event)"
          />
          <button type="submit" class="dw-button" :disabled="!saveable">
            {{ t("saveSample") }}
          </button>
        </form>
        <p
          v-if="sampleEditing && !saveable && sampleName.trim() && !replacing"
          class="dw-warning"
        >
          {{ t("sampleFull") }}
        </p>
      </div>

      <label class="dw-field">
        <span class="dw-label dw-label-start">
          {{ t("taskLabel") }}
          <em class="dw-badge">{{ t("requiredBadge") }}</em>
        </span>
        <textarea
          :id="fieldId('task')"
          v-model="test.world.task"
          class="dw-textarea"
          rows="4"
        />
      </label>

      <section class="dw-test-world">
        <header class="dw-section-head">
          <div>
            <h3>{{ t("testWorld") }}</h3>
            <p>{{ t("testWorldHint") }}</p>
          </div>
        </header>
        <label v-for="input in requiredInputs" :key="input" class="dw-field">
          <span class="dw-label dw-label-start">
            {{ t(inputLabels[input]) }}
            <em class="dw-badge">{{ t("requiredBadge") }}</em>
          </span>
          <textarea
            :id="fieldId(input)"
            v-model="test.world[input]"
            class="dw-textarea dw-autosize"
          />
        </label>
        <button
          v-if="optionalInputs.length"
          type="button"
          class="dw-fold-button"
          :aria-expanded="optionalOpen"
          @click="optionalOpen = !optionalOpen"
        >
          <AppIcon name="chevron" :size="11" />
          {{ t("optionalFold", { count: optionalInputs.length }) }}
        </button>
        <template v-if="optionalOpen">
          <label v-for="input in optionalInputs" :key="input" class="dw-field">
            <span class="dw-label">{{ t(inputLabels[input]) }}</span>
            <textarea
              :id="fieldId(input)"
              v-model="test.world[input]"
              class="dw-textarea dw-autosize"
            />
          </label>
        </template>
      </section>

      <section class="dw-test-overrides">
        <button
          type="button"
          class="dw-fold-button"
          :aria-expanded="overridesOpen"
          @click="overridesOpen = !overridesOpen"
        >
          <AppIcon name="chevron" :size="11" />
          {{
            overrideCount
              ? t("overridesCount", { count: overrideCount })
              : t("overridesFollow")
          }}
        </button>
        <template v-if="overridesOpen">
          <div
            v-for="row in groupRows"
            :key="row.group.id"
            class="dw-selection-row"
          >
            <span class="dw-selection-name" :title="row.group.name">{{
              row.group.name
            }}</span>
            <PopupSelect
              :model-value="test.choices.value[row.group.id] ?? FOLLOW_MODE"
              :options="row.options"
              :accessible-label="t('testGroupLabel', { group: row.group.name })"
              @update:model-value="test.setChoice(row.group.id, String($event))"
            />
          </div>
        </template>
      </section>

      <div class="dw-test-actions">
        <button
          type="button"
          class="dw-primary-button"
          :disabled="test.running.value || !test.available || !modelReady"
          @click="run(0)"
        >
          <AppIcon name="sparkles" :size="14" />{{
            test.running.value ? t("testRunning") : t("testRun")
          }}
        </button>
        <button
          type="button"
          class="dw-button"
          :disabled="test.running.value || !test.finished.value || !modelReady"
          @click="run(1)"
        >
          {{ t("testCompare") }}
        </button>
        <button
          v-if="test.running.value"
          type="button"
          class="dw-button"
          @click="test.stop"
        >
          <AppIcon name="stop" :size="14" />{{ t("testStop") }}
        </button>
      </div>
    </div>

    <div class="dw-test-output">
      <header class="dw-output-head">
        <div class="dw-segmented" role="tablist" :aria-label="t('outputViews')">
          <button
            type="button"
            role="tab"
            :aria-selected="view === 'results'"
            :class="{ 'is-selected': view === 'results' }"
            @click="view = 'results'"
          >
            {{ t("resultsTab") }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="view === 'preview'"
            :class="{ 'is-selected': view === 'preview' }"
            @click="view = 'preview'"
          >
            {{ t("testPreview") }}
          </button>
        </div>
        <span v-if="compiledSummary" class="dw-count">{{
          compiledSummary
        }}</span>
      </header>

      <div v-if="missing.length" class="dw-missing" role="status">
        <span>{{ t("missingInputs") }}</span>
        <button
          v-for="key in missing"
          :key="key"
          type="button"
          class="dw-missing-chip"
          @click="focusField(key)"
        >
          {{ t(inputLabels[key]) }}
        </button>
      </div>

      <div v-if="view === 'preview'" class="dw-test-preview">
        <p class="dw-muted">{{ t("previewHint") }}</p>
        <p
          v-if="test.preview.value && !test.preview.value.ok"
          class="dw-warning"
        >
          {{ test.preview.value.message }}
        </p>
        <template v-if="previewOk">
          <p v-if="previewOk.worldProblem" class="dw-warning">
            {{ t("worldProblem", { message: previewOk.worldProblem }) }}
          </p>
          <div v-if="previewOk.compiled.notes.length" class="dw-field">
            <span class="dw-label">{{ t("previewNotes") }}</span>
            <ul class="dw-notes">
              <li v-for="note in previewOk.compiled.notes" :key="note">
                {{ note }}
              </li>
            </ul>
          </div>
          <section class="dw-field">
            <span class="dw-label">{{ t("previewSegments") }}</span>
            <ul class="dw-segments">
              <li
                v-for="(segment, index) in previewOk.compiled.segments"
                :key="index"
              >
                <span class="dw-segment-name" :title="segmentLabel(segment)">{{
                  segmentLabel(segment)
                }}</span>
                <span class="dw-segment-bar" aria-hidden="true">
                  <i :style="{ width: `${share(segment)}%` }" />
                </span>
                <span class="dw-count">{{
                  t("segmentCount", {
                    count: segment.characters.toLocaleString("en-US")
                  })
                }}</span>
                <span class="dw-count">{{
                  t("segmentShare", { percent: share(segment) })
                }}</span>
              </li>
            </ul>
          </section>
          <section class="dw-field">
            <span class="dw-label">
              {{ t("previewSystem") }}
              <button
                type="button"
                class="dw-link-button"
                @click="copyText(previewOk.compiled.system)"
              >
                <AppIcon name="copy" :size="12" />{{ t("copy") }}
              </button>
            </span>
            <pre class="dw-pre">{{
              previewOk.compiled.system || t("previewEmpty")
            }}</pre>
          </section>
          <section class="dw-field">
            <span class="dw-label">{{ t("previewMessages") }}</span>
            <div
              v-for="(message, index) in previewOk.compiled.messages"
              :key="index"
              class="dw-message"
              :class="`is-${message.role}`"
            >
              <header>
                <span class="dw-role">{{ roleLabel(message.role) }}</span>
                <code>{{ message.role }}</code>
                <button
                  type="button"
                  class="dw-link-button"
                  @click="copyText(message.content)"
                >
                  <AppIcon name="copy" :size="12" />{{ t("copy") }}
                </button>
              </header>
              <pre class="dw-pre">{{ message.content }}</pre>
            </div>
            <p v-if="!previewOk.compiled.messages.length" class="dw-muted">
              {{ t("previewEmpty") }}
            </p>
          </section>
        </template>
      </div>

      <template v-else>
        <div v-if="!hasCards" class="dw-output-empty">
          <AppIcon name="sparkles" :size="22" />
          <p>{{ t("resultsEmpty") }}</p>
          <button type="button" class="dw-button" @click="view = 'preview'">
            {{ t("testPreview") }}
          </button>
        </div>
        <div
          v-else
          class="dw-test-results"
          :class="{ 'is-compare': test.cards.value.filter(Boolean).length > 1 }"
        >
          <template v-for="(card, index) in test.cards.value" :key="index">
            <article v-if="card" class="dw-card dw-test-card">
              <header class="dw-test-card-head">
                <strong>{{ t("resultTitle", { index: index + 1 }) }}</strong>
                <span class="dw-muted">
                  {{
                    t("resultConfig", {
                      mode: card.summary.modeName,
                      model: card.result?.modelLabel ?? card.summary.model
                    })
                  }}
                </span>
                <span v-if="card.summary.variants.length" class="dw-muted">
                  {{
                    card.summary.variants
                      .map(
                        (item) =>
                          `${item.group}：${item.variant ?? t("selectNone")}`
                      )
                      .join(" · ")
                  }}
                </span>
              </header>
              <p
                v-if="card.status === 'running'"
                class="dw-muted"
                role="status"
              >
                {{ t("testRunning") }}
              </p>
              <p v-else-if="card.status === 'stopped'" class="dw-muted">
                {{ t("resultStopped") }}
              </p>
              <p v-else-if="card.status === 'failed'" class="dw-warning">
                {{ card.message }}
              </p>
              <template v-else-if="card.result">
                <p class="dw-muted">
                  {{ t("resultDuration", { seconds: seconds(card) }) }}
                  <template v-if="card.result.usage">
                    ·
                    {{
                      t("resultTokens", {
                        input:
                          card.result.usage.inputTokens.toLocaleString("en-US"),
                        output:
                          card.result.usage.outputTokens.toLocaleString("en-US")
                      })
                    }}
                  </template>
                </p>
                <template v-if="card.result.ok">
                  <section class="dw-field">
                    <span class="dw-label">{{ t("resultDeduction") }}</span>
                    <pre class="dw-pre">{{
                      card.result.deduction || t("resultEmptyDeduction")
                    }}</pre>
                  </section>
                  <section class="dw-field">
                    <span class="dw-label">
                      {{ t("resultDelivery") }}
                      <button
                        type="button"
                        class="dw-link-button"
                        @click="copyText(card.result.delivery ?? '')"
                      >
                        <AppIcon name="copy" :size="12" />{{ t("copy") }}
                      </button>
                    </span>
                    <pre class="dw-pre">{{ card.result.delivery }}</pre>
                  </section>
                </template>
                <template v-else>
                  <p class="dw-warning">{{ card.result.error?.message }}</p>
                  <section
                    v-if="card.result.raw !== undefined"
                    class="dw-field"
                  >
                    <span class="dw-label">{{ t("resultRaw") }}</span>
                    <pre class="dw-pre">{{ card.result.raw }}</pre>
                  </section>
                </template>
                <ul v-if="card.result.warnings.length" class="dw-notes">
                  <li v-for="warning in card.result.warnings" :key="warning">
                    {{ warning }}
                  </li>
                </ul>
              </template>
            </article>
          </template>
        </div>
      </template>
    </div>
  </div>
</template>
