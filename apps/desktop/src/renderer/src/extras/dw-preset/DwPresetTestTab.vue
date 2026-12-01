<script setup lang="ts">
import {
  DW_PRESET_WORLD_INPUTS,
  isTextGenerationModel,
  type DwPreset,
  type DwPresetSegment,
  type ModelConfig
} from "@deepwrite/contracts/renderer";
import { computed, ref } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import { uiMessage } from "../../ui-feedback";
import AnalysisModelSettings from "../analysis-ui/AnalysisModelSettings.vue";
import { eventValue } from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";
import {
  FOLLOW_MODE,
  NO_VARIANT,
  canSaveSample,
  saveSample,
  segmentVariantLabel
} from "./dwPresetTestRun";
import type { DwPresetTest, TestRunCard } from "./useDwPresetTest";

const props = defineProps<{
  preset: DwPreset;
  test: DwPresetTest;
  models: readonly ModelConfig[];
}>();
const emit = defineEmits<{ change: [preset: DwPreset] }>();

const inputLabels = {
  rules: "inputRules",
  characters: "inputCharacters",
  entries: "inputEntries",
  state: "inputState",
  previous: "inputPrevious"
} as const;
const SEGMENT_LABELS = {
  persona: "segmentPersona",
  mode: "segmentMode",
  boundary: "segmentBoundary",
  dialogue: "segmentDialogue",
  world: "segmentWorld",
  task: "segmentTask"
} as const;

