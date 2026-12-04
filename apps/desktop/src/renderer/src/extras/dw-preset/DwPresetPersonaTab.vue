<script setup lang="ts">
import {
  DW_PRESET_LIMITS,
  type DwPreset,
  type DwPresetDialogueTurn
} from "@deepwrite/contracts/renderer";
import { computed, ref } from "vue";
import AppIcon from "../../components/AppIcon.vue";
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
/** Which half shows when the tab is too narrow for both side by side. */
const pane = ref<"prompt" | "dialogue">("prompt");

function speakerName(speaker: DwPresetDialogueTurn["speaker"]): string {
  return speaker === "persona" ? t("speakerPersona") : t("speakerUser");
}

function otherSpeaker(
  speaker: DwPresetDialogueTurn["speaker"]
): DwPresetDialogueTurn["speaker"] {
  return speaker === "persona" ? "user" : "persona";
}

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
  <div class="dw-persona" :data-pane="pane">
    <div
      class="dw-segmented dw-persona-switch"
      role="tablist"
      :aria-label="t('personaPanes')"
    >
      <button
        type="button"
        role="tab"
        :aria-selected="pane === 'prompt'"
        :class="{ 'is-selected': pane === 'prompt' }"
        @click="pane = 'prompt'"
      >
        {{ t("panePrompt") }}
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="pane === 'dialogue'"
        :class="{ 'is-selected': pane === 'dialogue' }"
        @click="pane = 'dialogue'"
      >
        {{ t("paneDialogue", { count: dialogue.length }) }}
      </button>
    </div>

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

      <label class="dw-field dw-grow">
        <span class="dw-label">
          {{ t("personaPrompt") }}
          <span class="dw-count">{{ countLabel(preset.persona.prompt) }}</span>
        </span>
        <textarea
          class="dw-textarea dw-fill-textarea"
          :value="preset.persona.prompt"
          :placeholder="t('personaPromptHint')"
          @input="patchPersona({ prompt: eventValue($event) })"
        />
      </label>
    </div>

    <section class="dw-dialogue">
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
            <button
              type="button"
              class="dw-speaker"
              :aria-label="
                t('switchSpeaker', {
                  name: speakerName(otherSpeaker(turn.speaker))
                })
              "
              :title="
                t('switchSpeaker', {
                  name: speakerName(otherSpeaker(turn.speaker))
                })
              "
              @click="
                replaceTurn(index, { speaker: otherSpeaker(turn.speaker) })
              "
            >
              <span class="dw-speaker-dot" aria-hidden="true" />
              {{ speakerName(turn.speaker) }}
              <AppIcon name="refresh" :size="12" />
            </button>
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
            class="dw-textarea dw-autosize"
            :value="turn.text"
            :aria-label="t('turnText')"
            @input="replaceTurn(index, { text: eventValue($event) })"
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
