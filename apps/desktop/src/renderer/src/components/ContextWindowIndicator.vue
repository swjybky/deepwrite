<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import type {
  AntigravityUsageBucket,
  AntigravityUsageFailureReason,
  ModelConfig
} from "@deepwrite/contracts";
import { useContextWindowUsage } from "../composables/useContextWindowUsage";
import { useAntigravityQuota } from "../composables/useAntigravityQuota";
import { antigravitySettingsT } from "./antigravitySettingsLabels";
import type { ChatMessage } from "../types/conversation";
import {
  type ContextWindowMeasurement,
  createContextWindowMeasurement,
  formatCompactContextTokens,
  formatContextPercentage,
  formatContextTokens,
  latestExternalAgentContext
} from "../utils/contextWindowUsage";
import { resetCountdown, tightestQuotaBucket } from "../utils/antigravityQuota";

const t = createScopedTranslator("components.contextWindowIndicator");

const props = defineProps<{
  messages: ChatMessage[];
  model: ModelConfig | undefined;
  /** Label of the selected Antigravity model; switches to Antigravity mode. */
  antigravityModel?: string | undefined;
}>();

const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const open = ref(false);
const now = ref(Date.now());
const panelPosition = ref<{
  left: string;
  top: string;
  visibility: "hidden" | "visible";
}>({ left: "0px", top: "0px", visibility: "hidden" });
const panelId = `context-window-panel-${useId()}`;
const { capacityStatus, contextWindow, measurement, usedTokens } =
  useContextWindowUsage({
    messages: () => props.messages,
    selectedModel: () => props.model
  });

const antigravityMode = computed(() => props.antigravityModel !== undefined);
const externalReading = computed(() =>
  antigravityMode.value
    ? latestExternalAgentContext(props.messages, "antigravity")
    : undefined
);
const quota = useAntigravityQuota();

// Before the first call there is nothing in the window yet: show 0% of the
// known limit instead of a waiting state.
const panelMeasurement = computed<ContextWindowMeasurement | undefined>(() => {
  if (antigravityMode.value) {
    const reading = externalReading.value;
    return reading?.contextWindow
      ? createContextWindowMeasurement(
          reading.usedTokens,
          reading.contextWindow
        )
      : undefined;
  }
  if (measurement.value) return measurement.value;
  if (
    !props.model ||
    capacityStatus.value !== "resolved" ||
    contextWindow.value === undefined ||
    usedTokens.value !== undefined
  ) {
    return undefined;
  }
  return createContextWindowMeasurement(0, contextWindow.value);
});
/** Antigravity without a window size: only the token count is known. */
const tokensOnly = computed(() =>
  antigravityMode.value && !panelMeasurement.value
    ? (externalReading.value?.usedTokens ?? 0)
    : undefined
);
const quotaGroups = computed(() =>
  antigravityMode.value ? (quota.data.value?.groups ?? []) : []
);
const tightestBucket = computed(() => tightestQuotaBucket(quotaGroups.value));

