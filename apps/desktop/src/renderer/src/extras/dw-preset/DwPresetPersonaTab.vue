<script setup lang="ts">
import {
  DW_PRESET_LIMITS,
  type DwPreset,
  type DwPresetDialogueTurn
} from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import {
  addDialogueTurn,
  countLabel,
  dialogueEndsWithPersona,
  move,
  updateDialogue,
  eventValue
} from "./dwPresetDraft";
import { dwPresetT as t } from "./dwPresetLabels";

const props = defineProps<{ preset: DwPreset }>();
const emit = defineEmits<{ change: [preset: DwPreset] }>();

const limits = DW_PRESET_LIMITS;
const dialogue = computed(() => props.preset.persona.dialogue);
const speakers = computed(() => [
  { value: "user", label: t("speakerUser") },
  { value: "persona", label: t("speakerPersona") }
]);

function patchPersona(patch: Partial<DwPreset["persona"]>): void {
  emit("change", {
    ...props.preset,
    persona: { ...props.preset.persona, ...patch }
  });
}

function replaceTurn(
  index: number,
  patch: Partial<DwPresetDialogueTurn>
): void {
  emit(
    "change",
    updateDialogue(
      props.preset,
      dialogue.value.map((turn, position) =>
        position === index ? { ...turn, ...patch } : turn
      )
    )
  );
}

function speakerOf(value: string | number): DwPresetDialogueTurn["speaker"] {
  return value === "persona" ? "persona" : "user";
}

function moveTurn(index: number, delta: -1 | 1): void {
  emit(
    "change",
    updateDialogue(props.preset, move(dialogue.value, index, delta))
  );
}

function removeTurn(index: number): void {
  emit(
    "change",
    updateDialogue(
      props.preset,
      dialogue.value.filter((_, position) => position !== index)
    )
  );
}
</script>

<template>
  <div class="dw-persona">
    <div class="dw-persona-main">
      <label class="dw-field dw-persona-name">
        <span class="dw-label">{{ t("personaName") }}</span>
        <input
          class="dw-input"
          type="text"
          :value="preset.persona.name"
          :maxlength="limits.personaNameCharacters"
          @input="patchPersona({ name: eventValue($event) })"
        />
      </label>

      <label class="dw-field">
        <span class="dw-label">
          {{ t("personaPrompt") }}
          <span class="dw-count">{{ countLabel(preset.persona.prompt) }}</span>
        </span>
        <textarea
          class="dw-textarea dw-persona-prompt"
          :value="preset.persona.prompt"
          :placeholder="t('personaPromptHint')"
          @input="patchPersona({ prompt: eventValue($event) })"
        />
      </label>
    </div>

    <section class="dw-section dw-dialogue">
      <header class="dw-section-head">
        <div>
          <h3>{{ t("dialogueTitle") }}</h3>
          <p>{{ t("dialogueHint") }}</p>
        </div>
        <span class="dw-count"
          >{{ dialogue.length }} / {{ limits.dialogueTurns }}</span
        >
      </header>
      <p v-if="!dialogueEndsWithPersona(dialogue)" class="dw-warning">
        {{ t("dialogueMustEndWithPersona") }}
      </p>
      <p v-if="!dialogue.length" class="dw-empty">{{ t("dialogueEmpty") }}</p>
      <ol class="dw-turns">
        <li
          v-for="(turn, index) in dialogue"
          :key="index"
          class="dw-turn"
          :class="turn.speaker === 'persona' ? 'is-persona' : 'is-user'"
        >
          <div class="dw-turn-head">
            <PopupSelect
              :model-value="turn.speaker"
              :options="speakers"
              :accessible-label="t('speaker')"
              variant="compact"
              size="small"
              @update:model-value="
                replaceTurn(index, {
                  speaker: speakerOf($event)
                })
              "
            />
            <span class="dw-count">{{ countLabel(turn.text) }}</span>
            <span class="dw-row-actions">
              <button
                type="button"
                class="dw-icon-button"
                :disabled="index === 0"
                :aria-label="t('moveUp')"
                :title="t('moveUp')"
                @click="moveTurn(index, -1)"
              >
                <AppIcon name="arrow-up" :size="14" />
              </button>
              <button
                type="button"
                class="dw-icon-button is-down"
                :disabled="index === dialogue.length - 1"
                :aria-label="t('moveDown')"
                :title="t('moveDown')"
                @click="moveTurn(index, 1)"
              >
                <AppIcon name="arrow-up" :size="14" />
              </button>
              <button
                type="button"
                class="dw-icon-button is-danger"
                :aria-label="t('removeTurn')"
                :title="t('removeTurn')"
                @click="removeTurn(index)"
              >
                <AppIcon name="trash" :size="14" />
              </button>
            </span>
          </div>
          <textarea
            class="dw-textarea"
            :value="turn.text"
            :aria-label="t('turnText')"
            @input="
              replaceTurn(index, {
                text: eventValue($event)
              })
            "
          />
        </li>
      </ol>
      <button
        type="button"
        class="dw-add-button"
        :disabled="dialogue.length >= limits.dialogueTurns"
        @click="emit('change', addDialogueTurn(preset))"
      >
        <AppIcon name="plus" :size="14" />{{ t("addTurn") }}
      </button>
    </section>
  </div>
</template>
