<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type CSSProperties
} from "vue";
import { registerFeatureMessages } from "../i18n";
import editorReadAloudZh from "../i18n/messages/components/editorReadAloud/zh-CN";
import editorReadAloudEn from "../i18n/messages/components/editorReadAloud/en-US";
import { formatTtsSpeed } from "../composables/voiceTtsOptions";
import AppIcon from "./AppIcon.vue";

const t = registerFeatureMessages("components.editorReadAloud", {
  "zh-CN": editorReadAloudZh,
  "en-US": editorReadAloudEn
});

const props = withDefaults(
  defineProps<{
    state: "idle" | "connecting" | "playing" | "paused";
    segmentIndex: number;
    totalSegments: number;
    speed: number;
    audioLevel: number;
    disabled?: boolean;
    hasSelection?: boolean;
    followPaused?: boolean;
    previewLabel?: string;
  }>(),
  {
    disabled: false,
    hasSelection: false
  }
);
const emit = defineEmits<{
  start: [];
  togglePause: [];
  stop: [];
  cycleSpeed: [];
  resumeFollowing: [];
}>();

const trigger = ref<HTMLButtonElement | null>(null);
const pill = ref<HTMLElement | null>(null);
const pillStyle = ref<CSSProperties>({ visibility: "hidden" });

const idleLabel = computed(
  () =>
    props.previewLabel ??
    (props.hasSelection ? t("readSelectedText") : t("readCurrentText"))
);
const statusLabel = computed(() => {
  switch (props.state) {
    case "connecting":
      return t("connecting");
    case "playing":
      return t("playing");
    case "paused":
      return t("paused");
    default:
      return idleLabel.value;
  }
});
const mainLabel = computed(() => {
  if (props.state === "playing") return t("pauseReading");
  if (props.state === "paused") return t("resumeReading");
  return t("connecting");
});
const speedLabel = computed(() => formatTtsSpeed(props.speed));
const progressPercent = computed(() =>
  props.totalSegments > 0
    ? Math.min(100, ((props.segmentIndex + 1) / props.totalSegments) * 100)
    : 0
);
const eqStyle = computed(() => ({
  "--eq-boost": String(
    Math.round(Math.max(0, Math.min(1, props.audioLevel)) * 100)
  )
}));

function handleTriggerClick(): void {
  if (props.state === "idle") {
    if (!props.disabled) emit("start");
    return;
  }
  if (props.state === "connecting") return;
  emit("togglePause");
}