const ringRatio = computed(() => {
  if (panelMeasurement.value) return panelMeasurement.value.drawRatio;
  // No context percentage: show how much of the tightest quota is spent.
  if (tightestBucket.value) return 1 - tightestBucket.value.remainingFraction;
  return 0;
});
const dashOffset = computed(() => 100 - ringRatio.value * 100);
const barWidth = computed(() =>
  panelMeasurement.value ? `${panelMeasurement.value.drawRatio * 100}%` : "0%"
);
const usedPercentageLabel = computed(() =>
  panelMeasurement.value
    ? formatContextPercentage(panelMeasurement.value.usedPercentage)
    : undefined
);
const remainingPercentageLabel = computed(() =>
  panelMeasurement.value
    ? formatContextPercentage(panelMeasurement.value.remainingPercentage)
    : undefined
);
const compactRatioLabel = computed(() =>
  panelMeasurement.value
    ? t("tokenRatio", {
        arg0: formatCompactContextTokens(panelMeasurement.value.usedTokens),
        arg1: formatCompactContextTokens(panelMeasurement.value.contextWindow)
      })
    : undefined
);
const usedTokensLabel = computed(() =>
  panelMeasurement.value
    ? formatCompactContextTokens(panelMeasurement.value.usedTokens)
    : undefined
);
const freeTokensLabel = computed(() =>
  panelMeasurement.value
    ? formatCompactContextTokens(
        Math.max(
          0,
          panelMeasurement.value.contextWindow -
            panelMeasurement.value.usedTokens
        )
      )
    : undefined
);
const tokensOnlyLabel = computed(() =>
  tokensOnly.value !== undefined
    ? t("tokensUsed", { arg0: formatCompactContextTokens(tokensOnly.value) })
    : undefined
);
const unavailableDetail = computed(() => {
  if (antigravityMode.value) return undefined;
  if (usedTokens.value !== undefined) {
    return t("valueTokensRecorded", {
      arg0: formatContextTokens(usedTokens.value)
    });
  }
  if (contextWindow.value !== undefined) {
    return t("maximumContextValueTokens", {
      arg0: formatContextTokens(contextWindow.value)
    });
  }
  return undefined;
});
const statusLabel = computed(() => {
  if (panelMeasurement.value) {
    return t("usedValueValueRemaining", {
      arg0: usedPercentageLabel.value ?? "—",
      arg1: remainingPercentageLabel.value ?? "—"
    });
  }
  if (tokensOnlyLabel.value) return tokensOnlyLabel.value;
  if (!props.model) return t("noModelSelected");
  if (capacityStatus.value === "resolving") return t("readingContextLimit");
  if (capacityStatus.value === "unavailable")
    return t("contextLimitUnavailable");
  return t("awaitingActualUsage");
});
const modelLabel = computed(() => props.antigravityModel ?? props.model?.label);
const accessibleLabel = computed(() => {
  const detail = panelMeasurement.value
    ? `${formatContextTokens(panelMeasurement.value.usedTokens)} / ${formatContextTokens(
        panelMeasurement.value.contextWindow
      )} tokens`
    : unavailableDetail.value;
  return [modelLabel.value ?? t("currentModel"), statusLabel.value, detail]
    .filter(Boolean)
    .join("，");
});
const visualState = computed(() => {
  if (panelMeasurement.value) {
    return panelMeasurement.value.usedPercentage > 100
      ? "over-limit"
      : "measured";
  }
  if (antigravityMode.value) {
    return tightestBucket.value ? "measured" : "unmeasured";
  }
  if (capacityStatus.value === "resolving") return "resolving";
  return "unmeasured";
});

const quotaFailureKeys = {
  not_installed: "quotaNotInstalled",
  unsupported: "quotaUnsupported",
  sign_in_required: "quotaSignInRequired",
  timeout: "quotaTimeout",
  network: "quotaNetwork",
  parse_failed: "quotaParseFailed",
  command_failed: "quotaCommandFailed"
} as const satisfies Record<AntigravityUsageFailureReason, string>;
const quotaNotice = computed(() => {
  if (quota.error.value)
    return antigravitySettingsT(quotaFailureKeys[quota.error.value]);
  if (quota.loading.value && !quota.data.value) return t("quotaLoading");
  if (quota.data.value && !quotaGroups.value.length) return t("quotaEmpty");
  return undefined;
});

function quotaPercent(bucket: AntigravityUsageBucket): number {
  return Math.round(Math.min(1, Math.max(0, bucket.remainingFraction)) * 100);
}

function quotaTone(bucket: AntigravityUsageBucket): string {
  const percent = quotaPercent(bucket);
  if (percent < 20) return "danger";
  if (percent < 50) return "warning";
  return "success";
}

function quotaLabel(bucket: AntigravityUsageBucket): string {
  if (bucket.window === "weekly") return t("quotaWeekly");
  if (bucket.window === "5h") return t("quota5h");
  return bucket.name;
}

