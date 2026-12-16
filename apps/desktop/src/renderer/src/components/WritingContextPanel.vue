<script setup lang="ts">
import { wm } from "../i18n/weMedia";
import { createScopedTranslator } from "../i18n";
import { computed, ref, watch } from "vue";
import {
  LONG_AGENTS_MD_MAX_CHARACTERS,
  MYSTERY_AGENTS_MD_MAX_CHARACTERS,
  WRITING_CONTEXT_MAX_CHARACTERS,
  writingContextCharacterCount,
  createShortWorkspaceContentRevision,
  type WritingContextWorkspaceType
} from "@deepwrite/contracts/renderer";
import { uiMessage } from "../ui-feedback";

const t = createScopedTranslator("components.writingContextPanel");

export interface WritingContextSaveCompletion {
  expectedRevision?: string;
  succeed(): void;
  fail(): void;
}

const props = defineProps<{
  content: string | null;
  loading: boolean;
  pending: boolean;
  workspaceType: WritingContextWorkspaceType | "mystery" | "long";
}>();

const emit = defineEmits<{
  save: [content: string, completion: WritingContextSaveCompletion];
}>();

const draft = ref("");
const saved = ref("");
const isMystery = computed(() => props.workspaceType === "mystery");
const maxCharacters = computed(() =>
  props.workspaceType === "long"
    ? LONG_AGENTS_MD_MAX_CHARACTERS
    : isMystery.value
      ? MYSTERY_AGENTS_MD_MAX_CHARACTERS
      : WRITING_CONTEXT_MAX_CHARACTERS
);
const count = computed(() =>
  isMystery.value
    ? draft.value.length
    : writingContextCharacterCount(draft.value)
);
const dirty = computed(() => draft.value !== saved.value);
const externallyChanged = computed(
  () =>
    !isMystery.value &&
    dirty.value &&
    props.content !== null &&
    props.content !== saved.value
);
function discardDraftAndReload(): void {
  if (!externallyChanged.value || props.pending || props.loading) return;
  draft.value = props.content ?? "";
  saved.value = draft.value;
}
const contextLabels = {
  academic: "academicContext",
  mystery: "mysteryContext",
  script: "screenplayContext",
  short: "shortStoryContext",
  long: "novelContext"
} as const;
const label = computed(() =>
  props.workspaceType === "wemedia"
    ? wm("context")
    : t(contextLabels[props.workspaceType])
);

watch(
  () => props.content,
  (content) => {
    const next = content ?? "";
    if (!dirty.value || next === draft.value) {
      draft.value = next;
      saved.value = next;
    }
  },
  { immediate: true }
);

let saving: Promise<boolean> | null = null;

async function flushIfNeeded(): Promise<boolean> {
  if (saving) return false;
  if (!dirty.value) return true;
  if (props.loading || props.pending) return false;
  if (count.value > maxCharacters.value) {
    uiMessage.warning(
      t("valueSupportsUpToValueCharacters", {
        arg0: label.value,
        arg1: maxCharacters.value
      })
    );
    return false;
  }
  const content = draft.value;
  saving = new Promise<boolean>((resolve) => {
    emit("save", content, {
      ...(isMystery.value
        ? {}
        : {
            expectedRevision: createShortWorkspaceContentRevision(saved.value)
          }),
      succeed: () => {
        saved.value = content;
        resolve(true);
      },
      fail: () => resolve(false)
    });
  });
  try {
    return await saving;
  } finally {
    saving = null;
  }
}

defineExpose({ flushIfNeeded });
</script>

<template>
  <div class="writing-context-panel">
    <p v-if="loading" class="writing-context-loading" role="status">
      {{ t("readingContext") }}
    </p>
    <textarea
      v-else
      v-model="draft"
      :aria-label="t('valueContent', { arg0: label })"
      :disabled="pending"
      spellcheck="false"
    />
    <p v-if="externallyChanged" class="writing-context-footer" role="status">
      <span>{{ t("contextChangedElsewhere") }}</span>
      <button
        class="dialog-secondary-button"
        type="button"
        :disabled="loading || pending"
        @click="discardDraftAndReload"
      >
        {{ t("discardDraftAndReload") }}
      </button>
    </p>
    <footer class="writing-context-footer">
      <span>{{
        t("unsavedChangesAreSavedAutomaticallyWhenSwitchingTabsOr")
      }}</span>
      <strong :class="{ 'is-over-limit': count > maxCharacters }"
        >{{ count }} / {{ maxCharacters }}</strong
      >
      <button
        class="dialog-primary-button"
        type="button"
        :disabled="
          loading ||
          pending ||
          !dirty ||
          (workspaceType === 'long' && count > maxCharacters)
        "
        @click="flushIfNeeded"
      >
        {{ pending ? t("saving") : t("saveContext") }}
      </button>
    </footer>
  </div>
</template>

<style scoped>
.writing-context-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 180px;
}

.writing-context-panel textarea,
.writing-context-loading {
  flex: 1;
  min-height: 0;
  margin: 0;
  border: 1px solid var(--theme-line-soft);
  border-radius: 11px;
  padding: 14px 16px;
  background: var(--surface-main);
  box-shadow: 0 1px 2px
    color-mix(in srgb, var(--theme-foreground) 4%, transparent);
  transition:
    border-color 140ms ease,
    box-shadow 140ms ease;
}

.writing-context-panel textarea {
  width: 100%;
  resize: none;
  color: var(--text-primary);
  font: inherit;
  line-height: 1.65;
}

.writing-context-panel textarea:hover:not(:disabled) {
  border-color: var(--theme-line);
}

.writing-context-panel textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
  outline: 0;
}

.writing-context-loading {
  display: grid;
  place-items: center;
  color: var(--text-secondary);
}

.writing-context-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin: 0;
  padding-top: 2px;
  color: var(--text-secondary);
  font-size: 0.785714rem;
}

.writing-context-footer span {
  flex: 1 1 180px;
}

.writing-context-footer strong {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.writing-context-footer .is-over-limit {
  background: var(--danger-soft);
  color: var(--danger-text);
}
</style>
