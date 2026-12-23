<script setup lang="ts">
import type { SyncStatus } from "@deepwrite/contracts/renderer";
import { uiConfirm } from "../../ui-confirm";
import { deviceSyncT } from "./messages";
import { syncItemTitle, syncKindLabel, syncTime } from "./presentation";

type Version = SyncStatus["history"][number];

const t = deviceSyncT;
defineProps<{ history: Version[]; pending: boolean }>();
const emit = defineEmits<{ restore: [id: string] }>();

function describe(version: Version): string {
  switch (version.reason) {
    case "not-chosen":
      return version.device
        ? t("recordNotChosenFrom", { device: version.device })
        : t("recordNotChosen");
    case "before-delete":
      return t("recordBeforeDelete");
    case "before-restore":
      return t("recordBeforeRestore");
    case "before-sync":
      return t("recordBeforeSync");
  }
}
async function restore(version: Version) {
  if (
    await uiConfirm({
      message: t("restoreConfirm", { title: syncItemTitle(version) }),
      confirmLabel: t("restore")
    })
  )
    emit("restore", version.id);
}
</script>

<template>
  <section class="sync-card">
    <h3>{{ t("recordsTitle") }}</h3>
    <p v-if="!history.length">{{ t("recordsEmpty") }}</p>
    <div v-for="version in history" :key="version.id" class="sync-row">
      <div class="sync-row-text">
        <strong
          >{{ syncItemTitle(version)
          }}<span v-if="syncKindLabel(version.key)" class="sync-kind">{{
            syncKindLabel(version.key)
          }}</span></strong
        >
        <small>{{ describe(version) }} · {{ syncTime(version.at) }}</small>
      </div>
      <button
        class="sync-button secondary small"
        :disabled="pending"
        @click="restore(version)"
      >
        {{ t("restore") }}
      </button>
    </div>
  </section>
</template>
