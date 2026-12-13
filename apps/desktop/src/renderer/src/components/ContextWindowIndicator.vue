<script setup lang="ts">
import { createScopedTranslator } from "../i18n";
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import type { ModelConfig } from "@deepwrite/contracts";
import { useContextWindowUsage } from "../composables/useContextWindowUsage";
import type { ChatMessage } from "../types/conversation";
import {
  formatCompactContextTokens,
  formatContextPercentage,
  formatContextTokens
} from "../utils/contextWindowUsage";

const t = createScopedTranslator("components.contextWindowIndicator");

const props = defineProps<{
  messages: ChatMessage[];
  model: ModelConfig | undefined;
}>();

const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const open = ref(false);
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

const dashOffset = computed(() =>
  measurement.value ? 100 - measurement.value.drawRatio * 100 : 100
);
const barWidth = computed(() =>
  measurement.value ? `${measurement.value.drawRatio * 100}%` : "0%"
);
const usedPercentageLabel = computed(() =>
  measurement.value
    ? formatContextPercentage(measurement.value.usedPercentage)
    : undefined
);
const remainingPercentageLabel = computed(() =>
  measurement.value
    ? formatContextPercentage(measurement.value.remainingPercentage)
    : undefined
);
const compactRatioLabel = computed(() =>
  measurement.value
    ? t("tokenRatio", {
        arg0: formatCompactContextTokens(measurement.value.usedTokens),
        arg1: formatCompactContextTokens(measurement.value.contextWindow)
      })
    : undefined
);
const usedTokensLabel = computed(() =>
  measurement.value
    ? formatCompactContextTokens(measurement.value.usedTokens)
    : undefined
);
const freeTokensLabel = computed(() =>
  measurement.value
    ? formatCompactContextTokens(
        Math.max(
          0,
          measurement.value.contextWindow - measurement.value.usedTokens
        )
      )
    : undefined
);
const unavailableDetail = computed(() => {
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
  if (!props.model) return t("noModelSelected");
  if (capacityStatus.value === "resolving") return t("readingContextLimit");
  if (capacityStatus.value === "unavailable")
    return t("contextLimitUnavailable");
  if (!measurement.value) return t("awaitingActualUsage");
  return t("usedValueValueRemaining", {
    arg0: usedPercentageLabel.value ?? "—",
    arg1: remainingPercentageLabel.value ?? "—"
  });
});
const accessibleLabel = computed(() => {
  const modelLabel = props.model?.label ?? t("currentModel");
  const detail = measurement.value
    ? `${formatContextTokens(measurement.value.usedTokens)} / ${formatContextTokens(
        measurement.value.contextWindow
      )} tokens`
    : unavailableDetail.value;
  return [modelLabel, statusLabel.value, detail].filter(Boolean).join("，");
});
const visualState = computed(() => {
  if (capacityStatus.value === "resolving") return "resolving";
  if (!measurement.value) return "unmeasured";
  return measurement.value.usedPercentage > 100 ? "over-limit" : "measured";
});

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
}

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
    props.model?.label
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

        <template v-if="measurement">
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

        <template v-else>
          <div class="context-window-panel-summary">
            <span class="context-window-panel-percent">{{ statusLabel }}</span>
          </div>
          <div class="context-window-panel-bar" aria-hidden="true" />
          <p v-if="unavailableDetail" class="context-window-panel-note">
            {{ unavailableDetail }}
          </p>
        </template>

        <footer v-if="model" class="context-window-panel-section">
          <span class="context-window-panel-title">{{ t("model") }}</span>
          <span class="context-window-panel-model">{{ model.label }}</span>
        </footer>
      </section>
    </Teleport>
  </span>
</template>
