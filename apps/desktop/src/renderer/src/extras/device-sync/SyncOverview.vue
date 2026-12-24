<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  SyncCommand,
  SyncExit,
  SyncProblem,
  SyncRequest,
  SyncStatus
} from "@deepwrite/contracts/renderer";
import AppIcon from "../../components/AppIcon.vue";
import { deepwriteApi } from "../../api/deepwrite";
import { createScopedTranslator } from "../../i18n";
import { formatError } from "../../i18n/errors";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";
import { deviceSyncT } from "./messages";
import { syncProgressText } from "./displayText";
import {
  settleConflicts,
  syncExitLabel,
  syncItemTitle,
  syncKindLabel,
  syncOverview,
  syncProblemText,
  syncTime
} from "./presentation";
import SyncChoiceDialog from "./SyncChoiceDialog.vue";
import SyncArrow from "./SyncArrow.vue";
import type { SyncRefreshPhase } from "./useDeviceSync";

const t = deviceSyncT;
const extrasT = createScopedTranslator("extras");
const props = defineProps<{
  status: SyncStatus;
  items: SyncStatus["items"];
  active: SyncRequest | null;
  pending: boolean;
  refreshPhase?: SyncRefreshPhase;
}>();
const emit = defineEmits<{ request: [input: SyncRequest] }>();

const checking = computed(() => props.active?.operation === "check");
const refreshLabel = computed(() => {
  if (props.refreshPhase === "cloud") return t("checkingCloud");
  if (props.refreshPhase === "local") return t("refreshingStatus");
  return "";
});
const background = computed(
  () => !props.active && props.status.autoSync?.state === "running"
);
const view = computed(() =>
  syncOverview(props.status, props.items, checking.value)
);
const running = computed(() => {
  const command =
    props.active?.operation === "run" ? props.active.command : null;
  if (!command && !background.value) return null;
  const { progress } = props.status;
  const { itemKey, title } = progress.titleText?.params ?? {};
  return {
    label:
      command?.kind === "pull"
        ? t("runningPull")
        : command?.kind === "push"
          ? t("runningPush")
          : t("runningSync"),
    now: title
      ? syncItemTitle({ key: String(itemKey ?? ""), title: String(title) })
      : syncProgressText(progress),
    done: Math.min(progress.completed, progress.total),
    total: progress.total
  };
});
const lastSync = computed(() =>
  props.status.progress.phase === "failed"
    ? t("lastSyncFailed")
    : props.status.lastSuccessAt
      ? t("lastSyncAt", { time: syncTime(props.status.lastSuccessAt) })
      : t("neverSynced")
);
const locked = computed(
  () => props.pending || background.value || props.active !== null
);

const choosingKey = ref<string | null>(null);
const choosing = computed(
  () =>
    props.status.problems.find(
      (problem) => problem.key === choosingKey.value
    ) ?? null
);
watch(choosing, (problem) => {
  if (!problem) choosingKey.value = null;
});

const run = (command: SyncCommand) =>
  emit("request", { operation: "run", command });
async function checkForUpdate() {
  try {
    const state = await deepwriteApi()?.updates.check();
    uiMessage.info(
      state?.canDownload || state?.canInstall
        ? t("updateAvailable", { version: state.latestVersion ?? "" })
        : t("updateNone")
    );
  } catch (error) {
    uiMessage.error(formatError(error, t("syncIncompleteRetry")));
  }
}
function settle(problem: SyncProblem, exit: SyncExit) {
  choosingKey.value = null;
  if (exit.kind === "update-app") {
    void checkForUpdate();
    return;
  }
  run({ kind: "resolve", key: problem.key, exit });
}
async function settleAll(side: "local" | "cloud") {
  const { conflicts } = view.value;
  if (
    await uiConfirm({
      message: t(
        side === "local" ? "allUseLocalConfirm" : "allUseCloudConfirm",
        { count: conflicts.length }
      ),
      confirmLabel: t(side === "local" ? "allUseLocal" : "allUseCloud")
    })
  )
    run(settleConflicts(conflicts, side));
}
function changeDetail(item: SyncStatus["items"][number]): string {
  if (item.dirty && item.remoteDirty) return t("changedOnBoth");
  if (item.dirty) return t("changedHere");
  return [item.remoteDevice, item.remoteAt && syncTime(item.remoteAt)]
    .filter(Boolean)
    .join(" · ");
}
</script>