function quotaDetail(bucket: AntigravityUsageBucket): string {
  const left = bucket.resetAt
    ? resetCountdown(bucket.resetAt, now.value)
    : undefined;
  if (left) {
    const duration =
      left.days > 0
        ? t("durationDaysHours", { arg0: left.days, arg1: left.hours })
        : left.hours > 0
          ? t("durationHoursMinutes", { arg0: left.hours, arg1: left.minutes })
          : t("durationMinutes", { arg0: Math.max(1, left.minutes) });
    return t("resetsIn", { arg0: duration });
  }
  if (bucket.remainingFraction >= 1) return t("quotaFull");
  return bucket.description ?? "";
}

async function updatePanelPosition(): Promise<void> {
  if (!open.value) return;
  await nextTick();
  const triggerElement = trigger.value;
  const panelElement = panel.value;
  if (!triggerElement || !panelElement) return;

  const triggerRect = triggerElement.getBoundingClientRect();
  const margin = 8;
  const gap = 8;
  const width = panelElement.offsetWidth;
  const height = panelElement.offsetHeight;
  const left = Math.min(
    Math.max(margin, triggerRect.left + triggerRect.width / 2 - width / 2),
    Math.max(margin, window.innerWidth - width - margin)
  );
  const preferredTop = triggerRect.top - height - gap;
  const top =
    preferredTop >= margin
      ? preferredTop
      : Math.min(
          triggerRect.bottom + gap,
          Math.max(margin, window.innerHeight - height - margin)
        );
  panelPosition.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    visibility: "visible"
  };
}

function togglePanel(): void {
  open.value = !open.value;
  if (!open.value) return;
  now.value = Date.now();
  if (antigravityMode.value) void quota.refresh();
}

// Fetch quota as soon as Antigravity is in use (the ring reflects it) and
// again after each run, since runs spend quota.
watch(
  () => [antigravityMode.value, externalReading.value?.usedTokens] as const,
  ([active], previous) => {
    if (!active) return;
    void quota.refresh(previous?.[0] ? 0 : 60_000);
  },
  { immediate: true }
);

function closePanel(restoreFocus = false): void {
  if (!open.value) return;
  open.value = false;
  if (restoreFocus) trigger.value?.focus();
}

function handleViewportChange(): void {
  if (open.value) void updatePanelPosition();
}

function handleDocumentPointerDown(event: PointerEvent): void {
  const target = event.target as Node | null;
  if (!target) return;
  if (trigger.value?.contains(target) || panel.value?.contains(target)) return;
  closePanel();
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  closePanel(true);
}

let listening = false;
function setGlobalListeners(active: boolean): void {
  if (typeof window === "undefined" || listening === active) return;
  listening = active;
  if (active) {
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    document.addEventListener("pointerdown", handleDocumentPointerDown, true);
    document.addEventListener("keydown", handleDocumentKeydown);
  } else {
    window.removeEventListener("resize", handleViewportChange);
    window.removeEventListener("scroll", handleViewportChange, true);
    document.removeEventListener(
      "pointerdown",
      handleDocumentPointerDown,
      true
    );
    document.removeEventListener("keydown", handleDocumentKeydown);
  }
}

watch(
  () => [
    open.value,
    capacityStatus.value,
    contextWindow.value,
    usedTokens.value,
    modelLabel.value,
    externalReading.value,
    quota.data.value,
    quota.error.value
  ],
  () => {
    setGlobalListeners(open.value);
    if (!open.value) {
      panelPosition.value.visibility = "hidden";
      return;
    }
    void updatePanelPosition();
  }
);

onBeforeUnmount(() => {
  setGlobalListeners(false);
});
</script>

