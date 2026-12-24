<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId } from "vue";
import type {
  SyncExit,
  SyncIssue,
  SyncProblem
} from "@deepwrite/contracts/renderer";
import { useDialogKeyboard } from "../../composables/useDialogKeyboard";
import { compareSyncItems, type CompareLine } from "./comparison";
import { deviceSyncT } from "./messages";
import { syncExitLabel, syncItemTitle, syncTime } from "./presentation";

const t = deviceSyncT;
const props = defineProps<{
  problem: SyncProblem;
  issue: SyncIssue | undefined;
  pending: boolean;
}>();
const emit = defineEmits<{ close: []; choose: [exit: SyncExit] }>();

const titleId = useId();
const dialog = ref<HTMLElement | null>(null);
const later = ref<HTMLButtonElement>();
let previousFocus: HTMLElement | null = null;
useDialogKeyboard(dialog, { isOpen: () => true, close: () => emit("close") });
onMounted(() => {
  if (document.activeElement instanceof HTMLElement)
    previousFocus = document.activeElement;
  later.value?.focus();
});
onBeforeUnmount(() => {
  if (previousFocus?.isConnected) previousFocus.focus();
});

const comparing = computed(() => props.problem.reason === "conflict");
/** The other side of the comparison; only a work changed on several devices offers more than one. */
const deviceId = ref(props.problem.versions[0]?.deviceId);
const version = computed(
  () =>
    props.problem.versions.find((entry) => entry.deviceId === deviceId.value) ??
    props.problem.versions[0]
);
const blocks = computed(() => {
  const local = props.issue?.local;
  const cloud = props.issue?.versions.find(
    (entry) => entry.deviceName === version.value?.deviceName
  )?.item;
  return local && cloud
    ? compareSyncItems(local, cloud, props.issue?.paths ?? [])
    : [];
});
const exits = computed(() =>
  props.problem.exits.filter(
    (exit) => !("deviceId" in exit) || exit.deviceId === version.value?.deviceId
  )
);
function pieces({ text, mark }: CompareLine): [string, string, string] {
  return mark
    ? [
        text.slice(0, mark[0]),
        text.slice(mark[0], mark[1]),
        text.slice(mark[1])
      ]
    : [text, "", ""];
}
function label(exit: SyncExit): string {
  return exit.kind === "use-version" && comparing.value
    ? t("exitUseCloud")
    : syncExitLabel(props.problem, exit);
}
</script>

<template>
  <Teleport to="body">
    <div class="dialog-backdrop" @mousedown.self="emit('close')">
      <section
        ref="dialog"
        class="workspace-dialog sync-choice"
        :class="{ 'is-wide': comparing }"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
      >
        <h2 :id="titleId">
          {{
            comparing
              ? syncItemTitle(problem)
              : t("chooseVersionTitle", { title: syncItemTitle(problem) })
          }}
        </h2>
        <template v-if="comparing">
          <div v-if="problem.versions.length > 1" class="sync-choice-devices">
            <button
              v-for="entry in problem.versions"
              :key="entry.deviceId"
              type="button"
              :aria-pressed="entry.deviceId === version?.deviceId"
              @click="deviceId = entry.deviceId"
            >
              {{ entry.deviceName }}
            </button>
          </div>
          <div class="sync-choice-sides">
            <article>
              <header>
                <strong>{{ t("thisDeviceName") }}</strong>
              </header>
              <div class="sync-choice-text">
                <p v-if="!blocks.length">{{ t("compareUnavailable") }}</p>
                <section v-for="(block, index) in blocks" :key="index">
                  <h4>{{ block.title }}</h4>
                  <p v-for="(line, row) in block.local" :key="row">
                    {{ pieces(line)[0]
                    }}<mark v-if="pieces(line)[1]">{{ pieces(line)[1] }}</mark
                    >{{ pieces(line)[2] }}
                  </p>
                  <p v-if="!block.local.length" class="sync-choice-none">
                    {{ t("compareNothing") }}
                  </p>
                </section>
              </div>
            </article>
            <article>
              <header>
                <strong>{{ version?.deviceName }}</strong>
                <small v-if="version?.at">{{ syncTime(version.at) }}</small>
              </header>
              <div class="sync-choice-text">
                <p v-if="!blocks.length">{{ t("compareUnavailable") }}</p>
                <section v-for="(block, index) in blocks" :key="index">
                  <h4>{{ block.title }}</h4>
                  <p v-for="(line, row) in block.cloud" :key="row">
                    {{ pieces(line)[0]
                    }}<mark v-if="pieces(line)[1]">{{ pieces(line)[1] }}</mark
                    >{{ pieces(line)[2] }}
                  </p>
                  <p v-if="!block.cloud.length" class="sync-choice-none">
                    {{ t("compareNothing") }}
                  </p>
                </section>
              </div>
            </article>
          </div>
        </template>
        <div v-else class="sync-choice-versions">
          <div
            v-for="entry in problem.versions"
            :key="entry.deviceId"
            class="sync-row"
          >
            <div class="sync-row-text">
              <strong>{{ entry.deviceName }}</strong>
              <small>{{
                [entry.at && syncTime(entry.at), entry.deleted && t("deleted")]
                  .filter(Boolean)
                  .join(" · ")
              }}</small>
            </div>
            <button
              class="dialog-secondary-button"
              type="button"
              :disabled="pending"
              @click="
                emit('choose', {
                  kind: 'use-version',
                  deviceId: entry.deviceId
                })
              "
            >
              {{ t("exitUseThis") }}
            </button>
          </div>
        </div>
        <p>{{ t("notChosenKept") }}</p>
        <div class="dialog-actions">
          <button
            ref="later"
            class="dialog-secondary-button"
            type="button"
            @click="emit('close')"
          >
            {{ t("decideLater") }}
          </button>
          <template v-if="comparing">
            <button
              v-for="exit in exits"
              :key="exit.kind"
              class="dialog-secondary-button"
              type="button"
              :disabled="pending"
              @click="emit('choose', exit)"
            >
              {{ label(exit) }}
            </button>
          </template>
        </div>
      </section>
    </div>
  </Teleport>
</template>