const sampleName = ref("");
const available = computed(() =>
  props.models.filter(
    (model) => model.enabled !== false && isTextGenerationModel(model)
  )
);
const modeOptions = computed(() =>
  props.preset.modes.map(({ id, name }) => ({ value: id, label: name }))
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

function pickSample(value: string | number): void {
  const sample = props.preset.samples[Number(value)];
  if (!sample) return;
  props.test.loadSample(sample);
  sampleName.value = sample.name;
}

function storeSample(): void {
  if (!saveable.value) return;
  emit("change", saveSample(props.preset, sampleName.value, props.test.world));
  uiMessage.success(t("sampleSaved"));
}

function selectModel(id: string): void {
  props.test.selectModel(id, available.value);
}

function toggleDefaultModel(follow: boolean): void {
  props.test.followDefaultModel.value = follow;
  if (!follow && !props.test.modelId.value && available.value[0])
    selectModel(available.value[0].id);
}

function segmentLabel(segment: DwPresetSegment): string {
  return segment.kind === "variant"
    ? (segmentVariantLabel(props.preset, segment) ?? segment.title)
    : t(SEGMENT_LABELS[segment.kind]);
}

function seconds(card: TestRunCard): string {
  return ((card.result?.durationMs ?? 0) / 1000).toFixed(1);
}
</script>

<template>
  <div class="dw-split is-test">
    <div class="dw-split-nav dw-test-config">
      <p class="dw-guide">{{ t("testIntro") }}</p>

      <section class="dw-section">
        <header class="dw-section-head">
          <div>
            <h3>{{ t("testSetup") }}</h3>
          </div>
        </header>
        <div class="dw-field">
          <span class="dw-label">{{ t("testMode") }}</span>
          <PopupSelect
            :model-value="test.currentMode.value?.id ?? ''"
            :options="modeOptions"
            :accessible-label="t('testMode')"
            @update:model-value="test.setMode(String($event))"
          />
        </div>
        <div
          v-for="row in groupRows"
          :key="row.group.id"
          class="dw-selection-row"
        >
          <span class="dw-selection-name">{{ row.group.name }}</span>
          <PopupSelect
            :model-value="test.choices.value[row.group.id] ?? FOLLOW_MODE"
            :options="row.options"
            :accessible-label="t('testGroupLabel', { group: row.group.name })"
            @update:model-value="test.setChoice(row.group.id, String($event))"
          />
        </div>
      </section>

      <section class="dw-section">
        <header class="dw-section-head">
          <div>
            <h3>{{ t("testModel") }}</h3>
            <p>{{ t("testModelHint") }}</p>
          </div>
        </header>
        <label class="dw-check">
          <input
            type="checkbox"
            :checked="test.followDefaultModel.value"
            @change="
              toggleDefaultModel(($event.target as HTMLInputElement).checked)
            "
          />
          {{ t("followDefaultModel") }}
        </label>
        <AnalysisModelSettings
          v-if="!test.followDefaultModel.value && available.length"
          field
          :models="available"
          :model-id="test.modelId.value"
          :thinking-level="test.thinkingLevel.value"
          :label="t('testModel')"
          @update:model-id="selectModel"
          @update:thinking-level="test.thinkingLevel.value = $event"
        />
        <p v-if="!available.length" class="dw-warning">
          {{ t("testNoModels") }}
        </p>
      </section>

      <section class="dw-section">
        <header class="dw-section-head">
          <div>
            <h3>{{ t("testWorld") }}</h3>
            <p>{{ t("testWorldHint") }}</p>
          </div>
          <PopupSelect
            v-if="sampleOptions.length"
            class="dw-test-samples"
            model-value=""
            :options="sampleOptions"
            :placeholder="t('loadSample')"
            :accessible-label="t('loadSample')"
            @update:model-value="pickSample"
          />
        </header>
        <label
          v-for="input in DW_PRESET_WORLD_INPUTS"
          :key="input"
          class="dw-field"
        >
          <span class="dw-label">{{ t(inputLabels[input]) }}</span>
          <textarea
            v-model="test.world[input]"
            class="dw-textarea"
            :aria-label="t(inputLabels[input])"
          />
        </label>
        <label class="dw-field">
          <span class="dw-label">{{ t("taskLabel") }}</span>
          <textarea
            v-model="test.world.task"
            class="dw-textarea"
            :aria-label="t('taskLabel')"
          />
        </label>
        <div class="dw-test-sample-row">
          <input
            class="dw-input"
            type="text"
            maxlength="80"
            :value="sampleName"
            :placeholder="t('sampleName')"
            :aria-label="t('sampleName')"
            @input="sampleName = eventValue($event)"
          />
          <button type="button" :disabled="!saveable" @click="storeSample">
            <AppIcon name="save" :size="14" />{{ t("saveSample") }}
          </button>
        </div>
        <p
          v-if="!saveable && sampleName.trim() && !replacing"
          class="dw-warning"
        >
          {{ t("sampleFull") }}
        </p>
      </section>

      <div class="dw-row-actions dw-test-actions">
        <button
          type="button"
          class="dw-primary-button"
          :disabled="test.running.value || !test.available"
          @click="test.run(0, available)"
        >
          <AppIcon name="sparkles" :size="14" />{{
            test.running.value ? t("testRunning") : t("testRun")
          }}
        </button>
        <button
          type="button"
          :disabled="test.running.value || !test.finished.value"
          @click="test.run(1, available)"
        >
          {{ t("testCompare") }}
        </button>
        <button v-if="test.running.value" type="button" @click="test.stop">
          <AppIcon name="stop" :size="14" />{{ t("testStop") }}
        </button>
      </div>
    </div>

    <div class="dw-split-main dw-test-output">
      <details class="dw-fold dw-test-preview">
        <summary>{{ t("testPreview") }}</summary>
        <p class="dw-muted">{{ t("previewHint") }}</p>
        <p
          v-if="test.preview.value && !test.preview.value.ok"
          class="dw-warning"
        >
          {{ test.preview.value.message }}
        </p>
        <template v-if="previewOk">
          <p class="dw-muted">
            {{
              t("previewFixed", {
                count:
                  previewOk.compiled.fixedCharacters.toLocaleString("en-US")
              })
            }}
            <template v-if="previewOk.worldCharacters !== null">
              ·
              {{
                t("previewWorld", {
                  count: previewOk.worldCharacters.toLocaleString("en-US")
                })
              }}
            </template>
          </p>
          <p v-if="previewOk.worldProblem" class="dw-warning">
            {{ t("worldProblem", { message: previewOk.worldProblem }) }}
          </p>
          <div v-if="previewOk.compiled.notes.length" class="dw-field">
            <span class="dw-label">{{ t("previewNotes") }}</span>
            <ul class="dw-test-list">
              <li v-for="note in previewOk.compiled.notes" :key="note">
                {{ note }}
              </li>
            </ul>
          </div>
          <div class="dw-field">
            <span class="dw-label">{{ t("previewSegments") }}</span>
            <ul class="dw-test-list">
              <li
                v-for="(segment, index) in previewOk.compiled.segments"
                :key="index"
              >
                {{ segmentLabel(segment) }}
                <span class="dw-count">{{
                  t("segmentCount", {
                    count: segment.characters.toLocaleString("en-US")
                  })
                }}</span>
              </li>
            </ul>
          </div>
          <div class="dw-field">
            <span class="dw-label">{{ t("previewSystem") }}</span>
            <pre class="dw-test-pre">{{
              previewOk.compiled.system || t("previewEmpty")
            }}</pre>
          </div>
          <div class="dw-field">
            <span class="dw-label">{{ t("previewMessages") }}</span>
            <div
              v-for="(message, index) in previewOk.compiled.messages"
              :key="index"
              class="dw-test-message"
            >
              <code>{{ message.role }}</code>
              <pre class="dw-test-pre">{{ message.content }}</pre>
            </div>
            <p v-if="!previewOk.compiled.messages.length" class="dw-muted">
              {{ t("previewEmpty") }}
            </p>
          </div>
        </template>
      </details>

      <div
        v-if="test.cards.value.some(Boolean)"
        class="dw-test-results"
        :class="{ 'is-compare': test.cards.value.filter(Boolean).length > 1 }"
      >
        <template v-for="(card, index) in test.cards.value" :key="index">
          <article v-if="card" class="dw-mode-card dw-test-card">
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
            <p v-if="card.status === 'running'" class="dw-muted" role="status">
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
                <div class="dw-test-panes">
                  <section class="dw-field">
                    <span class="dw-label">{{ t("resultDeduction") }}</span>
                    <pre class="dw-test-pre">{{
                      card.result.deduction || t("resultEmptyDeduction")
                    }}</pre>
                  </section>
                  <section class="dw-field">
                    <span class="dw-label">{{ t("resultDelivery") }}</span>
                    <pre class="dw-test-pre">{{ card.result.delivery }}</pre>
                  </section>
                </div>
              </template>
              <template v-else>
                <p class="dw-warning">{{ card.result.error?.message }}</p>
                <section v-if="card.result.raw !== undefined" class="dw-field">
                  <span class="dw-label">{{ t("resultRaw") }}</span>
                  <pre class="dw-test-pre">{{ card.result.raw }}</pre>
                </section>
              </template>
              <ul v-if="card.result.warnings.length" class="dw-test-list">
                <li v-for="warning in card.result.warnings" :key="warning">
                  {{ warning }}
                </li>
              </ul>
            </template>
          </article>
        </template>
      </div>
    </div>
  </div>
</template>