<template>
  <section class="sync-card sync-hero">
    <h2 aria-live="polite">{{ running?.label ?? view.headline }}</h2>
    <div v-if="running" class="sync-running">
      <span class="sync-running-now">{{ running.now }}</span>
      <button
        class="sync-button quiet small"
        @click="emit('request', { operation: 'cancel' })"
      >
        {{ extrasT("cloudBackup.cancel") }}
      </button>
      <div
        class="sync-track"
        :class="{ 'is-waiting': !running.total }"
        role="progressbar"
        :aria-label="running.label"
        :aria-valuemin="0"
        :aria-valuemax="running.total || undefined"
        :aria-valuenow="running.total ? running.done : undefined"
      >
        <i
          :style="{
            width: running.total
              ? `${(running.done / running.total) * 100}%`
              : '0'
          }"
        />
      </div>
    </div>
    <template v-else>
      <p class="sync-meta">
        <span>{{ lastSync }}</span>
        <span
          v-if="refreshLabel"
          class="sync-refreshing"
          role="status"
          aria-live="polite"
        >
          <AppIcon name="refresh" :size="13" class="sync-spin" />
          {{ refreshLabel }}
        </span>
      </p>
      <div class="sync-actions">
        <button
          class="sync-button"
          :disabled="locked"
          @click="run({ kind: 'sync' })"
        >
          <AppIcon name="refresh" :size="16" />{{ t("syncNow") }}
        </button>
        <button
          class="sync-button secondary"
          :disabled="locked"
          @click="run({ kind: 'pull' })"
        >
          <SyncArrow direction="down" />{{ t("pull") }}
          <span v-if="view.pull" class="sync-count">{{ view.pull }}</span>
        </button>
        <button
          class="sync-button secondary"
          :disabled="locked"
          @click="run({ kind: 'push' })"
        >
          <SyncArrow direction="up" />{{ t("push") }}
          <span v-if="view.push" class="sync-count">{{ view.push }}</span>
        </button>
      </div>
    </template>
  </section>

  <section v-if="status.expiredPeers?.length" class="sync-card">
    <p>
      {{
        t("relayExpired", {
          devices: status.expiredPeers
            .map((peer) => peer.deviceName)
            .join(t("listSeparator"))
        })
      }}
    </p>
  </section>

  <section v-if="view.conflicts.length" class="sync-card is-attention">
    <div class="sync-card-heading">
      <h3>{{ t("conflictsTitle") }}</h3>
      <div v-if="view.conflicts.length > 1" class="sync-actions">
        <button
          class="sync-button secondary small"
          :disabled="locked"
          @click="settleAll('local')"
        >
          {{ t("allUseLocal") }}
        </button>
        <button
          class="sync-button secondary small"
          :disabled="locked"
          @click="settleAll('cloud')"
        >
          {{ t("allUseCloud") }}
        </button>
      </div>
    </div>
    <div v-for="problem in view.conflicts" :key="problem.key" class="sync-row">
      <SyncArrow direction="both" />
      <div class="sync-row-text">
        <strong
          >{{ syncItemTitle(problem)
          }}<span v-if="syncKindLabel(problem.key)" class="sync-kind">{{
            syncKindLabel(problem.key)
          }}</span></strong
        >
        <small>{{ syncProblemText(problem, status) }}</small>
      </div>
      <button
        class="sync-button small"
        :disabled="locked"
        @click="choosingKey = problem.key"
      >
        {{ t("choose") }}
      </button>
    </div>
  </section>

  <section v-if="view.problems.length" class="sync-card is-attention">
    <h3>{{ t("problemsTitle") }}</h3>
    <div v-for="problem in view.problems" :key="problem.key" class="sync-row">
      <SyncArrow direction="warning" />
      <div class="sync-row-text">
        <strong
          >{{ syncItemTitle(problem)
          }}<span v-if="syncKindLabel(problem.key)" class="sync-kind">{{
            syncKindLabel(problem.key)
          }}</span></strong
        >
        <small>{{ syncProblemText(problem, status) }}</small>
      </div>
      <div class="sync-actions">
        <button
          v-if="problem.reason === 'versions'"
          class="sync-button secondary small"
          :disabled="locked"
          @click="choosingKey = problem.key"
        >
          {{ t("choose") }}
        </button>
        <template v-else>
          <button
            v-for="(exit, index) in problem.exits"
            :key="exit.kind"
            class="sync-button small"
            :class="index ? 'quiet' : 'secondary'"
            :disabled="locked"
            @click="settle(problem, exit)"
          >
            {{ syncExitLabel(problem, exit) }}
          </button>
        </template>
      </div>
    </div>
  </section>

  <section v-if="view.changes.length" class="sync-card">
    <h3>{{ t("changesTitle") }}</h3>
    <div v-for="item in view.changes" :key="item.key" class="sync-row">
      <SyncArrow
        :direction="
          item.dirty && item.remoteDirty ? 'both' : item.dirty ? 'up' : 'down'
        "
      />
      <div class="sync-row-text">
        <strong
          >{{ syncItemTitle(item)
          }}<span v-if="syncKindLabel(item.key)" class="sync-kind">{{
            syncKindLabel(item.key)
          }}</span></strong
        >
        <small>{{ changeDetail(item) }}</small>
      </div>
      <span class="sync-state">{{
        item.dirty && item.remoteDirty
          ? t("stateBoth")
          : item.dirty
            ? t("statePush")
            : t("statePull")
      }}</span>
    </div>
  </section>

  <SyncChoiceDialog
    v-if="choosing"
    :problem="choosing"
    :issue="status.issues.find((issue) => issue.key === choosing?.key)"
    :pending="locked"
    @close="choosingKey = null"
    @choose="(exit) => choosing && settle(choosing, exit)"
  />
</template>