<template>
  <span class="context-window-indicator" :data-state="visualState">
    <button
      ref="trigger"
      class="context-window-indicator-trigger"
      type="button"
      :aria-label="accessibleLabel"
      :aria-expanded="open"
      :aria-controls="open ? panelId : undefined"
      aria-haspopup="dialog"
      :data-open="open || undefined"
      @click="togglePanel"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle class="context-window-indicator-track" cx="8" cy="8" r="5.5" />
        <circle
          class="context-window-indicator-progress"
          cx="8"
          cy="8"
          r="5.5"
          pathLength="100"
          stroke-dasharray="100"
          :stroke-dashoffset="dashOffset"
        />
      </svg>
      <span v-if="usedPercentageLabel" aria-hidden="true">{{
        usedPercentageLabel
      }}</span>
    </button>

    <Teleport to="body">
      <section
        v-if="open"
        :id="panelId"
        ref="panel"
        class="context-window-panel"
        role="dialog"
        :aria-label="t('contextWindow')"
        :data-state="visualState"
        :style="panelPosition"
      >
        <header class="context-window-panel-title">
          {{ t("contextWindow") }}
        </header>

        <template v-if="panelMeasurement">
          <div class="context-window-panel-summary">
            <span class="context-window-panel-percent">
              {{ t("percentUsed", { arg0: usedPercentageLabel ?? "—" }) }}
            </span>
            <span class="context-window-panel-ratio">
              {{ compactRatioLabel }}
            </span>
          </div>
          <div class="context-window-panel-bar" aria-hidden="true">
            <span
              class="context-window-panel-bar-fill"
              :style="{ width: barWidth }"
            />
          </div>
          <ul class="context-window-panel-legend">
            <li>
              <span class="context-window-panel-dot" data-kind="used" />
              <span class="context-window-panel-legend-label">
                {{ t("usedTokens") }}
              </span>
              <span class="context-window-panel-legend-value">
                {{ usedTokensLabel }}
              </span>
            </li>
            <li>
              <span class="context-window-panel-dot" data-kind="free" />
              <span class="context-window-panel-legend-label">
                {{ t("freeTokens") }}
              </span>
              <span class="context-window-panel-legend-value">
                {{ freeTokensLabel }}
              </span>
            </li>
          </ul>
        </template>

        <div v-else-if="tokensOnlyLabel" class="context-window-panel-summary">
          <span class="context-window-panel-percent">{{
            tokensOnlyLabel
          }}</span>
        </div>

        <template v-else>
          <div class="context-window-panel-summary">
            <span class="context-window-panel-percent">{{ statusLabel }}</span>
          </div>
          <div class="context-window-panel-bar" aria-hidden="true" />
          <p v-if="unavailableDetail" class="context-window-panel-note">
            {{ unavailableDetail }}
          </p>
        </template>

        <section
          v-if="antigravityMode"
          class="context-window-panel-section"
          :aria-label="t('usage')"
        >
          <span class="context-window-panel-title">{{ t("usage") }}</span>
          <p v-if="quotaNotice" class="context-window-panel-note">
            {{ quotaNotice }}
          </p>
          <div
            v-for="group in quotaGroups"
            :key="group.name"
            class="context-window-quota-group"
          >
            <strong class="context-window-quota-group-name">
              {{ group.name }}
            </strong>
            <div
              v-for="bucket in group.buckets"
              :key="bucket.id"
              class="context-window-quota-bucket"
            >
              <span class="context-window-quota-bucket-name">
                {{ quotaLabel(bucket) }}
              </span>
              <span class="context-window-quota-bucket-percent">
                {{
                  t("remainingPercent", { arg0: `${quotaPercent(bucket)}%` })
                }}
              </span>
              <svg
                class="context-window-quota-ring"
                viewBox="0 0 16 16"
                :data-tone="quotaTone(bucket)"
                aria-hidden="true"
              >
                <circle
                  class="context-window-quota-ring-track"
                  cx="8"
                  cy="8"
                  r="6"
                />
                <circle
                  class="context-window-quota-ring-fill"
                  cx="8"
                  cy="8"
                  r="6"
                  pathLength="100"
                  stroke-dasharray="100"
                  :stroke-dashoffset="100 - quotaPercent(bucket)"
                />
              </svg>
              <small
                v-if="quotaDetail(bucket)"
                class="context-window-quota-bucket-detail"
              >
                {{ quotaDetail(bucket) }}
              </small>
            </div>
          </div>
        </section>

        <footer v-if="modelLabel" class="context-window-panel-section">
          <span class="context-window-panel-title">{{ t("model") }}</span>
          <span class="context-window-panel-model">{{ modelLabel }}</span>
        </footer>
      </section>
    </Teleport>
  </span>
</template>
