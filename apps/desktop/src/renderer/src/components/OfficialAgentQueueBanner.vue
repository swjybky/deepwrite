<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { OfficialAgentQueueState } from "../composables/agent-conversation/types";
import { officialAgentT as t } from "../composables/officialAgentLabels";

const props = defineProps<{
  queue: OfficialAgentQueueState;
  cancelling?: boolean | undefined;
}>();

const emit = defineEmits<{
  cancel: [];
}>();

const nowMs = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  timer = setInterval(() => {
    nowMs.value = Date.now();
  }, 1_000);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

const elapsedText = computed(() => {
  const startedMs = Date.parse(props.queue.queuedAt);
  const diffSec = Number.isFinite(startedMs)
    ? Math.max(0, Math.floor((nowMs.value - startedMs) / 1_000))
    : 0;
  const mins = String(Math.floor(diffSec / 60)).padStart(2, "0");
  const secs = String(diffSec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
});

const titleText = computed(() =>
  props.queue.hostName
    ? t("queueBannerTitle", { host: props.queue.hostName })
    : t("queueBannerTitleFallback")
);
</script>

<template>
  <section class="official-agent-queue-banner" role="status" aria-live="polite">
    <div class="queue-banner-main">
      <span class="queue-banner-dot" aria-hidden="true" />
      <div class="queue-banner-copy">
        <div class="queue-banner-headline">
          <strong>{{ titleText }}</strong>
          <span class="queue-banner-position">
            {{
              t("queueBannerPosition", {
                position: queue.position,
                total: queue.queueLength
              })
            }}
          </span>
        </div>
        <div class="queue-banner-meta">
          <span>{{ t("queueBannerElapsed", { elapsed: elapsedText }) }}</span>
          <span v-if="queue.estimatedWaitSeconds !== undefined">
            ·
            {{
              t("queueBannerEta", {
                seconds: queue.estimatedWaitSeconds
              })
            }}
          </span>
        </div>
      </div>
    </div>
    <button
      type="button"
      class="queue-banner-cancel"
      :disabled="cancelling"
      @click="emit('cancel')"
    >
      {{ cancelling ? t("cancellingQueue") : t("cancelQueue") }}
    </button>
  </section>
</template>

<style scoped>
.official-agent-queue-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  padding: 10px 13px;
  border: 1px solid color-mix(in srgb, #d97706 40%, var(--theme-line));
  border-radius: 11px;
  background: color-mix(in srgb, #f59e0b 10%, var(--surface-raised));
  color: var(--text-primary);
}

.queue-banner-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.queue-banner-dot {
  width: 9px;
  height: 9px;
  flex: 0 0 auto;
  border-radius: 999px;
  background: #f59e0b;
  box-shadow: 0 0 0 3px color-mix(in srgb, #f59e0b 24%, transparent);
  animation: queue-pulse 1.6s ease-in-out infinite;
}

@keyframes queue-pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.45;
    transform: scale(0.86);
  }
}

.queue-banner-copy {
  display: grid;
  min-width: 0;
  gap: 2px;
}

.queue-banner-headline {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
}

.queue-banner-position {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.queue-banner-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--text-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.queue-banner-cancel {
  flex: 0 0 auto;
  min-height: 30px;
  padding: 5px 11px;
  border: 1px solid color-mix(in srgb, var(--danger) 45%, var(--theme-line));
  border-radius: 8px;
  background: var(--surface-main);
  color: var(--danger);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
}

.queue-banner-cancel:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 10%, var(--surface-main));
}

.queue-banner-cancel:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