function positionPill(): void {
  if (props.state === "idle") return;
  const triggerElement = trigger.value;
  const pillElement = pill.value;
  if (!triggerElement || !pillElement) return;

  const triggerRect = triggerElement.getBoundingClientRect();
  const viewportMargin = 8;
  const gap = 6;
  const width = pillElement.offsetWidth;
  const height = pillElement.offsetHeight;
  const maxLeft = Math.max(
    viewportMargin,
    window.innerWidth - width - viewportMargin
  );
  const left = Math.min(
    Math.max(viewportMargin, triggerRect.right - width),
    maxLeft
  );
  const below = triggerRect.bottom + gap;
  const above = triggerRect.top - gap - height;
  const fitsBelow = below + height <= window.innerHeight - viewportMargin;
  const fitsAbove = above >= viewportMargin;
  const opensUpward = !fitsBelow && fitsAbove;
  const top = Math.min(
    Math.max(viewportMargin, opensUpward ? above : below),
    Math.max(viewportMargin, window.innerHeight - height - viewportMargin)
  );

  pillStyle.value = {
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`,
    transformOrigin: opensUpward ? "bottom right" : "top right",
    visibility: "visible"
  };
}

async function repositionPill(): Promise<void> {
  if (props.state === "idle") {
    pillStyle.value = { visibility: "hidden" };
    return;
  }
  await nextTick();
  positionPill();
}

function handleViewportChange(): void {
  if (props.state !== "idle") positionPill();
}

watch(
  () => props.state,
  (state) => {
    if (state === "idle") {
      pillStyle.value = { visibility: "hidden" };
      return;
    }
    void repositionPill();
  }
);
watch(
  [
    statusLabel,
    () => props.segmentIndex,
    () => props.totalSegments,
    () => props.followPaused,
    () => props.speed
  ],
  () => {
    void repositionPill();
  }
);

onMounted(() => {
  if (
    typeof window !== "undefined" &&
    typeof window.addEventListener === "function"
  )
    window.addEventListener("resize", handleViewportChange);
  if (
    typeof document !== "undefined" &&
    typeof document.addEventListener === "function"
  )
    document.addEventListener("scroll", handleViewportChange, true);
  if (props.state !== "idle") void repositionPill();
});

onBeforeUnmount(() => {
  if (
    typeof window !== "undefined" &&
    typeof window.removeEventListener === "function"
  )
    window.removeEventListener("resize", handleViewportChange);
  if (
    typeof document !== "undefined" &&
    typeof document.removeEventListener === "function"
  )
    document.removeEventListener("scroll", handleViewportChange, true);
});
</script>

<template>
  <button
    ref="trigger"
    :class="[
      previewLabel ? 'dialog-secondary-button' : 'read-aloud-trigger',
      state !== 'idle' ? ['is-active', `is-${state}`] : undefined
    ]"
    type="button"
    :aria-label="statusLabel"
    :title="state === 'idle' ? idleLabel : mainLabel"
    :aria-pressed="state !== 'idle' ? true : undefined"
    :disabled="disabled && state === 'idle'"
    @mousedown.prevent
    @click="handleTriggerClick"
  >
    <AppIcon v-if="state === 'idle'" name="volume" :size="16" />
    <span
      v-else-if="state === 'connecting'"
      class="read-aloud-wave"
      aria-hidden="true"
    >
      <span v-for="index in 3" :key="index" class="read-aloud-wave-bar" />
    </span>
    <span
      v-else-if="state === 'playing'"
      class="read-aloud-eq"
      :style="eqStyle"
      aria-hidden="true"
    >
      <span v-for="index in 4" :key="index" class="read-aloud-eq-bar" />
    </span>
    <AppIcon v-else name="play" :size="16" />
    <span v-if="previewLabel">{{ statusLabel }}</span>
  </button>

  <Teleport to="body">
    <Transition name="read-aloud-pill">
      <div
        v-if="state !== 'idle'"
        ref="pill"
        class="read-aloud-pill"
        :class="`is-${state}`"
        :style="pillStyle"
        role="group"
        :aria-label="statusLabel"
        @mousedown.prevent
      >
        <button
          class="read-aloud-main"
          type="button"
          :aria-label="mainLabel"
          :title="mainLabel"
          :disabled="state === 'connecting'"
          @mousedown.prevent
          @click="emit('togglePause')"
        >
          <span
            v-if="state === 'connecting'"
            class="read-aloud-wave"
            aria-hidden="true"
          >
            <span v-for="index in 3" :key="index" class="read-aloud-wave-bar" />
          </span>
          <span
            v-else-if="state === 'playing'"
            class="read-aloud-eq"
            :style="eqStyle"
            aria-hidden="true"
          >
            <span v-for="index in 4" :key="index" class="read-aloud-eq-bar" />
          </span>
          <AppIcon v-else name="play" :size="15" />
        </button>
        <span class="read-aloud-pill-text">
          <span class="read-aloud-status">{{ statusLabel }}</span>
          <span v-if="totalSegments > 1" class="read-aloud-counter">
            {{ segmentIndex + 1 }}/{{ totalSegments }}
          </span>
        </span>
        <button
          v-if="followPaused"
          class="read-aloud-main"
          type="button"
          :title="t('returnToReading')"
          :aria-label="t('returnToReading')"
          @click.stop="emit('resumeFollowing')"
        >
          <AppIcon name="fit-view" :size="16" />
        </button>
        <button
          class="read-aloud-speed"
          type="button"
          :title="t('changeSpeed')"
          :aria-label="t('changeSpeed')"
          @mousedown.prevent
          @click.stop="emit('cycleSpeed')"
        >
          {{ speedLabel }}
        </button>
        <button
          class="read-aloud-stop"
          type="button"
          :title="t('stopReading')"
          :aria-label="t('stopReading')"
          @mousedown.prevent
          @click.stop="emit('stop')"
        >
          <AppIcon name="stop" :size="16" />
        </button>
        <span
          v-if="totalSegments > 0"
          class="read-aloud-progress"
          :style="{ width: `${progressPercent}%` }"
          aria-hidden="true"
        />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped src="./editor-read-aloud-button.css"></style>
